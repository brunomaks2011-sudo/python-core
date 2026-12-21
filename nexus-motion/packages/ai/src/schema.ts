/**
 * Schema-driven media requests. Replicate and Runway publish a JSON schema for every
 * model's input, and field names differ per model (`prompt` / `promptText`, `aspect_ratio` /
 * `ratio` / `width`+`height`, `duration` / `num_frames`...). Instead of hard-coding models,
 * this maps what the user asked for onto whatever fields the schema has and picks the
 * closest allowed value, so new models work without an app update.
 */
import { AIError } from './errors';
import { dataUrl } from './http';
import type { MediaImage, MediaRequest } from './types';

export interface JSONSchema {
  type?: string | string[];
  title?: string;
  description?: string;
  default?: unknown;
  enum?: unknown[];
  const?: unknown;
  format?: string;
  minimum?: number;
  maximum?: number;
  multipleOf?: number;
  maxLength?: number;
  maxItems?: number;
  minItems?: number;
  items?: JSONSchema;
  properties?: Record<string, JSONSchema>;
  required?: string[];
  allOf?: JSONSchema[];
  anyOf?: JSONSchema[];
  oneOf?: JSONSchema[];
  $ref?: string;
  nullable?: boolean;
  [k: string]: unknown;
}

/** Follow local `$ref`s and merge `allOf` so callers see one flat schema. */
export function deref(schema: JSONSchema | undefined, root: unknown, depth = 0): JSONSchema {
  if (!schema || depth > 8) return schema ?? {};
  let s = schema;
  if (s.$ref?.startsWith('#/')) {
    let node: unknown = root;
    for (const part of s.$ref.slice(2).split('/')) node = (node as Record<string, unknown> | undefined)?.[part.replace(/~1/g, '/').replace(/~0/g, '~')];
    const { $ref: _r, ...rest } = s;
    s = { ...deref(node as JSONSchema, root, depth + 1), ...rest };
  }
  if (s.allOf?.length) {
    const { allOf, ...rest } = s;
    s = Object.assign({}, ...allOf.map((x) => deref(x, root, depth + 1)), rest) as JSONSchema;
  }
  return s;
}

const alternatives = (s: JSONSchema, root: unknown): JSONSchema[] => {
  const alts = s.anyOf ?? s.oneOf;
  return alts ? alts.map((a) => deref(a, root)) : [s];
};

function enumOf(s: JSONSchema, root: unknown): unknown[] | null {
  const values = alternatives(s, root).flatMap((a) => a.enum ?? (a.const !== undefined ? [a.const] : []));
  return values.length ? values : null;
}

const typeOf = (s: JSONSchema): string | undefined => (Array.isArray(s.type) ? s.type.find((t) => t !== 'null') : s.type);

/* ------------------------------------------------------------------ closest values */

function parseSize(v: unknown): [number, number] | null {
  const m = /^\s*(\d+(?:\.\d+)?)\s*[:xX*×]\s*(\d+(?:\.\d+)?)/.exec(String(v));
  return m ? [Number(m[1]), Number(m[2])] : null;
}

/** Closest "W:H" (or "WxH") option by aspect ratio, then by size when options are pixel sizes. */
export function nearestRatio(width: number, height: number, options: unknown[]): string {
  const target = Math.log(width / height);
  let best = String(options[0]);
  let bestScore = Infinity;
  for (const o of options) {
    const s = parseSize(o);
    if (!s) continue;
    let score = Math.abs(Math.log(s[0] / s[1]) - target) * 100;
    if (s[0] >= 64 && s[1] >= 64) score += Math.abs(Math.log((s[0] * s[1]) / (width * height)));
    if (score < bestScore - 1e-9) {
      best = String(o);
      bestScore = score;
    }
  }
  return best;
}

const RESOLUTION: Record<string, number> = { sd: 480, hd: 720, fhd: 1080, '512': 512, '1k': 1024, '2k': 2048, '4k': 2160, '8k': 4320 };

/** Lines of a resolution label ("720p", "4K"...). */
function linesOf(label: unknown): number | null {
  const s = String(label).toLowerCase().trim();
  const p = /^(\d{3,4})p$/.exec(s);
  return p ? Number(p[1]) : (RESOLUTION[s] ?? null);
}

function nearest(values: unknown[], target: number, of: (v: unknown) => number | null): unknown {
  let best: unknown;
  let d = Infinity;
  for (const v of values) {
    const n = of(v);
    if (n === null || Number.isNaN(n)) continue;
    if (Math.abs(n - target) < d) {
      d = Math.abs(n - target);
      best = v;
    }
  }
  return best;
}

function fitNumber(s: JSONSchema, v: number): number {
  let n = v;
  if (typeof s.minimum === 'number') n = Math.max(s.minimum, n);
  if (typeof s.maximum === 'number') n = Math.min(s.maximum, n);
  if (typeof s.multipleOf === 'number' && s.multipleOf > 0) n = Math.round(n / s.multipleOf) * s.multipleOf;
  if (typeOf(s) === 'integer') n = Math.round(n);
  return n;
}

/* ------------------------------------------------------------------ field names */

const NAMES = {
  prompt: ['prompt', 'promptText', 'prompt_text', 'text_prompt', 'text', 'caption', 'description'],
  aspect: ['aspect_ratio', 'aspectRatio', 'ratio'],
  size: ['size', 'image_size', 'video_size', 'dimensions'],
  resolution: ['resolution', 'video_resolution', 'output_resolution', 'megapixels'],
  duration: ['duration', 'seconds', 'duration_seconds', 'durationSeconds', 'num_seconds', 'length', 'video_length', 'total_seconds'],
  frames: ['num_frames', 'frames', 'frame_num', 'max_frames'],
  fps: ['fps', 'frames_per_second', 'frame_rate'],
  count: ['num_outputs', 'num_images', 'number_of_images', 'n', 'max_images', 'numberOfImages', 'outputCount'],
  start: ['start_image', 'first_frame_image', 'first_frame', 'start_frame', 'start_frame_image', 'promptImage', 'image', 'input_image', 'image_url', 'img', 'reference_image'],
  end: ['end_image', 'last_frame_image', 'last_frame', 'end_frame', 'last_image', 'tail_image', 'image_tail', 'end_frame_image'],
  reference: ['image_input', 'input_images', 'images', 'reference_images', 'referenceImages', 'input_image', 'image', 'image_prompt', 'reference_image', 'control_image', 'subject_reference', 'style_reference_images'],
} as const;

type Props = Record<string, JSONSchema>;

const find = (props: Props, names: readonly string[], ok: (s: JSONSchema) => boolean = () => true): string | null => names.find((n) => props[n] && ok(props[n])) ?? null;

export interface MappedInput {
  input: Record<string, unknown>;
  /** What had to change to fit the model. */
  notes: string[];
}

/** Image input shape a field wants: plain string, list of strings or list of objects. */
function imageValue(s: JSONSchema, root: unknown, images: MediaImage[]): { value: unknown; used: number } | null {
  const alts = alternatives(s, root);
  const list = alts.find((a) => typeOf(a) === 'array');
  const text = alts.find((a) => typeOf(a) === 'string' || (!a.type && !a.properties));
  if (text && (images.length === 1 || !list)) return { value: dataUrl(images[0]), used: 1 };
  if (list) {
    const item = deref(list.items, root);
    const max = Math.min(images.length, list.maxItems ?? images.length);
    const obj = alternatives(item, root).find((a) => a.properties);
    const uriKey = obj?.properties ? (['uri', 'url', 'image', 'image_url'].find((k) => obj.properties![k]) ?? 'uri') : null;
    return {
      value: images.slice(0, max).map((im) => {
        if (!uriKey) return dataUrl(im);
        const position = obj!.properties!.position ? { position: im.role === 'end' ? 'last' : 'first' } : {};
        return { [uriKey]: dataUrl(im), ...position };
      }),
      used: max,
    };
  }
  return null;
}

export function mapMediaInput(schemaIn: JSONSchema, root: unknown, req: MediaRequest): MappedInput {
  const schema = deref(schemaIn, root);
  const props: Props = {};
  for (const [k, v] of Object.entries(schema.properties ?? {})) props[k] = deref(v, root);
  const input: Record<string, unknown> = {};
  const notes: string[] = [];

  const promptKey = find(props, NAMES.prompt);
  if (promptKey) {
    const max = props[promptKey].maxLength;
    if (max && req.prompt.length > max) notes.push(`The prompt was shortened to ${max} characters.`);
    input[promptKey] = max ? req.prompt.slice(0, max) : req.prompt;
  } else if (req.prompt) notes.push('This model takes no text prompt.');

  mapSize(props, root, req, input, notes);
  mapDuration(props, root, req, input, notes);

  if (req.count && req.count > 1) {
    const k = find(props, NAMES.count);
    if (k) input[k] = fitNumber(props[k], req.count);
    else notes.push('This model makes one result per request.');
  }
  if (req.seed !== undefined && props.seed) input.seed = fitNumber(props.seed, req.seed);
  if (req.loop && props.loop) input.loop = true;

  if (req.transparent) {
    const bg = props.background && enumOf(props.background, root);
    const flag = find(props, ['transparent_background', 'transparent', 'remove_background', 'transparency'], (s) => typeOf(s) === 'boolean');
    if (bg?.includes('transparent')) input.background = 'transparent';
    else if (flag) input[flag] = true;
    else notes.push('This model cannot make transparent backgrounds.');
  }
  const format = find(props, ['output_format', 'outputFormat', 'format']);
  const formats = format ? enumOf(props[format], root)?.map(String) : null;
  if (format && formats) {
    const want = req.kind === 'image' ? ['png', 'webp', 'jpg', 'jpeg'] : req.kind === 'video' ? ['mp4', 'webm'] : ['mp3', 'wav'];
    const v = want.find((x) => formats.includes(x));
    if (v && v !== props[format].default) input[format] = v;
  }
  const quality = props.quality && enumOf(props.quality, root)?.map(String);
  if (req.quality && quality) {
    const order = { fast: ['low', 'fast', 'draft', 'standard'], standard: ['medium', 'standard', 'auto'], high: ['high', 'hd', 'pro', 'best'] }[req.quality];
    const v = order.find((x) => quality.includes(x));
    if (v) input.quality = v;
  }

  mapImages(props, root, req, input, notes);

  const missing = (schema.required ?? []).filter((k) => input[k] === undefined && props[k]?.default === undefined && !(k === 'model'));
  for (const k of [...missing]) {
    // a required choice has to be filled with something
    const options = props[k] && enumOf(props[k], root);
    if (options?.length) {
      input[k] = options[0];
      missing.splice(missing.indexOf(k), 1);
    }
  }
  if (missing.length) {
    const wantsImage = missing.some((k) => ([...NAMES.start, ...NAMES.reference] as string[]).includes(k));
    throw new AIError('bad_request', wantsImage ? 'This model needs an input image. Add a start frame or a reference image.' : `This model needs input that is not supported here: ${missing.join(', ')}.`);
  }
  return { input, notes };
}

function mapSize(props: Props, root: unknown, req: MediaRequest, input: Record<string, unknown>, notes: string[]) {
  if (!req.width || !req.height) return;
  const { width: w, height: h } = req;
  let done = false;
  const aspect = find(props, NAMES.aspect);
  if (aspect) {
    const options = enumOf(props[aspect], root)?.filter((o) => parseSize(o));
    if (options?.length) {
      const pick = nearestRatio(w, h, options);
      input[aspect] = pick;
      const s = parseSize(pick)!;
      if (Math.abs(Math.log(s[0] / s[1]) - Math.log(w / h)) > 0.06) notes.push(`Closest format this model offers: ${pick}.`);
      done = true;
    } else if (typeOf(props[aspect]) === 'string') {
      const g = gcd(w, h);
      const r = [w / g, h / g];
      input[aspect] = r[0] > 40 || r[1] > 40 ? nearestRatio(w, h, ['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '21:9']) : `${r[0]}:${r[1]}`;
      done = true;
    }
  }
  const size = find(props, NAMES.size);
  if (!done && size) {
    const options = enumOf(props[size], root)?.filter((o) => parseSize(o));
    if (options?.length) {
      input[size] = nearestRatio(w, h, options);
      done = true;
    }
  }
  if (!done && props.width && props.height) {
    const opts = enumOf(props.width, root);
    input.width = opts ? nearest(opts, w, Number) : fitNumber({ multipleOf: 8, ...props.width }, w);
    const hopts = enumOf(props.height, root);
    input.height = hopts ? nearest(hopts, h, Number) : fitNumber({ multipleOf: 8, ...props.height }, h);
  }
  const res = find(props, NAMES.resolution);
  const labels = res ? enumOf(props[res], root) : null;
  if (res && labels) {
    const v = nearest(labels, Math.min(w, h), linesOf);
    if (v !== undefined) input[res] = v;
  }
}

function mapDuration(props: Props, root: unknown, req: MediaRequest, input: Record<string, unknown>, notes: string[]) {
  if (!req.duration || req.kind === 'image') return;
  const k = find(props, NAMES.duration);
  if (k) {
    const options = enumOf(props[k], root);
    const v = options ? nearest(options, req.duration, (o) => parseFloat(String(o))) : fitNumber(props[k], req.duration);
    if (v !== undefined) {
      input[k] = v;
      const got = parseFloat(String(v));
      if (Number.isFinite(got) && Math.abs(got - req.duration) > 0.01) notes.push(`Closest length this model offers: ${got} s.`);
    }
    return;
  }
  const f = find(props, NAMES.frames);
  if (f) {
    const fk = find(props, NAMES.fps);
    const fps = Number(fk ? (props[fk].default ?? 24) : 24) || 24;
    const options = enumOf(props[f], root);
    const want = Math.round(req.duration * fps);
    input[f] = options ? nearest(options, want, Number) : fitNumber(props[f], want);
  }
}

function mapImages(props: Props, root: unknown, req: MediaRequest, input: Record<string, unknown>, notes: string[]) {
  const images = req.images ?? [];
  if (!images.length) return;
  const by = (role: MediaImage['role']) => images.filter((i) => i.role === role);
  const place = (names: readonly string[], list: MediaImage[]): boolean => {
    if (!list.length) return true;
    const k = names.find((n) => props[n] && input[n] === undefined);
    if (!k) return false;
    const v = imageValue(props[k], root, list);
    if (!v) return false;
    input[k] = v.value;
    if (v.used < list.length) notes.push(`This model takes ${v.used} image${v.used > 1 ? 's' : ''}; the others were left out.`);
    return true;
  };
  const start = by('start');
  const end = by('end');
  const reference = by('reference');
  // one field that takes both frames as a list with positions (Runway)
  const both = props.promptImage && end.length ? imageValue(props.promptImage, root, [...start, ...end]) : null;
  if (both && both.used === start.length + end.length) input.promptImage = both.value;
  else {
    if (!place(NAMES.start, start)) notes.push('This model takes no start frame.');
    if (!place(NAMES.end, end)) notes.push('This model takes no end frame.');
  }
  if (!place(NAMES.reference, reference)) notes.push('This model takes no reference images.');
}

function gcd(a: number, b: number): number {
  let x = Math.round(a);
  let y = Math.round(b);
  while (y) [x, y] = [y, x % y];
  return x || 1;
}

/** Can this input schema take an image, and does it have to? */
export function imageInputOf(schemaIn: JSONSchema, root: unknown): 'none' | 'optional' | 'required' {
  const schema = deref(schemaIn, root);
  const names = [...NAMES.start, ...NAMES.reference] as string[];
  const has = names.filter((n) => schema.properties?.[n]);
  if (!has.length) return 'none';
  return has.some((n) => schema.required?.includes(n)) ? 'required' : 'optional';
}

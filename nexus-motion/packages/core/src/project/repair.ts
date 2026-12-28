/**
 * Checking and repair of project documents.
 *
 * A file can be damaged, edited by hand or made by someone who wants the application to
 * trip over it, so nothing in it is taken for granted: what does not fit gets its default
 * value, what makes no sense without its missing parts is left out, and the rest opens.
 * A document in good order comes out exactly as it went in.
 */
import { inferValueType } from '../animation/interpolate';
import { isSoundFacts } from '../animation/sound';
import { createComposition, createTransform, defaultRenderSettings } from '../model/factory';
import { isBlendMode } from '../model/blend';
import { nowIso, uid } from '../model/ids';
import type { AIProjectConfig, AnimProp, Asset, CarriedPlugin, Composition, Folder, Layer, Object3D, Project, PropValue, RenderJobSpec, Script, ScriptControl, ValueType } from '../model/types';
import type { PropertyDescriptor } from '../registry/descriptors';
import { effectParamDescriptors, getEffectDescriptor } from '../registry/effects';
import { getLayerType, layerPropDescriptors } from '../registry/layerTypes';
import { OBJECT3D_KINDS, OBJECT3D_LABELS, object3DDescriptors } from '../registry/objects3d';
import { normalizeGroups } from './hierarchy';
import { projectItems } from './items';

type Obj = Record<string, unknown>;
type Test = (v: unknown) => boolean;

/** Larger pictures cannot be drawn by any graphics card. */
const MAX_SIZE = 16384;
const MAX_SECONDS = 24 * 3600;

/* ---------------------------------------------------------------- kinds of values */

export const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === 'string';
const isName = (v: unknown): v is string => isText(v) && v.trim() !== '';
const isBool = (v: unknown): v is boolean => typeof v === 'boolean';
const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1e15;
const isNumbers = (v: unknown, count: number): v is number[] => Array.isArray(v) && v.length >= count && v.every(isNumber);
const between = (min: number, max: number): Test => (v) => isNumber(v) && v >= min && v <= max;
const oneOf = (...values: string[]): Test => (v) => isText(v) && values.includes(v);
const isId: Test = (v) => v === null || isText(v);

const isPath: Test = (v) =>
  isObj(v) && isBool(v.closed) && Array.isArray(v.vertices) && v.vertices.every((x) => isObj(x) && isNumbers(x.p, 2) && isNumbers(x.i, 2) && isNumbers(x.o, 2));

function fits(type: ValueType, v: unknown): v is PropValue {
  switch (type) {
    case 'number':
    case 'angle':
    case 'percent':
      return isNumber(v);
    case 'vec2':
      return isNumbers(v, 2);
    case 'vec3':
      return isNumbers(v, 3);
    case 'boolean':
      return isBool(v);
    case 'path':
      return isPath(v);
    default:
      return isText(v);
  }
}

const EASING_FIELDS = new Map<unknown, string[]>([
  ['linear', []],
  ['hold', []],
  ['named', []],
  ['sampled', []],
  ['bezier', ['x1', 'y1', 'x2', 'y2']],
  ['spring', ['stiffness', 'damping', 'mass']],
  ['steps', ['steps']],
  ['part', ['from', 'to']],
]);

const isEasing: Test = (v) =>
  isObj(v) && !!EASING_FIELDS.get(v.type)?.every((k) => isNumber(v[k])) && (v.type !== 'named' || isText(v.name)) && (v.type !== 'sampled' || isNumbers(v.values, 2)) && (v.type !== 'part' || isEasing(v.of));

/* ---------------------------------------------------------------- fields and lists */

/** A field that has to be there. */
function need(o: object, key: string, ok: Test, fallback: unknown): void {
  const at = o as Obj;
  if (!ok(at[key])) at[key] = typeof fallback === 'function' ? (fallback as () => unknown)() : fallback;
}

/** A field that may be missing, but not hold something else. */
function may(o: object, key: string, ok: Test): void {
  const at = o as Obj;
  if (at[key] !== undefined && !ok(at[key])) delete at[key];
}

/** The usable entries of a list, every one with an id of its own. */
function list<T extends { id: string }>(v: unknown, prefix: string, ok: (o: Obj) => boolean = () => true): T[] {
  const ids = new Set<unknown>();
  const out = (Array.isArray(v) ? v : []).filter((x): x is Obj => isObj(x) && ok(x));
  for (const o of out) {
    if (!isName(o.id) || ids.has(o.id)) o.id = uid(prefix);
    ids.add(o.id);
  }
  return out as unknown as T[];
}

/** Things inside each other: every chain of parents has to come to an end. */
function endChains(items: Array<{ id: string; parentId?: string | null }>): void {
  const byId = new Map(items.map((x) => [x.id, x]));
  for (const item of items) {
    may(item, 'parentId', isId);
    if (item.parentId && !byId.has(item.parentId)) item.parentId = null;
    const seen = new Set([item.id]);
    for (let p = byId.get(item.parentId ?? ''); p; p = byId.get(p.parentId ?? '')) {
      if (p.id === item.id) item.parentId = null;
      if (seen.has(p.id)) break;
      seen.add(p.id);
    }
  }
}

/* ---------------------------------------------------------------- properties */

function repairAnim(v: unknown, type: ValueType, fallback: PropValue): AnimProp {
  const prop = (isObj(v) ? v : {}) as unknown as AnimProp;
  if (prop.keyframes !== undefined) {
    const keys = list<NonNullable<AnimProp['keyframes']>[number]>(prop.keyframes, 'kf', (k) => isNumber(k.time) && fits(type, k.value));
    for (const k of keys) {
      may(k, 'easing', isEasing);
      may(k, 'inTangent', (t) => isNumbers(t, 2));
      may(k, 'outTangent', (t) => isNumbers(t, 2));
    }
    if (keys.some((k, i) => i > 0 && k.time < keys[i - 1].time)) keys.sort((a, b) => a.time - b.time);
    if (keys.length) prop.keyframes = keys;
    else delete prop.keyframes;
  }
  if (!fits(type, prop.value)) prop.value = JSON.parse(JSON.stringify(prop.keyframes?.[0].value ?? fallback));
  may(prop, 'expression', isText);
  may(prop, 'expressionEnabled', isBool);
  return prop;
}

/**
 * `always` are there in any case. Others depend on code: the parameters of a shader are read
 * from it, so `rest` is asked when the first are in order.
 */
function repairProps(v: unknown, always: PropertyDescriptor[], rest?: (props: Record<string, AnimProp>) => PropertyDescriptor[]): Record<string, AnimProp> {
  const props = (isObj(v) ? v : {}) as Record<string, AnimProp>;
  const known = new Set<string>();
  const repair = (d: PropertyDescriptor) => {
    props[d.key] = repairAnim(props[d.key], d.type, d.default);
    known.add(d.key);
  };
  always.forEach(repair);
  for (const d of rest?.(props) ?? []) if (!known.has(d.key)) repair(d);
  // values of a plugin that is not here, or of a parameter that was renamed
  for (const [key, p] of Object.entries(props)) {
    if (known.has(key)) continue;
    const type = isObj(p) ? inferValueType(p.value) : null;
    if (type && fits(type, p.value)) props[key] = repairAnim(p, type, p.value);
    else delete props[key];
  }
  return props;
}

/* ---------------------------------------------------------------- layers */

function repairObjects(v: unknown): Object3D[] {
  const objects = list<Object3D>(v, 'obj', (o) => oneOf(...OBJECT3D_KINDS)(o.kind));
  for (const o of objects) {
    need(o, 'name', isText, OBJECT3D_LABELS[o.kind]);
    need(o, 'visible', isBool, true);
    // this is where the file of a model used to be
    const { assetId } = o as { assetId?: unknown };
    delete (o as { assetId?: unknown }).assetId;
    o.props = repairProps(o.props, object3DDescriptors(o.kind));
    if (o.kind === 'model' && isText(assetId) && !o.props.asset.value) o.props.asset.value = assetId;
  }
  endChains(objects);
  return objects;
}

function repairLayer(layer: Layer, comp: Composition): void {
  const type = getLayerType(layer.type)!;
  need(layer, 'name', isText, type.label);
  need(layer, 'visible', isBool, true);
  need(layer, 'solo', isBool, false);
  need(layer, 'locked', isBool, false);
  for (const k of ['shy', 'muted', 'motionBlur', 'orient', 'separatePosition', 'collapsed']) may(layer, k, isBool);
  for (const k of ['label', 'notes']) may(layer, k, isText);
  need(layer, 'inPoint', isNumber, 0);
  need(layer, 'outPoint', isNumber, comp.duration);
  need(layer, 'startTime', isNumber, 0);
  need(layer, 'stretch', (v) => isNumber(v) && Math.abs(v) > 1e-6, 1);
  need(layer, 'blendMode', isBlendMode, 'normal');
  for (const k of ['parentId', 'groupId']) may(layer, k, isId);
  may(layer, 'matte', (m) => m === null || (isObj(m) && isText(m.layerId) && oneOf('alpha', 'alphaInverted', 'luma', 'lumaInverted')(m.mode)));
  may(layer, 'source', (s) => s === null || isObj(s));
  if (layer.source) for (const k of ['assetId', 'compositionId']) may(layer.source, k, isId);
  may(layer, 'script', (s) => s === null || (isObj(s) && isText(s.scriptId) && isText(s.key)));
  if (layer.script) need(layer.script, 'overrides', (o) => Array.isArray(o) && o.every(isText), () => []);
  if (layer.script) may(layer.script, 'away', isBool);

  const place = Object.entries(createTransform(layer.type, comp)).map(([key, p]) => ({ key, label: key, type: inferValueType(p.value), default: p.value }));
  layer.transform = repairProps(layer.transform, place, ({ position, positionX, positionY }) => {
    if (!layer.separatePosition && !positionX && !positionY) return [];
    return ['positionX', 'positionY'].map((key, i) => ({ key, label: key, type: 'number', default: (position.value as number[])[i] }));
  });
  layer.props = repairProps(layer.props, type.props, (props) => layerPropDescriptors({ ...layer, props }).filter((d) => d.key in props));

  layer.effects = list(layer.effects, 'fx', (e) => isName(e.type));
  for (const e of layer.effects) {
    need(e, 'enabled', isBool, true);
    may(e, 'name', isText);
    e.params = repairProps(e.params, getEffectDescriptor(e.type)?.params ?? [], (params) => effectParamDescriptors({ ...e, params }).filter((d) => d.key in params));
  }
  // without its path a mask would hide the whole layer
  layer.masks = list(layer.masks, 'mask', (m) => isObj(m.path) && isPath(m.path.value));
  for (const [i, m] of layer.masks.entries()) {
    need(m, 'name', isText, `Mask ${i + 1}`);
    need(m, 'mode', oneOf('add', 'subtract', 'intersect', 'none'), 'add');
    need(m, 'inverted', isBool, false);
    m.path = repairAnim(m.path, 'path', m.path.value) as typeof m.path;
    m.feather = repairAnim(m.feather, 'number', 0) as typeof m.feather;
    m.opacity = repairAnim(m.opacity, 'number', 1) as typeof m.opacity;
  }
  if (isObj(layer.timeRemap)) {
    layer.timeRemap = repairAnim(layer.timeRemap, 'number', 0) as NonNullable<Layer['timeRemap']>;
    need(layer.timeRemap, 'enabled', isBool, false);
  } else may(layer, 'timeRemap', (v) => v === null);
  if (layer.type === 'scene3d' || layer.objects !== undefined) layer.objects = repairObjects(layer.objects);
}

/* ---------------------------------------------------------------- compositions */

function repairComposition(c: Composition): void {
  const base = createComposition();
  need(c, 'name', isText, 'Composition');
  need(c, 'width', between(1, MAX_SIZE), base.width);
  need(c, 'height', between(1, MAX_SIZE), base.height);
  need(c, 'fps', between(1, 240), base.fps);
  need(c, 'duration', between(1e-3, MAX_SECONDS), base.duration);
  need(c, 'background', isText, base.background);
  may(c, 'transparent', isBool);
  may(c, 'folder', isId);
  may(c, 'notes', isText);
  c.markers = list(c.markers, 'mk', (m) => isNumber(m.time));
  for (const m of c.markers) {
    need(m, 'label', isText, '');
    may(m, 'duration', isNumber);
    may(m, 'color', isText);
  }
  need(c, 'workArea', (w) => isNumbers(w, 2) && w[0] >= 0 && w[1] >= w[0], () => [0, c.duration]);
  c.motionBlur = isObj(c.motionBlur) ? c.motionBlur : { ...base.motionBlur };
  need(c.motionBlur, 'enabled', isBool, base.motionBlur.enabled);
  need(c.motionBlur, 'shutterAngle', between(0, 3600), base.motionBlur.shutterAngle);
  need(c.motionBlur, 'shutterPhase', between(-3600, 3600), base.motionBlur.shutterPhase);
  need(c.motionBlur, 'samples', between(1, 256), base.motionBlur.samples);
  c.layers = list(c.layers, 'ly', (l) => isText(l.type) && !!getLayerType(l.type));
  for (const l of c.layers) repairLayer(l, c);
  normalizeGroups(c);
}

/* ---------------------------------------------------------------- the rest of a project */

function repairControls(v: unknown): ScriptControl[] {
  const types = ['number', 'angle', 'percent', 'vec2', 'vec3', 'color', 'boolean', 'string', 'text', 'enum', 'font', 'asset'];
  return (Array.isArray(v) ? v : []).filter((c): c is ScriptControl => {
    if (!isObj(c) || !isName(c.key) || !oneOf(...types)(c.type) || !fits(c.type as ValueType, c.default)) return false;
    if (c.type === 'enum' && !(Array.isArray(c.options) && c.options.every((o) => isObj(o) && isText(o.value) && isText(o.label)))) return false;
    need(c, 'label', isText, c.key);
    may(c, 'value', (x) => fits(c.type as ValueType, x));
    for (const k of ['min', 'max', 'step', 'softMin', 'softMax']) may(c, k, isNumber);
    for (const k of ['unit', 'group', 'description', 'display']) may(c, k, isText);
    return true;
  });
}

function repairScripts(v: unknown): Script[] {
  const scripts = list<Script>(v, 'scr', (s) => isText(s.code));
  for (const s of scripts) {
    need(s, 'name', isText, 'Script');
    need(s, 'language', oneOf('javascript', 'typescript'), 'javascript');
    need(s, 'kind', oneOf('scene', 'module', 'macro', 'plugin'), 'module');
    may(s, 'compositionId', isId);
    may(s, 'folder', isId);
    need(s, 'live', isBool, true);
    need(s, 'createdAt', isText, nowIso);
    need(s, 'modifiedAt', isText, nowIso);
    may(s, 'origin', isText);
    may(s, 'released', (r) => isObj(r) && Object.values(r).every(isId));
    if (s.controls !== undefined) s.controls = repairControls(s.controls);
  }
  return scripts;
}

function repairAssets(v: unknown): Asset[] {
  const assets = list<Asset>(v, 'asset', (a) => isName(a.uri));
  for (const a of assets) {
    need(a, 'name', isText, 'File');
    need(a, 'kind', oneOf('image', 'video', 'audio', 'model', 'font', 'other'), 'other');
    for (const k of ['bytes', 'width', 'height', 'duration', 'fps']) may(a, k, isNumber);
    for (const k of ['mime', 'origin']) may(a, k, isText);
    for (const k of ['hasAudio', 'transparent']) may(a, k, isBool);
    may(a, 'folder', isId);
    may(a, 'tags', (t) => Array.isArray(t) && t.every(isText));
    may(a, 'ai', (x) => x === null || (isObj(x) && isText(x.provider) && isText(x.model) && isText(x.prompt)));
    // a preview is part of the project; it must not lead to another computer
    may(a, 'thumbnail', (t) => isText(t) && t.startsWith('data:image/'));
    may(a, 'sound', isSoundFacts);
    need(a, 'createdAt', isText, nowIso);
  }
  return assets;
}

function repairQueue(v: unknown, comps: Composition[]): RenderJobSpec[] {
  const jobs = list<RenderJobSpec>(v, 'job', (j) => isObj(j.settings) && comps.some((c) => c.id === j.compositionId));
  for (const j of jobs) {
    const defaults = defaultRenderSettings(comps.find((c) => c.id === j.compositionId)!);
    need(j, 'name', isText, 'Render');
    need(j, 'output', isText, '');
    need(j, 'enabled', isBool, true);
    need(j.settings, 'format', oneOf('mp4', 'webm', 'mov', 'gif', 'png-sequence', 'jpeg-sequence', 'wav'), defaults.format);
    need(j.settings, 'quality', oneOf('draft', 'standard', 'high', 'lossless'), defaults.quality);
    for (const k of ['width', 'height'] as const) need(j.settings, k, between(1, MAX_SIZE), defaults[k]);
    need(j.settings, 'fps', between(1, 240), defaults.fps);
    for (const k of ['start', 'end'] as const) need(j.settings, k, between(0, MAX_SECONDS), defaults[k]);
    for (const k of ['transparent', 'includeAudio', 'motionBlur'] as const) need(j.settings, k, isBool, defaults[k]);
    for (const k of ['bitrate', 'jpegQuality']) may(j.settings, k, isNumber);
    may(j.settings, 'codec', isText);
    may(j.settings, 'encoder', oneOf('webcodecs', 'ffmpeg'));
    may(j.settings, 'gifLoop', isBool);
  }
  return jobs;
}

function repairAI(v: unknown): AIProjectConfig {
  const ai = isObj(v) ? v : {};
  const routing = Object.entries(isObj(ai.routing) ? ai.routing : {}).filter(([, r]) => isObj(r) && isText(r.provider) && isText(r.model));
  const history = (Array.isArray(ai.history) ? ai.history : []).filter((h) => isObj(h) && ['id', 'task', 'prompt', 'createdAt', 'provider', 'model'].every((k) => isText(h[k])));
  for (const h of history as Obj[]) for (const k of ['summary', 'code', 'scriptId', 'assetId']) may(h, k, isText);
  return { ...(isText(ai.styleGuide) ? { styleGuide: ai.styleGuide } : {}), routing: Object.fromEntries(routing), history } as AIProjectConfig;
}

function repairPlugins(v: unknown): Record<string, CarriedPlugin> {
  const out: Record<string, CarriedPlugin> = {};
  if (!isObj(v)) return out;
  for (const [id, p] of Object.entries(v)) {
    if (!isObj(p) || !isText(p.code)) continue;
    out[id] = { name: isText(p.name) ? p.name : id, version: isText(p.version) ? p.version : '', language: p.language === 'typescript' ? 'typescript' : 'javascript', code: p.code };
  }
  return out;
}

/** Check every part of a document (see above). It is changed in place. */
export function repairProject(p: Project): Project {
  need(p, 'id', isName, () => uid('prj'));
  need(p, 'name', isName, 'Untitled Project');
  need(p, 'createdAt', isText, nowIso);
  need(p, 'modifiedAt', isText, nowIso);
  p.settings = isObj(p.settings) ? p.settings : ({} as Project['settings']);
  need(p.settings, 'defaultWidth', between(1, MAX_SIZE), 1920);
  need(p.settings, 'defaultHeight', between(1, MAX_SIZE), 1080);
  need(p.settings, 'defaultFps', between(1, 240), 30);
  need(p.settings, 'defaultDuration', between(1e-3, MAX_SECONDS), 10);
  need(p.settings, 'autosaveMinutes', between(0, 1440), 2);
  p.assets = repairAssets(p.assets);
  p.scripts = repairScripts(p.scripts);
  p.plugins = repairPlugins(p.plugins);
  p.folders = list<Folder>(p.folders, 'folder');
  for (const f of p.folders) need(f, 'name', isText, 'Folder');
  endChains(p.folders);
  p.ai = repairAI(p.ai);
  p.compositions = list(p.compositions, 'comp');
  if (!p.compositions.length) p.compositions.push(createComposition({ name: 'Main' }));
  for (const c of p.compositions) repairComposition(c);
  const folders = new Set(p.folders.map((f) => f.id));
  for (const item of projectItems(p)) if (item.folder && !folders.has(item.folder)) item.folder = null;
  p.renderQueue = repairQueue(p.renderQueue, p.compositions);
  if (!p.compositions.some((c) => c.id === p.activeCompositionId)) p.activeCompositionId = p.compositions[0].id;
  return p;
}

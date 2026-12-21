/**
 * Runway: video, images and sound effects. The account's model catalog says which models
 * exist, which endpoints take them and what input they want; the entries below are used
 * when the catalog cannot be loaded.
 */
import { AIError, toAIError } from '../errors';
import { DEFAULT_MIME, mimeFromUrl, sendJSON } from '../http';
import { imageInputOf, mapMediaInput, type JSONSchema } from '../schema';
import type { AIProvider, MediaJob, MediaKind, MediaRequest, ModelInfo, ProviderContext } from '../types';

const ID = 'runway';
const BASE = 'https://api.dev.runwayml.com';
const HEADERS = { 'x-runway-version': '2024-11-06' };

/** Endpoints this adapter can drive (prompt in, media out). */
const PATHS: Record<string, MediaKind> = {
  '/v1/text_to_video': 'video',
  '/v1/image_to_video': 'video',
  '/v1/text_to_image': 'image',
  '/v1/sound_effect': 'audio',
};

interface Price {
  credits: number;
  unit: string;
}
interface Entry {
  path: string;
  requestName: string;
  state?: 'available' | 'gated';
  inputSchema?: JSONSchema;
  price?: Price | null;
  reason?: string;
}
interface CatalogModel {
  id: string;
  name: string;
  medium: string;
  entries: Entry[];
}

const RATIO_VIDEO = ['1280:720', '720:1280', '1104:832', '960:960', '832:1104', '1584:672'];
const promptText = { type: 'string', maxLength: 1000 };
const seed = { type: 'integer', minimum: 0, maximum: 4294967295 };
const promptImage: JSONSchema = {
  anyOf: [{ type: 'string' }, { type: 'array', maxItems: 2, items: { type: 'object', properties: { uri: { type: 'string' }, position: { type: 'string', enum: ['first', 'last'] } } } }],
};
const video = (extra: JSONSchema['properties'], required: string[], ratios: string[], duration: JSONSchema): JSONSchema => ({
  type: 'object',
  properties: { promptText, ratio: { type: 'string', enum: ratios }, duration, seed, ...extra },
  required: ['ratio', 'duration', ...required],
});

const BUILTIN: CatalogModel[] = [
  {
    id: 'gen4.5', name: 'Gen-4.5', medium: 'video',
    entries: [
      { path: '/v1/text_to_video', requestName: 'gen4.5', inputSchema: video({}, ['promptText'], RATIO_VIDEO, { type: 'integer', minimum: 2, maximum: 10 }) },
      { path: '/v1/image_to_video', requestName: 'gen4.5', inputSchema: video({ promptImage }, ['promptText', 'promptImage'], RATIO_VIDEO, { type: 'integer', minimum: 2, maximum: 10 }) },
    ],
  },
  { id: 'gen4_turbo', name: 'Gen-4 Turbo', medium: 'video', entries: [{ path: '/v1/image_to_video', requestName: 'gen4_turbo', inputSchema: video({ promptImage }, ['promptImage'], RATIO_VIDEO, { type: 'integer', minimum: 2, maximum: 10 }) }] },
  {
    id: 'veo3.1', name: 'Veo 3.1', medium: 'video',
    entries: ['/v1/text_to_video', '/v1/image_to_video'].map((path) => ({
      path,
      requestName: 'veo3.1',
      inputSchema: video(path.includes('image') ? { promptImage } : {}, path.includes('image') ? ['promptImage'] : ['promptText'], ['1280:720', '720:1280', '1920:1080', '1080:1920'], { type: 'integer', enum: [4, 6, 8] }),
    })),
  },
  {
    id: 'gen4_image', name: 'Gen-4 Image', medium: 'image',
    entries: [
      {
        path: '/v1/text_to_image',
        requestName: 'gen4_image',
        inputSchema: {
          type: 'object',
          properties: {
            promptText,
            ratio: { type: 'string', enum: ['1024:1024', '1080:1080', '1168:880', '1360:768', '1440:1080', '1080:1440', '1808:768', '1920:1080', '1080:1920', '2112:912', '1280:720', '720:1280', '720:720', '960:720', '720:960', '1680:720'] },
            referenceImages: { type: 'array', maxItems: 3, items: { type: 'object', properties: { uri: { type: 'string' } } } },
            seed,
          },
          required: ['promptText', 'ratio'],
        },
      },
    ],
  },
  {
    id: 'eleven_text_to_sound_v2', name: 'Eleven Text to Sound v2', medium: 'audio',
    entries: [{ path: '/v1/sound_effect', requestName: 'eleven_text_to_sound_v2', inputSchema: { type: 'object', properties: { promptText: { type: 'string', maxLength: 3000 }, duration: { type: 'number', minimum: 0.5, maximum: 30 }, loop: { type: 'boolean' } }, required: ['promptText'] } }],
  },
];

function toInfo(m: CatalogModel): ModelInfo | null {
  const entries = m.entries.filter((e) => PATHS[e.path] && e.state !== 'gated');
  if (!entries.length) return null;
  const kinds = [...new Set(entries.map((e) => PATHS[e.path]))];
  const withImage = entries.some((e) => e.path.includes('image_to') || (e.inputSchema && imageInputOf(e.inputSchema, e.inputSchema) !== 'none'));
  const onlyImage = kinds[0] === 'video' && entries.every((e) => e.path === '/v1/image_to_video');
  const price = entries.find((e) => e.price)?.price;
  return {
    id: m.id,
    label: m.name,
    tasks: kinds,
    imageInput: onlyImage ? 'required' : withImage ? 'optional' : 'none',
    hint: price ? `${price.credits} ${price.unit.replace(/^credits_per_/, 'credits per ').replace(/_/g, ' ')}` : onlyImage ? 'Needs a start frame' : undefined,
  };
}

let catalog: CatalogModel[] | null = null;

async function loadCatalog(ctx: ProviderContext, signal?: AbortSignal): Promise<CatalogModel[]> {
  if (catalog) return catalog;
  const r = await sendJSON<{ models?: CatalogModel[] }>(ID, ctx.fetch, `${BASE}/v1/model_catalog?includeSchema=true&includePrice=true`, { headers: HEADERS, signal });
  catalog = r.models?.length ? r.models : BUILTIN;
  return catalog;
}

async function entryFor(req: MediaRequest, ctx: ProviderContext): Promise<Entry> {
  let models = BUILTIN;
  try {
    models = await loadCatalog(ctx, req.signal);
  } catch (err) {
    const e = toAIError(ID, err);
    if (e.kind === 'aborted' || e.kind === 'auth' || e.kind === 'no_key') throw e;
  }
  const match = (list: CatalogModel[]) => list.flatMap((m) => m.entries.filter((e) => (m.id === req.model || e.requestName === req.model) && PATHS[e.path] === req.kind));
  const entries = match(models).length ? match(models) : match(BUILTIN);
  if (!entries.length) throw new AIError('not_found', `Runway has no ${req.kind} model “${req.model}” for this account.`, { provider: ID });
  const hasFrame = req.images?.some((i) => i.role !== 'reference') ?? false;
  const preferred = entries.find((e) => (hasFrame ? e.path === '/v1/image_to_video' : e.path !== '/v1/image_to_video')) ?? entries[0];
  if (preferred.state === 'gated') throw new AIError('permission', preferred.reason ?? 'This model is not enabled for your Runway workspace.', { provider: ID });
  return preferred;
}

interface Task {
  id: string;
  status: string;
  progress?: number;
  output?: string[];
  failure?: string;
  failureCode?: string;
}

function toJob(model: string, kind: MediaKind, t: Task, prev?: Pick<MediaJob, 'cost' | 'notes'>): MediaJob {
  const base: MediaJob = { provider: ID, kind, model, id: t.id, status: 'running', outputs: [], progress: t.progress, cost: prev?.cost, notes: prev?.notes };
  switch (t.status) {
    case 'PENDING':
    case 'THROTTLED':
      return { ...base, status: 'queued' };
    case 'SUCCEEDED':
      return { ...base, status: 'succeeded', progress: 1, outputs: (t.output ?? []).map((url) => ({ url, mime: mimeFromUrl(url, DEFAULT_MIME[kind]) })) };
    case 'FAILED':
      return { ...base, status: 'failed', error: t.failure ?? t.failureCode ?? 'The task failed.' };
    case 'CANCELLED':
      return { ...base, status: 'cancelled' };
    default:
      return base;
  }
}

export const runwayProvider: AIProvider = {
  id: ID,
  label: 'Runway',
  description: 'Video, images and sound effects.',
  tasks: ['video', 'image', 'audio'],
  browser: false,
  models: BUILTIN.map(toInfo).filter((m): m is ModelInfo => !!m),
  pollSeconds: 5,
  async listModels(ctx, signal) {
    catalog = null;
    return (await loadCatalog(ctx, signal)).map(toInfo).filter((m): m is ModelInfo => !!m);
  },
  async submit(req, ctx) {
    try {
      const entry = await entryFor(req, ctx);
      const { input, notes } = mapMediaInput(entry.inputSchema ?? {}, entry.inputSchema, req);
      const r = await sendJSON<{ id: string; estimatedCost?: { credits?: number } }>(ID, ctx.fetch, `${BASE}${entry.path}`, { json: { ...input, model: entry.requestName }, headers: HEADERS, signal: req.signal });
      return { provider: ID, kind: req.kind, model: req.model, id: r.id, status: 'queued', outputs: [], notes, cost: r.estimatedCost?.credits ? `${r.estimatedCost.credits} credits` : undefined };
    } catch (err) {
      throw toAIError(ID, err);
    }
  },
  async poll(job, ctx, signal) {
    return toJob(job.model, job.kind, await sendJSON<Task>(ID, ctx.fetch, `${BASE}/v1/tasks/${encodeURIComponent(job.id)}`, { headers: HEADERS, signal }), job);
  },
  async cancel(job, ctx) {
    await sendJSON(ID, ctx.fetch, `${BASE}/v1/tasks/${encodeURIComponent(job.id)}`, { method: 'DELETE', headers: HEADERS, retries: 0 });
  },
};

/** Forget the cached catalog (key changed). */
export function resetRunwayCatalog(): void {
  catalog = null;
}

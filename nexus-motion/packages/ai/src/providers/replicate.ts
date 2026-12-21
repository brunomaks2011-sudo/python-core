/** Replicate: thousands of image, video and audio models behind one API. */
import { AIError, errorMessage, toAIError } from '../errors';
import { DEFAULT_MIME, mimeFromUrl, sendJSON } from '../http';
import { imageInputOf, mapMediaInput, type JSONSchema } from '../schema';
import type { AIProvider, MediaJob, MediaKind, MediaOutput, MediaRequest, ModelInfo, ProviderContext } from '../types';

const ID = 'replicate';
const BASE = 'https://api.replicate.com/v1';

const MODELS: ModelInfo[] = [
  { id: 'black-forest-labs/flux-1.1-pro', label: 'FLUX 1.1 Pro', tasks: ['image'], imageInput: 'optional', hint: 'High quality images' },
  { id: 'black-forest-labs/flux-schnell', label: 'FLUX Schnell', tasks: ['image'], imageInput: 'none', hint: 'Fast, low cost' },
  { id: 'google/veo-3-fast', label: 'Veo 3 Fast', tasks: ['video'], imageInput: 'optional' },
  { id: 'kwaivgi/kling-v2.1', label: 'Kling 2.1', tasks: ['video'], imageInput: 'required', hint: 'Image to video' },
  { id: 'meta/musicgen', label: 'MusicGen', tasks: ['audio'], hint: 'Short music loops' },
];

/** Curated collections that feed the model picker. */
const COLLECTIONS: Array<[slug: string, kind: MediaKind]> = [
  ['text-to-image', 'image'],
  ['text-to-video', 'video'],
  ['image-to-video', 'video'],
  ['ai-music-generation', 'audio'],
];

interface Model {
  owner: string;
  name: string;
  description?: string;
  is_official?: boolean;
  run_count?: number;
  latest_version?: { id: string; openapi_schema?: { components?: { schemas?: Record<string, JSONSchema> } } } | null;
}
interface Prediction {
  id: string;
  status: string;
  output?: unknown;
  error?: unknown;
  logs?: string | null;
}

const cache = new Map<string, Promise<Model>>();

function loadModel(id: string, ctx: ProviderContext, signal?: AbortSignal): Promise<Model> {
  let p = cache.get(id);
  if (!p) {
    p = sendJSON<Model>(ID, ctx.fetch, `${BASE}/models/${id}`, { signal });
    cache.set(id, p);
    p.catch(() => cache.delete(id));
  }
  return p;
}

const inputSchema = (m: Model): JSONSchema | undefined => m.latest_version?.openapi_schema?.components?.schemas?.Input;

function collectUrls(output: unknown, kind: MediaKind): MediaOutput[] {
  const urls: string[] = [];
  const walk = (v: unknown) => {
    if (typeof v === 'string') {
      if (/^https:\/\//.test(v)) urls.push(v);
    } else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk(output);
  return urls.map((url) => ({ url, mime: mimeFromUrl(url, DEFAULT_MIME[kind]) }));
}

/** Models print progress bars to their logs, e.g. " 43%|████". */
function progressOf(logs: string | null | undefined): number | undefined {
  const m = logs ? [...logs.matchAll(/(\d{1,3})%\|/g)].pop() : undefined;
  return m ? Math.min(1, Number(m[1]) / 100) : undefined;
}

function toJob(model: string, kind: MediaKind, p: Prediction, notes?: string[]): MediaJob {
  const base: MediaJob = { provider: ID, kind, model, id: p.id, status: 'running', outputs: [], notes, progress: progressOf(p.logs) };
  switch (p.status) {
    case 'starting':
      return { ...base, status: 'queued' };
    case 'succeeded': {
      const outputs = collectUrls(p.output, kind);
      return outputs.length ? { ...base, status: 'succeeded', progress: 1, outputs } : { ...base, status: 'failed', error: 'The model finished without a file.' };
    }
    case 'failed':
      return { ...base, status: 'failed', error: errorMessage(p.error) ?? 'The model failed.' };
    case 'canceled':
    case 'aborted':
      return { ...base, status: 'cancelled' };
    default:
      return base;
  }
}

export function parseModelId(id: string): { path: string; version: string | null } {
  const m = /^([\w.-]+)\/([\w.-]+)(?::([0-9a-f]{40,64}))?$/i.exec(id.trim());
  if (!m) throw new AIError('bad_request', 'Replicate models are written as owner/name, for example black-forest-labs/flux-schnell.', { provider: ID });
  return { path: `${m[1]}/${m[2]}`, version: m[3] ?? null };
}

async function submit(req: MediaRequest, ctx: ProviderContext): Promise<MediaJob> {
  try {
    const { path, version } = parseModelId(req.model);
    const model = await loadModel(path, ctx, req.signal);
    const root = model.latest_version?.openapi_schema;
    const schema = inputSchema(model);
    const { input, notes } = schema ? mapMediaInput(schema, root, req) : { input: { prompt: req.prompt } as Record<string, unknown>, notes: [] };
    const p =
      model.is_official && !version
        ? await sendJSON<Prediction>(ID, ctx.fetch, `${BASE}/models/${path}/predictions`, { json: { input }, signal: req.signal })
        : await sendJSON<Prediction>(ID, ctx.fetch, `${BASE}/predictions`, { json: { version: version ?? model.latest_version?.id, input }, signal: req.signal });
    return toJob(req.model, req.kind, p, notes);
  } catch (err) {
    throw toAIError(ID, err);
  }
}

export const replicateProvider: AIProvider = {
  id: ID,
  label: 'Replicate',
  description: 'Image, video and music models from many labs. Any model id works.',
  tasks: ['image', 'video', 'audio'],
  browser: false,
  models: MODELS,
  pollSeconds: 2,
  async listModels(ctx, signal) {
    const lists = await Promise.allSettled(COLLECTIONS.map(([slug]) => sendJSON<{ models?: Model[] }>(ID, ctx.fetch, `${BASE}/collections/${slug}`, { signal })));
    const out = new Map<string, ModelInfo>();
    lists.forEach((r, i) => {
      if (r.status !== 'fulfilled') return;
      const kind = COLLECTIONS[i][1];
      for (const m of r.value.models ?? []) {
        const id = `${m.owner}/${m.name}`;
        const schema = inputSchema(m);
        const key = `${kind}:${id}`;
        if (!out.has(key)) out.set(key, { id, label: id, tasks: [kind], hint: m.description?.slice(0, 90), imageInput: schema ? imageInputOf(schema, m.latest_version?.openapi_schema) : 'optional' });
      }
    });
    const failed = lists.find((r) => r.status === 'rejected');
    if (!out.size && failed?.status === 'rejected') throw failed.reason;
    return [...out.values()];
  },
  submit,
  async poll(job, ctx, signal) {
    return toJob(job.model, job.kind, await sendJSON<Prediction>(ID, ctx.fetch, `${BASE}/predictions/${encodeURIComponent(job.id)}`, { signal }), job.notes);
  },
  async cancel(job, ctx) {
    await sendJSON(ID, ctx.fetch, `${BASE}/predictions/${encodeURIComponent(job.id)}/cancel`, { method: 'POST', retries: 0 });
  },
};

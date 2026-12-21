/** Google Gemini through the Interactions API: text and code, images and video. */
import type { AITask } from '@nexus/core';
import { AIError, errorMessage, toAIError } from '../errors';
import { base64ToBlob, parseJSON, send, sendJSON, textOf, withJSON } from '../http';
import { nearestRatio } from '../schema';
import { readSSE } from '../sse';
import { CODE_TASKS, type AIProvider, type ChatMessage, type ChatRequest, type ChatResult, type Effort, type MediaImage, type MediaJob, type MediaOutput, type MediaRequest, type ModelInfo, type ProviderContext } from '../types';

const ID = 'gemini';
const ORIGIN = 'https://generativelanguage.googleapis.com';
const BASE = `${ORIGIN}/v1beta`;
const EFFORTS: Effort[] = ['low', 'medium', 'high', 'xhigh'];
const code: AITask[] = CODE_TASKS;

const MODELS: ModelInfo[] = [
  { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', tasks: code, vision: true, efforts: EFFORTS, hint: 'Default for code' },
  { id: 'gemini-pro-latest', label: 'Gemini Pro (latest)', tasks: code, vision: true, efforts: EFFORTS },
  { id: 'gemini-flash-latest', label: 'Gemini Flash (latest)', tasks: code, vision: true, efforts: EFFORTS, hint: 'Fast' },
  { id: 'gemini-nano-banana-3', label: 'Nano Banana 3', tasks: ['image'], imageInput: 'optional', hint: 'Images and edits' },
  { id: 'gemini-nano-banana-2.1', label: 'Nano Banana 2.1', tasks: ['image'], imageInput: 'optional' },
  { id: 'gemini-omni-1.2-flash', label: 'Gemini Omni 1.2 Flash', tasks: ['video'], imageInput: 'optional', hint: 'Video, 16:9 or 9:16' },
];

interface Content {
  type: string;
  text?: string;
  data?: string;
  uri?: string;
  mime_type?: string;
}
interface Step {
  type: string;
  content?: Content[];
  signature?: string;
  summary?: Content[];
  error?: { message?: string };
}
interface Interaction {
  id?: string;
  model?: string;
  status?: string;
  steps?: Step[];
  errors?: unknown[];
  usage?: { total_input_tokens?: number; total_output_tokens?: number; total_thought_tokens?: number; total_cached_tokens?: number };
}
interface Delta {
  type: string;
  text?: string;
  content?: Content;
  signature?: string;
  data?: string;
  uri?: string;
  mime_type?: string;
}
interface Event {
  event_type?: string;
  index?: number;
  step?: Step;
  delta?: Delta;
  interaction?: Interaction;
  error?: unknown;
}

function toSteps(m: ChatMessage): Step[] {
  if (m.role === 'assistant') {
    if (m.native?.provider === ID) return m.native.payload as Step[];
    return [{ type: 'model_output', content: [{ type: 'text', text: textOf(m.content) }] }];
  }
  return [{ type: 'user_input', content: m.content.map((p) => (p.type === 'text' ? { type: 'text', text: p.text } : { type: 'image', data: p.data, mime_type: p.mime })) }];
}

/** Rebuild a step from its stream so it can be sent back on the next turn. */
function applyDelta(step: Step, d: Delta) {
  if (d.type === 'text') {
    const parts = (step.content ??= []);
    const last = parts[parts.length - 1];
    if (last?.type === 'text') last.text = (last.text ?? '') + (d.text ?? '');
    else parts.push({ type: 'text', text: d.text ?? '' });
  } else if (d.type === 'thought_signature') step.signature = (step.signature ?? '') + (d.signature ?? '');
  else if (d.type === 'thought_summary' && d.content) (step.summary ??= []).push(d.content);
}

async function chat(req: ChatRequest, ctx: ProviderContext): Promise<ChatResult> {
  try {
    const effort = req.effort === 'max' ? 'xhigh' : req.effort;
    const res = await send(
      ID,
      ctx.fetch,
      `${BASE}/interactions`,
      withJSON({
        json: {
          model: req.model,
          system_instruction: req.system,
          input: req.messages.flatMap(toSteps),
          generation_config: { max_output_tokens: req.maxTokens ?? 64_000, thinking_summaries: 'auto', ...(effort ? { thinking_level: effort } : {}) },
          store: false,
          stream: true,
        },
        headers: { accept: 'text/event-stream' },
        signal: req.signal,
      }),
    );
    const steps: Step[] = [];
    let text = '';
    let final: Interaction | null = null;
    for await (const ev of readSSE(res, req.signal)) {
      const e = parseJSON<Event>(ev.data);
      if (!e) continue;
      if (e.event_type === 'error') throw new AIError('server', errorMessage(e.error) ?? 'The stream was interrupted.', { provider: ID });
      if (e.event_type === 'step.start' && e.step && e.index !== undefined) steps[e.index] = structuredClone(e.step);
      else if (e.event_type === 'step.delta' && e.delta && e.index !== undefined) {
        applyDelta((steps[e.index] ??= { type: 'model_output' }), e.delta);
        if (e.delta.type === 'text' && e.delta.text) {
          text += e.delta.text;
          req.onEvent?.({ type: 'text', delta: e.delta.text, text });
        } else if (e.delta.type === 'thought_summary') {
          const line = summaryLine(e.delta.content?.text ?? '');
          if (line) req.onEvent?.({ type: 'thinking', text: line });
        }
      } else if (e.event_type === 'interaction.completed') final = e.interaction ?? {};
      else req.onEvent?.({ type: 'activity' });
    }
    if (!final) throw new AIError('network', 'The connection closed before the response was complete.', { provider: ID });
    if (final.status === 'failed') throw new AIError('server', errorMessage(final.errors) ?? 'The model could not finish the response.', { provider: ID });
    const native = final.steps?.length ? final.steps.filter((s) => s.type !== 'user_input') : steps.filter(Boolean);
    if (!text) text = outputs(native).map((c) => (c.type === 'text' ? (c.text ?? '') : '')).join('');
    if (!text && final.status !== 'incomplete') throw new AIError('refusal', 'Gemini returned no answer. Its safety filter may have stopped the request; rephrase it and try again.', { provider: ID });
    return {
      text,
      model: final.model ?? req.model,
      stop: final.status === 'incomplete' || final.status === 'budget_exceeded' ? 'max_tokens' : 'end',
      usage: { input: final.usage?.total_input_tokens ?? 0, output: (final.usage?.total_output_tokens ?? 0) + (final.usage?.total_thought_tokens ?? 0), cacheRead: final.usage?.total_cached_tokens },
      native,
    };
  } catch (err) {
    throw toAIError(ID, err);
  }
}

function summaryLine(s: string): string | null {
  const head = /\*\*([^*\n]{3,120})\*\*/.exec(s);
  const line = (head?.[1] ?? s.trim().split('\n')[0] ?? '').trim();
  return line ? line.slice(0, 120) : null;
}

const outputs = (steps: Step[] | undefined): Content[] => (steps ?? []).filter((s) => s.type === 'model_output').flatMap((s) => s.content ?? []);

const IMAGE_RATIOS = ['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9', '1:4', '4:1', '1:8', '8:1'];

function imageSizeClass(px: number, quality?: string): string {
  if (quality === 'fast') return '1K';
  return px <= 1400 ? '1K' : px <= 2600 ? '2K' : '4K';
}

const imagePart = (i: MediaImage): Content => ({ type: 'image', data: i.data, mime_type: i.mime });

function toJob(model: string, kind: MediaJob['kind'], r: Interaction, notes?: string[]): MediaJob {
  const status = r.status ?? 'completed';
  const base: MediaJob = { provider: ID, kind, model, id: r.id ?? '', status: 'running', outputs: [], notes };
  if (status === 'queued') return { ...base, status: 'queued' };
  if (['in_progress', 'requires_continuation', 'idle'].includes(status)) return base;
  if (status === 'cancelled') return { ...base, status: 'cancelled' };
  if (status === 'failed') return { ...base, status: 'failed', error: errorMessage(r.errors) ?? 'The generation failed.' };
  const parts = outputs(r.steps);
  const note = parts.map((p) => (p.type === 'text' ? (p.text ?? '') : '')).join('').trim() || undefined;
  const files: MediaOutput[] = parts.filter((p) => p.type === kind && (p.data || p.uri)).map((p) => ({ mime: p.mime_type ?? (kind === 'video' ? 'video/mp4' : 'image/png'), data: p.data, url: p.uri, note }));
  if (!files.length) {
    const failed = r.steps?.find((s) => s.error)?.error?.message;
    return { ...base, status: 'failed', error: failed ?? note ?? 'Gemini returned no file. Its safety filter may have stopped the request.' };
  }
  return { ...base, status: 'succeeded', progress: 1, outputs: files };
}

async function submit(req: MediaRequest, ctx: ProviderContext): Promise<MediaJob> {
  const refs = req.images ?? [];
  const notes: string[] = [];
  const input = [{ type: 'user_input', content: [{ type: 'text', text: req.prompt }, ...refs.map(imagePart)] }];
  try {
    if (req.kind === 'image') {
      const w = req.width ?? 1024;
      const h = req.height ?? 1024;
      const ratio = nearestRatio(w, h, IMAGE_RATIOS);
      const r = await sendJSON<Interaction>(ID, ctx.fetch, `${BASE}/interactions`, {
        json: {
          model: req.model,
          input,
          ...(req.seed !== undefined ? { generation_config: { seed: req.seed } } : {}),
          response_format: { type: 'image', aspect_ratio: ratio, image_size: imageSizeClass(Math.max(w, h), req.quality), mime_type: 'image/png', delivery: 'inline', ...(req.transparent ? { background: 'transparent' } : {}) },
          store: false,
        },
        signal: req.signal,
      });
      return toJob(req.model, 'image', r);
    }
    if (req.kind !== 'video') throw new AIError('unsupported', 'Gemini sound generation is not supported here. Use Runway for sound effects.', { provider: ID });
    const ratio = nearestRatio(req.width ?? 1280, req.height ?? 720, ['16:9', '9:16']);
    const seconds = Math.max(1, Math.round(req.duration ?? 6));
    const task = refs.some((r) => r.role === 'start') ? 'image_to_video' : refs.length ? 'reference_to_video' : 'text_to_video';
    const r = await sendJSON<Interaction>(ID, ctx.fetch, `${BASE}/interactions`, {
      json: {
        model: req.model,
        input,
        generation_config: { video_config: { task }, ...(req.seed !== undefined ? { seed: req.seed } : {}) },
        response_format: { type: 'video', aspect_ratio: ratio, duration: `${seconds}s`, resolution: Math.max(req.width ?? 0, req.height ?? 0) >= 1900 ? '1080p' : '720p', delivery: 'uri' },
        // a background interaction is polled by id, so it has to be stored
        background: true,
        store: true,
      },
      signal: req.signal,
    });
    return toJob(req.model, 'video', r, notes);
  } catch (err) {
    throw toAIError(ID, err);
  }
}

function classify(id: string): ModelInfo['tasks'] | null {
  if (/embedding|aqa|tts|live|robotics|computer-use|audio|lyria|transcri|translate/.test(id)) return null;
  if (/image|nano-banana|imagen/.test(id)) return ['image'];
  if (/omni|veo|video/.test(id)) return ['video'];
  return /^gemini-/.test(id) ? code : null;
}

export const geminiProvider: AIProvider = {
  id: ID,
  label: 'Google Gemini',
  description: 'Code generation, images and video.',
  tasks: [...code, 'image', 'video'],
  browser: true,
  models: MODELS,
  pollSeconds: 5,
  async listModels(ctx, signal) {
    const r = await sendJSON<{ models?: Array<{ name: string; displayName?: string }> }>(ID, ctx.fetch, `${BASE}/models?pageSize=200`, { signal });
    return (r.models ?? []).flatMap((m) => {
      const id = m.name.replace(/^models\//, '');
      const t = classify(id);
      if (!t) return [];
      const media = t !== code;
      return [MODELS.find((x) => x.id === id) ?? { id, label: m.displayName ?? id, tasks: t, vision: !media, efforts: media ? undefined : EFFORTS, imageInput: media ? ('optional' as const) : undefined }];
    });
  },
  chat,
  submit,
  async poll(job, ctx, signal) {
    const r = await sendJSON<Interaction>(ID, ctx.fetch, `${BASE}/interactions/${encodeURIComponent(job.id)}`, { signal });
    return { ...toJob(job.model, job.kind, r, job.notes), id: job.id };
  },
  async cancel(job, ctx) {
    await sendJSON(ID, ctx.fetch, `${BASE}/interactions/${encodeURIComponent(job.id)}/cancel`, { method: 'POST', retries: 0 });
  },
  async fetchOutput(output, ctx, signal) {
    if (output.data) return base64ToBlob(output.data, output.mime);
    const url = output.url ?? '';
    // files stored by the API need the key; anything else is an ordinary download
    if (!url.startsWith(`${ORIGIN}/`)) return ctx.download(url, signal);
    const m = /\/files\/([^:/?#]+)/.exec(url);
    const res = await send(ID, ctx.fetch, m && !/alt=media/.test(url) ? `${BASE}/files/${m[1]}:download?alt=media` : url, { signal });
    return new Blob([await res.arrayBuffer()], { type: res.headers.get('content-type')?.split(';')[0] || output.mime });
  },
};

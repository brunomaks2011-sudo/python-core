/** OpenAI: Responses API for text and code, Images API for stills. */
import type { AITask } from '@nexus/core';
import { AIError, errorMessage, toAIError } from '../errors';
import { base64ToBlob, dataUrl, parseJSON, send, sendJSON, textOf, withJSON } from '../http';
import { readSSE } from '../sse';
import { CODE_TASKS, type AIProvider, type ChatMessage, type ChatRequest, type ChatResult, type Effort, type MediaJob, type MediaRequest, type ModelInfo, type ProviderContext } from '../types';

const ID = 'openai';
const BASE = 'https://api.openai.com/v1';
const EFFORTS: Effort[] = ['low', 'medium', 'high', 'xhigh', 'max'];
const code: AITask[] = CODE_TASKS;

const MODELS: ModelInfo[] = [
  { id: 'gpt-6.2-sol', label: 'GPT-6.2 Sol', tasks: code, vision: true, efforts: EFFORTS, hint: 'Everyday coding and agents' },
  { id: 'gpt-6.3-astra', label: 'GPT-6.3 Astra', tasks: code, vision: true, efforts: EFFORTS, hint: 'Newest, for demanding work' },
  { id: 'gpt-6-luna', label: 'GPT-6 Luna', tasks: code, vision: true, efforts: EFFORTS, hint: 'Fast' },
  { id: 'gpt-image-2.6-flare', label: 'GPT Image 2.6 Flare', tasks: ['image'], imageInput: 'optional', hint: 'Quick images' },
  { id: 'gpt-image-2.6-sunburst', label: 'GPT Image 2.6 Sunburst', tasks: ['image'], imageInput: 'optional', hint: 'Fine detail' },
];

function toInput(m: ChatMessage): unknown {
  if (m.role === 'assistant') return { role: 'assistant', content: textOf(m.content) };
  return {
    role: 'user',
    content: m.content.map((p) => (p.type === 'text' ? { type: 'input_text', text: p.text } : { type: 'input_image', image_url: dataUrl(p), detail: 'auto' })),
  };
}

interface ResponseObject {
  model?: string;
  status?: string;
  error?: unknown;
  incomplete_details?: { reason?: string };
  output?: Array<{ type: string; content?: Array<{ type: string; text?: string }> }>;
  usage?: { input_tokens?: number; output_tokens?: number; input_tokens_details?: { cached_tokens?: number } };
}

async function chat(req: ChatRequest, ctx: ProviderContext): Promise<ChatResult> {
  try {
    const res = await send(
      ID,
      ctx.fetch,
      `${BASE}/responses`,
      withJSON({
        json: {
          model: req.model,
          instructions: req.system,
          input: req.messages.map(toInput),
          ...(req.effort ? { reasoning: { effort: req.effort, summary: 'auto' } } : {}),
          max_output_tokens: req.maxTokens ?? 64_000,
          store: false,
          stream: true,
        },
        headers: { accept: 'text/event-stream' },
        signal: req.signal,
      }),
    );
    let text = '';
    let refusal = '';
    let summary = '';
    let final: ResponseObject | null = null;
    for await (const ev of readSSE(res, req.signal)) {
      const d = parseJSON<{ type?: string; delta?: string; response?: ResponseObject; message?: string; code?: string }>(ev.data);
      if (!d) continue;
      switch (d.type) {
        case 'response.output_text.delta':
          text += d.delta ?? '';
          req.onEvent?.({ type: 'text', delta: d.delta ?? '', text });
          break;
        case 'response.reasoning_summary_text.delta': {
          summary += d.delta ?? '';
          const title = summaryTitle(summary);
          if (title) req.onEvent?.({ type: 'thinking', text: title });
          break;
        }
        case 'response.refusal.delta':
          refusal += d.delta ?? '';
          break;
        case 'response.completed':
        case 'response.incomplete':
        case 'response.failed':
          final = d.response ?? null;
          break;
        case 'error':
          throw new AIError('server', errorMessage(d) ?? 'The stream was interrupted.', { provider: ID });
        default:
          req.onEvent?.({ type: 'activity' });
      }
    }
    if (final?.status === 'failed') throw new AIError('server', errorMessage(final.error) ?? 'The model could not finish the response.', { provider: ID });
    const reason = final?.incomplete_details?.reason;
    if (refusal || reason === 'content_filter') throw new AIError('refusal', refusal || 'OpenAI’s content filter stopped this request. Rephrase it and try again.', { provider: ID });
    if (!final) throw new AIError('network', 'The connection closed before the response was complete.', { provider: ID });
    if (!text) text = (final.output ?? []).flatMap((o) => o.content ?? []).map((c) => (c.type === 'output_text' ? (c.text ?? '') : '')).join('');
    return {
      text,
      model: final.model ?? req.model,
      stop: reason ? 'max_tokens' : 'end',
      usage: { input: final.usage?.input_tokens ?? 0, output: final.usage?.output_tokens ?? 0, cacheRead: final.usage?.input_tokens_details?.cached_tokens },
    };
  } catch (err) {
    throw toAIError(ID, err);
  }
}

/** Reasoning summaries are markdown with bold headings; the latest heading is the status line. */
export function summaryTitle(summary: string): string | null {
  const heads = [...summary.matchAll(/\*\*([^*\n]{3,120})\*\*/g)];
  if (heads.length) return heads[heads.length - 1][1].trim();
  const line = summary.trim().split('\n').pop()?.trim() ?? '';
  return line.length > 12 ? line.slice(0, 120) : null;
}

/** Closest size the image models accept: multiples of 16, edges ≤ 3840, ratio 1:3–3:1, 0.65–8.3 MP. */
export function imageSize(width: number, height: number): string {
  let w = Math.max(1, width);
  let h = Math.max(1, height);
  if (w / h > 3) w = h * 3;
  if (h / w > 3) h = w * 3;
  let k = Math.min(1, 3840 / Math.max(w, h));
  if (w * h * k * k > 8_294_400) k = Math.sqrt(8_294_400 / (w * h));
  if (w * h * k * k < 655_360) k = Math.sqrt(655_360 / (w * h));
  const snap = (v: number) => Math.round((v * k) / 16) * 16;
  let sw = snap(w);
  let sh = snap(h);
  // rounding may push the area or the ratio just outside the limits
  while (sw * sh < 655_360) {
    if (sw <= sh) sw += 16;
    else sh += 16;
  }
  while (sw * sh > 8_294_400) {
    if (sw >= sh) sw -= 16;
    else sh -= 16;
  }
  if (sw > sh * 3) sw = Math.floor((sh * 3) / 16) * 16;
  if (sh > sw * 3) sh = Math.floor((sw * 3) / 16) * 16;
  return `${sw}x${sh}`;
}

const QUALITY = { fast: 'low', standard: 'medium', high: 'high' } as const;

async function submit(req: MediaRequest, ctx: ProviderContext): Promise<MediaJob> {
  if (req.kind !== 'image') throw new AIError('unsupported', 'OpenAI no longer offers a video API. Use Gemini, Runway or Replicate for video.', { provider: ID });
  const fields: Record<string, string | number> = {
    model: req.model,
    prompt: req.prompt,
    n: Math.max(1, Math.min(10, req.count ?? 1)),
    size: imageSize(req.width ?? 1536, req.height ?? 1024),
    background: req.transparent ? 'transparent' : 'auto',
    output_format: 'png',
    quality: req.quality ? QUALITY[req.quality] : 'auto',
  };
  const refs = req.images ?? [];
  let body: BodyInit;
  let headers: Record<string, string> = {};
  if (refs.length) {
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) form.append(k, String(v));
    refs.forEach((r, i) => form.append(refs.length > 1 ? 'image[]' : 'image', base64ToBlob(r.data, r.mime), `reference-${i + 1}.${r.mime.split('/')[1] ?? 'png'}`));
    body = form;
  } else {
    body = JSON.stringify(fields);
    headers = { 'content-type': 'application/json' };
  }
  try {
    const r = await sendJSON<{ created?: number; data?: Array<{ b64_json?: string; url?: string; revised_prompt?: string }> }>(ID, ctx.fetch, `${BASE}/images/${refs.length ? 'edits' : 'generations'}`, {
      method: 'POST',
      headers,
      body,
      signal: req.signal,
    });
    const outputs = (r.data ?? []).filter((d) => d.b64_json || d.url).map((d) => ({ mime: 'image/png', data: d.b64_json, url: d.url, note: d.revised_prompt }));
    if (!outputs.length) throw new AIError('server', 'The service returned no image.', { provider: ID });
    return { provider: ID, kind: 'image', model: req.model, id: String(r.created ?? Date.now()), status: 'succeeded', outputs };
  } catch (err) {
    throw toAIError(ID, err);
  }
}

function classify(id: string): AITask[] | null {
  if (/^(gpt-image|chatgpt-image)/.test(id)) return ['image'];
  if (/^(gpt-|o\d|codex)/.test(id) && !/(audio|realtime|transcribe|tts|search|instruct|embedding|moderation|live)/.test(id)) return code;
  return null;
}

export const openaiProvider: AIProvider = {
  id: ID,
  label: 'OpenAI',
  description: 'Code generation and images.',
  tasks: [...code, 'image'],
  browser: true,
  models: MODELS,
  async listModels(ctx, signal) {
    const r = await sendJSON<{ data?: Array<{ id: string; created?: number }> }>(ID, ctx.fetch, `${BASE}/models`, { signal });
    return (r.data ?? [])
      .sort((a, b) => (b.created ?? 0) - (a.created ?? 0))
      .flatMap((m) => {
        const known = MODELS.find((x) => x.id === m.id);
        if (known) return [known];
        const t = classify(m.id);
        return t ? [{ id: m.id, label: m.id, tasks: t, vision: true, efforts: t === code ? EFFORTS : undefined, imageInput: t === code ? undefined : ('optional' as const) }] : [];
      });
  },
  chat,
  submit,
};

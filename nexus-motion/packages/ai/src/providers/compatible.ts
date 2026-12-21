/**
 * Any server that speaks the OpenAI chat-completions dialect: Ollama, LM Studio, vLLM,
 * OpenRouter, Together, Groq and many others. The base URL is chosen by the user.
 */
import { AIError, errorMessage, toAIError } from '../errors';
import { dataUrl, parseJSON, send, sendJSON, textOf, withJSON } from '../http';
import { readSSE } from '../sse';
import { CODE_TASKS, type AIProvider, type ChatMessage, type ChatRequest, type ChatResult, type MediaJob, type MediaRequest, type ProviderContext } from '../types';

const ID = 'compatible';

function base(ctx: ProviderContext): string {
  const url = ctx.baseUrl?.trim().replace(/\/+$/, '');
  if (!url) throw new AIError('bad_request', 'Set the base URL of your OpenAI-compatible server in Settings ▸ AI Providers.', { provider: ID });
  return url;
}

function toParam(m: ChatMessage): unknown {
  if (m.role === 'assistant') return { role: 'assistant', content: textOf(m.content) };
  if (m.content.every((p) => p.type === 'text')) return { role: 'user', content: textOf(m.content) };
  return { role: 'user', content: m.content.map((p) => (p.type === 'text' ? p : { type: 'image_url', image_url: { url: dataUrl(p) } })) };
}

interface Chunk {
  model?: string;
  choices?: Array<{ delta?: { content?: string | null; reasoning?: string; reasoning_content?: string }; message?: { content?: string }; finish_reason?: string | null }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
  error?: unknown;
}

/** Local reasoning models often print their thoughts inside <think> tags. */
export function stripThinking(text: string): string {
  const closed = text.replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>\s*/gi, '');
  return closed.replace(/^\s*<think(?:ing)?>[\s\S]*$/i, '');
}

async function chat(req: ChatRequest, ctx: ProviderContext): Promise<ChatResult> {
  try {
    const res = await send(
      ID,
      ctx.fetch,
      `${base(ctx)}/chat/completions`,
      withJSON({
        json: { model: req.model, messages: [{ role: 'system', content: req.system }, ...req.messages.map(toParam)], stream: true, ...(req.maxTokens ? { max_tokens: req.maxTokens } : {}) },
        signal: req.signal,
      }),
    );
    let raw = '';
    let shown = '';
    let model = req.model;
    let finish: string | null = null;
    let usage: ChatResult['usage'];
    const take = (c: Chunk) => {
      if (c.error) throw new AIError('server', errorMessage(c.error) ?? 'The server reported an error.', { provider: ID });
      if (c.model) model = c.model;
      if (c.usage) usage = { input: c.usage.prompt_tokens ?? 0, output: c.usage.completion_tokens ?? 0 };
      const ch = c.choices?.[0];
      if (!ch) return;
      if (ch.finish_reason) finish = ch.finish_reason;
      const delta = ch.delta?.content ?? ch.message?.content ?? '';
      if (delta) {
        raw += delta;
        const next = stripThinking(raw);
        if (next.length > shown.length) req.onEvent?.({ type: 'text', delta: next.slice(shown.length), text: next });
        else req.onEvent?.({ type: 'activity' });
        shown = next;
      } else req.onEvent?.({ type: 'activity' });
    };
    if (res.headers.get('content-type')?.includes('application/json')) take((await res.json()) as Chunk);
    else {
      for await (const ev of readSSE(res, req.signal)) {
        if (ev.data === '[DONE]') break;
        const c = parseJSON<Chunk>(ev.data);
        if (c) take(c);
      }
    }
    if (!shown && !finish) throw new AIError('network', 'The connection closed before the response was complete.', { provider: ID });
    if (finish === 'content_filter') throw new AIError('refusal', 'The server’s content filter stopped this request.', { provider: ID });
    return { text: shown, model, stop: finish === 'length' ? 'max_tokens' : 'end', usage };
  } catch (err) {
    throw toAIError(ID, err);
  }
}

async function submit(req: MediaRequest, ctx: ProviderContext): Promise<MediaJob> {
  if (req.kind !== 'image') throw new AIError('unsupported', 'OpenAI-compatible servers can generate images only.', { provider: ID });
  if (req.images?.length) throw new AIError('unsupported', 'Reference images are not supported by OpenAI-compatible servers.', { provider: ID });
  try {
    const r = await sendJSON<{ created?: number; data?: Array<{ b64_json?: string; url?: string; revised_prompt?: string }> }>(ID, ctx.fetch, `${base(ctx)}/images/generations`, {
      json: { model: req.model, prompt: req.prompt, n: req.count ?? 1, size: `${req.width ?? 1024}x${req.height ?? 1024}`, response_format: 'b64_json' },
      signal: req.signal,
    });
    const outputs = (r.data ?? []).filter((d) => d.b64_json || d.url).map((d) => ({ mime: 'image/png', data: d.b64_json, url: d.url, note: d.revised_prompt }));
    if (!outputs.length) throw new AIError('server', 'The server returned no image.', { provider: ID });
    return { provider: ID, kind: 'image', model: req.model, id: String(r.created ?? Date.now()), status: 'succeeded', outputs };
  } catch (err) {
    throw toAIError(ID, err);
  }
}

export const compatibleProvider: AIProvider = {
  id: ID,
  label: 'OpenAI-compatible',
  description: 'Local or hosted servers: Ollama, LM Studio, vLLM, OpenRouter and others.',
  tasks: [...CODE_TASKS, 'image'],
  browser: true,
  keyOptional: true,
  models: [],
  async listModels(ctx, signal) {
    const r = await sendJSON<{ data?: Array<{ id: string }>; models?: Array<{ id?: string; name?: string }> }>(ID, ctx.fetch, `${base(ctx)}/models`, { signal, retries: 0 });
    const ids = (r.data ?? r.models ?? []).map((m) => m.id ?? (m as { name?: string }).name ?? '').filter(Boolean);
    return ids.map((id) => ({ id, label: id, tasks: /image|flux|stable-?diffusion|sdxl|dall/i.test(id) ? ['image' as const] : [...CODE_TASKS], vision: true }));
  },
  chat,
  submit,
};

/**
 * Claude through the official SDK. The SDK is given the platform's `fetch`, which adds the
 * credential outside this code, so the key passed to the client is only a placeholder.
 */
import Anthropic from '@anthropic-ai/sdk';
import type { AITask } from '@nexus/core';
import { AIError, isAbort, toAIError } from '../errors';
import { textOf } from '../http';
import { CODE_TASKS, type AIProvider, type ChatMessage, type ChatRequest, type ChatResult, type Effort, type ModelInfo, type ProviderContext } from '../types';

const ID = 'anthropic';
const FALLBACK_BETA = 'server-side-fallback-2026-07-01';
const TITLES_BETA = 'thinking-display-titles-2026-12-01';

type Block = Anthropic.Beta.Messages.BetaContentBlock;
type MessageParam = Anthropic.Beta.Messages.BetaMessageParam;

const ALL: Effort[] = ['low', 'medium', 'high', 'xhigh', 'max'];
const tasks: AITask[] = CODE_TASKS;

const MODELS: ModelInfo[] = [
  { id: 'claude-opus-5-6', label: 'Claude Opus 5.6', tasks, vision: true, efforts: ALL, hint: 'Best starting point for scenes and code' },
  { id: 'claude-fable-5-2', label: 'Claude Fable 5.2', tasks, vision: true, efforts: ALL, hint: 'Most capable, for the hardest work' },
  { id: 'claude-sonnet-5-6', label: 'Claude Sonnet 5.6', tasks, vision: true, efforts: ALL, hint: 'Fast and capable' },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', tasks, vision: true, efforts: ALL, hint: 'Fastest and cheapest' },
];

interface Caps {
  adaptive: boolean;
  efforts: Effort[];
  maxTokens: number;
}

/** What each model accepts. Filled from the Models API for ids that are not listed above. */
const caps = new Map<string, Caps>(MODELS.map((m) => [m.id, { adaptive: true, efforts: ALL, maxTokens: 128_000 }]));

function capsOf(m: Anthropic.ModelInfo): Caps {
  const c = m.capabilities;
  const e = c?.effort;
  return {
    adaptive: c ? c.thinking.types.adaptive.supported : true,
    efforts: e ? (e.supported ? ALL.filter((x) => e[x]?.supported) : []) : ALL,
    maxTokens: m.max_tokens ?? 64_000,
  };
}

function client(ctx: ProviderContext): Anthropic {
  return new Anthropic({ apiKey: 'added-by-the-platform', authToken: null, baseURL: 'https://api.anthropic.com', fetch: ctx.fetch as typeof fetch, dangerouslyAllowBrowser: true, maxRetries: 2 });
}

async function lookup(api: Anthropic, model: string, signal?: AbortSignal): Promise<Caps> {
  const known = caps.get(model);
  if (known) return known;
  try {
    const c = capsOf(await api.models.retrieve(model, undefined, { signal }));
    caps.set(model, c);
    return c;
  } catch (err) {
    if (isAbort(err)) throw err;
    // the message request reports what is wrong with the model id
    return { adaptive: true, efforts: ALL, maxTokens: 64_000 };
  }
}

function toParam(m: ChatMessage): MessageParam {
  if (m.role === 'assistant') {
    if (m.native?.provider === ID) return { role: 'assistant', content: m.native.payload as Anthropic.Beta.Messages.BetaContentBlockParam[] };
    return { role: 'assistant', content: textOf(m.content) };
  }
  return {
    role: 'user',
    content: m.content.map((p) =>
      p.type === 'text'
        ? { type: 'text' as const, text: p.text }
        : { type: 'image' as const, source: { type: 'base64' as const, media_type: p.mime as 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif', data: p.data } },
    ),
  };
}

/**
 * The assistant turn to send back next time. Blocks go back unchanged, except reasoning
 * written before a mid-stream model handover, which the API asks clients to leave out.
 */
export function replayContent(content: Block[]): Block[] {
  const last = content.map((b) => b.type).lastIndexOf('fallback');
  return last < 0 ? content : content.filter((b, i) => i >= last || !['thinking', 'redacted_thinking', 'connector_text', 'tool_use'].includes(b.type));
}

const REFUSAL: Record<string, string> = {
  bio: 'biology',
  cyber: 'cybersecurity',
  cryptanalysis: 'cryptography',
  frontier_llm: 'language-model development',
  reasoning_extraction: 'a request for the model’s reasoning',
};

/** Cleared when an organization cannot use thinking titles. */
let titles = true;

async function chat(req: ChatRequest, ctx: ProviderContext): Promise<ChatResult> {
  const api = client(ctx);
  try {
    const c = await lookup(api, req.model, req.signal);
    const effort = req.effort && c.efforts.length ? (c.efforts.includes(req.effort) ? req.effort : c.efforts[c.efforts.length - 1]) : undefined;
    const run = async () => {
      const stream = api.beta.messages.stream(
        {
          model: req.model,
          // thinking counts toward this limit, so leave as much room as the model allows
          max_tokens: Math.min(req.maxTokens ?? 128_000, c.maxTokens),
          system: [{ type: 'text', text: req.system, cache_control: { type: 'ephemeral' } }],
          messages: req.messages.map(toParam),
          ...(c.adaptive ? { thinking: titles ? { type: 'adaptive', display: 'titles' } : { type: 'adaptive' } } : {}),
          ...(effort ? { output_config: { effort } } : {}),
          // a request declined by a safety classifier is retried on the model Anthropic recommends
          fallbacks: 'default',
          betas: titles && c.adaptive ? [FALLBACK_BETA, TITLES_BETA] : [FALLBACK_BETA],
        },
        { signal: req.signal },
      );
      let text = '';
      stream.on('streamEvent', (e) => {
        if (e.type === 'content_block_delta' && e.delta.type === 'text_delta') {
          text += e.delta.text;
          req.onEvent?.({ type: 'text', delta: e.delta.text, text });
        } else if (e.type === 'content_block_delta' && e.delta.type === 'thinking_delta' && e.delta.thinking.trim()) {
          req.onEvent?.({ type: 'thinking', text: e.delta.thinking.trim() });
        } else if (e.type === 'content_block_start' && e.content_block.type === 'fallback') {
          req.onEvent?.({ type: 'notice', text: `${e.content_block.from.model} declined the request; ${e.content_block.to.model} is answering.` });
        } else req.onEvent?.({ type: 'activity' });
      });
      return stream.finalMessage();
    };
    let msg: Awaited<ReturnType<typeof run>>;
    try {
      msg = await run();
    } catch (err) {
      if (!titles || !(err instanceof Anthropic.BadRequestError) || !/titles/i.test(err.message)) throw err;
      titles = false;
      msg = await run();
    }
    if (msg.stop_reason === 'refusal') {
      const category = msg.stop_details && 'category' in msg.stop_details ? (msg.stop_details.category as string | null) : null;
      const topic = category ? (REFUSAL[category] ?? category.replace(/_/g, ' ')) : null;
      throw new AIError('refusal', `Claude’s safety check stopped this request${topic ? ` (${topic})` : ''}. Rephrase it and try again.`, { provider: ID, detail: category ?? undefined });
    }
    const handover = msg.content.filter((b) => b.type === 'fallback').pop();
    return {
      text: msg.content.map((b) => (b.type === 'text' ? b.text : '')).join(''),
      model: handover?.type === 'fallback' ? handover.to.model : msg.model,
      stop: msg.stop_reason === 'max_tokens' ? 'max_tokens' : msg.stop_reason === 'model_context_window_exceeded' ? 'context' : 'end',
      usage: {
        input: msg.usage.input_tokens + (msg.usage.cache_creation_input_tokens ?? 0) + (msg.usage.cache_read_input_tokens ?? 0),
        output: msg.usage.output_tokens,
        cacheRead: msg.usage.cache_read_input_tokens ?? 0,
      },
      native: replayContent(msg.content),
    };
  } catch (err) {
    throw toAIError(ID, err);
  }
}

export const anthropicProvider: AIProvider = {
  id: ID,
  label: 'Anthropic Claude',
  description: 'Scenes, animation code, shaders and code help.',
  tasks,
  browser: true,
  models: MODELS,
  async listModels(ctx, signal) {
    try {
      const api = client(ctx);
      const out: ModelInfo[] = [];
      for await (const m of api.models.list({ limit: 100 }, { signal })) {
        if (m.lifecycle === 'retired') continue;
        const c = capsOf(m);
        caps.set(m.id, c);
        out.push({ id: m.id, label: m.display_name, tasks, vision: m.capabilities?.image_input.supported ?? true, efforts: c.efforts, deprecated: m.lifecycle === 'deprecated', hint: MODELS.find((x) => x.id === m.id)?.hint });
      }
      return out;
    } catch (err) {
      throw toAIError(ID, err);
    }
  },
  chat,
};

/**
 * Generate → check → repair. The model's code is tried in the studio (sandbox run, shader
 * compile) before the user gets it; when that fails, the report goes back to the model.
 *
 * The conversation only ever grows: providers cache the prefix and tie reasoning state to
 * it, so earlier turns are sent again exactly as they were.
 */
import { AIError, isAbort } from './errors';
import { repairTurn, truncatedTurn, type Artifact } from './prompts';
import type { AIProvider, ChatEvent, ChatMessage, ChatResult, Effort, ProviderContext, Usage } from './types';

export type Verdict<T> =
  /** Works. `warnings` are worth one more attempt; the working version is kept if that fails. */
  | { ok: true; value: T; warnings?: string[] }
  /** The answer has no code: a reply to a question. */
  | { ok: true; value: null }
  /** Does not work: `report` for the model, `label` for the user. */
  | { ok: false; report: string; label: string };

export type WorkflowEvent =
  | ChatEvent
  /** A new answer starts (attempt 1 is the first). */
  | { type: 'attempt'; attempt: number }
  | { type: 'checking' }
  | { type: 'repair'; label: string };

export interface WorkflowOptions<T> {
  provider: AIProvider;
  ctx: ProviderContext;
  model: string;
  effort?: Effort;
  system: string;
  /** The conversation so far, ending with the new user turn. */
  messages: ChatMessage[];
  what: Artifact;
  check(answer: string, attempt: number): Promise<Verdict<T>>;
  /** Is the code block complete? Used when the answer hit the output limit. */
  complete?(answer: string): boolean;
  /** Extra attempts after errors (default 2). */
  repairs?: number;
  signal?: AbortSignal;
  onEvent?(e: WorkflowEvent): void;
}

export interface WorkflowResult<T> {
  value: T | null;
  /** The answer `value` came from. */
  text: string;
  /** Conversation to continue from. */
  messages: ChatMessage[];
  attempts: number;
  model: string;
  usage: Usage;
}

/** Thrown when every attempt failed. The last answer is still useful to the user. */
export class WorkflowError extends AIError {
  constructor(
    message: string,
    readonly answer: string,
    readonly messages: ChatMessage[],
    readonly usage: Usage,
  ) {
    super('invalid_output', message);
    this.name = 'WorkflowError';
  }
}

export function assistantTurn(provider: string, r: ChatResult): ChatMessage {
  return { role: 'assistant', content: [{ type: 'text', text: r.text }], ...(r.native ? { native: { provider, payload: r.native } } : {}) };
}

const add = (a: Usage, b?: Usage): Usage => (b ? { input: a.input + b.input, output: a.output + b.output, cacheRead: (a.cacheRead ?? 0) + (b.cacheRead ?? 0) } : a);

export async function runWorkflow<T>(o: WorkflowOptions<T>): Promise<WorkflowResult<T>> {
  if (!o.provider.chat) throw new AIError('unsupported', `${o.provider.label} cannot write code.`, { provider: o.provider.id });
  let messages = o.messages;
  let usage: Usage = { input: 0, output: 0, cacheRead: 0 };
  let repairs = o.repairs ?? 2;
  let polished = false;
  let best: WorkflowResult<T> | null = null;

  for (let attempt = 1; ; attempt++) {
    o.onEvent?.({ type: 'attempt', attempt });
    let r: ChatResult;
    try {
      r = await o.provider.chat({ model: o.model, system: o.system, messages, effort: o.effort, signal: o.signal, onEvent: o.onEvent }, o.ctx);
    } catch (err) {
      // a working version is worth more than the error of an optional second pass
      if (best && !isAbort(err)) return { ...best, usage };
      throw err;
    }
    usage = add(usage, r.usage);
    messages = [...messages, assistantTurn(o.provider.id, r)];

    if (r.stop === 'context') throw new AIError('bad_request', 'This conversation has become too long for the model. Start a new chat.', { provider: o.provider.id });
    let verdict: Verdict<T>;
    let next: ChatMessage | null = null;
    if (r.stop === 'max_tokens' && !(o.complete?.(r.text) ?? false)) {
      verdict = { ok: false, report: '', label: 'The answer was too long and got cut off.' };
      next = truncatedTurn(o.what);
    } else {
      o.onEvent?.({ type: 'checking' });
      verdict = await o.check(r.text, attempt);
    }
    if (o.signal?.aborted) throw new AIError('aborted', 'Stopped', { provider: o.provider.id });

    if (verdict.ok) {
      const done: WorkflowResult<T> = { value: verdict.value, text: r.text, messages, attempts: attempt, model: r.model, usage };
      const warnings = verdict.value === null ? [] : ((verdict as { warnings?: string[] }).warnings ?? []);
      if (!warnings.length || polished || repairs <= 0) return done;
      best = done;
      polished = true;
      repairs--;
      const list = warnings.slice(0, 12).map((w) => `- ${w}`).join('\n');
      o.onEvent?.({ type: 'repair', label: warnings.length === 1 ? warnings[0] : `${warnings.length} warnings` });
      messages = [...messages, repairTurn(list, o.what, 'warning')];
      continue;
    }
    if (best) return { ...best, usage };
    if (repairs <= 0) throw new WorkflowError(verdict.label, r.text, messages, usage);
    repairs--;
    o.onEvent?.({ type: 'repair', label: verdict.label });
    messages = [...messages, next ?? repairTurn(verdict.report, o.what, 'error')];
  }
}

/** Error report with the failing line quoted, so the model does not have to count lines. */
export function errorReport(message: string, code: string, line?: number, column?: number): string {
  if (!line) return message;
  const lines = code.split('\n');
  const from = Math.max(1, line - 2);
  const to = Math.min(lines.length, line + 2);
  const quote = [];
  for (let i = from; i <= to; i++) quote.push(`${i === line ? '>' : ' '} ${String(i).padStart(4)} | ${lines[i - 1] ?? ''}`);
  return `${message}\nLine ${line}${column ? `, column ${column}` : ''}:\n${quote.join('\n')}`;
}

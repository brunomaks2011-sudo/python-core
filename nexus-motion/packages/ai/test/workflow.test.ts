import { describe, expect, it } from 'vitest';
import { AIError, errorReport, runWorkflow, userMessage, WorkflowError, type AIProvider, type ChatMessage, type ChatRequest, type ChatResult, type Verdict, type WorkflowEvent } from '../src';

const ctx = { fetch: async () => new Response(), download: async () => new Blob() };
const answer = (text: string, over: Partial<ChatResult> = {}): ChatResult => ({ text, model: 'm', stop: 'end', usage: { input: 10, output: 5 }, native: [{ type: 'text', text }], ...over });

function scripted(replies: Array<ChatResult | Error>) {
  const requests: ChatRequest[] = [];
  const provider: AIProvider = {
    id: 'fake', label: 'Fake', description: '', tasks: ['scene'], browser: true, models: [],
    chat: async (r) => {
      requests.push(r);
      const next = replies.shift();
      if (!next) throw new Error('no more replies');
      if (next instanceof Error) throw next;
      return next;
    },
  };
  return { provider, requests };
}

/** Accepts answers that contain "good"; "meh" works with a warning. */
const check = async (t: string): Promise<Verdict<string>> =>
  t.includes('question') ? { ok: true, value: null } : t.includes('meh') ? { ok: true, value: t, warnings: ['Unknown property "blurr"'] } : t.includes('good') ? { ok: true, value: t } : { ok: false, report: `boom in ${t}`, label: 'boom' };

function run(replies: Array<ChatResult | Error>, over: Record<string, unknown> = {}) {
  const f = scripted(replies);
  const events: WorkflowEvent[] = [];
  const start: ChatMessage[] = [userMessage('make it')];
  const promise = runWorkflow<string>({ provider: f.provider, ctx, model: 'm', system: 'S', messages: start, what: 'script', check, onEvent: (e) => events.push(e), ...over });
  return { ...f, events, promise, start };
}

const said = (m: ChatMessage) => m.content.map((p) => (p.type === 'text' ? p.text : '[image]')).join('');

describe('generate, check, repair', () => {
  it('returns the first answer that works', async () => {
    const r = run([answer('good')]);
    const out = await r.promise;
    expect(out).toMatchObject({ value: 'good', attempts: 1, usage: { input: 10, output: 5 } });
    expect(out.messages).toHaveLength(2);
    expect(r.start).toHaveLength(1); // the caller's conversation is not changed
  });

  it('feeds errors back and keeps the conversation append-only', async () => {
    const r = run([answer('bad one'), answer('bad two'), answer('good')]);
    const out = await r.promise;
    expect(out.attempts).toBe(3);
    expect(out.usage).toMatchObject({ input: 30, output: 15 });
    expect(r.events.filter((e) => e.type === 'repair')).toEqual([{ type: 'repair', label: 'boom' }, { type: 'repair', label: 'boom' }]);
    // each request starts with exactly the previous one
    for (let i = 1; i < r.requests.length; i++) expect(r.requests[i].messages.slice(0, r.requests[i - 1].messages.length)).toEqual(r.requests[i - 1].messages);
    expect(said(r.requests[1].messages[2])).toContain('boom in bad one');
    expect(r.requests[1].messages[1]).toMatchObject({ role: 'assistant', native: { provider: 'fake', payload: [{ text: 'bad one' }] } });
    expect(new Set(r.requests.map((q) => q.system)).size).toBe(1);
  });

  it('gives up after the allowed repairs and hands over the last answer', async () => {
    const r = run([answer('bad 1'), answer('bad 2'), answer('bad 3')]);
    const err = await r.promise.catch((e) => e);
    expect(err).toBeInstanceOf(WorkflowError);
    expect(err).toMatchObject({ kind: 'invalid_output', message: 'boom', answer: 'bad 3', usage: { input: 30 } });
    expect(r.requests).toHaveLength(3);
  });

  it('tries once to clear warnings but never loses the working version', async () => {
    const better = await run([answer('meh'), answer('good')]).promise;
    expect(better.value).toBe('good');
    const worse = run([answer('meh first'), answer('bad')]);
    const out = await worse.promise;
    expect(out).toMatchObject({ value: 'meh first', usage: { input: 20 } });
    expect(out.messages).toHaveLength(2); // the failed second pass is not part of the conversation
    expect((await run([answer('meh'), new AIError('overloaded', 'busy')]).promise).value).toBe('meh');
    const stubborn = run([answer('meh 1'), answer('meh 2')]);
    expect((await stubborn.promise).value).toBe('meh 2');
    expect(stubborn.requests).toHaveLength(2);
  });

  it('passes answers to questions through', async () => {
    expect(await run([answer('a question back')]).promise).toMatchObject({ value: null, text: 'a question back' });
  });

  it('asks for a shorter version when the code was cut off', async () => {
    const r = run([answer('good but cut', { stop: 'max_tokens' }), answer('good')], { complete: (t: string) => t === 'good' });
    expect((await r.promise).value).toBe('good');
    expect(said(r.requests[1].messages[2])).toMatch(/cut off/);
    // prose after a finished block does not matter
    expect((await run([answer('good', { stop: 'max_tokens' })], { complete: () => true }).promise).attempts).toBe(1);
  });

  it('passes provider errors and stops on', async () => {
    await expect(run([new AIError('refusal', 'no')]).promise).rejects.toMatchObject({ kind: 'refusal' });
    const ac = new AbortController();
    const stop = run([answer('bad'), answer('good')], { signal: ac.signal, check: async () => (ac.abort(), { ok: false, report: '', label: '' }) });
    await expect(stop.promise).rejects.toMatchObject({ kind: 'aborted' });
    expect(stop.requests).toHaveLength(1);
    await expect(run([answer('x', { stop: 'context' })]).promise).rejects.toMatchObject({ kind: 'bad_request', message: expect.stringContaining('new chat') });
  });

  it('quotes the failing line', () => {
    expect(errorReport('x is not defined', 'a\nb\nc\nd\ne', 3, 2)).toBe('x is not defined\nLine 3, column 2:\n     1 | a\n     2 | b\n>    3 | c\n     4 | d\n     5 | e');
    expect(errorReport('oops', 'a')).toBe('oops');
  });
});

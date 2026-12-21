import { beforeEach, describe, expect, it } from 'vitest';
import {
  AIError,
  downloadOutput,
  errorFromStatus,
  imageSize,
  replayContent,
  requireProvider,
  resetRunwayCatalog,
  stripThinking,
  userMessage,
  waitForJob,
  type ChatEvent,
  type ChatMessage,
  type ChatRequest,
} from '../src';
import { fakeContext, json, sse } from './helpers';

const req = (over: Partial<ChatRequest> = {}): ChatRequest & { events: ChatEvent[] } => {
  const events: ChatEvent[] = [];
  return { model: 'm', system: 'SYS', messages: [userMessage('hello')], effort: 'medium', onEvent: (e) => events.push(e), events, ...over };
};
const texts = (e: ChatEvent[]) => e.filter((x) => x.type === 'text').map((x) => (x as { delta: string }).delta).join('');

/* ------------------------------------------------------------------ Claude */

const claude = requireProvider('anthropic');

interface StreamOptions {
  stop?: string;
  content?: Array<{ start: Record<string, unknown>; deltas?: Array<Record<string, unknown>> }>;
  model?: string;
  stopDetails?: unknown;
}
function claudeStream(o: StreamOptions = {}) {
  const content = o.content ?? [
    { start: { type: 'thinking', thinking: '', signature: '' }, deltas: [{ type: 'thinking_delta', thinking: 'Planning the layout' }, { type: 'signature_delta', signature: 'SIG' }] },
    { start: { type: 'text', text: '' }, deltas: [{ type: 'text_delta', text: 'Hello ' }, { type: 'text_delta', text: 'there' }] },
  ];
  const ev = (type: string, body: Record<string, unknown>) => ({ event: type, data: { type, ...body } });
  return sse([
    ev('message_start', { message: { id: 'msg_1', type: 'message', role: 'assistant', model: o.model ?? 'claude-opus-5-6', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1, cache_read_input_tokens: 90, cache_creation_input_tokens: 0 } } }),
    ...content.flatMap((b, index) => [ev('content_block_start', { index, content_block: b.start }), ...(b.deltas ?? []).map((delta) => ev('content_block_delta', { index, delta })), ev('content_block_stop', { index })]),
    ev('message_delta', { delta: { stop_reason: o.stop ?? 'end_turn', stop_sequence: null, ...(o.stopDetails ? { stop_details: o.stopDetails } : {}) }, usage: { output_tokens: 25 } }),
    ev('message_stop', {}),
  ]);
}

describe('Anthropic adapter', () => {
  it('streams text and status lines and returns the turn to replay', async () => {
    const { ctx, calls } = fakeContext([claudeStream()]);
    const r = req({ model: 'claude-opus-5-6' });
    const out = await claude.chat!(r, ctx);
    expect(out).toMatchObject({ text: 'Hello there', stop: 'end', usage: { input: 100, output: 25, cacheRead: 90 } });
    expect(texts(r.events)).toBe('Hello there');
    expect(r.events).toContainEqual({ type: 'thinking', text: 'Planning the layout' });
    expect(out.native).toMatchObject([{ type: 'thinking', signature: 'SIG' }, { type: 'text', text: 'Hello there' }]);
    const [c] = calls;
    expect(c.url).toMatch(/^https:\/\/api\.anthropic\.com\/v1\/messages/);
    expect(c.body).toMatchObject({ model: 'claude-opus-5-6', stream: true, fallbacks: 'default', output_config: { effort: 'medium' }, thinking: { type: 'adaptive' }, max_tokens: 128000 });
    expect(c.body).not.toHaveProperty('temperature');
    expect(c.headers['anthropic-beta']).toContain('server-side-fallback-2026-07-01');
    expect(JSON.stringify(c.body)).not.toContain('added-by-the-platform');
  });

  it('sends earlier assistant turns back unchanged', async () => {
    const native = [{ type: 'thinking', thinking: '', signature: 'S' }, { type: 'text', text: 'first' }];
    const history: ChatMessage[] = [userMessage('a'), { role: 'assistant', content: [{ type: 'text', text: 'first' }], native: { provider: 'anthropic', payload: native } }, userMessage('b')];
    const { ctx, calls } = fakeContext([claudeStream()]);
    await claude.chat!(req({ model: 'claude-opus-5-6', messages: history }), ctx);
    expect((calls[0].body as { messages: unknown[] }).messages[1]).toEqual({ role: 'assistant', content: native });
    // a turn written by another service goes back as plain text
    history[1] = { ...history[1], native: { provider: 'gemini', payload: [] } };
    const second = fakeContext([claudeStream()]);
    await claude.chat!(req({ model: 'claude-opus-5-6', messages: history }), second.ctx);
    expect((second.calls[0].body as { messages: unknown[] }).messages[1]).toEqual({ role: 'assistant', content: 'first' });
  });

  it('reports refusals, cut-off answers and mid-answer handovers', async () => {
    const refused = fakeContext([claudeStream({ stop: 'refusal', stopDetails: { type: 'refusal', category: 'cyber' }, content: [] })]);
    await expect(claude.chat!(req({ model: 'claude-opus-5-6' }), refused.ctx)).rejects.toMatchObject({ kind: 'refusal', message: expect.stringContaining('cybersecurity') });
    const long = fakeContext([claudeStream({ stop: 'max_tokens' })]);
    expect((await claude.chat!(req({ model: 'claude-opus-5-6' }), long.ctx)).stop).toBe('max_tokens');
    const handover = fakeContext([
      claudeStream({
        content: [
          { start: { type: 'thinking', thinking: '', signature: 'OLD' } },
          { start: { type: 'fallback', from: { model: 'claude-opus-5-6' }, to: { model: 'claude-other' } } },
          { start: { type: 'text', text: '' }, deltas: [{ type: 'text_delta', text: 'ok' }] },
        ],
      }),
    ]);
    const r = req({ model: 'claude-opus-5-6' });
    const out = await claude.chat!(r, handover.ctx);
    expect(out.model).toBe('claude-other');
    expect(r.events.some((e) => e.type === 'notice' && e.text.includes('claude-other'))).toBe(true);
    expect((out.native as Array<{ type: string }>).map((b) => b.type)).toEqual(['fallback', 'text']);
  });

  it('keeps blocks unchanged when no handover happened', () => {
    const blocks = [{ type: 'thinking' }, { type: 'text' }] as unknown as Parameters<typeof replayContent>[0];
    expect(replayContent(blocks)).toBe(blocks);
  });

  it('explains a rejected key and does not retry it', async () => {
    const { ctx, calls } = fakeContext(() => json({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }, 401));
    await expect(claude.chat!(req({ model: 'claude-opus-5-6' }), ctx)).rejects.toMatchObject({ kind: 'auth', message: expect.stringContaining('Settings') });
    expect(calls).toHaveLength(1);
  });

  it('asks the API what an unlisted model supports', async () => {
    const caps = { image_input: { supported: true }, effort: { supported: false }, thinking: { supported: false, types: { adaptive: { supported: false }, enabled: { supported: false } } } };
    const { ctx, calls } = fakeContext([json({ type: 'model', id: 'claude-old', display_name: 'Old', max_tokens: 8192, max_input_tokens: 200000, capabilities: caps, lifecycle: 'active' }), claudeStream()]);
    await claude.chat!(req({ model: 'claude-old', effort: 'high' }), ctx);
    expect(calls[0].url).toContain('/v1/models/claude-old');
    const body = calls[1].body as Record<string, unknown>;
    expect(body.max_tokens).toBe(8192);
    expect(body).not.toHaveProperty('thinking');
    expect(body).not.toHaveProperty('output_config');
  });

  it('turns an abort into a quiet stop', async () => {
    const ac = new AbortController();
    ac.abort();
    const { ctx } = fakeContext(() => claudeStream());
    await expect(claude.chat!(req({ model: 'claude-opus-5-6', signal: ac.signal }), ctx)).rejects.toMatchObject({ kind: 'aborted' });
  });
});

/* ------------------------------------------------------------------ OpenAI */

const openai = requireProvider('openai');

describe('OpenAI adapter', () => {
  it('streams a response', async () => {
    const { ctx, calls } = fakeContext([
      sse([
        { data: { type: 'response.created' } },
        { data: { type: 'response.reasoning_summary_text.delta', delta: '**Choosing colours**\n\nI will' } },
        { data: { type: 'response.output_text.delta', delta: 'Hi ' } },
        { data: { type: 'response.output_text.delta', delta: 'you' } },
        { data: { type: 'response.completed', response: { model: 'gpt-x', status: 'completed', usage: { input_tokens: 5, output_tokens: 7 } } } },
      ]),
    ]);
    const r = req({ messages: [{ role: 'user', content: [{ type: 'image', mime: 'image/png', data: 'AA' }, { type: 'text', text: 'see' }] }] });
    expect(await openai.chat!(r, ctx)).toMatchObject({ text: 'Hi you', stop: 'end', model: 'gpt-x', usage: { input: 5, output: 7 } });
    expect(r.events).toContainEqual({ type: 'thinking', text: 'Choosing colours' });
    expect(calls[0].body).toMatchObject({ instructions: 'SYS', stream: true, store: false, reasoning: { effort: 'medium' } });
    expect((calls[0].body as { input: Array<{ content: unknown[] }> }).input[0].content).toEqual([{ type: 'input_image', image_url: 'data:image/png;base64,AA', detail: 'auto' }, { type: 'input_text', text: 'see' }]);
  });

  it('distinguishes refusals, cut-offs and broken connections', async () => {
    const run = (events: Array<{ data: unknown }>) => openai.chat!(req(), fakeContext([sse(events)]).ctx);
    await expect(run([{ data: { type: 'response.refusal.delta', delta: 'I cannot' } }, { data: { type: 'response.completed', response: {} } }])).rejects.toMatchObject({ kind: 'refusal' });
    expect((await run([{ data: { type: 'response.output_text.delta', delta: 'x' } }, { data: { type: 'response.incomplete', response: { incomplete_details: { reason: 'max_output_tokens' } } } }])).stop).toBe('max_tokens');
    await expect(run([{ data: { type: 'response.output_text.delta', delta: 'x' } }])).rejects.toMatchObject({ kind: 'network' });
  });

  it('creates and edits images', async () => {
    const one = fakeContext([json({ created: 1, data: [{ b64_json: 'QUJD', revised_prompt: 'better' }] })]);
    const job = await openai.submit!({ kind: 'image', model: 'gpt-image', prompt: 'p', width: 1920, height: 1080, transparent: true }, one.ctx);
    expect(job).toMatchObject({ status: 'succeeded', outputs: [{ data: 'QUJD', note: 'better' }] });
    expect(one.calls[0]).toMatchObject({ url: 'https://api.openai.com/v1/images/generations', body: { background: 'transparent', output_format: 'png' } });
    const edit = fakeContext([json({ data: [{ b64_json: 'QUJD' }] })]);
    await openai.submit!({ kind: 'image', model: 'gpt-image', prompt: 'p', images: [{ mime: 'image/png', data: 'QUJD', role: 'reference' }] }, edit.ctx);
    expect(edit.calls[0].url).toMatch(/images\/edits$/);
    expect(edit.calls[0].form?.get('prompt')).toBe('p');
    expect((edit.calls[0].form?.get('image') as File).size).toBe(3);
    await expect(openai.submit!({ kind: 'video', model: 'x', prompt: 'p' }, one.ctx)).rejects.toMatchObject({ kind: 'unsupported' });
  });

  it('keeps image sizes inside the API limits for any request', () => {
    for (const [w, h] of [[1920, 1080], [1080, 1920], [3840, 2160], [100, 100], [8000, 500], [500, 8000], [7680, 4320], [1, 9999], [1023, 777]]) {
      const [sw, sh] = imageSize(w, h).split('x').map(Number);
      expect(sw % 16 || sh % 16, `${w}x${h}`).toBe(0);
      expect(Math.max(sw, sh)).toBeLessThanOrEqual(3840);
      expect(sw * sh).toBeGreaterThanOrEqual(655_360);
      expect(sw * sh).toBeLessThanOrEqual(8_294_400);
      expect(Math.max(sw / sh, sh / sw)).toBeLessThanOrEqual(3);
    }
    expect(imageSize(1920, 1080)).toMatch(/^19\d\dx10\d\d$/);
  });
});

/* ------------------------------------------------------------------ Gemini */

const gemini = requireProvider('gemini');

describe('Gemini adapter', () => {
  it('streams an interaction and keeps the steps for the next turn', async () => {
    const { ctx, calls } = fakeContext([
      sse([
        { data: { event_type: 'step.start', index: 0, step: { type: 'thought' } } },
        { data: { event_type: 'step.delta', index: 0, delta: { type: 'thought_summary', content: { type: 'text', text: '**Sketching**\nmore' } } } },
        { data: { event_type: 'step.delta', index: 0, delta: { type: 'thought_signature', signature: 'SIG' } } },
        { data: { event_type: 'step.start', index: 1, step: { type: 'model_output' } } },
        { data: { event_type: 'step.delta', index: 1, delta: { type: 'text', text: 'A' } } },
        { data: { event_type: 'step.delta', index: 1, delta: { type: 'text', text: 'B' } } },
        { data: { event_type: 'interaction.completed', interaction: { status: 'completed', usage: { total_input_tokens: 3, total_output_tokens: 4, total_thought_tokens: 5 } } } },
      ]),
    ]);
    const r = req({ effort: 'max' });
    const out = await gemini.chat!(r, ctx);
    expect(out).toMatchObject({ text: 'AB', stop: 'end', usage: { input: 3, output: 9 } });
    expect(out.native).toEqual([
      { type: 'thought', summary: [{ type: 'text', text: '**Sketching**\nmore' }], signature: 'SIG' },
      { type: 'model_output', content: [{ type: 'text', text: 'AB' }] },
    ]);
    expect(r.events).toContainEqual({ type: 'thinking', text: 'Sketching' });
    expect(calls[0].body).toMatchObject({ system_instruction: 'SYS', store: false, stream: true });
    const next = fakeContext([sse([{ data: { event_type: 'interaction.completed', interaction: { status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'text', text: 'C' }] }] } } }])]);
    const again = await gemini.chat!(req({ messages: [userMessage('a'), { role: 'assistant', content: [{ type: 'text', text: 'AB' }], native: { provider: 'gemini', payload: out.native } }, userMessage('b')] }), next.ctx);
    expect(again.text).toBe('C');
    expect((next.calls[0].body as { input: Array<{ type: string }> }).input.map((s) => s.type)).toEqual(['user_input', 'thought', 'model_output', 'user_input']);
  });

  it('runs a video job in the background and downloads the file with the key', async () => {
    const { ctx, calls } = fakeContext([
      json({ id: 'int_1', status: 'in_progress' }),
      json({ id: 'int_1', status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'video', uri: 'https://generativelanguage.googleapis.com/v1beta/files/abc', mime_type: 'video/mp4' }] }] }),
      new Response('movie', { headers: { 'content-type': 'video/mp4' } }),
    ]);
    const job = await gemini.submit!({ kind: 'video', model: 'v', prompt: 'p', width: 1080, height: 1920, duration: 6, images: [{ mime: 'image/png', data: 'AA', role: 'start' }] }, ctx);
    expect(job).toMatchObject({ id: 'int_1', status: 'running' });
    expect(calls[0].body).toMatchObject({ background: true, store: true, generation_config: { video_config: { task: 'image_to_video' } }, response_format: { aspect_ratio: '9:16', duration: '6s', resolution: '1080p' } });
    const done = await gemini.poll!(job, ctx);
    expect(done.status).toBe('succeeded');
    const blob = await downloadOutput('gemini', done.outputs[0], ctx);
    expect(await blob.text()).toBe('movie');
    expect(calls[2].url).toBe('https://generativelanguage.googleapis.com/v1beta/files/abc:download?alt=media');
  });

  it('reports a filtered result as a failed job', async () => {
    const { ctx } = fakeContext([json({ id: 'x', status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'text', text: 'I can’t draw that.' }] }] })]);
    expect(await gemini.submit!({ kind: 'image', model: 'i', prompt: 'p' }, ctx)).toMatchObject({ status: 'failed', error: 'I can’t draw that.' });
  });
});

/* ------------------------------------------------------------------ OpenAI-compatible */

const compatible = requireProvider('compatible');
const local = { baseUrl: 'http://localhost:11434/v1/' };

describe('OpenAI-compatible adapter', () => {
  it('streams chat completions and hides printed reasoning', async () => {
    const chunk = (content: string, finish: string | null = null) => ({ data: { model: 'llama', choices: [{ delta: { content }, finish_reason: finish }] } });
    const { ctx, calls } = fakeContext([sse([chunk('<think>hm'), chunk(' ok</think>\nHel'), chunk('lo'), chunk('', 'stop'), { data: '[DONE]' }])], local);
    const r = req();
    expect(await compatible.chat!(r, ctx)).toMatchObject({ text: 'Hello', stop: 'end', model: 'llama' });
    expect(texts(r.events)).toBe('Hello');
    expect(calls[0]).toMatchObject({ url: 'http://localhost:11434/v1/chat/completions', body: { messages: [{ role: 'system', content: 'SYS' }, { role: 'user', content: 'hello' }] } });
    expect(calls[0].body).not.toHaveProperty('max_tokens');
  });

  it('needs a base URL and lists the models of the server', async () => {
    await expect(compatible.chat!(req(), fakeContext([]).ctx)).rejects.toMatchObject({ kind: 'bad_request', message: expect.stringContaining('base URL') });
    const { ctx } = fakeContext([json({ data: [{ id: 'llama3' }, { id: 'flux-dev' }] })], local);
    expect((await compatible.listModels!(ctx)).map((m) => [m.id, m.tasks.includes('image')])).toEqual([['llama3', false], ['flux-dev', true]]);
  });

  it('strips finished and unfinished reasoning', () => {
    expect(stripThinking('<think>a</think>b')).toBe('b');
    expect(stripThinking('<thinking>still going')).toBe('');
    expect(stripThinking('a < b and <think>')).toBe('a < b and <think>');
  });
});

/* ------------------------------------------------------------------ Replicate and Runway */

const replicate = requireProvider('replicate');
const runway = requireProvider('runway');

describe('Replicate adapter', () => {
  const model = (over = {}) => ({ owner: 'lab', name: 'model', is_official: true, latest_version: { id: 'v1', openapi_schema: { components: { schemas: { Input: { type: 'object', required: ['prompt'], properties: { prompt: { type: 'string' }, aspect_ratio: { type: 'string', enum: ['1:1', '16:9'] } } } } } } }, ...over });

  it('runs a model with the inputs its schema asks for', async () => {
    const { ctx, calls } = fakeContext([
      json(model()),
      json({ id: 'p1', status: 'starting' }, 201),
      json({ id: 'p1', status: 'processing', logs: ' 10%|#\n 60%|######' }),
      json({ id: 'p1', status: 'succeeded', output: ['https://replicate.delivery/a/out.webp'] }),
    ]);
    const job = await replicate.submit!({ kind: 'image', model: 'lab/model', prompt: 'p', width: 1920, height: 1080 }, ctx);
    expect(job.status).toBe('queued');
    expect(calls[1]).toMatchObject({ url: 'https://api.replicate.com/v1/models/lab/model/predictions', body: { input: { prompt: 'p', aspect_ratio: '16:9' } } });
    const running = await replicate.poll!(job, ctx);
    expect(running).toMatchObject({ status: 'running', progress: 0.6 });
    expect(await replicate.poll!(running, ctx)).toMatchObject({ status: 'succeeded', outputs: [{ url: 'https://replicate.delivery/a/out.webp', mime: 'image/webp' }] });
  });

  it('uses the version endpoint for community models', async () => {
    const { ctx, calls } = fakeContext([json(model({ name: 'other', is_official: false })), json({ id: 'p', status: 'starting' }, 201)]);
    await replicate.submit!({ kind: 'image', model: 'lab/other', prompt: 'p' }, ctx);
    expect(calls[1]).toMatchObject({ url: 'https://api.replicate.com/v1/predictions', body: { version: 'v1' } });
    await expect(replicate.submit!({ kind: 'image', model: 'nonsense', prompt: 'p' }, ctx)).rejects.toMatchObject({ kind: 'bad_request' });
  });

  it('keeps polling through short outages', async () => {
    const { ctx, calls } = fakeContext([() => Promise.reject(new TypeError('fetch failed')), json({ id: 'p1', status: 'succeeded', output: 'https://replicate.delivery/x.mp4' })]);
    const p = { ...replicate, pollSeconds: 0 };
    const seen: string[] = [];
    const saved = replicate.pollSeconds;
    replicate.pollSeconds = 0;
    try {
      const done = await waitForJob({ provider: p.id, kind: 'video', model: 'lab/model', id: 'p1', status: 'running', outputs: [] }, ctx, { onUpdate: (j) => seen.push(j.status) });
      expect(done.status).toBe('succeeded');
      expect(seen).toEqual(['succeeded']);
      expect(calls).toHaveLength(2);
    } finally {
      replicate.pollSeconds = saved;
    }
  });
});

describe('Runway adapter', () => {
  beforeEach(() => resetRunwayCatalog());

  it('chooses the endpoint from the inputs and reports cost', async () => {
    const { ctx, calls } = fakeContext((c) => {
      if (c.url.includes('model_catalog')) return json({ error: 'nope' }, 500);
      if (c.method === 'POST') return json({ id: 't1', estimatedCost: { credits: 60 } });
      return json({ id: 't1', status: 'SUCCEEDED', output: ['https://cdn.example/x.mp4?sig=1'] });
    });
    const base = { kind: 'video' as const, model: 'gen4.5', prompt: 'p', width: 1920, height: 1080, duration: 5 };
    const text = await runway.submit!(base, ctx);
    const frame = await runway.submit!({ ...base, images: [{ mime: 'image/png', data: 'AA', role: 'start' }] }, ctx);
    const posts = calls.filter((c) => c.method === 'POST');
    expect(posts.map((c) => new URL(c.url).pathname)).toEqual(['/v1/text_to_video', '/v1/image_to_video']);
    expect(posts[0].headers['x-runway-version']).toBe('2024-11-06');
    expect(posts[0].body).toEqual({ model: 'gen4.5', promptText: 'p', ratio: '1280:720', duration: 5 });
    expect(posts[1].body).toMatchObject({ promptImage: 'data:image/png;base64,AA' });
    expect(text.cost).toBe('60 credits');
    expect(await runway.poll!(frame, ctx)).toMatchObject({ status: 'succeeded', cost: '60 credits', outputs: [{ mime: 'video/mp4' }] });
  }, 15000);

  it('offers what the account’s catalog lists', async () => {
    const entry = (path: string, state = 'available') => ({ path, requestName: 'x', state, inputSchema: { type: 'object', properties: { promptText: { type: 'string' } } }, price: { credits: 12, unit: 'credits_per_second' } });
    const { ctx } = fakeContext([json({ models: [{ id: 'new1', name: 'New One', medium: 'video', entries: [entry('/v1/text_to_video')] }, { id: 'locked', name: 'Locked', medium: 'video', entries: [entry('/v1/text_to_video', 'gated')] }, { id: 'talk', name: 'Avatar', medium: 'video', entries: [entry('/v1/avatar')] }] })]);
    expect(await runway.listModels!(ctx)).toEqual([expect.objectContaining({ id: 'new1', label: 'New One', tasks: ['video'], hint: '12 credits per second' })]);
  });
});

/* ------------------------------------------------------------------ errors */

describe('provider errors', () => {
  it('classifies the shapes the services use', () => {
    const kind = (status: number, body: unknown) => errorFromStatus('x', status, body).kind;
    expect(kind(401, { error: { message: 'bad' } })).toBe('auth');
    expect(kind(400, { error: { message: 'API key not valid. Please pass a valid API key.' } })).toBe('auth');
    expect(kind(429, { error: { message: 'slow down' } })).toBe('rate_limit');
    expect(kind(429, { error: { message: 'You exceeded your current quota, insufficient_quota' } })).toBe('quota');
    expect(kind(400, { error: { message: 'Your credit balance is too low' } })).toBe('quota');
    expect(kind(529, '')).toBe('overloaded');
    expect(kind(404, { detail: 'not here' })).toBe('not_found');
    expect(errorFromStatus('x', 422, { error: 'Validation', issues: [{ path: ['ratio'], message: 'bad value' }] }).message).toContain('ratio: bad value');
    expect(errorFromStatus('x', 429, {}, new Headers({ 'retry-after': '7' })).info.retryAfter).toBe(7);
    expect(new AIError('quota', 'x')).toBeInstanceOf(Error);
  });
});

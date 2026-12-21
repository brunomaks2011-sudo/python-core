import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { AI_PROXY_PATH, BrokerError, CREDENTIALS, CredentialBroker, credentialSpec, hostAllowed, hostOf, isPrivateHost } from '../src';
import { createAIMiddleware, rejectReason } from '../src/node/server';

const KEY = 'sk-very-secret-key';
const spec = (p: string) => credentialSpec(p)!;

describe('credential rules', () => {
  it('allows only the provider’s own host over https', () => {
    const openai = spec('openai');
    expect(hostAllowed(openai, 'https://api.openai.com/v1/x')).toBe(true);
    for (const url of ['http://api.openai.com/v1', 'https://api.openai.com.evil.com/', 'https://evil.com/?api.openai.com', 'https://user@api.openai.com/', 'https://api.openai.com:8443/', 'https://api.anthropic.com/', 'file:///etc/passwd', 'javascript:alert(1)', 'nonsense']) {
      expect(hostAllowed(openai, url), url).toBe(false);
    }
  });

  it('ties the compatible key to one host and port', () => {
    const c = spec('compatible');
    const hosts = [hostOf('http://localhost:11434/v1')!];
    expect(hosts).toEqual(['localhost:11434']);
    expect(hostAllowed(c, 'http://localhost:11434/v1/models', hosts)).toBe(true);
    expect(hostAllowed(c, 'http://localhost:9999/v1/models', hosts)).toBe(false);
    expect(hostAllowed(c, 'http://localhost:11434/', [])).toBe(false);
    expect(hostOf('http://example.com/v1')).toBeNull(); // plain http only on private networks
    expect(hostOf('https://openrouter.ai/api/v1')).toBe('openrouter.ai');
    expect(hostOf('ftp://x')).toBeNull();
  });

  it('knows private addresses', () => {
    for (const h of ['localhost', '127.0.0.1', '10.1.2.3', '192.168.0.9', '172.16.0.1', '[::1]', 'nas.local', '169.254.169.254', '0.0.0.0', 'fd12:3456::1']) expect(isPrivateHost(h), h).toBe(true);
    for (const h of ['example.com', '8.8.8.8', '172.32.0.1', 'localhost.evil.com', '11.0.0.1']) expect(isPrivateHost(h), h).toBe(false);
  });

  it('has no key material in the specs', () => {
    for (const c of CREDENTIALS) expect(Object.keys(c)).not.toContain('key');
  });
});

/** Records what leaves the broker. */
function upstream(answer: (url: string, init: RequestInit) => Response) {
  const sent: Array<{ url: string; headers: Headers; init: RequestInit }> = [];
  return {
    sent,
    fetch: async (url: string, init: RequestInit) => {
      sent.push({ url, headers: new Headers(init.headers), init });
      return answer(url, init);
    },
  };
}

const json = (b: unknown, init: ResponseInit = {}) => new Response(JSON.stringify(b), { ...init, headers: { 'content-type': 'application/json', ...(init.headers as Record<string, string>) } });

describe('credential broker', () => {
  it('adds the stored key and drops whatever the caller sent', async () => {
    const up = upstream(() => json({ ok: 1 }, { headers: { 'set-cookie': 'a=b', 'request-id': 'r1' } }));
    const b = new CredentialBroker({ credential: () => KEY, fetch: up.fetch });
    const res = await b.request({ provider: 'openai', url: 'https://api.openai.com/v1/responses', method: 'POST', body: new Uint8Array([1]), headers: { Authorization: 'Bearer stolen', Cookie: 'x', Origin: 'http://evil', 'X-Nexus-Key': 'k', 'content-type': 'application/json', 'openai-beta': 'x' } });
    const h = up.sent[0].headers;
    expect(h.get('authorization')).toBe(`Bearer ${KEY}`);
    expect(h.get('content-type')).toBe('application/json');
    expect(h.get('openai-beta')).toBe('x');
    for (const n of ['cookie', 'origin', 'x-nexus-key']) expect(h.get(n)).toBeNull();
    expect(res.headers.get('set-cookie')).toBeNull();
    expect(res.headers.get('request-id')).toBe('r1');
  });

  it('refuses foreign hosts before looking at the key', async () => {
    const up = upstream(() => json({}));
    let asked = 0;
    const b = new CredentialBroker({ credential: () => (asked++, KEY), fetch: up.fetch });
    await expect(b.request({ provider: 'openai', url: 'https://evil.com/' })).rejects.toMatchObject({ code: 'host_not_allowed' });
    await expect(b.request({ provider: 'nobody', url: 'https://evil.com/' })).rejects.toMatchObject({ code: 'unknown_provider' });
    await expect(b.request({ provider: 'openai', url: 'https://api.openai.com/', method: 'PATCH' })).rejects.toMatchObject({ code: 'method_not_allowed' });
    expect(asked).toBe(0);
    expect(up.sent).toHaveLength(0);
  });

  it('never sends the key along with a redirect to another host', async () => {
    const up = upstream((url) => (url.includes('runwayml') ? new Response(null, { status: 302, headers: { location: 'https://files.example/x.mp4' } }) : new Response('file')));
    const b = new CredentialBroker({ credential: () => KEY, fetch: up.fetch });
    expect(await (await b.request({ provider: 'runway', url: 'https://api.dev.runwayml.com/v1/x' })).text()).toBe('file');
    expect(up.sent[0].headers.get('authorization')).toBe(`Bearer ${KEY}`);
    expect([...up.sent[1].headers.keys()]).not.toContain('authorization');
    expect(up.sent.every((s) => s.init.redirect === 'manual')).toBe(true);
    // a request with a body must not leave the provider at all, nor may one reach the local network
    await expect(b.request({ provider: 'runway', url: 'https://api.dev.runwayml.com/v1/x', method: 'POST', body: new Uint8Array([1]) })).rejects.toBeInstanceOf(BrokerError);
    const inward = new CredentialBroker({ credential: () => KEY, fetch: upstream(() => new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/latest/meta-data' } })).fetch });
    await expect(inward.request({ provider: 'runway', url: 'https://api.dev.runwayml.com/v1/x' })).rejects.toMatchObject({ code: 'host_not_allowed' });
  });

  it('downloads only files the same provider returned, without credentials', async () => {
    const file = 'https://cdn.example/out.mp4?sig=1';
    const up = upstream((url) => (url.includes('api.') ? json({ output: [file], nested: { u: 'http://192.168.0.1/admin' } }) : new Response('movie')));
    const b = new CredentialBroker({ credential: () => KEY, fetch: up.fetch });
    await expect(b.download('runway', file)).rejects.toMatchObject({ code: 'url_not_allowed' });
    await b.request({ provider: 'runway', url: 'https://api.dev.runwayml.com/v1/tasks/1' });
    expect(await (await b.download('runway', file)).text()).toBe('movie');
    expect([...up.sent.at(-1)!.headers.keys()]).toEqual([]);
    await expect(b.download('replicate', file)).rejects.toMatchObject({ code: 'url_not_allowed' });
    await expect(b.download('runway', 'http://192.168.0.1/admin')).rejects.toMatchObject({ code: 'url_not_allowed' });
  });

  it('works without a key only where keys are optional', async () => {
    const up = upstream(() => json({}));
    const b = new CredentialBroker({ credential: () => null, compatibleHosts: () => ['localhost:11434'], fetch: up.fetch });
    await expect(b.request({ provider: 'openai', url: 'https://api.openai.com/v1/models' })).rejects.toMatchObject({ code: 'no_key' });
    await b.request({ provider: 'compatible', url: 'http://localhost:11434/v1/models' });
    expect(up.sent[0].headers.get('authorization')).toBeNull();
  });

  it('merges beta flags of a sign-in token with those of the request', async () => {
    const up = upstream(() => json({}));
    const b = new CredentialBroker({ credential: () => ({ headers: { authorization: 'Bearer T', 'anthropic-beta': 'oauth' } }), fetch: up.fetch });
    await b.request({ provider: 'anthropic', url: 'https://api.anthropic.com/v1/messages', method: 'POST', headers: { 'x-api-key': 'placeholder', 'anthropic-beta': 'one,two' } });
    const h = up.sent[0].headers;
    expect(h.get('anthropic-beta')).toBe('one,two,oauth');
    expect(h.get('authorization')).toBe('Bearer T');
    expect(h.get('x-api-key')).toBeNull();
  });
});

describe('local AI server', () => {
  let server: http.Server | null = null;
  afterEach(() => server?.close());

  async function start(env: Record<string, string>, up = upstream(() => json({ hello: 1 }))) {
    const mw = createAIMiddleware({ env: env as NodeJS.ProcessEnv, fetch: up.fetch, login: null });
    server = http.createServer((q, s) => void mw(q, s, () => s.writeHead(404).end('app')));
    await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
    const base = `http://localhost:${(server.address() as AddressInfo).port}`;
    const call = (path: string, headers: Record<string, string> = {}, init: RequestInit = {}) => fetch(`${base}${AI_PROXY_PATH}/${path}`, { ...init, headers: { 'x-nexus-client': 'studio', ...headers } });
    return { base, call, up };
  }
  const to = (provider: string, url: string, method = 'GET') => ({ 'x-nexus-provider': provider, 'x-nexus-url': encodeURIComponent(url), 'x-nexus-method': method });

  it('says which services have a key, never the key', async () => {
    const { call } = await start({ OPENAI_API_KEY: KEY, REPLICATE_API_TOKEN: '  ', NEXUS_COMPATIBLE_BASE_URL: 'http://localhost:11434/v1' });
    const body = await (await call('status')).text();
    expect(JSON.parse(body)).toEqual({ version: 1, providers: { openai: 'env' }, compatibleBaseUrl: 'http://localhost:11434/v1' });
    expect(body).not.toContain(KEY);
  });

  it('forwards requests with the environment’s key and streams the answer', async () => {
    const up = upstream(() => new Response(new ReadableStream({ start: (c) => (c.enqueue(new TextEncoder().encode('data: 1\n\n')), c.close()) }), { headers: { 'content-type': 'text/event-stream' } }));
    const { call } = await start({ OPENAI_API_KEY: KEY }, up);
    const res = await call('request', { ...to('openai', 'https://api.openai.com/v1/responses', 'POST'), 'x-nexus-headers': encodeURIComponent(JSON.stringify({ 'content-type': 'application/json', authorization: 'Bearer x' })) }, { method: 'POST', body: '{"a":"ž"}' });
    expect(await res.text()).toBe('data: 1\n\n');
    expect(res.headers.get('content-type')).toBe('text/event-stream');
    expect(up.sent[0].headers.get('authorization')).toBe(`Bearer ${KEY}`);
    expect(new TextDecoder().decode(up.sent[0].init.body as Uint8Array)).toBe('{"a":"ž"}');
  });

  it('refuses other hosts and services without a key', async () => {
    const { call, up } = await start({ OPENAI_API_KEY: KEY });
    const foreign = await call('request', to('openai', 'https://evil.example/collect'), { method: 'POST' });
    expect(foreign.status).toBe(403);
    expect((await foreign.json()).error.code).toBe('host_not_allowed');
    const none = await call('request', to('runway', 'https://api.dev.runwayml.com/v1/x'), { method: 'POST' });
    expect(none.status).toBe(401);
    expect((await none.json()).error).toMatchObject({ code: 'no_key', message: expect.stringContaining('RUNWAYML_API_SECRET') });
    expect(up.sent).toHaveLength(0);
  });

  it('answers only the app’s own page', async () => {
    const { base, call } = await start({ OPENAI_API_KEY: KEY });
    expect((await fetch(`${base}${AI_PROXY_PATH}/status`)).status).toBe(403); // no client header
    expect((await call('status', { origin: 'https://evil.example' })).status).toBe(403);
    expect((await call('status', { 'sec-fetch-site': 'cross-site' })).status).toBe(403);
    expect((await call('status', { origin: base })).status).toBe(200);
    // no CORS headers, so a browser never lets another site read or even send this
    const pre = await call('status', { origin: 'https://evil.example', 'access-control-request-headers': 'x-nexus-client' }, { method: 'OPTIONS' });
    expect(pre.headers.get('access-control-allow-origin')).toBeNull();
    // DNS rebinding: the connection is local but the page came from another name
    const status = await new Promise<number>((resolve) => http.get({ host: '127.0.0.1', port: new URL(base).port, path: `${AI_PROXY_PATH}/status`, headers: { host: 'evil.example', 'x-nexus-client': 'studio' } }, (r) => resolve(r.statusCode!)));
    expect(status).toBe(403);
    expect(rejectReason({ headers: { host: 'localhost:1', 'x-nexus-client': 'studio' }, socket: { remoteAddress: '192.168.1.5' } })).toMatch(/this computer/);
    // everything else belongs to the app
    expect(await (await fetch(`${base}/index.html`)).text()).toBe('app');
  });

  it('uses a session key from the page without storing it', async () => {
    const { call, up } = await start({});
    await call('request', { ...to('runway', 'https://api.dev.runwayml.com/v1/x'), 'x-nexus-key': 'typed-key' }, { method: 'POST' });
    expect(up.sent[0].headers.get('authorization')).toBe('Bearer typed-key');
    expect((await (await call('status')).json()).providers).toEqual({});
    expect((await call('request', to('runway', 'https://api.dev.runwayml.com/v1/x'), { method: 'POST' })).status).toBe(401);
  });
});

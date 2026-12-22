import { describe, expect, it } from 'vitest';
import { AI_PROXY_ERROR, AI_PROXY_PATH, localServerOf, WebAccess, type ProxyStatus } from '../src';
import { json } from './helpers';

const KEY = 'sk-session-secret';
const SERVER = 'http://localhost:5173';

/** Web access with a record of everything that leaves the page. */
function setup(opts: { server?: Partial<ProxyStatus> | Response | null; answer?: (url: string) => Response } = {}) {
  const sent: Array<{ url: string; headers: Headers; init: RequestInit; body: string }> = [];
  const access = new WebAccess({
    server: opts.server ? SERVER : null,
    fetch: async (input, init = {}) => {
      const url = String(input);
      if (url === `${SERVER}${AI_PROXY_PATH}/status`) return opts.server instanceof Response ? opts.server.clone() : json({ version: 1, providers: {}, compatibleBaseUrl: null, ...opts.server });
      sent.push({ url, headers: new Headers(init.headers), init, body: init.body ? new TextDecoder().decode(init.body as ArrayBuffer) : '' });
      return opts.answer?.(url) ?? json({ ok: true });
    },
  });
  return { access, sent };
}

const everything = (sent: ReturnType<typeof setup>['sent']) => JSON.stringify(sent.map((s) => [s.url, [...s.headers], s.body]));

describe('AI services from a web page', () => {
  it('sends a session key straight to its service, and nothing else about the user', async () => {
    const { access, sent } = setup();
    access.setKey('OPENAI_API_KEY', `  ${KEY} `);
    expect(await access.source('openai')).toBe('session');
    await access.fetchFor('openai')('https://api.openai.com/v1/responses', { method: 'POST', body: '{"a":1}', headers: { 'content-type': 'application/json', authorization: 'Bearer from-elsewhere', 'x-api-key': 'other' } });
    expect(sent[0].url).toBe('https://api.openai.com/v1/responses');
    expect(sent[0].headers.get('authorization')).toBe(`Bearer ${KEY}`);
    expect(sent[0].headers.get('x-api-key')).toBeNull();
    expect(sent[0].body).toBe('{"a":1}');
    // no cookies, no address of the page, and a key never follows a redirect
    expect(sent[0].init).toMatchObject({ credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error' });
  });

  it('keeps a key away from every other host', async () => {
    const { access, sent } = setup();
    access.setKey('OPENAI_API_KEY', KEY);
    for (const url of ['https://api.openai.com.evil.example/v1', 'https://evil.example/', 'http://api.openai.com/v1', 'https://api.anthropic.com/v1/messages']) {
      await expect(access.fetchFor('openai')(url), url).rejects.toMatchObject({ kind: 'bad_request' });
    }
    await expect(access.fetchFor('nobody')('https://api.openai.com/')).rejects.toMatchObject({ kind: 'unsupported' });
    expect(sent).toEqual([]);
  });

  it('reaches a compatible endpoint only at the address set for it', async () => {
    const { access, sent } = setup();
    const url = 'http://localhost:11434/v1/chat/completions';
    await expect(access.fetchFor('compatible')(url)).rejects.toMatchObject({ kind: 'bad_request' });
    access.setCompatibleHosts(['localhost:11434']);
    await access.fetchFor('compatible')(url); // such servers often need no key
    expect(sent[0].headers.get('authorization')).toBeNull();
    access.setKey('NEXUS_COMPATIBLE_API_KEY', KEY);
    await access.fetchFor('compatible')(url);
    expect(sent[1].headers.get('authorization')).toBe(`Bearer ${KEY}`);
    await expect(access.fetchFor('compatible')('http://localhost:8080/v1')).rejects.toMatchObject({ kind: 'bad_request' });
  });

  it('says what to do when there is no key, or the service refuses web pages', async () => {
    const { access, sent } = setup();
    expect(await access.source('openai')).toBeNull();
    await expect(access.fetchFor('openai')('https://api.openai.com/v1/models')).rejects.toMatchObject({ kind: 'no_key', message: expect.stringMatching(/Settings/) });
    access.setKey('RUNWAYML_API_SECRET', KEY);
    await expect(access.fetchFor('runway')('https://api.dev.runwayml.com/v1/tasks/1')).rejects.toMatchObject({ kind: 'unsupported', message: expect.stringMatching(/desktop app/) });
    access.setKey('RUNWAYML_API_SECRET', ' ');
    expect(await access.source('runway')).toBeNull();
    expect(sent).toEqual([]);
  });

  it('asks the local server for services it holds the key of', async () => {
    const { access, sent } = setup({ server: { providers: { runway: 'env', anthropic: 'login' } } });
    expect(await access.source('runway')).toBe('env');
    expect(await access.source('anthropic')).toBe('login');
    await access.fetchFor('runway')('https://api.dev.runwayml.com/v1/text_to_video', { method: 'POST', body: '{"p":1}', headers: { 'x-runway-version': '2024-11-06', authorization: 'Bearer from-elsewhere' } });
    const [r] = sent;
    expect(r.url).toBe(`${SERVER}${AI_PROXY_PATH}/request`);
    expect(r.init.method).toBe('POST');
    expect(decodeURIComponent(r.headers.get('x-nexus-url')!)).toBe('https://api.dev.runwayml.com/v1/text_to_video');
    expect(r.headers.get('x-nexus-method')).toBe('POST');
    expect(JSON.parse(decodeURIComponent(r.headers.get('x-nexus-headers')!))).toMatchObject({ 'x-runway-version': '2024-11-06' });
    expect(r.headers.get('x-nexus-key')).toBeNull();
    expect(r.body).toBe('{"p":1}');
    expect(everything(sent)).not.toContain('from-elsewhere');
  });

  it('passes a session key through the server for services that refuse web pages', async () => {
    const { access, sent } = setup({ server: {} });
    access.setKey('REPLICATE_API_TOKEN', KEY);
    await access.fetchFor('replicate')('https://api.replicate.com/v1/predictions');
    expect(sent[0].url).toBe(`${SERVER}${AI_PROXY_PATH}/request`);
    expect(decodeURIComponent(sent[0].headers.get('x-nexus-key')!)).toBe(KEY);
  });

  it('uses the server for its own compatible endpoint only', async () => {
    const { access, sent } = setup({ server: { compatibleBaseUrl: 'http://localhost:1234/v1' } });
    access.setCompatibleHosts(['localhost:1234', 'localhost:9999']);
    await access.fetchFor('compatible')('http://localhost:1234/v1/models');
    await access.fetchFor('compatible')('http://localhost:9999/v1/models');
    expect(sent.map((s) => s.url)).toEqual([`${SERVER}${AI_PROXY_PATH}/request`, 'http://localhost:9999/v1/models']);
  });

  it('tells its own failures from those of the service', async () => {
    const failing = (code: string) => setup({ server: { providers: { runway: 'env' } }, answer: () => json({ error: { message: `about ${code}` } }, 502, { [AI_PROXY_ERROR]: code }) }).access.fetchFor('runway')('https://api.dev.runwayml.com/v1/x');
    await expect(failing('no_key')).rejects.toMatchObject({ kind: 'no_key', message: 'about no_key' });
    await expect(failing('proxy_error')).rejects.toMatchObject({ kind: 'network' });
    await expect(failing('host_not_allowed')).rejects.toMatchObject({ kind: 'bad_request' });
    // a failure of the service itself comes back as it is
    const { access } = setup({ server: { providers: { runway: 'env' } }, answer: () => json({ error: 'busy' }, 429) });
    expect((await access.fetchFor('runway')('https://api.dev.runwayml.com/v1/x')).status).toBe(429);
  });

  it('downloads results without any credentials', async () => {
    const direct = setup({ answer: () => new Response('bytes') });
    direct.access.setKey('OPENAI_API_KEY', KEY);
    expect(await (await direct.access.download('openai', 'https://files.example/a.png')).text()).toBe('bytes');
    expect(direct.sent[0].init.credentials).toBe('omit');
    const proxied = setup({ server: {}, answer: () => new Response('bytes') });
    proxied.access.setKey('REPLICATE_API_TOKEN', KEY);
    await proxied.access.download('replicate', 'https://files.example/a.mp4');
    expect(proxied.sent[0].url).toBe(`${SERVER}${AI_PROXY_PATH}/download`);
    expect(everything([...direct.sent, ...proxied.sent])).not.toContain(KEY);
    await expect(setup({ answer: () => new Response('', { status: 404 }) }).access.download('compatible', 'https://files.example/gone')).rejects.toMatchObject({ kind: 'server' });
  });

  it('does not take other servers for the local one', async () => {
    for (const other of [new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } }), json({ version: 2, providers: { openai: 'env' } }), new Response('', { status: 404 })]) {
      expect(await setup({ server: other }).access.server()).toBeNull();
    }
    const at = (href: string) => localServerOf(new URL(href) as unknown as Location);
    expect(at('http://localhost:5173/')).toBe('http://localhost:5173');
    expect(at('http://127.0.0.1:4310/x')).toBe('http://127.0.0.1:4310');
    expect(at('https://studio.example/')).toBeNull();
    expect(at('http://localhost.evil.example/')).toBeNull();
    expect(at('file:///index.html')).toBeNull();
  });
});

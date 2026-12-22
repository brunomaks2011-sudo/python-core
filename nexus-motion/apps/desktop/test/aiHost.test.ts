import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AIHost, type AIRequest, type WireHead } from '../src/aiHost';
import { Secrets, type SecretFile } from '../src/secrets';
import { JsonFile } from '../src/store';
import { tempDir } from './helpers';

let server: Server;
let host: string;
let answer: (req: IncomingMessage, res: ServerResponse) => void;
let seen: IncomingMessage[] = [];
let ai: AIHost;

beforeAll(async () => {
  server = createServer((req, res) => {
    seen.push(req);
    answer(req, res);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});

beforeEach(async () => {
  seen = [];
  const secrets = new Secrets({ file: new JsonFile(join(await tempDir(), 'k.json'), () => ({})) as SecretFile, store: { available: async () => false, encrypt: async () => Buffer.alloc(0), decrypt: async () => ({ text: '', renew: false }) }, env: { ANTHROPIC_API_KEY: '' }, envHost: null });
  await secrets.set('NEXUS_COMPATIBLE_API_KEY', 'the-key');
  await secrets.setCompatibleHost(host);
  ai = new AIHost({ secrets, login: async () => null, fetch: (url, init) => fetch(url, init) });
  ai.setCompatibleHosts([host]);
});

const req = (o: Partial<AIRequest> = {}): AIRequest => ({ id: '1', provider: 'compatible', url: `http://${host}/v1/models`, method: 'GET', headers: {}, body: null, ...o });

/** Run a request to its end. */
async function run(r: AIRequest) {
  const chunks: string[] = [];
  let head!: WireHead;
  const error = await new Promise<string | undefined>((done) => {
    void ai.request(r, (c) => chunks.push(Buffer.from(c).toString()), done).then((h) => {
      head = h;
      if ('error' in h) done(undefined);
    });
  });
  return { head, chunks, error };
}

describe('AI requests of the page', () => {
  it('get the key here, and stream back in parts', async () => {
    answer = (_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'x-request-id': 'r1', 'set-cookie': 'a=b' });
      res.write('data: 1\n\n');
      setTimeout(() => res.end('data: 2\n\n'), 40);
    };
    const r = await run(req({ method: 'POST', body: new TextEncoder().encode('{}'), headers: { 'content-type': 'application/json', authorization: 'Bearer forged' } }));
    expect(r.head).toMatchObject({ status: 200, headers: { 'content-type': 'text/event-stream', 'x-request-id': 'r1' } });
    expect((r.head as { headers: object }).headers).not.toHaveProperty('set-cookie');
    expect(r.chunks).toEqual(['data: 1\n\n', 'data: 2\n\n']);
    expect(r.error).toBeUndefined();
    expect(seen[0].headers.authorization).toBe('Bearer the-key');
    expect(JSON.stringify(r)).not.toContain('the-key');
  });

  it('are refused for other addresses, and without a key', async () => {
    expect((await run(req({ url: 'http://127.0.0.1:1/v1/models' }))).head).toMatchObject({ error: { code: 'host_not_allowed' } });
    expect((await run(req({ provider: 'openai', url: `http://${host}/v1/models` }))).head).toMatchObject({ error: { code: 'host_not_allowed' } });
    expect((await run(req({ provider: 'anthropic', url: 'https://api.anthropic.com/v1/models' }))).head).toMatchObject({ error: { code: 'no_key' } });
    expect((await run(req({ provider: 'nobody' }))).head).toMatchObject({ error: { code: 'unknown_provider' } });
    expect(seen).toHaveLength(0);
  });

  it('can be stopped while the answer arrives', async () => {
    let closed = false;
    answer = (_req, res) => {
      res.on('close', () => (closed = true));
      res.writeHead(200);
      res.write('first');
    };
    const chunks: string[] = [];
    const ended = new Promise<string | undefined>((done) => {
      void ai.request(req(), (c) => {
        chunks.push(Buffer.from(c).toString());
        ai.abort('1');
      }, done);
    });
    expect(await ended).toBe('Stopped');
    expect(chunks).toEqual(['first']);
    await new Promise((r) => setTimeout(r, 50));
    expect(closed).toBe(true);
    ai.abort('1');
  });

  it('say in plain words why a service cannot be reached', async () => {
    const failing = (message: string) => new AIHost({ secrets: { get: async () => ({ key: 'k', source: 'env' }) } as unknown as Secrets, login: async () => null, fetch: async () => Promise.reject(new Error(message)) });
    ai = failing('net::ERR_INTERNET_DISCONNECTED');
    expect((await run(req({ provider: 'openai', url: 'https://api.openai.com/v1/models' }))).head).toEqual({ error: { code: 'network', message: 'Could not reach the service: this computer is offline.' } });
    ai = failing('net::ERR_CERT_AUTHORITY_INVALID');
    expect((await run(req({ provider: 'openai', url: 'https://api.openai.com/v1/models' }))).head).toMatchObject({ error: { message: 'Could not reach the service: its certificate is not trusted.' } });
  });
});

describe('downloads', () => {
  it('are possible only for addresses the service returned', async () => {
    answer = (r, res) => {
      if (r.url === '/v1/result') return void res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ url: `http://${host}/files/a.png` }));
      res.writeHead(200, { 'content-type': 'image/png; x=1' }).end(Buffer.from([1, 2, 3]));
    };
    const link = `http://${host}/files/a.png`;
    expect(await ai.download({ id: 'd', provider: 'compatible', url: link })).toMatchObject({ error: { code: 'url_not_allowed' } });
    await run(req({ url: `http://${host}/v1/result` }));
    const r = await ai.download({ id: 'd', provider: 'compatible', url: link });
    expect(r).toEqual({ mime: 'image/png', bytes: new Uint8Array([1, 2, 3]) });
  });
});

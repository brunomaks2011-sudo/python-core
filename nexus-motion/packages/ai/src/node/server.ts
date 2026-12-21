/**
 * Local HTTP front of the credential broker for the web edition (`npm run dev:web`,
 * `npm run preview`). The page asks this server, on its own origin, to perform provider
 * requests; keys from environment variables stay in this process.
 *
 * It is not a public proxy. It answers only
 *   - connections from this computer, addressed to localhost (no DNS rebinding),
 *   - from the app's own page (same origin, plus a header other sites cannot send
 *     without a CORS preflight, which is never granted),
 *   - for the hosts of known AI services.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import { BrokerError, CredentialBroker, type Credential } from '../broker';
import { CREDENTIALS, hostOf, type CredentialSpec } from '../credentials';
import { AI_PROXY_ERROR, AI_PROXY_PATH, type ProxyStatus } from '../proxyProtocol';
import { createAnthropicLogin } from './anthropicLogin';

export interface AIServerOptions {
  env?: NodeJS.ProcessEnv;
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
  /** Tests turn the sign-in lookup off. */
  login?: (() => Promise<Credential | null>) | null;
}

const MAX_BODY = 64 * 1024 * 1024;

const loopback = (addr: string | undefined) => !!addr && (/^(::ffff:)?127\./.test(addr) || addr === '::1');

/** Why a request is refused, or null when it comes from the app's own page. */
export function rejectReason(req: Pick<IncomingMessage, 'headers'> & { socket: { remoteAddress?: string } }): string | null {
  if (!loopback(req.socket.remoteAddress)) return 'only this computer may use the AI proxy';
  const host = req.headers.host ?? '';
  const hostname = host.replace(/:\d+$/, '').toLowerCase();
  if (!['localhost', '127.0.0.1', '[::1]'].includes(hostname)) return 'unexpected host name';
  const origin = req.headers.origin;
  if (origin && origin !== `http://${host}` && origin !== `https://${host}`) return 'cross-origin request';
  const site = req.headers['sec-fetch-site'];
  if (site && site !== 'same-origin') return 'cross-site request';
  if (req.headers['x-nexus-client'] !== 'studio') return 'missing client header';
  return null;
}

async function readBody(req: IncomingMessage): Promise<Uint8Array | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > MAX_BODY) throw Object.assign(new Error('Request is too large'), { status: 413 });
    chunks.push(c as Buffer);
  }
  return size ? new Uint8Array(Buffer.concat(chunks)) : null;
}

const header = (req: IncomingMessage, name: string): string => {
  const v = req.headers[name];
  try {
    return typeof v === 'string' ? decodeURIComponent(v) : '';
  } catch {
    return '';
  }
};

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

function fail(res: ServerResponse, status: number, code: string, message: string) {
  res.setHeader(AI_PROXY_ERROR, code);
  json(res, status, { error: { code, message } });
}

function pipe(up: Response, res: ServerResponse) {
  const headers: Record<string, string> = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
  up.headers.forEach((v, k) => (headers[k] = v));
  res.writeHead(up.status, headers);
  if (!up.body) return res.end();
  const body = Readable.fromWeb(up.body as import('node:stream/web').ReadableStream);
  body.on('error', () => res.destroy());
  body.pipe(res);
}

/** Connect-style middleware; pass everything that is not for the proxy to `next`. */
export function createAIMiddleware(opts: AIServerOptions = {}) {
  const env = opts.env ?? process.env;
  const login = opts.login === undefined ? createAnthropicLogin() : opts.login;
  const compatible = env.NEXUS_COMPATIBLE_BASE_URL?.trim() || null;
  const compatibleHost = compatible ? hostOf(compatible) : null;
  const key = (spec: CredentialSpec) => env[spec.envVar]?.trim() || null;
  const broker = new CredentialBroker({
    credential: async (spec) => key(spec) ?? (spec.provider === 'anthropic' && login ? await login() : null),
    compatibleHosts: () => (compatibleHost ? [compatibleHost] : []),
    fetch: opts.fetch,
  });

  return async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const path = (req.url ?? '').split('?')[0];
    if (!path.startsWith(`${AI_PROXY_PATH}/`)) return next();
    const why = rejectReason(req);
    if (why) return fail(res, 403, 'forbidden', `The local AI proxy refused the request: ${why}.`);
    const ac = new AbortController();
    res.on('close', () => ac.abort());
    try {
      if (path === `${AI_PROXY_PATH}/status`) {
        const providers: ProxyStatus['providers'] = {};
        for (const c of CREDENTIALS) {
          if (key(c)) providers[c.provider] = 'env';
          else if (c.provider === 'anthropic' && login && (await login())) providers[c.provider] = 'login';
        }
        return json(res, 200, { version: 1, providers, compatibleBaseUrl: compatibleHost ? compatible : null } satisfies ProxyStatus);
      }
      if (req.method !== 'POST') return fail(res, 405, 'method_not_allowed', 'Use POST.');
      const provider = header(req, 'x-nexus-provider');
      const url = header(req, 'x-nexus-url');
      if (path === `${AI_PROXY_PATH}/download`) return pipe(await broker.download(provider, url, ac.signal), res);
      if (path === `${AI_PROXY_PATH}/request`) {
        const headers = JSON.parse(header(req, 'x-nexus-headers') || '{}') as Record<string, string>;
        const up = await broker.request({ provider, url, method: header(req, 'x-nexus-method') || 'GET', headers, body: await readBody(req), signal: ac.signal, sessionKey: header(req, 'x-nexus-key') || undefined });
        return pipe(up, res);
      }
      fail(res, 404, 'not_found', 'Unknown proxy path.');
    } catch (err) {
      if (res.headersSent || ac.signal.aborted) return void res.destroy();
      if (err instanceof BrokerError) return fail(res, err.code === 'no_key' ? 401 : 403, err.code, err.message);
      const status = (err as { status?: number }).status ?? 502;
      const cause = (err as { cause?: { message?: string } }).cause?.message;
      fail(res, status, 'proxy_error', status === 413 ? 'The request is too large.' : `Could not reach the service${cause ? ` (${cause})` : ''}.`);
    }
  };
}

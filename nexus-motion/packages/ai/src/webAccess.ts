/**
 * How the web edition reaches AI services.
 *
 *  - A key typed in for the session goes straight to the service, if the service accepts
 *    requests from web pages.
 *  - Services that do not, and keys that only the local server holds (environment
 *    variables, `ant auth login`), go through that server: see node/server.ts.
 *
 * Session keys live in this object only. They are never written anywhere.
 */
import { CREDENTIAL_HEADERS, credentialHeader, credentialSpec, hostAllowed, hostOf } from './credentials';
import { AIError, type AIErrorKind } from './errors';
import { AI_PROXY_ERROR, AI_PROXY_PATH, type ProxyStatus } from './proxyProtocol';
import type { FetchLike } from './types';

export interface WebAccessOptions {
  /** Origin of the page when it may come from the local server, else null. */
  server: string | null;
  fetch?: FetchLike;
}

export type KeySource = 'env' | 'login' | 'session';

/** Pages opened from this computer may have the local server behind them. */
export function localServerOf(location: Pick<Location, 'hostname' | 'origin' | 'protocol'>): string | null {
  return /^https?:$/.test(location.protocol) && ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) ? location.origin : null;
}

const PROXY_ERRORS: Record<string, AIErrorKind> = { no_key: 'no_key', proxy_error: 'network', url_not_allowed: 'not_found' };

export class WebAccess {
  private readonly keys = new Map<string, string>();
  private compatibleHosts: string[] = [];
  private status: Promise<ProxyStatus | null> | null = null;

  constructor(private readonly opts: WebAccessOptions) {}

  private send(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    return this.opts.fetch ? this.opts.fetch(input, init) : fetch(input, init);
  }

  setKey(envVar: string, value: string): void {
    if (value.trim()) this.keys.set(envVar, value.trim());
    else this.keys.delete(envVar);
  }

  setCompatibleHosts(hosts: string[]): void {
    this.compatibleHosts = hosts;
  }

  /** What the local server offers. Null without one. */
  server(refresh = false): Promise<ProxyStatus | null> {
    if (!this.opts.server) return Promise.resolve(null);
    if (!this.status || refresh) {
      this.status = this.send(`${this.opts.server}${AI_PROXY_PATH}/status`, { headers: { 'x-nexus-client': 'studio' }, cache: 'no-store' })
        // other servers answer unknown paths with a page
        .then(async (r) => (r.ok && r.headers.get('content-type')?.includes('application/json') ? ((await r.json()) as ProxyStatus) : null))
        .then((s) => (s?.version === 1 ? s : null))
        .catch(() => null);
    }
    return this.status;
  }

  async source(provider: string): Promise<KeySource | null> {
    const spec = credentialSpec(provider);
    if (spec && this.keys.has(spec.envVar)) return 'session';
    return (await this.server())?.providers[provider] ?? null;
  }

  private async route(provider: string, url: string | null): Promise<{ via: 'direct' | 'server'; key?: string }> {
    const spec = credentialSpec(provider);
    if (!spec) throw new AIError('unsupported', `Unknown AI service “${provider}”.`, { provider });
    const key = this.keys.get(spec.envVar);
    const server = await this.server();
    if (provider === 'compatible') {
      // the local server reaches its own endpoint without the browser's cross-origin rules
      const own = server?.compatibleBaseUrl ? hostOf(server.compatibleBaseUrl) : null;
      return { via: own && (!url || hostOf(url) === own) ? 'server' : 'direct', key };
    }
    if (key) {
      if (spec.browser) return { via: 'direct', key };
      if (server) return { via: 'server', key };
      throw new AIError('unsupported', `${spec.label} does not accept requests from web pages. Use the desktop app, or run NEXUS MOTION on this computer with “npm run dev:web”.`, { provider });
    }
    if (server?.providers[provider]) return { via: 'server' };
    if (spec.optional) return { via: 'direct' };
    throw new AIError('no_key', `No ${spec.label} API key is set. Add one in Settings ▸ AI Providers.`, { provider });
  }

  private async viaServer(path: 'request' | 'download', provider: string, url: string, extra: Record<string, string>, init: RequestInit): Promise<Response> {
    const res = await this.send(`${this.opts.server}${AI_PROXY_PATH}/${path}`, {
      ...init,
      method: 'POST',
      cache: 'no-store',
      headers: { 'x-nexus-client': 'studio', 'x-nexus-provider': encodeURIComponent(provider), 'x-nexus-url': encodeURIComponent(url), ...extra },
    });
    const code = res.headers.get(AI_PROXY_ERROR);
    if (!code) return res;
    const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
    throw new AIError(PROXY_ERRORS[code] ?? 'bad_request', body?.error?.message ?? 'The local AI proxy could not complete the request.', { provider, status: res.status });
  }

  /** A fetch for one service. Callers never see or set credentials. */
  fetchFor(provider: string): FetchLike {
    return async (input, init) => {
      const req = new Request(input, init);
      const spec = credentialSpec(provider);
      const { via, key } = await this.route(provider, req.url);
      const headers = new Headers(req.headers);
      for (const h of CREDENTIAL_HEADERS) headers.delete(h);
      const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : await req.arrayBuffer();
      if (via === 'server') {
        const plain: Record<string, string> = {};
        headers.forEach((v, k) => (plain[k] = v));
        return this.viaServer(
          'request',
          provider,
          req.url,
          { 'x-nexus-method': req.method, 'x-nexus-headers': encodeURIComponent(JSON.stringify(plain)), ...(key ? { 'x-nexus-key': encodeURIComponent(key) } : {}) },
          { body: body?.byteLength ? body : undefined, signal: req.signal },
        );
      }
      if (!spec || !hostAllowed(spec, req.url, provider === 'compatible' ? this.compatibleHosts : [])) {
        throw new AIError('bad_request', `Refusing to send ${spec?.label ?? provider} requests to ${new URL(req.url).host}.`, { provider });
      }
      if (key) {
        const [name, value] = credentialHeader(spec, key);
        headers.set(name, value);
      }
      if (provider === 'anthropic') headers.set('anthropic-dangerous-direct-browser-access', 'true');
      return this.send(req.url, { method: req.method, headers, body: body?.byteLength ? body : undefined, signal: req.signal, credentials: 'omit', referrerPolicy: 'no-referrer', redirect: req.method === 'GET' ? 'follow' : 'error' });
    };
  }

  /** Fetch a generated file. No credentials are attached. */
  async download(provider: string, url: string, signal?: AbortSignal): Promise<Blob> {
    const { via } = await this.route(provider, null);
    let res: Response;
    if (via === 'server') res = await this.viaServer('download', provider, url, {}, { signal });
    else {
      try {
        res = await this.send(url, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
      } catch (err) {
        if (signal?.aborted) throw err;
        throw new AIError('network', `The browser could not download the file from ${new URL(url).host}. The desktop app or the local server can.`, { provider });
      }
    }
    if (!res.ok) throw new AIError('server', `The file could not be downloaded (HTTP ${res.status}).`, { provider, status: res.status });
    return res.blob();
  }
}

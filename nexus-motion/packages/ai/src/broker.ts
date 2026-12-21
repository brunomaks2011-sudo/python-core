/**
 * The credential broker performs provider requests on behalf of the app, in a place where
 * the app's own code (and the scripts it runs) cannot reach the keys: the Electron main
 * process or the local web server.
 *
 *  - A request is refused unless its host belongs to the named provider.
 *  - Credential headers set by the caller are dropped; the stored key is added here.
 *  - Redirects are followed by hand, and the key is not sent to another host.
 *  - Generated files can only be downloaded from URLs that the same provider returned,
 *    so the broker cannot be used to read arbitrary addresses.
 *
 * No runtime imports besides ./credentials: this file is loaded by Node directly.
 */
import { CREDENTIAL_HEADERS, credentialHeader, credentialSpec, hostAllowed, isPrivateHost, type CredentialSpec } from './credentials';

/** A key, or complete headers (sign-in tokens need more than one). */
export type Credential = string | { headers: Record<string, string> };

export interface BrokerRequest {
  provider: string;
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: Uint8Array | null;
  signal?: AbortSignal;
  /** A key the user typed for this session (web edition); wins over the stored one. */
  sessionKey?: string;
}

export interface BrokerOptions {
  credential(spec: CredentialSpec): Promise<Credential | null | undefined> | Credential | null | undefined;
  /** Hosts of the user's OpenAI-compatible server. */
  compatibleHosts?(): string[];
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
}

export class BrokerError extends Error {
  constructor(
    readonly code: 'unknown_provider' | 'host_not_allowed' | 'method_not_allowed' | 'no_key' | 'url_not_allowed' | 'too_many_redirects',
    message: string,
  ) {
    super(message);
    this.name = 'BrokerError';
  }
}

const METHODS = new Set(['GET', 'POST', 'DELETE']);
const DROP = new Set(['host', 'connection', 'content-length', 'transfer-encoding', 'accept-encoding', 'keep-alive', 'upgrade', 'te', 'trailer', 'cookie', 'origin', 'referer', 'expect', 'anthropic-dangerous-direct-browser-access', ...CREDENTIAL_HEADERS]);
const KEEP_RESPONSE = /^(content-type|retry-after|retry-after-ms|x-should-retry|request-id|x-request-id|anthropic-|openai-|x-ratelimit-|ratelimit)/;

function requestHeaders(h: Record<string, string> = {}): Headers {
  const out = new Headers();
  for (const [k, v] of Object.entries(h)) {
    const name = k.toLowerCase();
    if (DROP.has(name) || name.startsWith('sec-') || name.startsWith('proxy-') || name.startsWith('x-nexus-') || name.startsWith('x-forwarded')) continue;
    out.set(name, v);
  }
  return out;
}

function responseHeaders(h: Headers): Headers {
  const out = new Headers();
  h.forEach((v, k) => {
    if (KEEP_RESPONSE.test(k)) out.set(k, v);
  });
  return out;
}

const MAX_URLS = 2000;

export class CredentialBroker {
  /** Download links returned by each provider, oldest first. */
  private readonly links = new Map<string, Set<string>>();

  constructor(private readonly opts: BrokerOptions) {}

  private send(url: string, init: RequestInit): Promise<Response> {
    return this.opts.fetch ? this.opts.fetch(url, init) : fetch(url, init);
  }

  private hosts(provider: string): string[] {
    return provider === 'compatible' ? (this.opts.compatibleHosts?.() ?? []) : [];
  }

  /** Is a stored credential available? (never says what it is) */
  async has(provider: string): Promise<boolean> {
    const spec = credentialSpec(provider);
    return !!spec && !!(await this.opts.credential(spec));
  }

  async request(req: BrokerRequest): Promise<Response> {
    const spec = credentialSpec(req.provider);
    if (!spec) throw new BrokerError('unknown_provider', `Unknown AI service “${req.provider}”.`);
    const method = (req.method ?? 'GET').toUpperCase();
    if (!METHODS.has(method)) throw new BrokerError('method_not_allowed', `${method} requests are not allowed.`);
    const extra = this.hosts(req.provider);
    if (!hostAllowed(spec, req.url, extra)) throw new BrokerError('host_not_allowed', `Refusing to send ${spec.label} requests to ${safeHost(req.url)}.`);
    const credential = req.sessionKey?.trim() || (await this.opts.credential(spec));
    if (!credential && !spec.optional) throw new BrokerError('no_key', `No ${spec.label} API key is set. Add one in Settings ▸ AI Providers or set ${spec.envVar}.`);

    const base = requestHeaders(req.headers);
    const withKey = new Headers(base);
    if (typeof credential === 'string') {
      const [k, v] = credentialHeader(spec, credential);
      withKey.set(k, v);
    } else if (credential) {
      for (const [k, v] of Object.entries(credential.headers)) {
        // several beta flags share one header
        const cur = k.toLowerCase() === 'anthropic-beta' ? withKey.get(k) : null;
        withKey.set(k, cur ? `${cur},${v}` : v);
      }
    }

    let url = req.url;
    for (let hop = 0; hop < 6; hop++) {
      const trusted = hostAllowed(spec, url, extra);
      const res = await this.send(url, { method, headers: trusted ? withKey : base, body: req.body && method === 'POST' ? (req.body as BodyInit) : undefined, signal: req.signal, redirect: 'manual' });
      if (res.status < 300 || res.status > 399 || res.status === 304) return this.finish(req.provider, res);
      const location = res.headers.get('location');
      await res.body?.cancel().catch(() => {});
      if (!location) return this.finish(req.provider, new Response(null, { status: 502 }));
      const next = new URL(location, url);
      const nextTrusted = hostAllowed(spec, next.href, extra);
      // files may live on a storage host; anything with a body stays with the provider
      if (!nextTrusted && (method !== 'GET' || next.protocol !== 'https:' || isPrivateHost(next.hostname))) throw new BrokerError('host_not_allowed', `${spec.label} redirected to ${next.host}, which is not allowed.`);
      url = next.href;
    }
    throw new BrokerError('too_many_redirects', `${spec.label} redirected too many times.`);
  }

  private async finish(provider: string, res: Response): Promise<Response> {
    const headers = responseHeaders(res.headers);
    const empty = res.status === 204 || res.status === 205 || res.status === 304;
    if (!empty && (res.headers.get('content-type') ?? '').includes('application/json')) {
      const text = await res.text();
      if (res.ok) this.remember(provider, text);
      return new Response(text, { status: res.status, statusText: res.statusText, headers });
    }
    return new Response(empty ? null : res.body, { status: res.status, statusText: res.statusText, headers });
  }

  /** Note the links in a provider's JSON answer so their files can be downloaded. */
  private remember(provider: string, json: string) {
    let data: unknown;
    try {
      data = JSON.parse(json);
    } catch {
      return;
    }
    let set = this.links.get(provider);
    if (!set) this.links.set(provider, (set = new Set()));
    const walk = (v: unknown, depth: number) => {
      if (depth > 12) return;
      if (typeof v === 'string') {
        if (v.length < 8192 && /^https?:\/\//.test(v)) set.add(v);
      } else if (Array.isArray(v)) for (const x of v) walk(x, depth + 1);
      else if (v && typeof v === 'object') for (const x of Object.values(v)) walk(x, depth + 1);
    };
    walk(data, 0);
    for (const u of set) {
      if (set.size <= MAX_URLS) break;
      set.delete(u);
    }
  }

  /** Fetch a generated file, without credentials. */
  async download(provider: string, url: string, signal?: AbortSignal): Promise<Response> {
    if (!this.links.get(provider)?.has(url)) throw new BrokerError('url_not_allowed', 'Only files returned by the AI service can be downloaded.');
    let cur = url;
    for (let hop = 0; hop < 6; hop++) {
      const u = new URL(cur);
      const own = this.hosts(provider).includes(u.host.toLowerCase());
      if (!own && (u.protocol !== 'https:' || isPrivateHost(u.hostname))) throw new BrokerError('url_not_allowed', `Refusing to download from ${u.host}.`);
      const res = await this.send(cur, { method: 'GET', signal, redirect: 'manual' });
      if (res.status < 300 || res.status > 399) return new Response(res.body, { status: res.status, statusText: res.statusText, headers: responseHeaders(res.headers) });
      const location = res.headers.get('location');
      await res.body?.cancel().catch(() => {});
      if (!location) break;
      cur = new URL(location, cur).href;
    }
    throw new BrokerError('too_many_redirects', 'The file moved too many times.');
  }
}

function safeHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return 'an invalid address';
  }
}

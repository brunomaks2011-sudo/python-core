/** AI requests of the page, performed by the main process: it adds the key and streams the answer back. */
import { BrokerError, CredentialBroker, type Credential } from '../../../packages/ai/src/broker';
import type { Secrets } from './secrets';

export type WireHead = { status: number; statusText: string; headers: Record<string, string> } | { error: { code: string; message: string } };

export interface AIRequest {
  id: string;
  provider: string;
  url: string;
  method: string;
  headers: Record<string, string>;
  body: Uint8Array | null;
}

const MAX_DOWNLOAD = 2 * 1024 ** 3;

/** What Chromium's network errors mean. */
const REASONS: Array<[RegExp, string]> = [
  [/INTERNET_DISCONNECTED|NETWORK_CHANGED/, 'this computer is offline'],
  [/NAME_NOT_RESOLVED|ADDRESS_UNREACHABLE/, 'its address was not found'],
  [/CONNECTION_REFUSED/, 'nothing answers at this address'],
  [/TIMED_OUT/, 'it did not answer in time'],
  [/CERT_|SSL_/, 'its certificate is not trusted'],
  [/PROXY|TUNNEL/, 'the proxy of this network refused the connection'],
  [/CONNECTION_(RESET|CLOSED|ABORTED)|EMPTY_RESPONSE/, 'the connection was closed'],
];

function describe(err: unknown): { code: string; message: string } {
  if (err instanceof BrokerError) return { code: err.code, message: err.message };
  const e = err as Error & { cause?: { message?: string } };
  const text = `${e?.message ?? err} ${e?.cause?.message ?? ''}`.trim();
  return { code: 'network', message: `Could not reach the service: ${REASONS.find(([re]) => re.test(text))?.[1] ?? text}.` };
}

export class AIHost {
  private readonly running = new Map<string, AbortController>();
  private readonly broker: CredentialBroker;
  private hosts: string[] = [];

  constructor(opts: { secrets: Secrets; login: () => Promise<Credential | null>; fetch: (url: string, init: RequestInit) => Promise<Response> }) {
    this.broker = new CredentialBroker({
      credential: async (spec) => (await opts.secrets.get(spec.provider))?.key ?? (spec.provider === 'anthropic' ? opts.login() : null),
      compatibleHosts: () => this.hosts,
      fetch: opts.fetch,
    });
  }

  setCompatibleHosts(hosts: string[]): void {
    this.hosts = hosts;
  }

  async request(req: AIRequest, chunk: (data: Uint8Array) => void, end: (error?: string) => void): Promise<WireHead> {
    const ac = new AbortController();
    this.running.set(req.id, ac);
    let res: Response;
    try {
      res = await this.broker.request({ provider: req.provider, url: req.url, method: req.method, headers: req.headers, body: req.body, signal: ac.signal });
    } catch (err) {
      this.running.delete(req.id);
      return { error: describe(err) };
    }
    void (async () => {
      try {
        const reader = res.body?.getReader();
        for (;;) {
          const part = await reader?.read();
          if (!part || part.done) break;
          chunk(part.value);
        }
        end();
      } catch (err) {
        end(ac.signal.aborted ? 'Stopped' : describe(err).message);
      } finally {
        this.running.delete(req.id);
      }
    })();
    const headers: Record<string, string> = {};
    res.headers.forEach((v, k) => (headers[k] = v));
    return { status: res.status, statusText: res.statusText, headers };
  }

  async download(req: { id: string; provider: string; url: string }): Promise<{ mime: string; bytes: Uint8Array } | { error: { code: string; message: string } }> {
    const ac = new AbortController();
    this.running.set(req.id, ac);
    try {
      const res = await this.broker.download(req.provider, req.url, ac.signal);
      if (!res.ok) return { error: { code: 'http', message: `The file could not be downloaded (HTTP ${res.status}).` } };
      const chunks: Uint8Array[] = [];
      let size = 0;
      for await (const c of (res.body ?? []) as unknown as AsyncIterable<Uint8Array>) {
        size += c.byteLength;
        if (size > MAX_DOWNLOAD) {
          ac.abort();
          return { error: { code: 'too_large', message: 'The file is too large.' } };
        }
        chunks.push(c);
      }
      return { mime: res.headers.get('content-type')?.split(';')[0].trim() ?? '', bytes: new Uint8Array(Buffer.concat(chunks)) };
    } catch (err) {
      return { error: describe(err) };
    } finally {
      this.running.delete(req.id);
    }
  }

  abort(id: string): void {
    this.running.get(id)?.abort();
  }

  abortAll(): void {
    for (const ac of this.running.values()) ac.abort();
  }
}

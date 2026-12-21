import type { ProviderContext } from '../src';

export interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
  form?: FormData;
}

export type Reply = Response | ((call: Call) => Response | Promise<Response>);

/** A provider context whose requests are answered from a script. */
export function fakeContext(replies: Reply[] | ((call: Call) => Response | Promise<Response>), extra: Partial<ProviderContext> = {}) {
  const calls: Call[] = [];
  const queue = Array.isArray(replies) ? [...replies] : null;
  const ctx: ProviderContext = {
    fetch: async (input, init) => {
      const req = new Request(input as RequestInfo, init as RequestInit);
      const headers: Record<string, string> = {};
      req.headers.forEach((v, k) => (headers[k] = v));
      const call: Call = { url: req.url, method: req.method, headers, body: null };
      if ((headers['content-type'] ?? '').startsWith('multipart/form-data')) call.form = await req.formData();
      else {
        const t = await req.text();
        call.body = t ? JSON.parse(t) : null;
      }
      calls.push(call);
      if (init?.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const r = queue ? queue.shift() : (replies as (c: Call) => Response | Promise<Response>);
      if (!r) throw new Error(`Unexpected request ${call.method} ${call.url}`);
      return typeof r === 'function' ? r(call) : r;
    },
    download: async (url) => new Blob([`bytes of ${url}`]),
    ...extra,
  };
  return { ctx, calls };
}

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

/** A streamed answer, delivered in uneven pieces. */
export function sse(events: Array<{ event?: string; data: unknown }>, pieces = 7): Response {
  const text = events.map((e) => `${e.event ? `event: ${e.event}\n` : ''}data: ${typeof e.data === 'string' ? e.data : JSON.stringify(e.data)}\n\n`).join('');
  const bytes = new TextEncoder().encode(text);
  const size = Math.max(1, Math.ceil(bytes.length / pieces));
  let at = 0;
  return new Response(
    new ReadableStream({
      pull(c) {
        if (at >= bytes.length) return c.close();
        c.enqueue(bytes.slice(at, at + size));
        at += size;
      },
    }),
    { headers: { 'content-type': 'text/event-stream' } },
  );
}

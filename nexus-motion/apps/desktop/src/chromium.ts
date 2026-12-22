/**
 * fetch() on Chromium's network stack: unlike Node's it uses the proxies and certificates
 * of the system. Redirects are returned, not followed, because the credential broker has
 * to look at them; Electron's own fetch cannot do that.
 */
import { net, type Session } from 'electron';
import { Readable } from 'node:stream';

const bytesOf = (body: BodyInit): Buffer => (typeof body === 'string' ? Buffer.from(body) : body instanceof Uint8Array ? Buffer.from(body.buffer, body.byteOffset, body.byteLength) : Buffer.from(body as ArrayBuffer));

export function chromiumFetch(session: Session, userAgent: string) {
  return (url: string, init: RequestInit = {}): Promise<Response> =>
    new Promise((resolve, reject) => {
      const stopped = () => new DOMException('Stopped', 'AbortError');
      const signal = init.signal;
      if (signal?.aborted) return reject(stopped());
      const req = net.request({ url, method: init.method ?? 'GET', session, redirect: 'manual', credentials: 'omit', referrerPolicy: 'no-referrer' });
      new Headers(init.headers).forEach((v, k) => req.setHeader(k, v));
      req.setHeader('user-agent', userAgent);
      const abort = () => {
        reject(stopped());
        req.abort();
      };
      signal?.addEventListener('abort', abort, { once: true });
      const done = () => signal?.removeEventListener('abort', abort);
      req.on('redirect', (status, _method, location) => {
        resolve(new Response(null, { status, headers: { location } }));
        done();
      });
      req.on('response', (res) => {
        const headers = new Headers();
        for (const [k, v] of Object.entries(res.headers)) for (const x of Array.isArray(v) ? v : [v]) headers.append(k, x);
        const stream = res as unknown as Readable;
        stream.once('close', done);
        const empty = [204, 205, 304].includes(res.statusCode);
        if (empty) stream.resume();
        resolve(new Response(empty ? null : (Readable.toWeb(stream) as unknown as ReadableStream), { status: res.statusCode, statusText: res.statusMessage, headers }));
      });
      req.on('error', (err) => {
        done();
        reject(signal?.aborted ? stopped() : err);
      });
      if (init.body) req.write(bytesOf(init.body));
      req.end();
    });
}

/** Small HTTP helpers shared by the adapters that talk to REST APIs directly. */
import { AIError, errorFromStatus, toAIError } from './errors';
import type { ChatMessage, ContentPart, FetchLike, ImagePart } from './types';

async function readBody(res: Response): Promise<unknown> {
  const text = await res.text().catch(() => '');
  try {
    return JSON.parse(text);
  } catch {
    return text.slice(0, 600);
  }
}

/** fetch + error mapping. Retries once or twice on rate limits, overload and dropped connections. */
export async function send(provider: string, fetch: FetchLike, url: string, init: RequestInit & { retries?: number } = {}): Promise<Response> {
  const { retries = 2, ...rest } = init;
  for (let attempt = 0; ; attempt++) {
    let error: AIError;
    try {
      const res = await fetch(url, rest);
      if (res.ok) return res;
      error = errorFromStatus(provider, res.status, await readBody(res), res.headers);
    } catch (err) {
      error = toAIError(provider, err);
    }
    const again = error.kind === 'rate_limit' || error.kind === 'overloaded' || (error.kind === 'server' && error.info.status !== undefined);
    if (!again || attempt >= retries) throw error;
    const wait = Math.min(20, error.info.retryAfter ?? 0.6 * 2 ** attempt) * 1000;
    await sleep(wait, rest.signal ?? undefined);
  }
}

export async function sendJSON<T = Record<string, unknown>>(
  provider: string,
  fetch: FetchLike,
  url: string,
  init: Omit<RequestInit, 'body'> & { json?: unknown; body?: BodyInit; retries?: number } = {},
): Promise<T> {
  const res = await send(provider, fetch, url, withJSON(init));
  const text = await res.text();
  if (!text) return {} as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new AIError('server', 'The service sent a response that is not JSON.', { provider, detail: text.slice(0, 200) });
  }
}

export function withJSON(init: Omit<RequestInit, 'body'> & { json?: unknown; body?: BodyInit; retries?: number }): RequestInit & { retries?: number } {
  const { json, headers, ...rest } = init;
  if (json === undefined) return { ...rest, headers };
  return { ...rest, method: rest.method ?? 'POST', headers: { 'content-type': 'application/json', ...(headers as Record<string, string>) }, body: JSON.stringify(json) };
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException('Stopped', 'AbortError'));
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', stop);
      resolve();
    }, ms);
    const stop = () => {
      clearTimeout(t);
      reject(new DOMException('Stopped', 'AbortError'));
    };
    signal?.addEventListener('abort', stop, { once: true });
  });
}

export function parseJSON<T>(text: string): T | null {
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ content helpers */

export const textOf = (parts: ContentPart[]): string => parts.map((p) => (p.type === 'text' ? p.text : '')).join('');
export const dataUrl = (p: Pick<ImagePart, 'mime' | 'data'>): string => `data:${p.mime};base64,${p.data}`;

export const text = (t: string): ContentPart => ({ type: 'text', text: t });
export const userMessage = (...content: Array<string | ContentPart>): ChatMessage => ({ role: 'user', content: content.map((c) => (typeof c === 'string' ? text(c) : c)) });

export function base64ToBlob(data: string, mime: string): Blob {
  const bin = atob(data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

const EXT_MIME: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', svg: 'image/svg+xml', avif: 'image/avif',
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime',
  mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4', flac: 'audio/flac',
};

export function mimeFromUrl(url: string, fallback: string): string {
  const ext = /\.([a-z0-9]{2,5})(?:$|[?#])/i.exec(url.split('?')[0])?.[1]?.toLowerCase();
  return (ext && EXT_MIME[ext]) || fallback;
}

export function extensionFor(mime: string): string {
  const m = mime.split(';')[0].trim();
  return Object.keys(EXT_MIME).find((e) => EXT_MIME[e] === m) ?? m.split('/')[1]?.replace(/\W.*$/, '') ?? 'bin';
}

export const DEFAULT_MIME = { image: 'image/png', video: 'video/mp4', audio: 'audio/mpeg' } as const;

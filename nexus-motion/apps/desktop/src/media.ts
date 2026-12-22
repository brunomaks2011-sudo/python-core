/** Answers for nexus-asset:// addresses: media files, in parts when a player asks for them. */
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { mediaType, type FileAccess } from './access';

export interface ByteRange {
  start: number;
  end: number;
}

/** The first range of a Range header, clamped to the file; null when it cannot be served. */
export function parseRange(header: string, size: number): ByteRange | null {
  const m = /^bytes=(\d*)-(\d*)/.exec(header.trim());
  if (!m || (!m[1] && !m[2])) return null;
  const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  return start <= end && start < size ? { start, end } : null;
}

/** File path of nexus-asset://local/<encoded file:// address>, or null. */
export function assetPath(url: string): string | null {
  try {
    const u = new URL(url);
    return u.host === 'local' ? fileURLToPath(decodeURIComponent(u.pathname.slice(1))) : null;
  } catch {
    return null;
  }
}

export async function serveMedia(req: Request, access: FileAccess, origin: string): Promise<Response> {
  const headers = new Headers({ 'access-control-allow-origin': origin, 'x-content-type-options': 'nosniff', 'accept-ranges': 'bytes', 'cache-control': 'no-cache' });
  const refuse = (status: number, text: string) => new Response(text, { status, headers });
  const path = assetPath(req.url);
  if (req.method !== 'GET' && req.method !== 'HEAD') return refuse(405, 'Method not allowed');
  if (!path || !access.mayShow(path)) return refuse(403, 'This file is not part of an open project');
  const info = await stat(path).catch(() => null);
  if (!info?.isFile()) return refuse(404, 'File not found');
  headers.set('content-type', mediaType(path)!);
  // drawings can contain scripts; opened as a page they could not run or load anything
  headers.set('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox");
  headers.set('last-modified', info.mtime.toUTCString());

  const wanted = req.headers.get('range');
  const range = wanted ? parseRange(wanted, info.size) : { start: 0, end: info.size - 1 };
  if (!range) {
    headers.set('content-range', `bytes */${info.size}`);
    return refuse(416, 'Range not satisfiable');
  }
  headers.set('content-length', String(range.end - range.start + 1));
  if (wanted) headers.set('content-range', `bytes ${range.start}-${range.end}/${info.size}`);
  const body = req.method === 'HEAD' || !info.size ? null : (Readable.toWeb(createReadStream(path, range)) as unknown as ReadableStream);
  return new Response(body, { status: wanted ? 206 : 200, headers });
}

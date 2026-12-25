/**
 * What the page may load, and how the app serves itself.
 *
 * The studio runs from app://studio, not from file://, so it has a real origin. Its policy
 * allows no address on the network at all: AI requests go through the main process.
 */
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { DESKTOP_POLICY, isSandboxFile, SANDBOX_POLICY } from '../../studio/policy';

export const APP_ORIGIN = 'app://studio';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.map': 'application/json', '.nexus': 'application/json',
  '.wasm': 'application/wasm', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp',
};

/** Serve the built studio from `root`; nothing outside of it can be reached. */
export async function serveStudio(req: Request, root: string): Promise<Response> {
  const { host, pathname } = new URL(req.url);
  const headers = { 'content-security-policy': isSandboxFile(pathname) ? SANDBOX_POLICY : DESKTOP_POLICY, 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cache-control': 'no-cache' };
  let name = '';
  try {
    name = decodeURIComponent(pathname);
  } catch {
    /* refused below */
  }
  const path = normalize(join(root, name === '/' ? 'index.html' : name));
  const type = TYPES[extname(path).toLowerCase()];
  if (host !== 'studio' || !name || !type || name.includes('\0') || !path.startsWith(root.endsWith(sep) ? root : root + sep)) return new Response('Not found', { status: 404, headers });
  try {
    return new Response(new Uint8Array(await readFile(path)), { headers: { ...headers, 'content-type': type } });
  } catch {
    return new Response('Not found', { status: 404, headers });
  }
}

/** May the page load this address? `devOrigin` is the development server, if one is used. */
export function mayLoad(url: string, devOrigin: string | null): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (['app:', 'nexus-asset:', 'blob:', 'data:', 'devtools:', 'chrome-extension:'].includes(u.protocol)) return true;
  return !!devOrigin && (u.origin === devOrigin || `http://${u.host}` === devOrigin);
}

export const isAppPage = (url: string, devOrigin: string | null): boolean => {
  try {
    const u = new URL(url);
    // custom schemes have no origin in Node
    return devOrigin ? u.origin === devOrigin : `${u.protocol}//${u.host}` === APP_ORIGIN;
  } catch {
    return false;
  }
};

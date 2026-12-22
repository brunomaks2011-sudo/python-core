import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { FileAccess } from '../src/access';
import { assetPath, parseRange, serveMedia } from '../src/media';
import { bytes, tempDir } from './helpers';
import { localAssetUrl } from '../../studio/src/platform/assetUrl';

const ORIGIN = 'app://studio';
let dir: string;
const access = new FileAccess();
let clip: string;

beforeAll(async () => {
  dir = await tempDir();
  clip = join(dir, 'clip #1 100% ü.mp4');
  await writeFile(clip, bytes(0, 1, 2, 3, 4, 5, 6, 7, 8, 9));
  await writeFile(join(dir, 'secret.mp4'), 'x');
  await writeFile(join(dir, 'notes.txt'), 'x');
  access.allowMedia(clip);
});

const get = (path: string, headers: Record<string, string> = {}, method = 'GET') => serveMedia(new Request(localAssetUrl(pathToFileURL(path).href), { headers, method }), access, ORIGIN);
const data = async (r: Response) => [...new Uint8Array(await r.arrayBuffer())];

describe('parseRange', () => {
  it.each([
    ['bytes=0-', { start: 0, end: 9 }],
    ['bytes=2-4', { start: 2, end: 4 }],
    ['bytes=5-500', { start: 5, end: 9 }],
    ['bytes=-3', { start: 7, end: 9 }],
    ['bytes=-300', { start: 0, end: 9 }],
    ['bytes=0-1,4-5', { start: 0, end: 1 }],
    ['bytes=10-', null],
    ['bytes=5-2', null],
    ['bytes=-', null],
    ['bytes=-0', null],
    ['pages=1-2', null],
  ])('%s', (header, expected) => expect(parseRange(header, 10)).toEqual(expected));

  it('serves nothing of an empty file', () => expect(parseRange('bytes=0-', 0)).toBeNull());
});

describe('assetPath', () => {
  it('round-trips any file name', () => {
    expect(assetPath(localAssetUrl(pathToFileURL(clip).href))).toBe(clip);
  });
  it('knows only local files', () => {
    expect(assetPath(`nexus-asset://elsewhere/${encodeURIComponent('file:///etc/passwd')}`)).toBeNull();
    expect(assetPath('nexus-asset://local/%2Fetc%2Fpasswd')).toBeNull();
    expect(assetPath(`nexus-asset://local/${encodeURIComponent('https://example.com/a.png')}`)).toBeNull();
    expect(assetPath('nonsense')).toBeNull();
  });
});

describe('serveMedia', () => {
  it('serves whole files', async () => {
    const r = await get(clip);
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toBe('video/mp4');
    expect(r.headers.get('content-length')).toBe('10');
    expect(r.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(r.headers.get('content-security-policy')).toContain('sandbox');
    expect(await data(r)).toHaveLength(10);
  });

  it('serves parts, which players need to seek', async () => {
    const r = await get(clip, { range: 'bytes=3-5' });
    expect(r.status).toBe(206);
    expect(r.headers.get('content-range')).toBe('bytes 3-5/10');
    expect(await data(r)).toEqual([3, 4, 5]);
    const bad = await get(clip, { range: 'bytes=99-' });
    expect(bad.status).toBe(416);
    expect(bad.headers.get('content-range')).toBe('bytes */10');
  });

  it('answers HEAD without a body', async () => {
    const r = await get(clip, {}, 'HEAD');
    expect(r.headers.get('content-length')).toBe('10');
    expect(await data(r)).toEqual([]);
  });

  it('refuses files that nobody chose, and other methods', async () => {
    expect((await get(join(dir, 'secret.mp4'))).status).toBe(403);
    expect((await get(join(dir, 'notes.txt'))).status).toBe(403);
    expect((await get(clip, {}, 'POST')).status).toBe(405);
  });

  it('says so when a file is gone', async () => {
    const gone = join(dir, 'gone.png');
    access.allowMedia(gone);
    expect((await get(gone)).status).toBe(404);
  });
});

describe('FileAccess', () => {
  it('never allows something that is not media', () => {
    const a = new FileAccess();
    expect(a.allowMedia('/etc/passwd')).toBe(false);
    expect(a.mayShow('/etc/passwd')).toBe(false);
  });
  it('compares complete paths', () => {
    const a = new FileAccess();
    a.allowMedia('/media/x/../a.png');
    expect(a.mayShow('/media/a.png')).toBe(true);
    expect(a.mayShow('/media/a.png/../b.png')).toBe(false);
  });
});

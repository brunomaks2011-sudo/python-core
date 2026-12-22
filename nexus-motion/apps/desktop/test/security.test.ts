import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { DESKTOP_POLICY, SANDBOX_POLICY } from '../../studio/policy';
import { isAppPage, mayLoad, serveStudio } from '../src/security';
import { tempDir } from './helpers';

let root: string;
beforeAll(async () => {
  const dir = await tempDir();
  root = join(dir, 'studio');
  await mkdir(join(root, 'assets'), { recursive: true });
  await mkdir(join(dir, 'studio-secret'));
  await Promise.all([
    writeFile(join(root, 'index.html'), '<html>'),
    writeFile(join(root, 'assets', 'main.js'), 'x'),
    writeFile(join(root, 'assets', 'data.bin'), 'x'),
    writeFile(join(root, 'assets', 'sandboxWorker-Ab_1-x.js'), 'x'),
    writeFile(join(dir, 'secret.json'), 'x'),
    writeFile(join(dir, 'studio-secret', 'a.json'), 'x'),
  ]);
});
const get = (url: string) => serveStudio({ url } as Request, root);

describe('app://studio', () => {
  it('serves the built studio with its policy', async () => {
    const r = await get('app://studio/');
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toContain('text/html');
    expect(r.headers.get('content-security-policy')).toBe(DESKTOP_POLICY);
    expect((await get('app://studio/assets/main.js?v=1#x')).headers.get('content-type')).toContain('text/javascript');
  });
  it.each(['app://studio/%2e%2e/secret.json', 'app://studio/..%2fsecret.json', 'app://studio/%2e%2e%2fstudio-secret/a.json', 'app://studio/assets/%2e%2e/%2e%2e/secret.json', 'app://studio//etc/passwd', 'app://studio/%00', 'app://studio/%zz', 'app://studio/assets', 'app://studio/assets/data.bin', 'app://studio/missing.js', 'app://other/index.html'])('has nothing at %s', async (url) => {
    expect((await get(url)).status).toBe(404);
  });
});

describe('the policy of the page', () => {
  it('lets only the script sandbox run text as code, and gives it nothing else', async () => {
    expect(DESKTOP_POLICY).not.toContain('unsafe-eval');
    const r = await get('app://studio/assets/sandboxWorker-Ab_1-x.js');
    expect(r.status).toBe(200);
    expect(r.headers.get('content-security-policy')).toBe(SANDBOX_POLICY);
    expect(SANDBOX_POLICY).toBe("default-src 'none'; script-src 'self' 'unsafe-eval'");
  });
  it('has no way to the network', () => {
    expect(DESKTOP_POLICY).not.toMatch(/https?:|wss?:|\*/);
    expect(DESKTOP_POLICY).toContain("default-src 'none'");
    for (const url of ['https://example.com/', 'http://localhost:5173/', 'ws://localhost/', 'file:///etc/passwd', 'ftp://x/', 'nonsense']) expect(mayLoad(url, null)).toBe(false);
    for (const url of ['app://studio/index.html', 'nexus-asset://local/x', 'blob:app://studio/1', 'data:text/plain,x']) expect(mayLoad(url, null)).toBe(true);
  });
  it('opens to the development server only during development', () => {
    const dev = 'http://localhost:5173';
    expect(mayLoad(`${dev}/src/main.tsx`, dev)).toBe(true);
    expect(mayLoad('ws://localhost:5173/', dev)).toBe(true);
    expect(mayLoad('http://localhost:5174/', dev)).toBe(false);
    expect(mayLoad('https://localhost:5173.example.com/', dev)).toBe(false);
  });
  it('knows its own pages', () => {
    expect(isAppPage('app://studio/index.html', null)).toBe(true);
    for (const url of ['app://studio.evil/index.html', 'app://evil/', 'https://studio/', 'about:blank', '']) expect(isAppPage(url, null)).toBe(false);
    expect(isAppPage('http://localhost:5173/', 'http://localhost:5173')).toBe(true);
    expect(isAppPage('app://studio/', 'http://localhost:5173')).toBe(false);
  });
});

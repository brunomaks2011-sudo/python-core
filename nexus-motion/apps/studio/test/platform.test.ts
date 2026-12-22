import { describe, expect, it, vi } from 'vitest';
import type { Asset } from '@nexus/core';

const file = (uri: string) => ({ id: 'a', name: 'File', kind: 'image', uri }) as Asset;

/** A project comes from anywhere; opening it must not call other computers. */
describe('addresses of media files', () => {
  it('in the browser are those of its own storage', async () => {
    vi.stubGlobal('location', new URL('http://localhost:4173/'));
    const { WebPlatform } = await import('../src/platform/web');
    const web = new WebPlatform();
    expect(web.assetUrl(file('data:image/png;base64,AAAA'))).toBe('data:image/png;base64,AAAA');
    expect(web.assetUrl(file('blob:http://localhost:4173/1'))).toBe('blob:http://localhost:4173/1');
    for (const uri of ['https://example.com/pixel.gif?who=me', 'http://10.0.0.1/', '//example.com/a.png', '/api/keys', 'javascript:alert(1)', '']) {
      expect(() => web.assetUrl(file(uri)), uri).toThrow();
    }
    vi.unstubAllGlobals();
  });

  it('on the desktop are those of files on this computer', async () => {
    const { DesktopPlatform } = await import('../src/platform/desktop');
    const desktop = new DesktopPlatform({ invoke: async () => null, send: () => {}, on: () => () => {} } as never);
    expect(desktop.assetUrl(file('file:///home/me/a b.png'))).toBe('nexus-asset://local/file%3A%2F%2F%2Fhome%2Fme%2Fa%20b.png');
    for (const uri of ['https://example.com/pixel.gif', 'http://10.0.0.1/', 'nexus-asset://other', 'idb://x', '']) expect(() => desktop.assetUrl(file(uri)), uri).toThrow();
  });
});

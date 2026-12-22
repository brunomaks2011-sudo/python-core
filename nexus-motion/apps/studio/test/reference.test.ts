import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import type { Command } from '../src/services/commands';
import { reference } from './reference';

// The page is a part of the documentation. After a change to a registry, write it again with
//   npx vitest run reference -u
let commands: Command[] = [];

beforeAll(async () => {
  // loading the application takes a little of what a page has
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('location', new URL('http://localhost/'));
  vi.stubGlobal('document', { createElement: () => ({ style: {}, getContext: () => null }), addEventListener() {}, documentElement: { style: {} } });
  vi.stubGlobal('localStorage', { getItem: () => null, setItem() {}, removeItem() {} });
  vi.stubGlobal('addEventListener', () => {});
  (await import('../src/services/fonts')).registerBundledFonts();
  commands = (await import('../src/services/commands')).allCommands();
});
afterAll(() => vi.unstubAllGlobals());

it('docs/REFERENCE.md has what the application has', async () => {
  await expect(reference(commands)).toMatchFileSnapshot('../../../docs/REFERENCE.md');
});

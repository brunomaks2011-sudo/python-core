/** The documentation inside the app, and the list of software and fonts in the About dialog. */
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { collectLicenses } from '../licenses';
import { GUIDES, parseDoc, readDoc, searchDocs, slugOf } from '../src/services/docPages';

describe('documentation pages', () => {
  it('has every file of docs/', () => {
    const files = readdirSync(new URL('../../../docs/', import.meta.url)).filter((f) => f.endsWith('.md'));
    expect(GUIDES.map((g) => g.file).sort()).toEqual(files.sort());
  });

  it('takes a page apart', () => {
    const source = '# Title\n\nSome *text*.\nMore.\n\n## The `code`\n\n```js scene\nlet a = 1;\n\n# no heading\n```\n\n## The code\n';
    expect(parseDoc(source)).toEqual([
      { kind: 'heading', level: 1, text: 'Title', slug: 'title' },
      { kind: 'text', text: 'Some *text*.\nMore.' },
      { kind: 'heading', level: 2, text: 'The `code`', slug: 'the-code' },
      { kind: 'code', language: 'js', role: 'scene', code: 'let a = 1;\n\n# no heading' },
      { kind: 'heading', level: 2, text: 'The code', slug: 'the-code-1' },
    ]);
    expect(slugOf('Effects, masks and mattes')).toBe('effects-masks-and-mattes');
    expect(slugOf('[`scene.create()`](x.md) & more')).toBe('scenecreate--more');
  });

  it('has headings for all links between pages', async () => {
    for (const { file } of GUIDES) {
      for (const b of await readDoc(file)) {
        if (b.kind !== 'text') continue;
        for (const [, page, slug] of b.text.matchAll(/\]\((\w+\.md)?#([^)\s]+)\)/g)) {
          const slugs = (await readDoc(page ?? file)).flatMap((x) => (x.kind === 'heading' ? [x.slug] : []));
          expect(slugs, `${file} → ${page ?? ''}#${slug}`).toContain(slug);
        }
      }
    }
  });

  it('finds sections by their words, headings first', async () => {
    const [first] = await searchDocs('graph editor');
    expect(first).toMatchObject({ file: 'GUIDE.md', slug: 'easing-and-the-graph-editor' });
    const sound = await searchDocs('BEATS level');
    expect(sound.map((h) => h.file)).toContain('SCRIPTING.md');
    expect(await searchDocs('zzzz beats')).toEqual([]);
    expect(await searchDocs('  ')).toEqual([]);
  });
});

describe('software and fonts', () => {
  const list = collectLicenses(fileURLToPath(new URL('..', import.meta.url)));

  it('names a license and has its text for every package', () => {
    for (const l of list) {
      expect(l.license, l.name).not.toBe('see text');
      expect(l.text.length, l.name).toBeGreaterThan(400);
      expect(l.homepage, l.name).toMatch(/^https?:\/\//);
    }
  });

  it('has what the app is built from', () => {
    const names = list.map((l) => l.name);
    for (const name of ['pixi.js', 'three', 'react', 'monaco-editor', 'mediabunny', '@anthropic-ai/sdk', '@fontsource/bebas-neue', 'dockview-core']) expect(names).toContain(name);
    expect(names.some((n) => n.startsWith('@nexus/') || n.startsWith('@types/'))).toBe(false);
  });
});

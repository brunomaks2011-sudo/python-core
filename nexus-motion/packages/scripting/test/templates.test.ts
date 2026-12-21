import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createProject, createScript } from '@nexus/core';
import { runScript } from '../src/sandbox/compile';
import { ExpressionEngine } from '../src/sandbox/expressions';
import { createSceneApi } from '../src/sandbox/sceneApi';

const read = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');
const files = readdirSync(new URL('../../../examples/scenes/', import.meta.url)).filter((f) => f.endsWith('.js'));
const bundledFonts = [...read('apps/studio/src/services/fonts.ts').matchAll(/name: '([^']+)'/g)].map((m) => m[1]);

/** Build a scene script in an empty composition of the given size. */
async function build(code: string, width: number, height: number) {
  const project = createProject();
  const comp = Object.assign(project.compositions[0], { width, height });
  const script = createScript({ kind: 'scene', name: 'Template', code });
  project.scripts.push(script);
  const api = createSceneApi({ project, comp, scriptId: script.id, log: () => {} });
  await runScript({ code, language: 'javascript', name: 'Template', scripts: [], globals: { ...api.globals, console } });
  const out = api.builder.finish();
  Object.assign(comp, out.comp, { layers: out.layers });
  return { project, comp, out };
}

describe('scene templates', () => {
  it('there are some', () => expect(files.length).toBeGreaterThan(10));

  for (const file of files) {
    const code = read(`examples/scenes/${file}`);

    it(`${file} has a title and a description, and uses bundled fonts`, () => {
      expect(code).toMatch(/^\/\/ title: \S.*\n\/\/ about: \S/);
      for (const [, font] of code.matchAll(/font: "([^"]+)"/g)) expect(bundledFonts).toContain(font);
    });

    it(`${file} builds in any format, the same way every time`, async () => {
      for (const [width, height] of [[1920, 1080], [1080, 1920], [1080, 1080], [640, 360]]) {
        const { project, comp, out } = await build(code, width, height);
        expect(out.warnings).toEqual([]);
        expect(out.layers.length).toBeGreaterThan(0);
        // nothing disappears before the end because of a default duration
        expect(Math.max(...out.layers.map((l) => l.outPoint))).toBeCloseTo(comp.duration, 1);

        const engine = new ExpressionEngine();
        engine.setProject(project);
        for (const t of [0, comp.duration / 2, comp.duration - 1 / comp.fps]) expect(engine.evaluateComp(comp.id, t).errors).toEqual({});

        const strip = (v: unknown) => JSON.stringify(v, (k, x) => (k === 'id' || k.endsWith('Id') ? undefined : x));
        expect(strip((await build(code, width, height)).out.layers)).toBe(strip(out.layers));
      }
    });
  }
});

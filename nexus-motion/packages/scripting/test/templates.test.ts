import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createProject, createScript, type PropValue, type ScriptControl } from '@nexus/core';
import { runScript } from '../src/sandbox/compile';
import { ExpressionEngine } from '../src/sandbox/expressions';
import { createSceneApi } from '../src/sandbox/sceneApi';
import { sceneTypings } from '../src/typings';
import { check } from './check';

const read = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');
const files = readdirSync(new URL('../../../examples/scenes/', import.meta.url)).filter((f) => f.endsWith('.js'));
const bundledFonts = [...read('apps/studio/src/services/fonts.ts').matchAll(/name: '([^']+)'/g)].map((m) => m[1]);

const strip = (v: unknown) => JSON.stringify(v, (k, x) => (k === 'id' || k.endsWith('Id') ? undefined : x));

/** Values that people may enter for a control. */
function others(c: ScriptControl): PropValue[] {
  if (c.type === 'color') return ['#12AB9F'];
  if (c.type === 'number') return [c.min ?? 1, c.max ?? 100];
  if (c.type === 'string' || c.type === 'text') return ['', 'It', 'A line of text that is a good deal longer than the one it replaces, for headlines that say more'];
  throw new Error(`${c.key}: no idea what to try for ${c.type}`);
}

/** Build a scene script in an empty composition of the given size. */
async function build(code: string, width: number, height: number, controls?: ScriptControl[]) {
  const project = createProject();
  const comp = Object.assign(project.compositions[0], { width, height });
  const script = createScript({ kind: 'scene', name: 'Template', code });
  project.scripts.push(script);
  const api = createSceneApi({ project, comp, scriptId: script.id, log: () => {}, controls });
  await runScript({ code, language: 'javascript', name: 'Template', scripts: [], globals: { ...api.globals, console } });
  const out = api.builder.finish();
  Object.assign(comp, out.comp, { layers: out.layers });
  return { project, comp, out };
}

describe('scene templates', () => {
  it('there are some', () => expect(files.length).toBeGreaterThan(10));

  it('have no mistakes that the code editor would mark', () => {
    // each is a script of its own, although they are checked in one go
    const scripts = Object.fromEntries(files.map((f) => [f, `${read(`examples/scenes/${f}`)}\nexport {};`]));
    expect(check(sceneTypings(), scripts)).toEqual([]);
  }, 60_000);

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

        expect(strip((await build(code, width, height)).out.layers)).toBe(strip(out.layers));
      }
    }, 20_000);

    it(`${file} can be adjusted without touching the code`, async () => {
      const { out } = await build(code, 1920, 1080);
      expect(out.controls.length).toBeGreaterThan(0);
      for (const c of out.controls) {
        for (const value of others(c).filter((v) => v !== c.default)) {
          const again = await build(code, 1920, 1080, out.controls.map((x) => (x.key === c.key ? { ...x, value } : x)));
          expect(again.out.warnings, `${c.key} = ${JSON.stringify(value)}`).toEqual([]);
          expect(strip({ ...again.out, controls: null }), `${c.key} makes no difference`).not.toBe(strip({ ...out, controls: null }));
        }
      }
    }, 20_000);
  }
});

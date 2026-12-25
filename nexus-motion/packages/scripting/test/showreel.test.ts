/**
 * examples/projects/Showreel.nexus is made from the scripts next to it (see build.mjs there).
 * Here they are compared, so that neither is changed alone, and run again.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import { migrateProject, parseProject, type Composition, type Project } from '@nexus/core';
import { readManifest, registerPluginTypes, type ActivePlugin } from '../src/plugins';
import { runScript } from '../src/sandbox/compile';
import { ExpressionEngine } from '../src/sandbox/expressions';
import { createMacroApi } from '../src/sandbox/macroApi';
import { describePlugin, PluginSet } from '../src/sandbox/plugins';
import { createSceneApi } from '../src/sandbox/sceneApi';
import { macroTypings, sceneTypings } from '../src/typings';
import { check } from './check';

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const quiet = { log() {}, warn() {} };

const text = read('examples/projects/Showreel.nexus');
const data = JSON.parse(text) as { plugins: Record<string, { code: string; language: 'javascript' }> };
const plugins: ActivePlugin[] = Object.entries(data.plugins).map(([id, { code, language }]) => ({ code, language, manifest: readManifest(structuredClone(describePlugin({ code, language }, id, quiet))) }));
const removers = plugins.map((p) => registerPluginTypes(p.manifest));
const set = new PluginSet(plugins, quiet);
afterAll(() => {
  set.dispose();
  for (const remove of removers) remove();
});

const project = parseProject(text);
const folder = 'examples/projects/showreel/';
const sources = Object.fromEntries(readdirSync(new URL(folder, root)).filter((f) => f.endsWith('.js')).map((f) => [f.slice(0, -3), read(folder + f)]));
const scenes = project.scripts.filter((s) => s.kind === 'scene');
const film = project.compositions.find((c) => c.name === 'Showreel')!;

/** Layers without what is different every time: ids are counted instead. */
function picture(comp: Composition): unknown {
  const names = new Map<string, string>();
  const known = (id: string) => names.get(id) ?? (names.set(id, `#${names.size}`), names.get(id));
  for (const l of comp.layers) {
    known(l.id);
    for (const e of l.effects) known(e.id);
  }
  const json = JSON.stringify({ layers: comp.layers, markers: comp.markers, size: [comp.width, comp.height, comp.fps, comp.duration], background: comp.background });
  return JSON.parse(json, (k, v) => (typeof v === 'string' && names.has(v) ? names.get(v) : k === 'id' ? undefined : v));
}

describe('the showreel', () => {
  it('is a sound project file', () => {
    expect(JSON.stringify(migrateProject(JSON.parse(text)))).toBe(text);
    expect(project.compositions.find((c) => c.id === project.activeCompositionId)).toBe(film);
    expect(film).toMatchObject({ width: 1920, height: 1080, fps: 30, duration: 28 });
    expect(project.assets.map((a) => [a.name, a.uri.slice(0, 23)])).toEqual([['music.mp3', 'data:audio/mpeg;base64,']]);
  });

  it('has the scripts and plugins of this folder', () => {
    expect(Object.fromEntries(project.scripts.map((s) => [s.name, s.code]))).toEqual(sources);
    const bundled = readdirSync(new URL('plugins/', root)).map((f) => read(`plugins/${f}`));
    for (const { code } of plugins) expect(bundled).toContain(code);
  });

  it('has no mistakes that the code editor would mark', () => {
    const own = (kind: string) => Object.fromEntries(project.scripts.filter((s) => s.kind === kind).map((s) => [`${s.name}.js`, `${s.code}\nexport {};`]));
    expect(check(sceneTypings(), { ...own('scene'), ...own('module') })).toEqual([]);
    expect(check(macroTypings(), own('macro'))).toEqual([]);
  }, 60_000);

  it('uses fonts that come with the app', () => {
    const fonts = [...read('apps/studio/src/services/fonts.ts').matchAll(/name: '([^']+)'/g)].map((m) => m[1]);
    const used = new Set(project.compositions.flatMap((c) => c.layers.flatMap((l) => (l.props.font ? [l.props.font.value] : []))));
    expect(used.size).toBeGreaterThan(1);
    for (const font of used) expect(fonts).toContain(font);
  });

  for (const script of scenes) {
    it(`"${script.name}" gives the layers of its composition`, async () => {
      const copy: Project = structuredClone(project);
      const comp = copy.compositions.find((c) => c.id === script.compositionId)!;
      const before = picture(comp);
      const api = createSceneApi({ project: copy, comp, scriptId: script.id, log() {}, plugins: set });
      await runScript({ code: script.code, language: script.language, name: script.name, scripts: copy.scripts, globals: { ...api.globals, console: quiet }, plugins: set });
      const out = api.builder.finish();
      expect(out.warnings).toEqual([]);
      Object.assign(comp, out.comp, { layers: out.layers });
      expect(picture(comp)).toEqual(before);
      // the same behind every scene when it is a layer of another one
      expect(out.layers.at(-1)).toMatchObject({ name: 'Ground', type: 'solid' });
    });
  }

  it('is put together by its macro', async () => {
    const copy: Project = structuredClone(project);
    const comp = copy.compositions.find((c) => c.id === film.id)!;
    Object.assign(comp, { layers: [], markers: [] });
    const script = copy.scripts.find((s) => s.kind === 'macro')!;
    const api = createMacroApi({ project: copy, compId: comp.id, selection: [], time: 0, log() {}, plugins: set });
    await runScript({ code: script.code, language: script.language, name: script.name, scripts: copy.scripts, globals: { ...api.globals, console: quiet }, plugins: set });
    expect(picture(comp)).toEqual(picture(film));
  });

  it('has no expression that fails', () => {
    const engine = new ExpressionEngine();
    engine.setFunctions(set.functions());
    engine.setProject(project);
    for (const comp of project.compositions) for (let t = 0; t < comp.duration; t += 0.45) expect([comp.name, t, engine.evaluateComp(comp.id, t).errors]).toEqual([comp.name, t, {}]);
  });
});

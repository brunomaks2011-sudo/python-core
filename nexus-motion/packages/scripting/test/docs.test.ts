/**
 * The examples in docs/ and in the README are part of the test suite, so the guides cannot promise what does not work.
 * The word after the language says what a listing is: ```js scene, ```js macro, ```js plugin…
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import {
  buildComposition,
  CompositionEvaluator,
  createAsset,
  createLayer,
  createProject,
  createScript,
  declarativeApi,
  parseProject,
  parseShaderParams,
  serializeProject,
  SOUND_VALUES,
  writeLevels,
  type DeclCompositionSpec,
  type Script,
} from '@nexus/core';
import { readManifest, registerPluginTypes } from '../src/plugins';
import { runScript } from '../src/sandbox/compile';
import { ExpressionEngine } from '../src/sandbox/expressions';
import { commandFiles } from '../src/sandbox/files';
import { createMacroApi } from '../src/sandbox/macroApi';
import { describePlugin, PluginSet } from '../src/sandbox/plugins';
import { createSceneApi } from '../src/sandbox/sceneApi';
import { declarativeTypings, expressionTypings, macroTypings, pluginTypings, sceneTypings } from '../src/typings';
import { check } from './check';

const ROOT = new URL('../../../', import.meta.url);
const quiet = () => {};

interface Listing {
  /** File and line, for messages. */
  at: string;
  kind: string;
  name: string;
  language: Script['language'];
  code: string;
}

const files = ['README.md', ...readdirSync(new URL('docs/', ROOT)).filter((f) => f.endsWith('.md')).map((f) => `docs/${f}`)];
const listings: Listing[] = files.flatMap((file) => {
  const text = readFileSync(new URL(file, ROOT), 'utf8');
  return [...text.matchAll(/^```(\w+) (\w+)(?: ([^\n]+))?\n([\s\S]*?)\n```$/gm)].map(([, lang, kind, name, code], i) => ({
    at: `${file}:${text.slice(0, text.indexOf(code)).split('\n').length}`,
    kind,
    name: name ?? `Listing ${i}`,
    language: lang === 'ts' ? ('typescript' as const) : ('javascript' as const),
    code,
  }));
});
const of = (kind: string) => listings.filter((l) => l.kind === kind);

const modules = of('module').map((m) => createScript({ kind: 'module', name: m.name, code: m.code, language: m.language }));
const plugins = of('plugin').map((p) => {
  const source = { code: p.code, language: p.language };
  return { ...source, manifest: readManifest(structuredClone(describePlugin(source, p.at, quiet))) };
});
const removers = plugins.map((p) => registerPluginTypes(p.manifest));
const set = new PluginSet(plugins, quiet);
afterAll(() => {
  set.dispose();
  for (const remove of removers) remove();
});

/** What the editor would mark. Modules and plugins that a listing imports are typed any, like in the app. */
function mistakes(typings: string, some: Listing[]): string[] {
  return check(typings, Object.fromEntries(some.map((l) => [`${l.at.replace(/[:/]/g, '_')}.${l.language === 'typescript' ? 'ts' : 'js'}`, `${l.code}\nexport {};`])));
}

/** A project with the files that examples use. */
function withMedia() {
  const project = createProject();
  const beats = Array.from({ length: 16 }, (_, i) => i / 2).join(' ');
  project.assets.push(createAsset({ name: 'song.mp3', kind: 'audio', uri: 'song', duration: 8, sound: { tempo: 120, beats, hits: beats, rate: 1, levels: writeLevels(new Uint8Array(8 * SOUND_VALUES).fill(200)) } }));
  project.assets.push(createAsset({ name: 'jump.mp4', kind: 'video', uri: 'jump', width: 1920, height: 1080, fps: 30, duration: 8 }));
  return project;
}

describe('examples in the documentation', () => {
  it('are there, and of kinds that are tested', () => {
    expect(of('scene').length).toBeGreaterThan(10);
    expect([...new Set(listings.map((l) => l.kind))].filter((k) => !['scene', 'module', 'macro', 'plugin', 'expression', 'composition', 'effect', 'project'].includes(k))).toEqual([]);
  });

  it('have no mistakes that the code editor would mark', () => {
    expect([
      ...mistakes(sceneTypings(), [...of('scene'), ...of('module')]),
      ...mistakes(macroTypings(), of('macro')),
      ...mistakes(pluginTypings(), of('plugin')),
      ...mistakes(declarativeTypings(), of('composition')),
      ...mistakes(expressionTypings(plugins.flatMap((p) => p.manifest.functions)), of('expression')),
    ]).toEqual([]);
  }, 60_000);

  for (const l of of('scene')) {
    it(`${l.at} makes a scene`, async () => {
      const project = withMedia();
      const script = createScript({ kind: 'scene', name: 'Example', code: l.code, language: l.language });
      project.scripts.push(script, ...modules);
      const comp = project.compositions[0];
      const api = createSceneApi({ project, comp, scriptId: script.id, log: quiet, plugins: set });
      await runScript({ code: l.code, language: l.language, name: 'Example', scripts: project.scripts, globals: { ...api.globals, console }, plugins: set });
      const out = api.builder.finish();
      expect(out.warnings).toEqual([]);
      expect(out.layers.length).toBeGreaterThan(0);
      Object.assign(comp, out.comp, { layers: out.layers });
      const engine = new ExpressionEngine();
      engine.setProject(project);
      for (const t of [0, comp.duration / 2]) expect(engine.evaluateComp(comp.id, t).errors).toEqual({});
    });
  }

  for (const l of of('macro')) {
    it(`${l.at} runs`, async () => {
      const project = createProject();
      const comp = project.compositions[0];
      comp.layers.push(createLayer('text', comp, { name: 'Title' }), createLayer('shape', comp, { name: 'Box' }), createLayer('shape', comp, { name: 'Dot' }));
      const before = JSON.stringify(project);
      const api = createMacroApi({ project, compId: comp.id, selection: comp.layers.map((x) => x.id), time: 1, log: quiet, plugins: set });
      await runScript({ code: l.code, language: l.language, name: 'Example', scripts: modules, globals: { ...api.globals, console: { log: quiet } }, plugins: set });
      expect(JSON.stringify(project)).not.toBe(before);
    });
  }

  for (const { manifest: m } of plugins) {
    if (m.generators.length) {
      it(`the layers of ${m.id} can be made`, async () => {
        const project = createProject();
        const api = createSceneApi({ project, comp: project.compositions[0], scriptId: 's', log: quiet, plugins: set });
        await runScript({ code: m.generators.map((g) => `scene.create("${m.id}/${g.key}");`).join('\n'), language: 'javascript', name: 'Example', scripts: [], globals: api.globals, plugins: set });
        const { layers, warnings } = api.builder.finish();
        expect(warnings).toEqual([]);
        expect(layers.length).toBeGreaterThan(m.generators.length);
      });
    }
    for (const [kind, tool] of [...m.commands.map((c) => ['commands', c] as const), ...m.presets.map((c) => ['presets', c] as const)]) {
      it(`${m.id}/${tool.key} runs`, async () => {
        const project = createProject();
        const comp = project.compositions[0];
        comp.layers.push(createLayer('shape', comp, { name: 'A', transform: { position: [100, 50] } }), createLayer('shape', comp, { name: 'B', transform: { position: [300, 90] } }));
        const before = JSON.stringify(project);
        const api = createMacroApi({ project, compId: comp.id, selection: comp.layers.map((x) => x.id), time: 1, log: quiet, plugins: set });
        const files = commandFiles(tool.file && { name: `list.${tool.file[0]}`, bytes: new TextEncoder().encode('First\nSecond\n') });
        await set.run(m.id, kind, tool.key, { ...api.globals, ...files.globals, params: Object.fromEntries(tool.params.map((p) => [p.key, p.default])) });
        expect(files.saved.length > 0 || JSON.stringify(project) !== before).toBe(true);
      });
    }
  }

  for (const l of of('expression')) {
    it(`${l.at} gives a value`, () => {
      const project = withMedia();
      const comp = project.compositions[0];
      const box = createLayer('shape', comp, { name: 'Box' });
      const other = createLayer('null', comp, { name: 'Controller' });
      comp.layers.push(box, other, createLayer('shape', comp, { name: 'Road', props: { shape: 'star' } }), createLayer('audio', comp, { name: 'Music', source: { assetId: project.assets[0].id } }));
      const path = l.name.startsWith('Listing') ? 'transform.position' : l.name;
      const layer = path.startsWith('props.text') ? createLayer('text', comp, { name: 'Text' }) : box;
      if (layer !== box) comp.layers.push(layer);
      const [group, key] = path.split('.') as ['transform' | 'props', string];
      layer[group][key].expression = l.code;
      const engine = new ExpressionEngine();
      engine.setFunctions(set.functions());
      engine.setProject(project);
      for (const t of [0, 0.4, 3]) {
        const { errors, values } = engine.evaluateComp(comp.id, t);
        expect(errors).toEqual({});
        expect(values[`${layer.id}|${path}`]).toBeDefined();
      }
    });
  }

  for (const l of of('composition')) {
    it(`${l.at} builds a composition`, () => {
      let spec: DeclCompositionSpec | null = null;
      const api = { ...declarativeApi, composition: (s: DeclCompositionSpec) => (spec = s) };
      new Function(...Object.keys(api), l.code)(...Object.values(api));
      expect(buildComposition(spec!).layers.length).toBeGreaterThan(0);
    });
  }

  for (const l of of('project')) {
    it(`${l.at} opens and has everything it says`, () => {
      const has = (whole: unknown, part: unknown, at: string): void => {
        if (!part || typeof part !== 'object') expect(whole, at).toBe(part);
        else for (const [k, v] of Object.entries(part)) has((whole as Record<string, unknown>)[k], v, `${at}.${k}`);
      };
      const opened = parseProject(l.code);
      has(opened, JSON.parse(l.code), 'project');
      expect(serializeProject(parseProject(serializeProject(opened)))).toBe(serializeProject(opened));
      const { layers } = opened.compositions[0];
      expect(new CompositionEvaluator(opened, opened.compositions[0]).renderableLayers(0, new Set())).toHaveLength(layers.length);
    });
  }

  for (const l of of('effect')) {
    it(`${l.at} has parameters`, () => {
      expect(l.code).toMatch(/vec4 effect\(vec2 uv\)|void mainImage/);
      expect(parseShaderParams(l.code).length).toBeGreaterThan(0);
    });
  }
});

describe('links in the documentation', () => {
  const read = (f: URL) => readFileSync(f, 'utf8').replace(/^```[\s\S]*?^```$/gm, '');
  /** Like GitHub makes them from headings. */
  const anchors = (text: string) => [...text.matchAll(/^#+ (.+)$/gm)].map(([, h]) => h.toLowerCase().replace(/[^\w\- ]+/g, '').replace(/ /g, '-'));

  for (const file of files) {
    it(`${file} points at things that exist`, () => {
      const page = new URL(file, ROOT);
      for (const [, target] of read(page).matchAll(/\]\((?!https?:)([^)\s]+)\)/g)) {
        const [path, anchor] = target.split('#');
        const to = path ? new URL(path, page) : page;
        expect(existsSync(to), target).toBe(true);
        if (anchor) expect(anchors(read(to)), target).toContain(anchor);
      }
    });
  }
});

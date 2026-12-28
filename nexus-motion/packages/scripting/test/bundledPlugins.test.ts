import { readdirSync, readFileSync } from 'node:fs';
import { createAsset, createLayer, createProject, evaluateEasing, evaluateProp, SOUND_VALUES, writeLevels, type Composition, type Layer, type Project, type PropertyDescriptor, type PropValue } from '@nexus/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readManifest, type ActivePlugin, type CommandKind } from '../src/plugins';
import { ExpressionEngine } from '../src/sandbox/expressions';
import { commandFiles } from '../src/sandbox/files';
import { runScript } from '../src/sandbox/compile';
import { createMacroApi } from '../src/sandbox/macroApi';
import { describePlugin, PluginSet } from '../src/sandbox/plugins';
import { createSceneApi } from '../src/sandbox/sceneApi';
import { pluginTypings } from '../src/typings';
import { pluginStarter } from '../../../apps/studio/src/state/pluginStarter';
import { check } from './check';

const dir = new URL('../../../plugins/', import.meta.url);
const sources = Object.fromEntries(readdirSync(dir).filter((f) => f.endsWith('.js')).map((f) => [f, readFileSync(new URL(f, dir), 'utf8')]));
const quiet = { log() {}, warn() {} };
const plugins: ActivePlugin[] = Object.entries(sources).map(([file, code]) => {
  const source = { code, language: 'javascript' as const };
  return { ...source, manifest: readManifest(structuredClone(describePlugin(source, file, quiet))) };
});
const each = <T>(pick: (p: ActivePlugin) => T[]) => plugins.flatMap((p) => pick(p).map((part) => [p.manifest.id, part] as const));

let set: PluginSet;
beforeAll(() => {
  set = new PluginSet(plugins, quiet);
});
afterAll(() => set.dispose());

/** What functions of a plugin give, like import … from "plugin:<id>". */
const exported = <T>(id: string) => set.exports(id) as T;

function workspace(names: string[] = [], size: Partial<Composition> = {}) {
  const project = createProject();
  const comp = project.compositions[0];
  Object.assign(comp, size);
  comp.layers = names.map((name, i) => {
    const layer = createLayer('shape', comp, { name });
    layer.transform.position = { value: [100 + i * 200, 300] };
    return layer;
  });
  return { project, comp };
}

/** A sound of eight seconds with two beats a second. It is loud at first, then quiet for a second, and so on. */
function addSong(ws: { project: Project; comp: Composition }, beats = Array.from({ length: 16 }, (_, i) => i / 2)): Layer {
  const levels = Array.from({ length: 8 }, (_, i) => Array.from({ length: SOUND_VALUES }, () => (i % 2 ? 0 : 255))).flat();
  const song = createAsset({ name: 'song.mp3', kind: 'audio', uri: 'song', duration: 8, sound: { tempo: beats.length ? 120 : 0, beats: beats.join(' '), hits: '0.1 0.6 4', rate: 1, levels: writeLevels(Uint8Array.from(levels)) } });
  ws.project.assets.push(song);
  const layer = createLayer('audio', ws.comp, { name: 'Music', source: { assetId: song.id } });
  ws.comp.layers.push(layer);
  return layer;
}

const defaults = (params: PropertyDescriptor[]) => Object.fromEntries(params.map((p) => [p.key, p.default]));
interface Run {
  params?: Record<string, unknown>;
  selection?: string[];
  time?: number;
  file?: { name: string; text: string };
}
async function run(ws: { project: Project; comp: Composition }, tool: string, options: Run = {}) {
  const [id, key] = tool.split('/');
  const { manifest } = plugins.find((p) => p.manifest.id === id)!;
  const kind: CommandKind = manifest.commands.some((c) => c.key === key) ? 'commands' : 'presets';
  const part = manifest[kind].find((c) => c.key === key)!;
  const selection = options.selection ?? ws.comp.layers.map((l) => l.id);
  const api = createMacroApi({ project: ws.project, compId: ws.comp.id, selection, time: options.time ?? 0, log() {}, plugins: set });
  const files = commandFiles(options.file && { name: options.file.name, bytes: new TextEncoder().encode(options.file.text) });
  const message = await set.run(id, kind, key, { ...api.globals, ...files.globals, params: { ...defaults(part.params), ...options.params } });
  return { message, saved: files.saved.map((f) => ({ name: f.name, text: new TextDecoder().decode(f.bytes) })) };
}

/** Every expression in the composition, at a few times. */
function expressionErrors(ws: { project: Project; comp: Composition }): string[] {
  const engine = new ExpressionEngine();
  engine.setFunctions(set.functions());
  engine.setProject(ws.project);
  return [0, 0.5, 2.3].flatMap((t) => Object.values(engine.evaluateComp(ws.comp.id, t).errors));
}

const layerNamed = (comp: Composition, name: string) => {
  const l = comp.layers.find((x) => x.name === name);
  if (!l) throw new Error(`no layer ${name}. There are: ${comp.layers.map((x) => x.name).join(', ')}`);
  return l;
};
const at = (l: Layer, prop: 'position' | 'scale' | 'opacity' | 'rotation', t: number) => evaluateProp(l.transform[prop]!, t - l.startTime, prop === 'opacity' || prop === 'rotation' ? 'number' : 'vec2') as never;

describe('a new plugin', () => {
  const source = { code: pluginStarter('my.plugin', 'My "first" plugin'), language: 'javascript' as const };

  it('starts with an example of each part that works', async () => {
    const manifest = readManifest(structuredClone(describePlugin(source, 'New', quiet)));
    expect(manifest).toMatchObject({ id: 'my.plugin', name: 'My "first" plugin', version: '1.0.0' });
    const own = new PluginSet([{ ...source, manifest }], quiet);
    const ws = workspace(['A', 'B', 'C']);
    const scene = createSceneApi({ project: ws.project, comp: ws.comp, scriptId: 's', log() {}, plugins: own });
    await runScript({ code: 'scene.create("my.plugin/burst", { count: 5 });', language: 'javascript', name: 'Scene', scripts: [], globals: scene.globals, plugins: own });
    expect(scene.builder.finish().layers.filter((l) => l.type === 'shape')).toHaveLength(5);
    const api = createMacroApi({ project: ws.project, compId: ws.comp.id, selection: ws.comp.layers.map((l) => l.id), time: 0, log() {}, plugins: own });
    expect(await own.run('my.plugin', 'commands', 'cascade', { ...api.globals, params: { step: 0.25 } })).toBe('3 layers, 0.25 s apart');
    expect(ws.comp.layers.map((l) => l.startTime)).toEqual([0, 0.25, 0.5]);
    own.dispose();
  });
});

describe('bundled plugins', () => {
  it('have no mistakes that the code editor would mark', () => {
    expect(check(pluginTypings(), { ...sources, 'starter.js': pluginStarter('my.plugin', 'My plugin') })).toEqual([]);
  }, 60_000);

  it('describe themselves', () => {
    expect(plugins.map((p) => p.manifest.id).sort()).toEqual(['nexus.charts', 'nexus.hud', 'nexus.looks', 'nexus.motion', 'nexus.music', 'nexus.subtitles', 'nexus.web']);
    for (const { manifest: m } of plugins) {
      expect(m.version, m.id).toMatch(/^\d+\.\d+\.\d+$/);
      expect(m.description, m.id).toBeTruthy();
      expect(m.author, m.id).toBe('NEXUS MOTION');
    }
  });

  it('do not take each other\'s functions', () => {
    const names = plugins.flatMap((p) => p.manifest.functions);
    expect(new Set(names).size).toBe(names.length);
  });

  it.each(each((p) => p.manifest.easings).map(([id, e]) => [`${id}/${e.key}`, e.values] as const))('%s begins at 0 and ends at 1', (_, values) => {
    expect(values[0]).toBeCloseTo(0, 3);
    expect(values[values.length - 1]).toBeCloseTo(1, 3);
    expect(values.every((v) => Number.isFinite(v) && v > -0.5 && v < 1.6)).toBe(true);
  });

  /** Every number at its smallest and at its largest. */
  const extremes = (params: PropertyDescriptor[]) =>
    (['min', 'max'] as const).map((edge) =>
      Object.fromEntries(
        params.flatMap((p): Array<[string, PropValue]> => {
          const v = p[edge];
          if (v === undefined) return [];
          return [[p.key, p.type === 'vec2' ? [v, v] : v]];
        }),
      ),
    );

  it.each(each((p) => p.manifest.generators).map(([id, g]) => [`${id}/${g.key}`, g.params] as const))('%s makes layers with any settings', async (type, params) => {
    for (const given of [{}, ...extremes(params)]) {
      const ws = workspace();
      const song = addSong(ws);
      const api = createMacroApi({ ...ws, compId: ws.comp.id, selection: [], time: 0, log() {}, plugins: set });
      (api.globals.comp as { add(type: string, props: object): unknown }).add(type, given);
      expect(ws.comp.layers.length).toBeGreaterThan(2);
      expect(ws.comp.layers.filter((l) => !l.groupId && l !== song)).toHaveLength(1);
      expect(expressionErrors(ws)).toEqual([]);
      expect(JSON.stringify(ws.comp.layers)).not.toMatch(/NaN|null,null/);
    }
  });

  const FILES: Record<string, string> = { srt: '1\n00:00:01,000 --> 00:00:02,000\nHello', csv: 'Month,Sales\nJan,3\nFeb,5' };
  const tools = each((p) => [...p.manifest.commands, ...p.manifest.presets]).map(([id, c]) => [`${id}/${c.key}`, c] as const);
  it.each(tools)('%s runs with its own settings', async (tool, part) => {
    const ws = workspace(['A', 'B', 'C']);
    const text = ws.comp.layers[0];
    Object.assign(text, createLayer('text', ws.comp, { name: 'A' }), { id: text.id });
    const ext = part.file?.[0];
    const selection = ws.comp.layers.map((l) => l.id);
    addSong(ws);
    await run(ws, tool, { selection, file: ext ? { name: `in.${ext}`, text: FILES[ext] } : undefined });
    expect(expressionErrors(ws)).toEqual([]);
  });
});

describe('Motion Tools', () => {
  it('stagger layers in several orders', async () => {
    const starts = async (order: string) => {
      const ws = workspace(['A', 'B', 'C', 'D']);
      ws.comp.layers.reverse(); // D is on top, and to the right
      for (const l of ws.comp.layers) Object.assign(l, { startTime: 1, inPoint: 1, outPoint: 3 });
      await run(ws, 'nexus.motion/stagger', { params: { step: 0.5, order } });
      return Object.fromEntries(ws.comp.layers.map((l) => [l.name, l.inPoint]));
    };
    expect(await starts('top')).toEqual({ D: 1, C: 1.5, B: 2, A: 2.5 });
    expect(await starts('bottom')).toEqual({ A: 1, B: 1.5, C: 2, D: 2.5 });
    expect(await starts('left')).toEqual({ A: 1, B: 1.5, C: 2, D: 2.5 });
    expect(await starts('middle')).toEqual({ A: 1.5, B: 1, C: 1, D: 1.5 });
    expect(Object.values(await starts('random')).sort()).toEqual([1, 1.5, 2, 2.5]);
  });

  it('put layers end to end, with fades', async () => {
    const ws = workspace(['A', 'B', 'C']);
    for (const l of ws.comp.layers) Object.assign(l, { inPoint: 0, outPoint: 2 });
    await run(ws, 'nexus.motion/sequence', { params: { overlap: 0.5, fade: true } });
    const [a, b, c] = ws.comp.layers;
    expect([a, b, c].map((l) => [l.inPoint, l.outPoint])).toEqual([[0, 2], [1.5, 3.5], [3, 5]]);
    expect([at(a, 'opacity', 0), at(a, 'opacity', 1.5), at(a, 'opacity', 2)]).toEqual([1, 1, 0]);
    expect([at(b, 'opacity', 1.5), at(b, 'opacity', 2), at(b, 'opacity', 3), at(b, 'opacity', 3.5)]).toEqual([0, 1, 1, 0]);
    expect([at(c, 'opacity', 3), at(c, 'opacity', 3.5), at(c, 'opacity', 5)]).toEqual([0, 1, 1]);
  });

  it('arrange layers around the place where they are', async () => {
    const places = (comp: Composition) => comp.layers.map((l) => (l.transform.position.value as number[]).map((v) => Math.round(v)));
    const grid = workspace(['A', 'B', 'C', 'D', 'E']);
    await run(grid, 'nexus.motion/grid', { params: { columns: 3, distance: [100, 50] } });
    expect(places(grid.comp)).toEqual([[400, 275], [500, 275], [600, 275], [400, 325], [500, 325]]);
    const circle = workspace(['A', 'B', 'C', 'D']);
    await run(circle, 'nexus.motion/circle', { params: { radius: 100, start: -90, turn: true } });
    expect(places(circle.comp)).toEqual([[400, 200], [500, 300], [400, 400], [300, 300]]);
    expect(circle.comp.layers.map((l) => l.transform.rotation.value)).toEqual([0, 90, 180, 270]);
  });

  it('moves layers along a path', async () => {
    const ws = workspace(['A', 'B', 'Road']);
    const [a, b, road] = ws.comp.layers;
    road.props.shape = { value: 'path' };
    road.props.path = { value: { closed: false, vertices: [[-200, 0], [200, 0], [200, 200]].map(([x, y]) => ({ p: [x, y], i: [0, 0], o: [0, 0] })) } };
    road.transform.position = { value: [500, 300] };
    await run(ws, 'nexus.motion/path', { time: 1, params: { seconds: 3, delay: 0.5, pace: 'linear' } });
    expect([at(a, 'position', 1), at(a, 'position', 3), at(a, 'position', 4)]).toEqual([[300, 300], [700, 300], [700, 500]]);
    expect([at(b, 'position', 1.5), at(b, 'position', 4.5)]).toEqual([[300, 300], [700, 500]]);
    expect([a, b, road].map((l) => !!l.orient)).toEqual([true, true, false]);
    // the lowest of several other shapes; and round and round
    const round = workspace(['A', 'B']);
    const [dot, circle] = round.comp.layers;
    Object.assign(circle.props, { shape: { value: 'ellipse' }, size: { value: [200, 200] } });
    circle.transform.position = { value: [500, 300] };
    await run(round, 'nexus.motion/path', { params: { seconds: 1, pace: 'linear', turn: false, loop: true } });
    expect([0, 1.5, 3.25].map((t) => (at(dot, 'position', t) as number[]).map(Math.round))).toEqual([[500, 200], [500, 400], [600, 300]]);
    expect(dot.orient).toBeFalsy();
    await expect(run(workspace(['A']), 'nexus.motion/path')).rejects.toThrow(/Select the layers that move/);
  });

  it('lets layers fall onto what is there', async () => {
    const make = () => {
      const ws = workspace(['A', 'B', 'Plate', 'Sky', 'Title'], { width: 1000, height: 1000, duration: 4 });
      const [a, b, plate, sky, title] = ws.comp.layers;
      for (const [l, size, position] of [[a, [100, 100], [300, 200]], [b, [100, 100], [700, 200]], [plate, [200, 50], [300, 600]], [sky, [1000, 1000], [500, 500]]] as const) {
        l.props.size = { value: [...size] };
        l.transform.position = { value: [...position] };
      }
      title.type = 'text';
      title.props = { text: { value: 'Title' } };
      title.transform.position = { value: [700, 800] };
      return { ws, a, b, selection: [a.id, b.id] };
    };
    const place = (l: Layer, t: number) => [l.transform.positionX, l.transform.positionY].map((p) => Math.round(evaluateProp(p, t, 'number') as number));

    const { ws, a, b, selection } = make();
    const { message } = await run(ws, 'nexus.motion/fall', { time: 1, selection, params: { bounce: 0 } });
    expect(message).toBe('2 layers, 2 collisions');
    expect([place(a, 1), place(b, 1)]).toEqual([[300, 200], [700, 200]]);
    // on the plate and on the lower edge; the background and the text are in nobody's way
    expect([place(a, 4), place(b, 4)]).toEqual([[300, 525], [700, 950]]);
    expect(ws.comp.layers.slice(2).some((l) => l.separatePosition || l.transform.position.keyframes)).toBe(false);

    const all = make();
    await run(all.ws, 'nexus.motion/fall', { selection: all.selection, params: { bounce: 0, others: 'all', delay: 0.5 } });
    expect(place(all.b, 0.4)).toEqual([700, 200]);
    expect(place(all.b, 4)[1]).toBeLessThan(760);

    const none = make();
    await run(none.ws, 'nexus.motion/fall', { selection: none.selection, params: { others: 'none', edges: 'none', gravity: 0, start: 'burst', speed: 100, seconds: 2 } });
    const [left, right] = [place(none.a, 2), place(none.b, 2)];
    expect(left[0]).toBeLessThan(170);
    expect(right[0]).toBeGreaterThan(830);

    // a member of a group lands on another one, and the group itself is not in its way
    const inside = make();
    const group = createLayer('group', inside.ws.comp, { name: 'All' });
    group.transform.position = { value: [500, 500] };
    group.transform.anchor = { value: [500, 500] };
    inside.ws.comp.layers.unshift(group);
    inside.a.groupId = inside.ws.comp.layers[3].groupId = group.id;
    await run(inside.ws, 'nexus.motion/fall', { selection: [inside.a.id], params: { bounce: 0 } });
    expect(place(inside.a, 4)).toEqual([300, 525]);
  });

  it('presets start and end with what the layer has', async () => {
    const ws = workspace(['A']);
    const [a] = ws.comp.layers;
    a.transform.scale = { value: [2, 1.5] };
    await run(ws, 'nexus.motion/squash', { time: 1 });
    expect([at(a, 'scale', 1), at(a, 'scale', 1.8)]).toEqual([[2, 1.5], [2, 1.5]]);
    expect((at(a, 'scale', 1.144) as number[])[0]).toBeCloseTo(2.6, 1);
    const pop = workspace(['A']);
    await run(pop, 'nexus.motion/jelly', { time: 0.5 });
    expect(at(pop.comp.layers[0], 'scale', 0.5)).toEqual([0, 0]);
    expect(at(pop.comp.layers[0], 'scale', 3)).toEqual([1, 1]);
  });

  it('swings around the angle that is set', async () => {
    const ws = workspace(['A']);
    ws.comp.layers[0].transform.rotation = { value: 30 };
    await run(ws, 'nexus.motion/swing', { params: { angle: 10, seconds: 2 } });
    const engine = new ExpressionEngine();
    engine.setFunctions(set.functions());
    engine.setProject(ws.project);
    const at = (t: number) => Object.values(engine.evaluateComp(ws.comp.id, t).values)[0] as number;
    expect([0, 0.5, 1, 1.5].map((t) => Math.round(at(t) * 1000) / 1000)).toEqual([30, 40, 30, 20]);
  });
});

describe('Music', () => {
  /** A dot in a composition of 1000 px and what it is like at some times. */
  async function follow(tool: string, params: Record<string, unknown>, times: number[], start = 0) {
    const ws = workspace(['Dot'], { width: 1000, height: 1000 });
    const [dot] = ws.comp.layers;
    dot.transform.position = { value: [500, 500] };
    const song = addSong(ws);
    Object.assign(song, { startTime: start, inPoint: start });
    await run(ws, tool, { params, selection: [dot.id] });
    const engine = new ExpressionEngine();
    engine.setFunctions(set.functions());
    engine.setProject(ws.project);
    const round = (v: unknown): unknown => (Array.isArray(v) ? v.map(round) : Math.round((v as number) * 1000) / 1000 + 0);
    return times.map((t) => {
      const { values, errors } = engine.evaluateComp(ws.comp.id, t);
      expect(errors).toEqual({});
      return round(Object.values(values)[0]);
    });
  }

  it('follows the beat, or how loud it is', async () => {
    const params = { fall: 0.5, strength: 0.5 };
    expect(await follow('nexus.music/follow', params, [0, 0.25, 0.499, 0.5, 9])).toEqual([[1.5, 1.5], [1.125, 1.125], [1, 1], [1.5, 1.5], [1, 1]]);
    expect(await follow('nexus.music/follow', { ...params, what: 'bass', fall: 0, property: 'position' }, [0, 0.5, 1])).toEqual([[500, 250], [500, 375], [500, 500]]);
    expect(await follow('nexus.music/follow', { ...params, what: 'all', fall: 0, property: 'opacity', strength: 1 }, [0, 0.5, 1])).toEqual([1, 0.5, 0]);
    expect(await follow('nexus.music/follow', { ...params, property: 'rotation', strength: 1 }, [0, 0.25])).toEqual([90, 22.5]);
  });

  it('turns on every beat, and not before the first', async () => {
    expect(await follow('nexus.music/turn', { angle: 90 }, [0, 1.9, 2, 2.25, 2.5, 2.75, 3], 2)).toEqual([0, 0, 0, 90, 90, 180, 180]);
  });

  it('cuts to the beat', async () => {
    const ws = workspace(['A', 'B', 'C'], { duration: 8 });
    const [a, b, c] = ws.comp.layers;
    Object.assign(b, { startTime: -1, inPoint: 1, outPoint: 3 });
    addSong(ws);
    const selection = [a.id, b.id, c.id];
    const timing = () => [a, b, c].map((l) => [l.startTime, l.inPoint, l.outPoint]);
    expect((await run(ws, 'nexus.music/cut', { selection, time: 0.3, params: { every: 2 } })).message).toBe('3 layers, each for 2 beats');
    expect(timing()).toEqual([[0.5, 0.5, 1.5], [-0.5, 1.5, 2.5], [2.5, 2.5, 3.5]]);
    await run(ws, 'nexus.music/cut', { selection, time: 7, params: { every: 1, order: 'bottom' } }).catch((e) => expect(e.message).toBe('After the playhead there are beats for 2 of 3 layers'));
    await run(ws, 'nexus.music/cut', { selection, time: 6.5, params: { every: 1, order: 'bottom' } });
    expect([c, b, a].map((l) => [l.inPoint, l.outPoint])).toEqual([[6.5, 7], [7, 7.5], [7.5, 8]]);
  });

  it('sets markers', async () => {
    const ws = workspace([], { duration: 5 });
    addSong(ws);
    expect((await run(ws, 'nexus.music/markers', { params: { every: 4, first: 2 } })).message).toBe('3 markers');
    expect(ws.comp.markers.map((m) => [m.time, m.label])).toEqual([[0.5, '1'], [2.5, '2'], [4.5, '3']]);
    ws.comp.markers = [];
    await run(ws, 'nexus.music/markers', { params: { at: 'hits', every: 1 } });
    expect(ws.comp.markers.map((m) => m.time)).toEqual([0.1, 0.6, 4]);
  });

  it('shows the sound as bars that stand where they are', async () => {
    const ws = workspace([], { width: 1000, height: 1000 });
    addSong(ws);
    const api = createMacroApi({ ...ws, compId: ws.comp.id, selection: [], time: 0, log() {}, plugins: set });
    (api.globals.comp as { add(type: string, props: object): unknown }).add('nexus.music/bars', { shape: 'ground', count: 4, width: 400, height: 300, gap: 0.5, fall: 0 });
    const bars = ws.comp.layers.filter((l) => l.type === 'shape');
    expect(bars).toHaveLength(4);
    const engine = new ExpressionEngine();
    engine.setProject(ws.project);
    const seen = (t: number) => bars.map((l) => [engine.evaluate(ws.comp.id, l.id, 'props.size', t), engine.evaluate(ws.comp.id, l.id, 'transform.anchor', t)]);
    expect(seen(0)[0]).toEqual([[50, 300], [0, 150]]);
    expect(seen(1)[3]).toEqual([[50, 50], [0, 25]]);
  });

  it('says what is missing', async () => {
    const ws = workspace(['A']);
    const selection = [ws.comp.layers[0].id];
    await expect(run(ws, 'nexus.music/pulse', { selection })).rejects.toThrow('no layer of this composition has sound');
    addSong(ws, []);
    await expect(run(ws, 'nexus.music/pulse', { selection })).rejects.toThrow('There is no steady beat in this sound');
  });
});

describe('Subtitles', () => {
  const { parse } = { parse: (text: string) => exported<{ parse(text: string): Array<{ from: number; to: number; text: string }> }>('nexus.subtitles').parse(text) };

  it('read both formats', () => {
    expect(parse('\r\n1\r\n00:00:01,500 --> 00:00:03,000\r\nHello <i>there</i>\r\nyou\r\n\r\n2\r\n01:00:00,000 --> 01:00:01,250\r\n{\\an8}Up here\r\n')).toEqual([
      { from: 1.5, to: 3, text: 'Hello there\nyou' },
      { from: 3600, to: 3601.25, text: 'Up here' },
    ]);
    // no numbers, short times, settings after the time, notes between the lines
    expect(parse('WEBVTT - a file\n\nNOTE not a line\n\n00:01.000 --> 00:02.000 align:start position:10%\nOne\n\nintro\n00:03.000 --> 00:04.000\n<v Ada>Two</v>')).toEqual([
      { from: 1, to: 2, text: 'One' },
      { from: 3, to: 4, text: 'Two' },
    ]);
    expect(parse('nothing in here')).toEqual([]);
  });

  it('come back the way they went in', async () => {
    const ws = workspace([], { duration: 5 });
    const file = '1\n00:00:01,000 --> 00:00:02,500\nFirst\nline\n\n2\n00:00:08,000 --> 00:00:09,040\nLast\n';
    const { message } = await run(ws, 'nexus.subtitles/import', { file: { name: 'talk.srt', text: file } });
    expect(message).toBe('2 subtitles from talk.srt');
    expect(ws.comp.duration).toBeCloseTo(9.04);
    const group = layerNamed(ws.comp, 'Subtitles');
    expect(ws.comp.layers.filter((l) => l.groupId === group.id).map((l) => [l.name, l.inPoint, l.outPoint])).toEqual([['Last', 8, 9.04], ['First line', 1, 2.5]]);
    expect([group.inPoint, group.outPoint]).toEqual([0, 9.04]);

    expect((await run(ws, 'nexus.subtitles/export')).saved).toEqual([{ name: `${ws.comp.name}.srt`, text: file }]);
    const { saved } = await run(ws, 'nexus.subtitles/export', { params: { format: 'vtt', layers: 'selected' }, selection: [group.id] });
    expect(saved[0].text).toBe('WEBVTT\n\n1\n00:00:01.000 --> 00:00:02.500\nFirst\nline\n\n2\n00:00:08.000 --> 00:00:09.040\nLast\n');
  });

  it('can start at the playhead and keep the composition as it is', async () => {
    const ws = workspace([], { duration: 5 });
    await run(ws, 'nexus.subtitles/import', { file: { name: 'a.srt', text: '1\n00:00:01,000 --> 00:00:09,000\nHere\n\n2\n00:00:07,000 --> 00:00:08,000\nToo late' }, time: 2, params: { playhead: true, extend: false } });
    expect(ws.comp.duration).toBe(5);
    expect(ws.comp.layers.filter((l) => l.type === 'text').map((l) => [l.name, l.inPoint, l.outPoint])).toEqual([['Here', 3, 5]]);
  });

  it('say what is wrong', async () => {
    await expect(run(workspace(), 'nexus.subtitles/import', { file: { name: 'a.srt', text: 'Dear diary' } })).rejects.toThrow('There are no subtitles in a.srt');
    await expect(run(workspace(['A']), 'nexus.subtitles/export')).rejects.toThrow('There are no text layers');
  });
});

describe('Charts from Data', () => {
  const lib = () => exported<{ table(text: string): string[][]; number(v: unknown): number; read(file: { name: string; text: string }, column?: number): Array<{ label: string; value: number }> }>('nexus.charts');

  it('read tables the way spreadsheets write them', () => {
    expect(lib().table('Name;Value\r\n"Smith; Ann";1.234,5\r\n\r\n"say ""hi""";2\r\n')).toEqual([['Name', 'Value'], ['Smith; Ann', '1.234,5'], ['say "hi"', '2']]);
    expect(lib().table('a,"two\nlines"\nb,2')).toEqual([['a', 'two\nlines'], ['b', '2']]);
    expect(['1,234.5', '1.234,5', '12 %', '$3', '-4', '1,234', '', 'n/a', 7].map(lib().number)).toEqual([1234.5, 1234.5, 12, 3, -4, 1234, NaN, NaN, 7]);
  });

  it('take the header away and choose a column', () => {
    const csv = { name: 'a.csv', text: 'Month,Sales,Cost\nJan,3,30\nFeb,5,50' };
    expect(lib().read(csv)).toEqual([{ label: 'Jan', value: 3 }, { label: 'Feb', value: 5 }]);
    expect(lib().read(csv, 3).map((p) => p.value)).toEqual([30, 50]);
    expect(() => lib().read(csv, 9)).toThrow('Column 9 of a.csv has no numbers');
  });

  it('read the usual shapes of JSON', () => {
    const read = (data: unknown) => lib().read({ name: 'a.json', text: JSON.stringify(data) });
    const both = [{ label: 'a', value: 1 }, { label: 'b', value: 2 }];
    expect(read({ a: 1, b: 2 })).toEqual(both);
    expect(read([{ name: 'a', n: 1 }, { name: 'b', n: 2 }])).toEqual(both);
    expect(read([['a', 1], ['b', 2]])).toEqual(both);
    expect(read([4, 5])).toEqual([{ label: '1', value: 4 }, { label: '2', value: 5 }]);
  });

  it('make bars as high as the numbers', async () => {
    const ws = workspace();
    await run(ws, 'nexus.charts/bars', { file: { name: 'a.csv', text: 'Q1,10\nQ2,20\nQ3,-10' }, params: { title: 'Profit' }, time: 1 });
    const height = (name: string) => (layerNamed(ws.comp, name).props.size.value as number[])[1];
    expect(height('Bar Q2') / height('Bar Q1')).toBeCloseTo(2, 5);
    expect(height('Bar Q3')).toBeCloseTo(height('Bar Q1'), 5);
    const [q1, q3] = [layerNamed(ws.comp, 'Bar Q1'), layerNamed(ws.comp, 'Bar Q3')];
    // both stand on the baseline: one goes up from it, one down
    expect((q1.transform.anchor.value as number[])[1]).toBeCloseTo(height('Bar Q1') / 2, 5);
    expect((q3.transform.anchor.value as number[])[1]).toBeCloseTo(-height('Bar Q3') / 2, 5);
    expect(at(q1, 'scale', 1)).toEqual([1, 0]);
    expect(at(q1, 'scale', 4)).toEqual([1, 1]);
    expect(layerNamed(ws.comp, 'Title').props.text.value).toBe('Profit');
    expect(expressionErrors(ws)).toEqual([]);
  });

  it('count to exactly the value, along with the bar', async () => {
    const ws = workspace([], { duration: 8 });
    await run(ws, 'nexus.charts/bars', { file: { name: 'a.csv', text: 'Q1,12.5' }, params: { decimals: 1 }, time: 0 });
    const engine = new ExpressionEngine();
    engine.setFunctions(set.functions());
    engine.setProject(ws.project);
    const text = (t: number) => Object.values(engine.evaluateComp(ws.comp.id, t).values)[0];
    expect([text(0), text(5)]).toEqual(['0.0', '12.5']);
    const bar = layerNamed(ws.comp, 'Bar Q1');
    const k = (at(bar, 'scale', 0.8) as number[])[1];
    expect(Number(text(0.8))).toBeCloseTo(12.5 * k, 0);
    expect(evaluateEasing(bar.transform.scale.keyframes![0].easing!, 1)).toBe(1);
  });
});

describe('Web Export', () => {
  const moving = () => {
    const ws = workspace(['Big Dot', '2nd', '2nd']);
    const [a] = ws.comp.layers;
    Object.assign(a, { inPoint: 1, outPoint: 3 });
    a.transform.position = { value: [0, 0], keyframes: [{ id: 'k1', time: 1, value: [0, 0], easing: { type: 'linear' } }, { id: 'k2', time: 2, value: [100, 50], easing: { type: 'linear' } }] as never };
    return ws;
  };

  it('writes keyframes for CSS, and only as many as needed', async () => {
    const ws = moving();
    const { saved, message } = await run(ws, 'nexus.web/css', { params: { origin: 'start', fps: 30 } });
    expect(message).toBe('CSS for 3 layers');
    const css = saved[0].text;
    expect(saved[0].name).toBe(`${ws.comp.name}.css`);
    expect(css).toContain('.big-dot {\n  animation: big-dot 2s linear 1s infinite both;\n}');
    const frames = css.slice(css.indexOf('@keyframes big-dot'), css.indexOf('.l-2nd'));
    expect(frames.match(/%/g)).toHaveLength(3);
    expect(frames).toContain('0% { transform: translate(0px, 0px) rotate(0deg) scale(1, 1); opacity: 1; }');
    expect(frames).toContain('50% { transform: translate(100px, 50px)');
    expect(css).toContain('@keyframes l-2nd-2 {');
  });

  it('keeps curves smooth', () => {
    const { simplify } = exported<{ simplify(samples: Array<Record<string, number>>): Array<Record<string, number>> }>('nexus.web');
    const samples = Array.from({ length: 61 }, (_, i) => ({ time: i / 60, x: Math.sin((i / 60) * Math.PI) * 300, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1 }));
    const kept = simplify(samples);
    expect(kept.length).toBeGreaterThan(10);
    expect(kept.length).toBeLessThan(61);
    // no sample is further away from the lines between those that are left than the eye can see
    for (const s of samples) {
      const j = Math.max(1, kept.findIndex((k) => k.time >= s.time));
      const [a, b] = [kept[j - 1], kept[j]];
      expect(Math.abs(a.x + ((s.time - a.time) / (b.time - a.time)) * (b.x - a.x) - s.x)).toBeLessThanOrEqual(0.2501);
    }
  });

  it('includes what expressions do', async () => {
    const ws = moving();
    ws.comp.fps = 10;
    // a function of another plugin, too
    ws.comp.layers[0].transform.rotation = { value: 5, expression: 'value + swing(10, 4)' };
    const { layers } = JSON.parse((await run(ws, 'nexus.web/data', { selection: [ws.comp.layers[0].id] })).saved[0].text);
    expect([0, 10, 20].map((i) => layers[0].frames.rotation[i])).toEqual([15, 5, -5]);
  });

  it('writes numbers for every frame', async () => {
    const ws = moving();
    ws.comp.fps = 10;
    const json = JSON.parse((await run(ws, 'nexus.web/data', { selection: [ws.comp.layers[0].id] })).saved[0].text);
    expect(json).toMatchObject({ width: ws.comp.width, fps: 10, layers: [{ name: 'Big Dot', start: 1, end: 3 }] });
    expect(json.layers[0].frames.x.slice(0, 11)).toEqual([0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100]);
    expect(json.layers[0].frames.time).toHaveLength(21);
    const csv = (await run(ws, 'nexus.web/data', { params: { format: 'csv' } })).saved[0].text.split('\n');
    expect(csv[0]).toBe('layer,time,x,y,rotation,scaleX,scaleY,opacity');
    expect(csv[1]).toBe('"Big Dot",1.0000,0,0,0,1,1,1');
  });
});

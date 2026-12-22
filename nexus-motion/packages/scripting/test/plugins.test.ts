import { afterEach, describe, expect, it } from 'vitest';
import { createEffect, createLayer, createProject, createScript, effectRegistry, evaluateEasing, evaluateProp, generatorRegistry, migrateProject, parseEasing, serializeProject, type Layer, type PropValue, type ScriptControl } from '@nexus/core';
import { controlValues, describeControls, mergeControls } from '../src/controls';
import { compareVersions, readManifest, type ActivePlugin, type PluginManifest } from '../src/plugins';
import { runScript } from '../src/sandbox/compile';
import { ExpressionEngine } from '../src/sandbox/expressions';
import { commandFiles, decodeText } from '../src/sandbox/files';
import { createMacroApi } from '../src/sandbox/macroApi';
import { describePlugin, PluginSet } from '../src/sandbox/plugins';
import { createSceneApi } from '../src/sandbox/sceneApi';

const quiet = { log() {}, warn() {} };
/** What the host learns from a plugin's code: the definition goes through a message as plain data. */
const read = (code: string): PluginManifest => readManifest(structuredClone(describePlugin({ code, language: 'typescript' }, 'Test plugin', quiet)));
const active = (code: string): ActivePlugin => ({ code, language: 'typescript', manifest: read(code) });

let sets: PluginSet[] = [];
const load = (...codes: string[]) => {
  const set = new PluginSet(codes.map(active), quiet);
  sets.push(set);
  return set;
};
afterEach(() => {
  for (const s of sets) s.dispose();
  sets = [];
});

const SHAPES = `
  const COLORS = ["#00e5ff", "#7c4dff"];
  export const twice = (n: number) => n * 2;
  export default definePlugin({
    id: "test.shapes",
    name: "Test shapes",
    version: "1.2.0",
    generators: {
      ring: {
        name: "Ring",
        params: { count: { value: 6, min: 1, max: 40, step: 1 }, distance: 100, color: "#ff0000" },
        create(scene, { count, distance, color }) {
          for (let i = 0; i < count; i++) {
            const a = (i / count) * TAU;
            const dot = scene.create("circle", { name: "Dot", radius: 10, color, x: Math.cos(a) * distance, y: Math.sin(a) * distance });
            animate(dot, { opacity: 1, from: { opacity: 0 }, delay: i * 0.1, duration: 0.5 });
          }
        },
      },
      cloud: {
        create(scene) {
          for (let i = 0; i < 3; i++) scene.create("circle", { x: random(-100, 100), y: Math.random() * 100 });
        },
      },
      pair: {
        create(scene) {
          scene.create("test.shapes/ring", { count: 2, x: -200, start: 1 });
          scene.create("text", { text: "Hi" });
        },
      },
    },
  });
`;

async function scene(code: string, plugins: PluginSet, opts: { controls?: ScriptControl[]; scripts?: ReturnType<typeof createScript>[] } = {}) {
  const project = createProject();
  const comp = project.compositions[0];
  const logs: string[] = [];
  const api = createSceneApi({ project, comp, scriptId: 'scr', log: (_l, a) => logs.push(a.join(' ')), plugins, controls: opts.controls });
  await runScript({ code, language: 'javascript', name: 'Scene', scripts: opts.scripts ?? [], globals: { ...api.globals, console }, plugins });
  return { ...api.builder.finish(), comp, logs, project };
}
const byName = (layers: Layer[], name: string) => layers.filter((l) => l.name === name);
/** Controls as they are after someone changed them in the inspector. */
const change = (controls: ScriptControl[], values: Record<string, PropValue>) => controls.map((c) => (c.key in values ? { ...c, value: values[c.key] } : c));

describe('reading a plugin', () => {
  it('fills in what is left out', () => {
    const m = read(`
      export default definePlugin({
        id: "me.kit", name: "Kit",
        effects: { softEdge: "uniform float uAmount; // @param min=0 max=40 default=8\\nvec4 effect(vec2 uv) { return sampleTexture(uv); }" },
        commands: { fitAll: { run() {} } },
        presets: { popIn: { category: "Entrance", params: { strength: 1.2 }, run() {} } },
        easings: { hop: (t) => t * t },
        expressions: { orbit: (r) => r },
      });
    `);
    expect(m).toMatchObject({
      id: 'me.kit',
      version: '1.0.0',
      effects: [{ key: 'softEdge', name: 'Soft edge', category: 'Plugins' }],
      commands: [{ key: 'fitAll', name: 'Fit all', params: [] }],
      presets: [{ key: 'popIn', category: 'Entrance', params: [{ key: 'strength', label: 'Strength', type: 'number', default: 1.2 }] }],
      functions: ['orbit'],
    });
    expect(m.easings[0].values).toHaveLength(65);
    expect(m.easings[0].values[32]).toBeCloseTo(0.25);
  });

  it('works without the export and as a CommonJS module', () => {
    expect(read('definePlugin({ id: "a.b", name: "A" })').id).toBe('a.b');
    expect(read('module.exports = { id: "a.c", name: "A" }').id).toBe('a.c');
  });

  const wrong: Array<[string, RegExp]> = [
    ['const x = 1;', /id must be lower-case/],
    ['definePlugin({ id: "No Spaces", name: "x" })', /id must be lower-case.*"No Spaces"/],
    ['definePlugin({ id: "a.b", name: "x", generators: { ring: { params: {} } } })', /generators\.ring needs a function create\(\)/],
    ['definePlugin({ id: "a.b", name: "x", commands: { go: {} } })', /commands\.go needs a function run\(\)/],
    ['definePlugin({ id: "a.b", name: "x", commands: { go: { needs: "luck", run() {} } } })', /needs must be "selection" or "composition"/],
    ['definePlugin({ id: "a.b", name: "x", commands: { go: { file: "*.tar.gz", run() {} } } })', /file must be a list of file name extensions/],
    ['definePlugin({ id: "a.b", name: "x", generators: { r: { params: { duration: 1 }, create() {} } } })', /"duration" already.*scene\.duration/],
    ['definePlugin({ id: "a.b", name: "x", generators: { r: { params: { x: 1 }, create() {} } } })', /"x" already/],
    ['definePlugin({ id: "a.b", name: "x", generators: { r: { params: { size: { min: 4 } }, create() {} } } })', /params\.size: give a value/],
    ['definePlugin({ id: "a.b", name: "x", effects: { e: { name: "E" } } })', /glsl must be the code of a shader/],
    ['definePlugin({ id: "a.b", name: "x", effects: { e: { glsl: "vec4 effect(vec2 uv) { return sampleTexture(uv); }", padding: "uSize" } } })', /padding must be a number of pixels or the name/],
    ['definePlugin({ id: "a.b", name: "x", easings: { e: 3 } })', /easings\.e must be a function/],
    ['definePlugin({ id: "a.b", name: "x", expressions: { wiggle: () => 1 } })', /expressions have "wiggle" already/],
    ['import x from "other"; x(); definePlugin({ id: "a.b", name: "x" })', /a plugin is a single file/],
    ['animate({}, {}); definePlugin({ id: "a.b", name: "x" })', /animate\(\) works inside create\(\) and run\(\) only/],
  ];
  it.each(wrong)('explains what is wrong with %s', (code, message) => {
    expect(() => read(code)).toThrow(message);
  });

  it('says where an error is', () => {
    let error: { diagnostic?: { line?: number; script?: string } } = {};
    try {
      read('const a = 1;\nconst b = 2;\nnope();');
    } catch (e) {
      error = e as typeof error;
    }
    expect(error.diagnostic).toMatchObject({ line: 3, script: 'Test plugin' });
  });

  it('compares versions by number', () => {
    expect(compareVersions('1.10.0', '1.9.3')).toBeGreaterThan(0);
    expect(compareVersions('2.0', '2.0.0')).toBe(0);
    expect(compareVersions('0.9', '1')).toBeLessThan(0);
  });
});

describe('generators', () => {
  it('put their layers into a group in the middle of the picture', async () => {
    const { layers, comp } = await scene('scene.create("test.shapes/ring", { count: 4, opacity: 0.5 });', load(SHAPES));
    const group = byName(layers, 'Ring 1')[0];
    expect(group.type).toBe('group');
    expect(group.transform.position.value).toEqual([comp.width / 2, comp.height / 2]);
    expect(group.transform.anchor.value).toEqual([0, 0]);
    expect(group.transform.opacity.value).toBe(0.5);
    const dots = byName(layers, 'Dot');
    expect(dots).toHaveLength(4);
    expect(dots.every((d) => d.groupId === group.id)).toBe(true);
    expect(dots.map((d) => d.script!.key).sort()).toEqual(['Ring 1/Dot', 'Ring 1/Dot#2', 'Ring 1/Dot#3', 'Ring 1/Dot#4']);
    // listed under the group
    expect(layers[0]).toBe(group);
  });

  it('start when their layer starts and play at its speed', async () => {
    const { layers } = await scene('scene.create("test.shapes/ring", { count: 2, start: 2, end: 4, speed: 2 });', load(SHAPES));
    const dots = byName(layers, 'Dot').reverse();
    const opacity = (l: Layer, t: number) => evaluateProp(l.transform.opacity, (t - l.startTime) / l.stretch, 'number');
    expect(dots.map((d) => [d.inPoint, d.outPoint])).toEqual([[2, 4], [2, 4]]);
    // the second dot fades in 0.1 s after the first, which is 0.05 s at double speed
    expect(opacity(dots[1], 2.05)).toBeCloseTo(0);
    expect(opacity(dots[1], 2.3)).toBeCloseTo(1);
  });

  it('do not change the numbers of the layers around them', async () => {
    const names = async (count: number) => (await scene(`scene.create("circle"); scene.create("test.shapes/ring", { count: ${count} }); scene.create("circle");`, load(SHAPES))).layers.map((l) => l.name).filter((n) => n.startsWith('Circle'));
    expect(await names(2)).toEqual(['Circle 2', 'Circle 1']);
    expect(await names(9)).toEqual(['Circle 2', 'Circle 1']);
  });

  it('draw the same random numbers every time, and others for the next one', async () => {
    const at = async () => byName((await scene('scene.create("test.shapes/cloud"); scene.create("test.shapes/cloud");', load(SHAPES))).layers, 'Circle 1').map((l) => l.transform.position.value);
    const [second, first] = await at();
    expect(await at()).toEqual([second, first]);
    expect(first).not.toEqual(second);
  });

  it('can use each other', async () => {
    const { layers } = await scene('scene.create("test.shapes/pair", { x: 1000, y: 500, start: 2 });', load(SHAPES));
    const [pair, ring] = [byName(layers, 'Pair 1')[0], byName(layers, 'Ring 1')[0]];
    expect(ring.groupId).toBe(pair.id);
    expect(ring.transform.position.value).toEqual([-200, 0]);
    expect(ring.inPoint).toBe(3);
    expect(byName(layers, 'Dot').map((d) => [d.groupId, d.inPoint, d.script!.key])).toEqual([[ring.id, 3, 'Pair 1/Ring 1/Dot#2'], [ring.id, 3, 'Pair 1/Ring 1/Dot']]);
  });

  it('explain mistakes', async () => {
    const plugins = load(SHAPES);
    await expect(scene('scene.create("nobody.here/thing");', plugins)).rejects.toThrow(/Is the plugin "nobody\.here" installed/);
    await expect(scene('scene.create("test.shapes/ring", { count: "many" });', plugins)).rejects.toThrow(/Ring\.count: expected a number/);
    await expect(scene('animate(scene.create("test.shapes/ring"), { distance: 300 });', plugins)).rejects.toThrow(/"distance" is given when it is made/);
    const bad = load('definePlugin({ id: "bad.one", name: "Bad", generators: { a: { create(scene) { scene.setDuration(3) } }, b: { create(scene) { scene.create("camera") } }, c: { async create() {} } } })');
    await expect(scene('scene.create("bad.one/a");', bad)).rejects.toThrow(/setDuration\(\) is for scene scripts/);
    await expect(scene('scene.create("bad.one/b");', bad)).rejects.toThrow(/cannot add a camera/);
    await expect(scene('scene.create("bad.one/c");', bad)).rejects.toThrow(/must not be async/);
  });

  it('name the plugin and the line when their code fails', async () => {
    const plugins = load('definePlugin({ id: "bad.two", name: "Broken Kit", generators: { a: { create() {\n  null.x;\n} } } })');
    const error = await scene('scene.create("bad.two/a");', plugins).then(() => null, (e: { diagnostic: { script: string; line: number } }) => e.diagnostic);
    expect(error).toMatchObject({ script: 'Broken Kit', line: 2 });
  });

  it('are gone when the plugin is', () => {
    const plugins = load(SHAPES);
    expect(generatorRegistry.get('test.shapes/ring')).toBeTruthy();
    plugins.dispose();
    expect(generatorRegistry.get('test.shapes/ring')).toBeUndefined();
  });
});

describe('plugins as modules', () => {
  it('can be imported by scripts and modules', async () => {
    const helper = createScript({ kind: 'module', name: 'helper', code: 'import { twice } from "plugin:test.shapes"; export const four = twice(2);' });
    const { layers } = await scene('import { twice } from "plugin:test.shapes"; import { four } from "helper"; scene.create("circle", { x: twice(21), y: four });', load(SHAPES), { scripts: [helper] });
    expect(layers[0].transform.position.value).toEqual([42, 4]);
  });
  it('say which plugin is missing', async () => {
    await expect(scene('import { a } from "plugin:some.thing"; a();', load())).rejects.toThrow(/plugin "some\.thing" is not installed or is switched off/);
  });
});

describe('controls()', () => {
  it('gives scripts the values that were changed outside', async () => {
    const code = 'const { count, color, look } = controls({ count: { value: 3, min: 1, max: 8, label: "Dots" }, color: "#f00", look: { options: ["soft", "hard"] } }); scene.create("rect", { name: `${count} ${color} ${look}` });';
    const plain = await scene(code, load());
    expect(plain.layers[0].name).toBe('3 #ff0000 soft');
    expect(plain.controls).toMatchObject([{ key: 'count', label: 'Dots', type: 'number', default: 3, min: 1, max: 8 }, { key: 'color', type: 'color' }, { key: 'look', type: 'enum' }]);
    const changed = await scene(code, load(), { controls: change(plain.controls, { count: 40, look: 'hard', color: 'gone' }) });
    // kept in range, and nonsense falls back
    expect(changed.layers[0].name).toBe('8 #ff0000 hard');
    expect(changed.controls.map((c) => c.value)).toEqual([8, undefined, 'hard']);
  });

  it('let the last change win, in the code or outside of it', async () => {
    const code = (count: number, max: number) => `const { count } = controls({ count: { value: ${count}, max: ${max} } }); scene.create("rect", { name: String(count) });`;
    const first = await scene(code(3, 50), load());
    const outside = change(first.controls, { count: 20 });
    // another part of the code changed: the value from the inspector stays
    expect((await scene(code(3, 40), load(), { controls: outside })).layers[0].name).toBe('20');
    // the value itself was changed in the code
    const again = await scene(code(5, 40), load(), { controls: outside });
    expect(again.layers[0].name).toBe('5');
    expect(again.controls[0].value).toBeUndefined();
  });

  it('takes the parameters of a generator', async () => {
    const code = 'scene.create("test.shapes/ring", controls("test.shapes/ring"));';
    const before = (await scene(code, load(SHAPES))).controls;
    const r = await scene(code, load(SHAPES), { controls: change(before, { count: 9 }) });
    expect(byName(r.layers, 'Dot')).toHaveLength(9);
    // an update of the plugin may start from another value, which was not the author's choice
    const older = change(before, { count: 7 }).map((c) => (c.key === 'count' ? { ...c, default: 1 } : c));
    expect(byName((await scene(code, load(SHAPES), { controls: older })).layers, 'Dot')).toHaveLength(7);
    expect(r.controls.map((c) => c.key)).toEqual(['count', 'distance', 'color']);
    await expect(scene('controls("test.shapes/nothing")', load(SHAPES))).rejects.toThrow(/no generator "test\.shapes\/nothing"/);
  });

  it('drops values that the code no longer has a place for', async () => {
    const before = change(describeControls({ count: 3, look: { options: ['a', 'b'] }, size: 5 }, 'c'), { count: 7, look: 'b', size: 9 });
    const code = 'const c = controls({ count: { value: 3, max: 6 }, look: { options: ["a", "z"] }, size: "#fff" }); scene.create("rect", { name: Object.values(c).join() });';
    expect((await scene(code, load(), { controls: before })).layers[0].name).toBe('6,a,#ffffff');
  });

  it('keeps what was changed while the script ran', () => {
    const ran = change(describeControls({ count: 3, color: '#fff' }, 'c'), { count: 5 });
    const values = (now: ScriptControl[] | undefined) => mergeControls(ran, now).map((c) => c.value);
    expect(values(change(ran, { count: 6 }))).toEqual([6, undefined]);
    expect(values(change(ran, { count: undefined as never }))).toEqual([undefined, undefined]);
    expect(values(undefined)).toEqual([undefined, undefined]);
  });

  it('describes every kind of value', () => {
    const list = describeControls({ a: 1, b: true, c: '#123456', d: 'words', e: 'two\nlines', f: [1, 2], g: [1, 2, 3], h: { type: 'angle' }, i: { type: 'percent', value: 0.4 }, j: { options: { a: 'First', b: 'Second' }, value: 'b' }, k: { type: 'asset', kinds: 'image' }, l: { type: 'font' } }, 'c');
    expect(list.map((d) => d.type)).toEqual(['number', 'boolean', 'color', 'string', 'text', 'vec2', 'vec3', 'angle', 'number', 'enum', 'asset', 'font']);
    expect(list[8]).toMatchObject({ min: 0, max: 1, display: 'percent' });
    expect(controlValues(list, { b: false, i: 3 }, 'c')).toMatchObject({ a: 1, b: false, i: 1, j: 'b' });
  });
});

describe('commands', () => {
  const TOOLS = `
    export default definePlugin({
      id: "test.tools", name: "Tools",
      commands: {
        shift: {
          params: { by: { value: 0.5, min: 0 } },
          run({ selection, params, comp, time }) {
            selection.forEach((l, i) => (l.startTime = time + i * params.by));
            comp.add("test.shapes/ring", { count: 3 });
            return selection.length + " layers moved";
          },
        },
        scatter: { run: ({ selection }) => { for (const l of selection) l.x = random(1000); } },
        copy: { file: ["txt"], run: ({ file, save }) => save("folder/copy.txt", file.text.toUpperCase()) },
      },
    });
  `;
  const run = async (key: string, ctx: { params?: Record<string, PropValue>; file?: { name: string; bytes: Uint8Array } } = {}) => {
    const project = createProject();
    const comp = project.compositions[0];
    comp.layers.push(createLayer('solid', comp, { name: 'A' }), createLayer('solid', comp, { name: 'B' }));
    const plugins = load(SHAPES, TOOLS);
    const api = createMacroApi({ project, compId: comp.id, selection: comp.layers.map((l) => l.id), time: 1, log() {}, plugins });
    const files = commandFiles(ctx.file);
    const message = await plugins.run('test.tools', 'commands', key, { ...api.globals, ...files.globals, params: ctx.params });
    return { comp, message, saved: files.saved };
  };

  it('edit the project and report back', async () => {
    const { comp, message } = await run('shift', { params: { by: 2 } });
    expect(message).toBe('2 layers moved');
    expect(comp.layers.filter((l) => l.type === 'solid').map((l) => l.startTime)).toEqual([1, 3]);
    // a generator's layers belong to the project from then on
    expect(comp.layers.slice(0, 4).map((l) => l.name)).toEqual(['Ring 1', 'Dot', 'Dot', 'Dot']);
    expect(comp.layers.every((l) => !l.script)).toBe(true);
  });

  it('draw new random numbers every time', async () => {
    const x = async () => (await run('scatter')).comp.layers.map((l) => (l.transform.position.value as number[])[0]);
    expect(await x()).not.toEqual(await x());
  });

  it('read and write files', async () => {
    const { saved } = await run('copy', { file: { name: 'in.txt', bytes: new TextEncoder().encode('hällo') } });
    expect(saved.map((f) => [f.name, new TextDecoder().decode(f.bytes)])).toEqual([['copy.txt', 'HÄLLO']]);
  });

  it('understand the usual text encodings', () => {
    expect(decodeText(new Uint8Array([0xef, 0xbb, 0xbf, 0x68, 0x69]))).toBe('hi');
    expect(decodeText(new Uint8Array([0xff, 0xfe, 0x68, 0, 0xe9, 0]))).toBe('hé');
    expect(decodeText(new Uint8Array([0x68, 0xe9]))).toBe('hé');
  });
});

describe('effects, easings and expression functions', () => {
  const LOOKS = `
    const pass = (name) => "uniform float " + name + "; // @param min=0 max=10 default=2\\nuniform float uShared; // @param default=1\\nvec4 effect(vec2 uv) { return sampleTexture(uv); }";
    export default definePlugin({
      id: "test.looks", name: "Looks",
      effects: { duo: { name: "Duo", category: "Stylize", passes: [pass("uFirst"), pass("uSecond")], padding: "uFirst" } },
      easings: { hop: { name: "Hop", ease: (t) => (t < 0.5 ? 0 : 1) } },
      expressions: {
        orbit: (radius, seconds, time) => [Math.cos((time / seconds) * TAU) * radius, 0],
        double(extra = 0) { return this.value * 2 + this.time + extra; },
        fail: () => { throw new Error("no orbit"); },
      },
    });
  `;

  it('are known by name', async () => {
    const plugins = load(LOOKS);
    expect(effectRegistry.get('test.looks/duo')).toMatchObject({ name: 'Duo', category: 'Stylize', plugin: 'test.looks', params: [{ key: 'uFirst' }, { key: 'uShared' }, { key: 'uSecond' }] });
    const { layers } = await scene('const c = scene.create("circle"); c.effect("test.looks/duo", { uSecond: 5 }); animate(c, { x: 9, easing: "test.looks/hop" });', plugins);
    expect(layers[0].effects[0].params.uSecond.value).toBe(5);
    const [first] = layers[0].transform.positionX?.keyframes ?? layers[0].transform.position.keyframes!;
    // the project keeps the curve itself and does not need the plugin for it
    expect(first.easing).toMatchObject({ type: 'sampled' });
    expect(evaluateEasing(first.easing!, 0.25)).toBeCloseTo(0);
    expect(parseEasing('test.looks/hop')).toMatchObject({ type: 'sampled' });
    await expect(scene('scene.create("circle").effect("missing.pack/glow");', plugins)).rejects.toThrow(/Is the plugin "missing\.pack" installed/);
  });

  it('can be called in expressions', () => {
    const plugins = load(LOOKS);
    const project = createProject();
    const comp = project.compositions[0];
    const layer = createLayer('solid', comp);
    layer.transform.position = { value: [0, 0], expression: 'orbit(100, 4, time)' };
    layer.transform.rotation = { value: 5, expression: 'fail()' };
    // they see what the expression sees
    layer.transform.opacity = { value: 0.2, expression: 'const twice = double(0.1); twice' };
    layer.transform.skew = { value: 3, expression: 'double()' };
    comp.layers.push(layer);
    const engine = new ExpressionEngine();
    engine.setFunctions(plugins.functions());
    engine.setProject(project);
    const { values, errors } = engine.evaluateComp(comp.id, 0);
    const of = (path: string) => Object.entries(values).find(([k]) => k.endsWith(path))?.[1];
    expect(of('position')).toEqual([100, 0]);
    expect(of('opacity')).toBeCloseTo(0.5);
    expect(of('skew')).toBe(6);
    expect(Object.values(errors)).toEqual([expect.stringContaining('no orbit')]);
  });
});

describe('projects', () => {
  it('keep effects of plugins they do not have', () => {
    const project = createProject();
    const comp = project.compositions[0];
    const layer = createLayer('solid', comp);
    layer.effects.push({ ...createEffect('blur'), type: 'gone.pack/glow', params: { uAmount: { value: 3 } } });
    comp.layers.push(layer);
    project.plugins = { 'gone.pack': { name: 'Gone', version: '1.0.0', language: 'javascript', code: 'x' } };
    const back = migrateProject(JSON.parse(serializeProject(project)));
    expect(back.compositions[0].layers[0].effects[0]).toMatchObject({ type: 'gone.pack/glow', params: { uAmount: { value: 3 } } });
    expect(back.plugins).toEqual(project.plugins);
  });
  it('drop what cannot be a plugin', () => {
    expect(migrateProject({ ...JSON.parse(serializeProject(createProject())), plugins: { a: 5, b: { code: 3 }, c: { code: 'ok' } } }).plugins).toEqual({ c: { name: 'c', version: '', language: 'javascript', code: 'ok' } });
  });
});

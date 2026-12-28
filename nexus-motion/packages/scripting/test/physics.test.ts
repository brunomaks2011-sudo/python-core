import { describe, expect, it } from 'vitest';
import { createLayer, createProject, createScript, evaluateProp, type Box, type Layer, type Project, type TextLook } from '@nexus/core';
import { ScriptRuntime } from '../src/host/runtime';
import type { WorkerRequest } from '../src/protocol';
import { runScript } from '../src/sandbox/compile';
import { createMacroApi } from '../src/sandbox/macroApi';
import { Ruler } from '../src/sandbox/ruler';
import { createSceneApi } from '../src/sandbox/sceneApi';

/** Run a scene script; `told` is what it handed to tell(). */
async function run(code: string, project = createProject({ width: 1920, height: 1080, fps: 30, duration: 5 })) {
  const comp = project.compositions[0];
  const logs: string[] = [];
  const told: any[] = [];
  const api = createSceneApi({ project, comp, scriptId: 'scr', log: (level, args) => logs.push(`${level}: ${args.join(' ')}`) });
  await runScript({ code, language: 'typescript', name: 'test', scripts: [], globals: { ...api.globals, tell: (...v: unknown[]) => told.push(...v) } });
  const { layers } = api.builder.finish();
  const layer = (name: string) => layers.find((l) => l.name === name)!;
  return { layers, layer, logs, told };
}

/** Where a layer with separate X and Y is. */
const place = (l: Layer, time: number) => (['positionX', 'positionY', 'rotation'] as const).map((k) => evaluateProp(l.transform[k], (time - l.startTime) / l.stretch, 'number') as number);
const frames = (l: Layer) => [l.transform.positionX, l.transform.positionY, l.transform.rotation].map((p) => p.keyframes?.length ?? 0);

describe('physics() in scene scripts', () => {
  it('lets layers fall and bounce, as keyframes', async () => {
    const { layer, logs, told } = await run(`
      const ball = scene.create("circle", { x: 300, y: 200, radius: 50, name: "Ball" });
      const hits = physics({ bounce: 0.5 }).add(ball, { velocity: [300, 0] }).run();
      tell(hits.length, hits[0], hits[0].layer === ball, ball.bounds(4).bottom);
    `);
    const [count, hit, same, bottom] = told;
    const ball = layer('Ball');
    const landing = Math.sqrt((2 * 830) / 2000);
    expect(hit.time).toBeCloseTo(landing, 2);
    expect(hit).toMatchObject({ other: null });
    expect(hit.y).toBeCloseTo(1080, 0);
    expect(hit.speed).toBeCloseTo(2000 * landing, 0);
    expect(same).toBe(true);
    expect(count).toBeGreaterThan(4);
    expect(bottom).toBeCloseTo(1080, 0);
    expect(place(ball, 0.5)[0]).toBeCloseTo(450, 0);
    expect(place(ball, 0.5)[1]).toBeCloseTo(450, 0);
    // a fall and a bounce need one segment each
    expect(Math.max(...frames(ball))).toBeLessThan(30);
    expect(logs).toEqual([]);
  });

  it('has a floor, and the sides and the ceiling that it is given', async () => {
    const { told } = await run(`
      const drop = (options) => {
        const box = scene.create("square", { x: 960, y: 500, size: 100 });
        physics({ bounce: 0, ...options }).add(box, { velocity: [600, 0] }).run();
        const b = box.bounds(5);
        tell([b.right, b.bottom].map(Math.round));
      };
      drop({ sides: true, friction: 0 });
      drop({ floor: 800, sides: [0, 1200], friction: 0 });
      drop({ gravity: -2000, ceiling: true, sides: true, friction: 0 });
      drop({ floor: false, gravity: [0, 100] });
      drop({ gravity: 0, floor: false });
    `);
    expect(told).toEqual([[1920, 1080], [1200, 800], [1920, 100], [4010, 1800], [4010, 550]]);
  });

  it('works inside of something that is turned, scaled and moved', async () => {
    const { told } = await run(`
      const holder = scene.create("null", { x: 960, y: 540, rotation: 90, scale: 0.5 });
      animate(holder, { x: 1200, rotation: 180, duration: 2 });
      const box = scene.create("square", { parent: holder, x: 0, y: 0, size: 200 });
      physics({ floor: 900, bounce: 0 }).add(box).run();
      for (const t of [0, 0.25, 3]) { const b = box.bounds(t); tell([b.x, b.y, b.bottom].map(v => Math.round(v))); }
    `);
    expect(told[0]).toEqual([960, 540, 590]);
    // it falls where it was let go, although its parent moves on
    expect(told[1][1]).toBeCloseTo(540 + 1000 * 0.25 ** 2, -1);
    expect(told[2][2]).toBeGreaterThan(897);
    expect(told[2][2]).toBeLessThan(903);
  });

  it('takes over from the keyframes of a layer and gives it back', async () => {
    const { told, layer } = await run(`
      const ball = scene.create("circle", { x: 300, y: 1000, radius: 50, name: "Ball" });
      animate(ball, { x: 800, y: 500, duration: 1, easing: "linear" });
      animate(ball, { x: 300, y: 100, duration: 1, delay: 4 });
      const places = () => [0, 0.5, 4.5, 5].map(t => [ball.get("x", t), ball.get("y", t)].map(Math.round));
      tell(places());
      physics().add(ball).run({ delay: 1, duration: 2 });
      tell(places(), ball.bounds(1.1));
    `);
    const [before, after, later] = told;
    expect(after[0]).toEqual(before[0]);
    expect(after[1]).toEqual(before[1]);
    expect(after[3]).toEqual(before[3]);
    // on with 500 pixels per second to the right and up
    expect(later.x).toBeCloseTo(850, 0);
    expect(later.y).toBeCloseTo(460, 0);
    const times = layer('Ball').transform.positionX.keyframes!.map((k) => k.time);
    expect(times).toEqual([...times].sort((a, b) => a - b));
  });

  it('goes on along a curved way without a jump', async () => {
    const { told } = await run(`
      const plane = scene.create("polygon", { sides: 3, outerRadius: 60, x: 100, y: 300 });
      animate(plane, { along: [[100, 300], [700, 200], [1200, 500]], orient: true, duration: 1, easing: "linear" });
      const places = () => [0.2, 0.6, 0.9].map(t => plane.bounds(t));
      const before = places();
      physics({ floor: false }).add(plane).run({ delay: 1 });
      const [a, b] = [plane.bounds(0.999), plane.bounds(1.001)];
      tell(before, places(), Math.hypot(a.x - b.x, a.y - b.y));
    `);
    const [before, after, jump] = told;
    before.forEach((b: Box, k: number) => {
      expect(Math.hypot(after[k].x - b.x, after[k].y - b.y)).toBeLessThan(0.5);
      expect(Math.abs(after[k].width - b.width)).toBeLessThan(1);
    });
    expect(jump).toBeLessThan(5);
  });

  it('waits for a release, and for the beginning of a layer', async () => {
    const { layer } = await run(`
      const boxes = range(3).map(i => scene.create("square", { x: 300 + i * 300, y: 200, size: 100, name: "Box " + i, ...(i === 2 && { start: 2 }) }));
      physics({ bounce: 0 }).add(boxes, (box, i) => ({ release: i })).run();
    `);
    expect(place(layer('Box 0'), 0.5)[1]).toBeCloseTo(450, 0);
    expect(place(layer('Box 1'), 0.9)[1]).toBeCloseTo(200, 1);
    expect(place(layer('Box 1'), 1.5)[1]).toBeCloseTo(450, 0);
    expect(place(layer('Box 2'), 2.5)[1]).toBeCloseTo(450, 0);
  });

  it('holds with links', async () => {
    const { told } = await run(`
      const hook = scene.create("null", { x: 960, y: 200 });
      animate(hook, { x: 1200, duration: 1, delay: 3 });
      const bob = scene.create("circle", { x: 1260, y: 200, radius: 40 });
      physics({ floor: false }).add(bob).link(bob, hook).run();
      tell([0, 0.5, 1, 2.9, 4, 4.9].map(t => Math.hypot(bob.bounds(t).x - hook.get("x", t), bob.bounds(t).y - 200)));

      const lamp = scene.create("rect", { x: 500, y: 300, width: 40, height: 200 });
      physics({ floor: false, drag: 2 }).add(lamp).link(lamp, [500, 200], { from: [0, -100], spring: 3 }).run();
      tell(lamp.bounds(5).y);
    `);
    for (const distance of told[0]) expect(distance).toBeCloseTo(300, -0.5);
    expect(told[1]).toBeCloseTo(300 + 2000 / (6 * Math.PI) ** 2, 0);
  });

  it('can be told what pulls', async () => {
    const { layer } = await run(`
      const moon = scene.create("circle", { x: 1360, y: 540, radius: 20, name: "Moon" });
      const sun = [960, 540];
      physics({ gravity: 0, floor: false, force: ({ x, y }) => { const d = Math.hypot(sun[0] - x, sun[1] - y); return [(sun[0] - x) / d * 400, (sun[1] - y) / d * 400]; } })
        .add(moon, { velocity: [0, 400] }).run();
    `);
    const [x, y] = place(layer('Moon'), Math.PI);
    expect(x).toBeCloseTo(560, -1);
    expect(y).toBeCloseTo(540, -1);
  });

  it('says what it does not understand', async () => {
    const { logs, layers } = await run(`
      const [a, b] = [scene.create("circle", { x: 300, name: "A" }), scene.create("null", { name: "B" })];
      physics({ gravty: 3 }).add(a, { bouncy: 1 }).add(b).run(1);
      physics().run();
    `);
    expect(layers).toHaveLength(2);
    expect(logs[0]).toContain('physics() has no option "gravty". Did you mean "gravity"?');
    expect(logs[1]).toContain('add() has no option "bouncy". Did you mean "bounce"?');
    expect(logs[2]).toContain('"B" has no size, so nothing can touch it');
    expect(logs[3]).toContain('add layers with add() before run()');
    const fails = (code: string) => run(`const ball = scene.create("circle", { name: "Ball" }); ${code}`).then(() => 'fine', (e: Error) => e.message);
    expect(await fails('physics().add("Nobody")')).toContain('Nobody');
    expect(await fails('physics({ gravity: "strong" }).add(ball).run()')).toContain('physics(): gravity');
    expect(await fails('physics().add(ball, { shape: "star" })\n.run()')).toContain('shape must be "circle" or "box"');
    expect(await fails('physics().link(ball, [0, 0]).add(scene.create("square")).run()')).toContain('add "Ball" first');
    expect(await fails('physics({ force: 3 })')).toContain('force must be a function');
  });

  it('takes an empty text for what it is: nothing in the way', async () => {
    const { logs, layer } = await run(`
      const [ball, title] = [scene.create("circle", { x: 300, y: 0, radius: 40, name: "Ball" }), scene.create("text", { x: 300, y: 500, text: " " })];
      physics({ bounce: 0 }).add(title, { fixed: true }).add(ball).run();
    `);
    expect(logs).toEqual([]);
    expect(place(layer('Ball'), 3)[1]).toBeCloseTo(1040, 0);
  });

  it('gives the same movement every time', async () => {
    const code = `physics({ sides: true }).add(range(30).map(i => scene.create(i % 2 ? "circle" : "star", { x: random(300, 1600), y: random(-500, 500), size: 60, radius: 40, outerRadius: 50 })), () => ({ spin: random(-200, 200) })).run();`;
    const where = async () => (await run(code)).layers.map((l) => place(l, 3));
    expect(await where()).toEqual(await where());
  });
});

describe('physics() in macros', () => {
  it('works on the layers of the user', async () => {
    const project = createProject({ width: 1920, height: 1080, fps: 30, duration: 5 });
    const comp = project.compositions[0];
    const box = createLayer('shape', comp, { name: 'Box' });
    box.transform.position = { value: [960, 200] };
    comp.layers.push(box);
    const told: any[] = [];
    const api = createMacroApi({ project, compId: comp.id, selection: [box.id], time: 1, log: () => {} });
    await runScript({ code: 'physics({ bounce: 0 }).add(selection).run({ delay: time }); tell(selection[0].bounds(), selection[0].bounds(4).bottom);', language: 'typescript', name: 'macro', scripts: [], globals: { ...api.globals, tell: (...v: unknown[]) => told.push(...v) } });
    expect(place(box, 1)[1]).toBeCloseTo(200, 1);
    expect(place(box, 1.5)[1]).toBeCloseTo(450, 0);
    expect(told[0]).toMatchObject({ x: 960, y: 200 });
    expect(told[1]).toBeCloseTo(1080, 0);
  });
});

describe('the sizes of texts', () => {
  /** Runs scene scripts like the sandbox does. */
  class Sandbox extends EventTarget {
    static runs = 0;
    constructor() {
      super();
      queueMicrotask(() => this.emit({ type: 'ready' }));
    }
    async postMessage(m: Extract<WorkerRequest, { type: 'scene' }>) {
      Sandbox.runs++;
      const ruler = new Ruler(m.texts?.known, m.texts?.ask);
      const log = (...args: unknown[]) => this.emit({ type: 'log', id: m.id, level: 'log', text: args.join(' '), time: 0, guess: ruler.guesses });
      const api = createSceneApi({ project: m.project, comp: m.project.compositions[0], scriptId: m.scriptId, log: () => {}, ruler });
      const rest = () => ({ type: 'result', id: m.id, durationMs: 1, wants: ruler.wants });
      await runScript({ code: m.code, language: 'typescript', name: 'test', scripts: [], globals: { ...api.globals, console: { log } } }).then(
        () => this.emit({ ...rest(), ok: true, value: api.builder.finish() }),
        (e: Error) => this.emit({ ...rest(), ok: false, error: { message: e.message } }),
      );
    }
    terminate() {}
    private emit(data: unknown) {
      this.dispatchEvent(new MessageEvent('message', { data }));
    }
  }

  const setup = (measure: ((looks: TextLook[]) => Promise<Box[]>) | null) => {
    Sandbox.runs = 0;
    const runtime = new ScriptRuntime({ createWorker: () => new Sandbox() as unknown as Worker });
    if (measure) runtime.setTextMeasure(measure);
    return async (code: string) => {
      const project: Project = createProject({ width: 1000, height: 1000, fps: 30, duration: 2 });
      project.scripts.push(createScript({ name: 'S', code }));
      const logs: string[] = [];
      const res = await runtime.runScene(project, project.scripts[0], { onLog: (l) => logs.push(l.text) });
      return { res, logs, runs: Sandbox.runs };
    };
  };
  // 10 pixels for each letter
  const measure = async (looks: TextLook[]) => looks.map((l) => String(l.text).length * 10).map((width) => ({ x: -width / 2, y: -20, width, height: 40 }));

  it('are measured by the app, and the script runs again with them', async () => {
    const go = setup(measure);
    const code = `
      console.log("begin");
      const a = scene.create("text", { text: "Hello", x: 500, y: 100 });
      console.log(a.bounds().width);
      const b = scene.create("text", { text: "x".repeat(a.bounds().width / 10), x: 500, y: 300 });
      console.log(b.bounds().width, b.bounds().left);
    `;
    const first = await go(code);
    expect(first.res.ok).toBe(true);
    expect(first.logs).toEqual(['begin', '50', '50 475']);
    // the guess for the first text led to another second one
    expect(first.runs).toBe(3);
    const again = await go(code);
    expect(again.logs).toEqual(first.logs);
    expect(again.runs).toBe(4);
  });

  it('are known before a long simulation begins', async () => {
    const go = setup(measure);
    const { res, logs, runs } = await go(`
      const word = scene.create("text", { text: "Hello", x: 500, y: 100 });
      physics({ bounce: 0 }).add(word).run();
      console.log(Math.round(word.bounds(2).bottom), Math.round(word.bounds(2).width));
    `);
    expect(res.ok, JSON.stringify(res)).toBe(true);
    expect(logs).toEqual(['1000 50']);
    expect(runs).toBe(2);
  });

  it('are guessed when nobody can tell, and when it never ends', async () => {
    const alone = await setup(null)('console.log(scene.create("text", { text: "Hello", fontSize: 100 }).bounds().width > 200)');
    expect(alone.logs).toEqual(['true']);
    expect(alone.runs).toBe(1);
    const broken = await setup(() => Promise.reject(new Error('no fonts')))('console.log(scene.create("text", { text: "Hello", fontSize: 100 }).bounds().width > 200)');
    expect(broken.logs).toEqual(['true']);
    // each round asks for another text
    let n = 0;
    const endless = await setup(async (looks) => looks.map(() => ({ x: 0, y: 0, width: ++n, height: 1 })))(`
      let width = 0;
      for (let k = 0; k < 20; k++) width = scene.create("text", { text: "t" + width }).bounds().width;
      console.log("done");
    `);
    expect(endless.res.ok).toBe(true);
    expect(endless.logs).toEqual(['done']);
    expect(endless.runs).toBe(6);
  });
});

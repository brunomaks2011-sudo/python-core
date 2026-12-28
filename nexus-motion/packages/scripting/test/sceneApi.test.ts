import { describe, expect, it } from 'vitest';
import { CompositionEvaluator, createAsset, createComposition, createLayer, createObject3D, createProject, createScript, DEFAULT_SCENE_SCRIPT, evaluateProp, mergeScriptLayers, setLayerProp, type Layer } from '@nexus/core';
import { runScript } from '../src/sandbox/compile';
import { checkExpression } from '../src/sandbox/expressions';
import { createSceneApi } from '../src/sandbox/sceneApi';

async function run(code: string, project = createProject(), scriptId = 'scr_test') {
  const comp = project.compositions[0];
  const logs: string[] = [];
  const api = createSceneApi({ project, comp, scriptId, log: (level, args) => logs.push(`${level}:${args.join(' ')}`) });
  await runScript({ code, language: 'typescript', name: 'test', scripts: project.scripts, globals: { ...api.globals, console: { log: (...a: unknown[]) => logs.push(a.join(' ')) } } });
  return { out: api.builder.finish(), logs, comp, project };
}

const at = (l: Layer, path: string, t: number) => {
  const [group, key] = path.split('.');
  const p = (l as unknown as Record<string, Record<string, Parameters<typeof evaluateProp>[0]>>)[group][key];
  return evaluateProp(p, (t - l.startTime) / l.stretch, Array.isArray(p?.value) ? 'vec2' : 'number');
};

describe('scene API', () => {
  it('runs the example from the spec', async () => {
    const { out } = await run(`
      const circle = scene.create("circle", { x: 200, y: 300, radius: 80, color: "#00FFFF" });
      animate(circle, { x: 900, rotation: 360, scale: 1.5, duration: 3, easing: "easeInOut" });
    `);
    expect(out.layers).toHaveLength(1);
    const l = out.layers[0];
    expect(l.type).toBe('shape');
    expect(l.props.shape.value).toBe('ellipse');
    expect(l.props.size.value).toEqual([160, 160]);
    expect(l.props.fill.value).toBe('#00ffff');
    // x alone animates on a separated X track; y stays 300
    expect(l.separatePosition).toBe(true);
    expect(at(l, 'transform.positionX', 0)).toBe(200);
    expect(at(l, 'transform.positionX', 3)).toBe(900);
    expect(at(l, 'transform.positionY', 1.5)).toBe(300);
    expect(at(l, 'transform.rotation', 3)).toBe(360);
    expect(at(l, 'transform.scale', 3)).toEqual([1.5, 1.5]);
    const mid = at(l, 'transform.positionX', 1.5) as number;
    expect(mid).toBeGreaterThan(500);
    expect(mid).toBeLessThan(600);
    expect(l.script).toMatchObject({ scriptId: 'scr_test', key: 'Circle 1' });
  });

  it('runs the default scene script', async () => {
    const { out, logs, comp } = await run(DEFAULT_SCENE_SCRIPT);
    expect(logs).toEqual([]);
    expect(out.comp.background).toBe('#0b0d12');
    // later-created layers are on top; the dots are in the group
    expect(out.layers.filter((l) => !l.groupId).map((l) => l.name)).toEqual(['Ring', 'Title']);
    const [ring, title] = out.layers.filter((l) => !l.groupId);
    expect(title.effects[0].type).toBe('glow');
    expect(title.transform.opacity.keyframes?.map((k) => k.value)).toEqual([0, 1]);
    expect(ring.transform.rotation.expression).toBe('time * 12');
    const dots = out.layers.filter((l) => l.groupId === ring.id);
    expect(dots).toHaveLength(36);
    expect(checkExpression(dots[2].transform.scale.expression!)).toBeNull();
    expect(comp.layers).toHaveLength(0);
  });

  it('fills shapes with gradients that fit, or that go from one point to another', async () => {
    const { out, logs } = await run(`
      const five = ["#f00", "#0f0", "#00f", "#fff", "#000"];
      scene.create("rect", { name: "list", gradient: five });
      scene.create("circle", { name: "set", gradient: { type: "radial", from: "white", to: "transparent", offset: 0.5 } });
      scene.create("rect", { name: "points", gradient: { colors: ["#f00", "#00f"], angle: 30, start: [-50, 10] } });
      const none = scene.create("rect", { name: "none", color: "#123456", gradient: ["#f00", "#00f"] });
      none.set({ gradient: false });
      scene.create("rect", { name: "many", gradient: ["#000000", "#ffffff", "#000000", "#ffffff", "#000000", "#ffffff", "#000000", "#ffffff", "#000000"] });
    `);
    const props = (name: string) => Object.fromEntries(Object.entries(out.layers.find((l) => l.name === name)!.props).map(([k, p]) => [k, p.value]));
    expect(props('list')).toMatchObject({ fillType: 'linear', gradientCount: 5, fill: '#ff0000', fill2: '#00ff00', fill3: '#0000ff', fill4: '#ffffff', fill5: '#000000', gradientFit: true });
    expect(props('set')).toMatchObject({ fillType: 'radial', gradientCount: 2, fill: '#ffffff', fill2: '#00000000', gradientOffset: 0.5, gradientFit: true });
    // a line through the middle, as only its start is given
    expect(props('points')).toMatchObject({ gradientAngle: 30, gradientFit: false, gradientStart: [-50, 10], gradientEnd: [50, -10] });
    expect(props('none').fillType).toBe('solid');
    // every second color of nine
    expect(props('many')).toMatchObject({ gradientCount: 5, fill: '#000000', fill2: '#000000', fill5: '#000000' });
    expect(logs).toEqual([expect.stringMatching(/warn:.*up to 5 colors.*9 of "many"/)]);
  });

  it('covers text, pictures and groups with gradients by an effect', async () => {
    const { out, logs } = await run(`
      const title = scene.create("text", { text: "Hi", gradient: ["#f00", "#00f"] });
      title.set({ gradient: { colors: ["#fff", "#888", "#000"], angle: 90 } });
      const solid = scene.create("solid", { name: "bg", gradient: ["#111", "#222"] });
      solid.set({ gradient: false });
      scene.group("all", [title], { gradient: { type: "radial", colors: ["#fff", "#000"], start: [0, 0] } });
      scene.create("camera", { gradient: ["#f00", "#00f"] });
    `);
    const fx = (type: string) => out.layers.find((l) => l.type === type)!.effects.map((e) => ({ type: e.type, name: e.name, ...Object.fromEntries(Object.entries(e.params).map(([k, p]) => [k, p.value])) }));
    expect(fx('text')).toEqual([expect.objectContaining({ type: 'gradientOverlay', name: 'Gradient', kind: 'linear', count: 3, color1: '#ffffff', color3: '#000000', angle: 90 })]);
    expect(fx('solid')).toEqual([]);
    expect(fx('group')).toEqual([expect.objectContaining({ kind: 'radial', count: 2 })]);
    expect(logs).toEqual([expect.stringMatching(/warn:all: start and end/), expect.stringMatching(/warn:camera layers cannot have a gradient/)]);
  });

  it('composes x/y and vector components animated together', async () => {
    const { out } = await run(`
      const a = scene.create("rect", { x: 100, y: 100 });
      animate(a, { x: 500, y: 300, duration: 2 });
      animate(a, { scaleX: 2, scaleY: 3, duration: 1, delay: 1 });
    `);
    const l = out.layers[0];
    expect(l.separatePosition).toBeFalsy();
    expect(at(l, 'transform.position', 2)).toEqual([500, 300]);
    expect(at(l, 'transform.scale', 2)).toEqual([2, 3]);
    expect(at(l, 'transform.scale', 0.5)).toEqual([1, 1]);
  });

  it('reads and sets the position of layers whose x and y move separately', async () => {
    const { out, logs } = await run(`
      const make = () => { const c = scene.create("circle", { x: 100, y: 200 }); animate(c, { x: 300, duration: 1 }); return c; };
      const [a, b, c, d] = [make(), make(), make(), make()];
      console.log(JSON.stringify([a.get("position", 1), a.position]));
      a.key("position", 2, [500, 600]);
      b.set({ position: [10, 20] });
      c.expression("position", "add(value, [0, 5])");
      d.expression("y", "value + index");
      scene.create("circle", { name: "Only x" }).expression("x", "time * 100");
    `);
    expect(logs).toEqual(['[[300,200],[100,200]]']);
    const [only, d, c, b, a] = out.layers;
    expect([at(a, 'transform.positionX', 2), at(a, 'transform.positionY', 2)]).toEqual([500, 600]);
    expect([b.transform.positionX, b.transform.positionY]).toEqual([{ value: 10 }, { value: 20 }]);
    // an expression for both needs them in one property again
    expect(c).toMatchObject({ separatePosition: false, transform: { position: { expression: 'add(value, [0, 5])' } } });
    expect(at(c, 'transform.position', 1)).toEqual([300, 200]);
    expect(d.transform.positionY.expression).toBe('value + index');
    expect(only).toMatchObject({ separatePosition: true, transform: { positionX: { expression: 'time * 100' } } });
  });

  it('supports from-only, stagger, repeat/yoyo and zero-duration sets', async () => {
    const { out } = await run(`
      const dots = range(3).map(i => scene.create("circle", { name: "d" + i, x: 100 + i * 50, y: 200, opacity: 1 }));
      animate(dots, { from: { opacity: 0 }, duration: 0.5, stagger: 0.25 });
      animate(dots[0], { rotation: 90, duration: 1, delay: 1, repeat: 2, yoyo: true });
      animate(dots[1], { y: 400, duration: 0, at: 2 });
    `);
    const d = (n: string) => out.layers.find((l) => l.name === n)!;
    expect(at(d('d0'), 'transform.opacity', 0)).toBe(0);
    expect(at(d('d0'), 'transform.opacity', 0.5)).toBe(1);
    expect(at(d('d2'), 'transform.opacity', 0.5)).toBe(0);
    expect(at(d('d2'), 'transform.opacity', 1)).toBe(1);
    expect(at(d('d0'), 'transform.rotation', 2)).toBe(90);
    expect(at(d('d0'), 'transform.rotation', 3)).toBe(0);
    expect(at(d('d0'), 'transform.rotation', 4)).toBe(90);
    expect(at(d('d1'), 'transform.positionY', 1.99)).toBe(200);
    expect(at(d('d1'), 'transform.positionY', 2)).toBe(400);
  });

  it('goes on with a movement until a jump', async () => {
    const { out } = await run(`
      const dot = scene.create("circle", { x: 0, y: 0, opacity: 0 });
      animate(dot, { opacity: 1, duration: 1, easing: "linear" });
      animate(dot, { opacity: 0, delay: 1, duration: 0 });
      animate(dot, { rotation: 100, duration: 4, easing: "linear" });
      animate(dot, { rotation: 500, delay: 2, duration: 0 });
    `);
    const [dot] = out.layers;
    expect([0.5, 0.99, 1, 3].map((t) => Math.round((at(dot, 'transform.opacity', t) as number) * 100))).toEqual([50, 99, 0, 0]);
    expect([1, 1.6, 2, 3, 4].map((t) => Math.round(at(dot, 'transform.rotation', t) as number))).toEqual([25, 40, 500, 500, 100]);
  });

  it('remaps the time of what runs in a layer', async () => {
    const project = createProject({ duration: 10 });
    project.assets.push(createAsset({ kind: 'video', name: 'skate.mp4', uri: 'idb://1', duration: 8 }));
    const { out, logs } = await run(
      `
      const clip = (name, props = {}) => scene.create("video", { asset: "skate.mp4", name, ...props });
      const slow = clip("slow");
      console.log(slow.get("timeRemap", 3));
      animate(slow, { timeRemap: 2.5, delay: 2, duration: 2, easing: "linear" });
      animate(slow, { timeRemap: 6.5, delay: 4, duration: 4, easing: "linear" });
      console.log(slow.get("timeRemap", 3));
      clip("frozen", { timeRemap: 1.5 });
      clip("free", { timeRemap: 1.5 }).set({ timeRemap: null });
      animate(clip("backwards"), { from: { timeRemap: 8 }, timeRemap: 0, duration: 8, easing: "linear" });
      clip("late", { start: 1, startTime: 1, speed: 2 }).animate({ timeRemap: 0, delay: 3, duration: 0 });
      clip("keys").keys("timeRemap", [[0, 4], [1, 5, "hold"], [2, 1]]);
      clip("loop").expression("timeRemap", "value % 2");
      const sparks = scene.create("particles", { name: "sparks" });
      sparks.expression("timeRemap", "value * 0.5");
      scene.setDuration(20);
      scene.create("text", { name: "title", timeRemap: 3 });
      scene.create("solid", { name: "back", timeremap: 3 });
    `,
      project,
    );
    const l = (name: string) => out.layers.find((x) => x.name === name)!;
    const shown = (name: string, times: number[]) => times.map((t) => Math.round(new CompositionEvaluator(project, project.compositions[0]).sourceTime(l(name), t) * 100) / 100);
    expect(shown('slow', [0, 1, 2, 3, 4, 5, 8, 9])).toEqual([0, 1, 2, 2.25, 2.5, 3.5, 6.5, 6.5]);
    expect(logs.slice(0, 2)).toEqual(['3', '2.25']);
    expect(shown('frozen', [0, 5])).toEqual([1.5, 1.5]);
    expect(l('free').timeRemap).toBeNull();
    expect(shown('backwards', [0, 2, 8, 9])).toEqual([8, 6, 0, 0]);
    // twice as fast, until it jumps back to the beginning
    expect(shown('late', [1, 2, 2.9, 3, 4])).toEqual([0, 2, 3.8, 0, 0]);
    expect(shown('keys', [0, 0.5, 1.9, 2])).toEqual([4, 4.5, 5, 1]);
    // in expressions, value is the time without them, for as long as the layer is there in the end
    expect(l('loop').timeRemap).toMatchObject({ enabled: true, expression: 'value % 2', keyframes: [{ time: 0, value: 0 }, { time: 8, value: 8 }] });
    expect(l('sparks').timeRemap).toMatchObject({ enabled: true, expression: 'value * 0.5', keyframes: [{ time: 0, value: 0 }, { time: 20, value: 20 }] });
    expect(out.warnings).toHaveLength(2);
    expect(out.warnings[0]).toMatch(/^"title": nothing runs by itself in a text layer/);
    expect(out.warnings[1]).toMatch(/^"timeremap" is not a property/);
  });

  it('lets layers run backwards', async () => {
    const { out } = await run(`
      const dots = [0, 1].map((i) => scene.create("circle", { name: "dot" + i, x: 0, y: 0, start: i }));
      animate(dots, { x: 100, duration: 1, stagger: 1, easing: "easeIn" });
      const all = scene.group("all", dots).reverse();
      scene.create("rect", { name: "still" }).reverse();
      const clip = scene.create("particles", { name: "sparks", end: 4 }).reverse();
      scene.setDuration(20);
    `, createProject({ duration: 5 }));
    const l = (name: string) => out.layers.find((x) => x.name === name)!;
    const x = (name: string, t: number) => Math.round(at(l(name), 'transform.positionX', t) as number);
    expect([3.5, 4, 4.5, 5].map((t) => x('dot0', t))).toEqual([100, 100, 13, 0]);
    expect([2, 3, 3.5, 4].map((t) => x('dot1', t))).toEqual([100, 100, 13, 0]);
    // a group is mirrored as a whole, and the ends that come out of that stay
    expect(['dot0', 'dot1', 'all', 'still'].map((n) => [l(n).inPoint, l(n).outPoint])).toEqual([[0, 20], [0, 4], [0, 20], [0, 20]]);
    expect(l('sparks').timeRemap!.keyframes!.map((k) => [k.time, k.value])).toEqual([[0, 4], [4, 0]]);
    expect(out.warnings).toEqual(['still: there is nothing to reverse, because nothing moves in it so far']);
  });

  it('moves layers along paths', async () => {
    const { out, logs } = await run(`
      const ball = (name) => scene.create("circle", { name, radius: 10, x: 5, y: 6 });
      animate(ball("curve"), { along: [[100, 100], [200, 50], [300, 100]], duration: 2, easing: "linear" });
      animate(ball("corners"), { along: path([[100, 100], [200, 100], [200, 200]], false), duration: 2, delay: 1, easing: "linear", orient: true });
      animate(ball("svg"), { along: "M 100 100 L 300 100", duration: 1, easing: "easeOutBack" });
      animate(ball("own"), { along: { path: "M0 0 h100", relative: true }, duration: 1 });
      const star = scene.create("rect", { name: "track", width: 200, height: 100, x: 400, y: 300, rotation: 90 });
      animate(ball("shape"), { along: star, duration: 4, easing: "linear" });
      animate(ball("part"), { along: { path: star, from: 0.25, to: 1.25 }, duration: 4, easing: "linear", opacity: 0 });
      const child = scene.create("circle", { name: "child", radius: 5, parent: scene.create("null", { name: "hub", x: 1000, y: 500, scale: 2 }) });
      animate(child, { along: star, duration: 4, easing: "linear" });
      const early = ball("early");
      animate(early, { x: 50, duration: 1 });
      animate(early, { along: [[50, 6], [80, 90], [120, 6]], delay: 2, duration: 0 });
    `);
    expect(logs).toEqual([]);
    expect(out.warnings).toEqual([]);
    const l = (name: string) => out.layers.find((x) => x.name === name)!;
    const place = (name: string, t: number) => (at(l(name), 'transform.position', t) as number[]).map((v) => Math.round(v));
    expect([0, 1, 2, 9].map((t) => place('curve', t))).toEqual([[100, 100], [200, 50], [300, 100], [300, 100]]);
    expect(l('curve').transform.position.keyframes).toHaveLength(3);
    expect(l('curve').orient).toBeFalsy();
    // steady speed over corners
    expect([0, 1.5, 2, 2.5, 3].map((t) => place('corners', t))).toEqual([[100, 100], [150, 100], [200, 100], [200, 150], [200, 200]]);
    expect(l('corners').orient).toBe(true);
    expect(place('svg', 0.7)[0]).toBeGreaterThan(300);
    expect(l('svg').transform.position.keyframes!.map((k) => k.easing)).toEqual([{ type: 'named', name: 'easeOutBack' }, undefined]);
    expect([0, 1].map((t) => place('own', t))).toEqual([[5, 6], [105, 6]]);
    // the outline of a turned rectangle, once round: from its top left corner, which is at the right now
    expect([0, 4 / 3, 2, 4].map((t) => place('shape', t))).toEqual([[450, 200], [450, 400], [350, 400], [450, 200]]);
    expect(place('part', 0)).toEqual(place('part', 4));
    expect(place('part', 1)).toEqual(place('shape', 2));
    expect(l('part').transform.opacity.keyframes).toHaveLength(2);
    // in the space of the parent
    expect(place('child', 0)).toEqual([-275, -150]);
    // zero duration: there at once
    expect([1.5, 2, 5].map((t) => place('early', t))).toEqual([[50, 6], [120, 6], [120, 6]]);
  });

  it('repeats movements along paths, and combines them with others', async () => {
    const { out } = await run(`
      const ball = (name) => scene.create("circle", { name, radius: 10, x: 0, y: 0 });
      const ring = scene.create("circle", { name: "ring", radius: 100, x: 400, y: 300 });
      const a = animate(ball("round"), { along: ring, duration: 2, repeat: 2, easing: "linear" });
      const b = animate(ball("back"), { along: "M0 0 L100 0 L100 100", duration: 1, repeat: 1, yoyo: true, easing: "linear" });
      const c = animate(ball("again"), { along: "M0 0 L100 0", duration: 1, repeat: 1, easing: "linear" });
      console.log(a.end, b.end, c.end);
      const all = [0, 1, 2].map((i) => ball("all" + i));
      timeline(1).to(all, { along: ring, duration: 1, stagger: 0.5, easing: "linear" }).to(all[0], { x: 500, y: 600, duration: 1 });
    `);
    const l = (name: string) => out.layers.find((x) => x.name === name)!;
    const place = (name: string, t: number) => (at(l(name), 'transform.position', t) as number[]).map((v) => Math.round(v));
    expect(l('round').transform.position.keyframes).toHaveLength(13);
    expect(place('round', 0.5)).toEqual(place('round', 4.5));
    expect([0.5, 1, 1.5, 2].map((t) => place('back', t))).toEqual([[100, 0], [100, 100], [100, 0], [0, 0]]);
    expect([1, 1.5, 2.001].map((t) => place('again', t))).toEqual([[100, 0], [50, 0], [100, 0]]);
    const first = l('all0').transform.position.keyframes!;
    expect(first[0].time).toBe(1);
    expect(l('all2').transform.position.keyframes![0].time).toBe(2);
    // the next movement goes on from there
    expect(place('all0', 3)).toEqual(place('all0', 2));
    expect(place('all0', 4)).toEqual([500, 600]);
  });

  it('says what is wrong with a path', async () => {
    const bad = (code: string) => run(`const c = scene.create("circle", { name: "Dot" }); const t = scene.create("text", { name: "Hello" }); ${code}`);
    await expect(bad('animate(c, { along: t })')).rejects.toThrow('"Hello" is no shape, so it has no outline');
    await expect(bad('animate(c, { along: c })')).rejects.toThrow('cannot follow its own outline');
    await expect(bad('animate(c, { along: "Helo" })')).rejects.toThrow('along: "Helo" is not a layer');
    await expect(bad('animate(c, { along: 5 })')).rejects.toThrow('give a path, a list of points, SVG path data or a shape');
    await expect(bad('animate(c, { along: [] })')).rejects.toThrow('the path has no points');
    await expect(bad('animate(c, { along: [[0, 0], [9, 9]], x: 5 })')).rejects.toThrow('along moves the layer already. Leave out x');
    await expect(bad('animate(c.effect("blur", {}), { along: [[0, 0], [9, 9]] })')).rejects.toThrow('along is for layers, not for effects');
  });

  it('gives places on paths and outlines', async () => {
    const { logs } = await run(`
      const box = scene.create("rect", { width: 100, height: 100, x: 200, y: 200, scale: 2 });
      console.log(JSON.stringify(box.outline().vertices.map((v) => v.p)));
      console.log(JSON.stringify([pointOn(box, 0), pointOn(box, 0.375), pointOn(path([[0, 0], [10, 10]], false), 0.5)]));
      console.log(curve([[0, 0], [50, 50], [100, 0]]).vertices[1].o[0] > 10, curve([[0, 0], [9, 0], [9, 9]], true).closed);
      const beads = range(4).map((i) => scene.create("circle", { ...pointOn(box, i / 4), radius: 5 }));
      console.log(beads.map((b) => b.position.join()).join(" "));
    `);
    expect(logs).toEqual([
      '[[100,100],[300,100],[300,300],[100,300]]',
      '[{"x":100,"y":100,"rotation":0},{"x":300,"y":200,"rotation":90},{"x":5,"y":5,"rotation":45}]',
      'true true',
      '100,100 300,100 300,300 100,300',
    ]);
  });

  it('creates effects, masks, mattes, parents, groups and 3D objects', async () => {
    const { out } = await run(`
      const bg = scene.create("solid", { color: "#112233" });
      const ctrl = scene.create("null", { name: "Ctrl", x: 960, y: 540 });
      const t = scene.create("text", { text: "Hi", fontSize: 200, parent: ctrl });
      const fx = t.effect("blur", { amount: 12 });
      fx.animate({ amount: 0, duration: 1 });
      t.mask({ rect: [400, 200], feather: 10 });
      const m = scene.create("rect", { width: 300, height: 100 });
      t.matte(m, "luma");
      const g = scene.group("Group", [bg]);
      const s3 = scene.create("scene3d");
      s3.object("torusKnot", { color: "#FF00FF" }).animate({ rotation: [0, 360, 0], duration: 2 });
      scene.marker(1, "Beat");
      scene.setDuration(12);
    `);
    const t = out.layers.find((l) => l.type === 'text')!;
    const ctrl = out.layers.find((l) => l.name === 'Ctrl')!;
    expect(t.parentId).toBe(ctrl.id);
    expect(t.effects[0].params.amount.keyframes?.length).toBe(2);
    expect(t.masks[0].feather.value).toBe(10);
    expect(t.matte?.mode).toBe('luma');
    const solid = out.layers.find((l) => l.type === 'solid')!;
    const group = out.layers.find((l) => l.type === 'group')!;
    expect(solid.groupId).toBe(group.id);
    const s3 = out.layers.find((l) => l.type === 'scene3d')!;
    expect(s3.objects?.[0].kind).toBe('torusKnot');
    expect(out.comp.duration).toBe(12);
    expect(out.comp.markers?.[0].label).toBe('Beat');
  });

  it('lets settings made by the script apply to its layers at once', async () => {
    const { out } = await run(`
      const early = scene.create("circle", { name: "early" });
      const fixed = scene.create("circle", { name: "fixed", end: 3 });
      const cut = scene.create("circle", { name: "cut" }).trim(1, 4);
      scene.setDuration(20);
      scene.setSize(1080, 1920);
      scene.create("solid", { name: "late", start: 15 });
      return void console.log([scene.width, scene.height, scene.duration, ...scene.center].join());
    `);
    const ends = Object.fromEntries(out.layers.map((l) => [l.name, l.outPoint]));
    expect(ends).toEqual({ early: 20, fixed: 3, cut: 4, late: 20 });
    expect(out.layers.find((l) => l.name === 'late')!.props.size.value).toEqual([1080, 1920]);
    expect(out.comp).toMatchObject({ duration: 20, width: 1080, height: 1920 });
  });

  it('keyframes effects and 3D objects in one call, and places layers by position and anchor', async () => {
    const { out } = await run(`
      const c = scene.create("circle", { name: "c" });
      c.position = [10, 20];
      c.anchor = [5, 0];
      c.effect("blur").keys("amount", [[0, 0, "easeOutCubic"], [1, 40]]);
      scene.create("scene3d", { name: "3d" }).object("box").keys("rotation", [[0, [0, 0, 0]], [2, [0, 90, 0]]]);
    `);
    const c = out.layers.find((l) => l.name === 'c')!;
    expect([c.transform.position.value, c.transform.anchor.value]).toEqual([[10, 20], [5, 0]]);
    expect(c.effects[0].params.amount.keyframes!.map((k) => [k.time, k.value])).toEqual([[0, 0], [1, 40]]);
    expect(out.layers.find((l) => l.name === '3d')!.objects![0].props.rotation.keyframes).toHaveLength(2);
    await expect(run('scene.create("circle").keys("x", 5)')).rejects.toThrow(/list of \[time, value, easing\?\]/);
  });

  it('accepts the properties a shader declares, before or after its code', async () => {
    const code = 'uniform float uLoop; // @param min=1 max=60 default=8\\nvoid mainImage(out vec4 c, in vec2 p) { c = vec4(uLoop); }';
    const fx = 'uniform float uMix; // @param min=0 max=1 default=1\\nvec4 effect(vec2 uv) { return sampleTexture(uv) * uMix; }';
    const { out } = await run(`
      const s = scene.create("shader", { name: "s", uLoop: 5, code: "${code}" });
      s.effect("customShader", { uMix: 0.25, code: "${fx}" });
    `);
    expect(out.warnings).toEqual([]);
    expect(out.layers[0].props.uLoop.value).toBe(5);
    expect(out.layers[0].effects[0].params.uMix.value).toBe(0.25);
  });

  it('sets what a layer has of its own before what every layer takes', async () => {
    const { out, logs } = await run(`
      scene.create("particles", { name: "Sparks", speed: 900, lifetime: 2 });
      scene.create("particles", { name: "Slow", speed: 40, stretch: 2 });
      scene.create("rect", { name: "Box", speed: 2 });
      scene.create("shader", { name: "Wave", offset: 3, start: 1, code: ${JSON.stringify('uniform float offset; // @param default=1\nvoid mainImage(out vec4 c, in vec2 p) { c = vec4(offset); }')} });
    `);
    const byName = Object.fromEntries(out.layers.map((l) => [l.name, l]));
    expect(byName.Sparks.props.speed.value).toBe(900);
    expect(byName.Sparks.stretch).toBe(1);
    expect(byName.Slow.props.speed.value).toBe(40);
    expect(byName.Slow.stretch).toBe(2);
    expect(byName.Box.stretch).toBe(0.5);
    expect(byName.Wave.props.offset.value).toBe(3);
    expect(byName.Wave).toMatchObject({ startTime: 0, inPoint: 1 });
    expect(logs).toEqual([]);
  });

  it('sets the switches of a layer', async () => {
    const { out, logs } = await run(`
      scene.create("rect", { visible: false, muted: true, shy: true, label: "#ff0000", notes: "For later" });
    `);
    expect(out.layers[0]).toMatchObject({ visible: false, muted: true, shy: true, label: '#ff0000', notes: 'For later' });
    expect(logs).toEqual([]);
  });

  it('refuses to assign properties a handle does not have', async () => {
    const wrong = await run('const c = scene.create("circle");\nc.radius = 50;').catch((e) => e.diagnostic);
    expect(wrong).toMatchObject({ message: '"radius" cannot be assigned. Use set({ radius: … }) for properties of a layer, effect or object', line: 2 });
  });

  it('reports helpful errors and warnings', async () => {
    await expect(run(`scene.create("hexagon")`)).rejects.toThrow(/Unknown layer type "hexagon"/);
    await expect(run(`scene.create("circle").effect("blurr")`)).rejects.toThrow(/Unknown effect "blurr".*blur/);
    const { out } = await run(`scene.create("circle", { colour: "red" })`);
    expect(out.warnings).toEqual(['"colour" is not a property of shape layer "Circle 1". Did you mean "color"?']);
  });

  it('suggests the name that was probably meant', async () => {
    const told = async (code: string) => {
      try {
        return (await run(code)).out.warnings.join();
      } catch (e) {
        return (e as Error).message;
      }
    };
    const after = async (code: string) => (await told(code)).replace(/^.*?(?=Did you mean|Use |Known: |Parameters: |Properties: |Kinds: )/s, '');
    expect(await after(`scene.create("cirlce")`)).toBe('Did you mean "circle"?');
    expect(await after(`scene.create("rect", { strokWidth: 4 })`)).toBe('Did you mean "strokeWidth"?');
    expect(await after(`scene.create("rect", { borderRadius: 4 })`)).toBe('Did you mean "cornerRadius"?');
    expect(await after(`scene.create("rect", { raduis: 4 })`)).toBe('Did you mean "radius"?');
    expect(await after(`scene.create("rect", { blendmod: "screen" })`)).toBe('Did you mean "blendMode"?');
    expect(await after(`scene.create("rect", { blendMode: "scren" })`)).toBe('Did you mean "screen"?');
    expect(await after(`scene.create("rect").animate({ rot: 90 })`)).toBe('Did you mean "rotation"?');
    expect(await after(`scene.create("text", { align: "centre" })`)).toBe('Did you mean "center"?');
    expect(await after(`scene.create("rect").effect("glwo")`)).toBe('Did you mean "glow"?');
    expect(await after(`scene.create("rect").effect("zoom")`)).toBe('Did you mean "zoomBlur"?');
    expect(await after(`scene.create("rect").effect("glow", { colr: "red" })`)).toBe('Did you mean "color"?');
    expect(await after(`scene.create("scene3d").object("spere")`)).toBe('Did you mean "sphere"?');
    expect(await after(`scene.create("scene3d").object("box", { metalnes: 1 })`)).toBe('Did you mean "metalness"?');
    // nothing like it: all there are
    expect(await after(`scene.create("rect", { lineWidth: 4 })`)).toMatch(/^Known: x, y, scale, .*strokeWidth/);
    expect(await after(`scene.create("solid", { radius: 4 })`)).toMatch(/^Known: x, y, scale/);
    expect(await after(`scene.create("rect").effect("sepia")`)).toMatch(/^(Effects: |.*Effects: ).*glow/);
    expect(await after(`scene.create("scene3d").object("tree")`)).toMatch(/^Kinds: box, sphere/);
  });

  it('checks the values of options', async () => {
    const { out } = await run(`
      scene.create("text", { name: "A", align: "Left", fontWeight: 600, revealStyle: "centre" });
      const s = scene.create("scene3d");
      s.object("box", { shininess: 3, material: "toon", color: "red" });
    `);
    const [scene3d, text] = out.layers;
    expect([text.props.align.value, text.props.fontWeight.value, text.props.revealStyle.value]).toEqual(['left', '600', 'type']);
    // one wrong value does not cost the others
    expect([scene3d.objects![0].props.material.value, scene3d.objects![0].props.color.value]).toEqual(['toon', '#ff0000']);
    expect(out.warnings).toHaveLength(2);
    expect(out.warnings[0]).toMatch(/revealStyle: "centre" is not an option\. Use type, fade/);
    expect(out.warnings[1]).toMatch(/no property "shininess"/);
    await expect(run(`scene.create("text").animate({ align: "top" })`)).rejects.toThrow(/align: "top" is not an option\. Use left, center, right/);
  });

  it('lets 3D objects follow others of their layer, but not in a circle', async () => {
    const { out, logs } = await run(`
      const space = scene.create("scene3d", { name: "Space" });
      const arm = space.object("group", { name: "Arm" });
      const hand = space.object("box", { name: "Hand", parent: arm });
      const ring = space.object("torus", { name: "Ring", parent: "Hand" });
      const told = (f) => { try { f(); return "nothing"; } catch (e) { return e.message; } };
      const other = scene.create("scene3d").object("box", { name: "Far" });
      console.log(told(() => arm.set({ parent: ring })), "|", told(() => arm.set({ parent: arm })), "|", told(() => arm.set({ parent: other })), "|", told(() => arm.set({ parent: "Nobody" })));
      ring.set({ parent: null });
      ring.set({ parent: arm.id });
      space.object("box", { name: "Lost", parent: "Nobody" });
    `);
    const [arm, hand, ring, lost] = out.layers.find((l) => l.name === 'Space')!.objects!;
    expect([arm.parentId ?? null, hand.parentId, ring.parentId, lost.parentId ?? null]).toEqual([null, arm.id, arm.id, null]);
    expect(logs[0].split(' | ')).toEqual([
      'Arm cannot follow Ring, because Ring already follows Arm',
      'Arm cannot follow Arm, because an object cannot follow itself',
      'Arm cannot follow Far, because that is not an object of Space',
      'Arm cannot follow "Nobody", because that is not an object of Space',
    ]);
    expect(out.warnings).toEqual(['Lost cannot follow "Nobody", because that is not an object of Space']);
  });

  it('gives 3D models their file where the inspector looks for it', async () => {
    const project = createProject();
    project.assets.push(createAsset({ name: 'chair.glb', kind: 'model', uri: 'idb://chair' }));
    const { out } = await run('scene.create("scene3d").object("model", { asset: "chair.glb" });', project);
    expect(out.layers[0].objects![0].props.asset.value).toBe(project.assets[0].id);
  });

  describe('files, compositions and fonts by name', () => {
    const withFiles = () => {
      const project = createProject();
      const [wood, clip, sign, song] = (['image wood.png', 'video clip.mp4', 'font Sign.ttf', 'audio song.mp3'] as const).map((x) => {
        const [kind, name] = x.split(' ') as ['image', string];
        return createAsset({ kind, name, uri: `idb://${name}`, ...(kind === 'image' && { width: 300, height: 600 }) });
      });
      const screen = createComposition({ name: 'Screen' });
      project.assets.push(wood, clip, sign, song);
      project.compositions.push(screen);
      return { project, main: project.compositions[0], wood, clip, sign, screen };
    };

    it('finds them for textures, maps and texts', async () => {
      const { project, wood, clip, sign, screen } = withFiles();
      const { out, logs } = await run(
        `const s = scene.create("scene3d");
        s.object("box", { map: "wood.png" });
        s.object("plane", { map: "clip", color: "#ff0000" });
        s.object("sphere", { color: "#00E5FF", map: scene.compositions().find((c) => c.name === "Screen") });
        s.object("cone", { map: scene.asset("wood") }).set({ map: null });
        s.object("text3d", { font: "Sign", text: "A" }).set({ map: "Screen" });
        scene.create("text", { font: "Sign.ttf" }).effect("displacementMap", { map: "Screen" });
        scene.create("text", { font: "Montserrat" }).effect("displacementMap").set({ map: "clip.mp4" });`,
        project,
      );
      expect(logs).toEqual([]);
      const [plain, signed, space] = out.layers;
      // white shows a texture as it is; a color that was asked for tints it
      expect(space.objects!.map((o) => [o.props.map.value, String(o.props.color.value).toLowerCase()])).toEqual([
        [wood.id, '#ffffff'],
        [clip.id, '#ff0000'],
        [screen.id, '#00e5ff'],
        ['', '#ffffff'],
        [screen.id, '#ffffff'],
      ]);
      expect(space.objects![4].props.font.value).toBe(sign.id);
      expect(space.objects![1].props.size.value).toEqual([4, 4]);
      expect([signed.props.font.value, signed.effects[0].params.map.value]).toEqual([sign.id, screen.id]);
      expect([plain.props.font.value, plain.effects[0].params.map.value]).toEqual(['Montserrat', clip.id]);
    });

    it('gives planes the proportions of their texture', async () => {
      const { project } = withFiles();
      const { out } = await run(
        `const s = scene.create("scene3d");
        const size = (props) => s.object("plane", props);
        size({ map: "Screen" });
        size({ map: "wood.png" });
        size({ map: "wood.png", size: [1, 1] });
        size({ size: 3, map: "Screen" });
        size({ map: "Screen" }).set({ map: "wood.png" });
        size({ map: "Screen" }).set({ map: null });
        size({ map: "Screen", size: [4, 2] }).set({ map: "wood.png" });
        s.object("box", { map: "wood.png" });`,
        project,
      );
      expect(out.layers[0].objects!.map((o) => o.props.size.value)).toEqual([[4, 2.25], [2, 4], [1, 1], [3, 3], [2, 4], [4, 2.25], [4, 2], [1.6, 1.6, 1.6]]);
    });

    it('says what is wrong with others', async () => {
      const { project, main, screen } = withFiles();
      const outer = createComposition({ name: 'Outer' });
      const box = createObject3D('box', { map: screen.id });
      outer.layers.push({ ...createLayer('scene3d', outer, {}), objects: [box] });
      project.compositions.push(outer);
      const after = async (code: string) => (await run(code, project)).logs[0];
      const box3d = (map: string) => after(`scene.create("scene3d").object("box", { map: ${map} })`);
      expect(await box3d('"song.mp3"')).toBe('warn:Asset "song.mp3" is audio; expected image or video or composition');
      expect(await box3d('"wod.png"')).toBe('warn:There is no file or composition "wod.png". Import files in the Project panel first. Did you mean "wood.png"?');
      expect(await box3d(JSON.stringify(main.name))).toBe('warn:A composition cannot contain itself');
      expect(await box3d('"Outer"')).toBeUndefined();
      // a layer, and a texture deep inside
      screen.layers.push(createLayer('precomp', screen, { source: { compositionId: main.id } }));
      expect(await box3d('"Outer"')).toBe(`warn:"Outer" cannot be in "${main.name}", because "${main.name}" is in "Outer"`);
      await expect(run('scene.create("composition", { comp: "Outer" })', project)).rejects.toThrow('"Outer" cannot be in');
    });
  });

  it('is deterministic: random and Math.random are seeded', async () => {
    const code = `for (let i = 0; i < 5; i++) scene.create("circle", { x: random(0, 1000), y: Math.random() * 100 });`;
    const a = await run(code);
    const b = await run(code);
    expect(a.out.layers.map((l) => l.transform.position.value)).toEqual(b.out.layers.map((l) => l.transform.position.value));
  });

  it('merges re-runs non-destructively: visual edits survive, ids stay stable', async () => {
    const project = createProject();
    const comp = project.compositions[0];
    const script = createScript({ code: '', compositionId: comp.id });
    const v1 = await run(`scene.create("circle", { name: "Ball", x: 100, y: 100, color: "#ff0000" }); scene.create("rect", { name: "Box" });`, project, script.id);
    mergeScriptLayers(comp, script.id, v1.out.layers);
    const ball = comp.layers.find((l) => l.name === 'Ball')!;
    const ballId = ball.id;
    // the user drags the ball in the viewer
    setLayerProp(ball, 'transform.position', [700, 400], 0);
    const v2 = await run(`scene.create("circle", { name: "Ball", x: 100, y: 100, color: "#00ff00" });`, project, script.id);
    const r = mergeScriptLayers(comp, script.id, v2.out.layers);
    expect(r.removed).toBe(1);
    const ball2 = comp.layers.find((l) => l.name === 'Ball')!;
    expect(ball2.id).toBe(ballId);
    expect(ball2.transform.position.value).toEqual([700, 400]);
    expect(ball2.props.fill.value).toBe('#00ff00');
    expect(comp.layers.some((l) => l.name === 'Box')).toBe(false);
  });

  it('can reference hand-made layers by name', async () => {
    const project = createProject();
    const { out } = await run(
      `scene.create("text", { text: "child", parent: "Rig" });`,
      (() => {
        const comp = project.compositions[0];
        comp.layers.push(createLayer('null', comp, { name: 'Rig' }));
        return project;
      })(),
    );
    expect(out.layers[0].parentId).toBe(project.compositions[0].layers[0].id);
  });
});

import { describe, expect, it } from 'vitest';
import { CompositionEvaluator, Mat, createLayer, createProject, type Composition, type Layer, type Project } from '@nexus/core';
import { runScript } from '../src/sandbox/compile';
import { createMacroApi } from '../src/sandbox/macroApi';
import { createSceneApi } from '../src/sandbox/sceneApi';

/** Run a scene script in an empty 1920 × 1080 composition and put its layers there. */
async function scene(code: string): Promise<{ comp: Composition; layer: (name: string) => Layer; at: (name: string, t?: number) => number[]; warnings: string[] }> {
  const project = createProject();
  const comp = project.compositions[0];
  const api = createSceneApi({ project, comp, scriptId: 's', log: () => {} });
  await runScript({ code, language: 'typescript', name: 'test', scripts: [], globals: api.globals });
  const out = api.builder.finish();
  comp.layers = out.layers;
  return view(comp, out.warnings);
}

function view(comp: Composition, warnings: string[] = []) {
  const layer = (name: string) => comp.layers.find((l) => l.name === name)!;
  /** Where the center of a layer is on screen. */
  const at = (name: string, t = 0) => Mat.apply(new CompositionEvaluator(null, comp).worldMatrix(layer(name), t), [0, 0]).map((v) => Math.round(v * 1000) / 1000 + 0);
  return { comp, layer, at, warnings };
}

async function macro(code: string, setup: (c: Composition) => Layer[], time = 0) {
  const project: Project = createProject();
  const comp = project.compositions[0];
  const selection = setup(comp).map((l) => l.id);
  const api = createMacroApi({ project, compId: comp.id, selection, time, log: () => {} });
  await runScript({ code, language: 'typescript', name: 'macro', scripts: [], globals: api.globals });
  return view(comp);
}

const shape = (c: Composition, name: string, x: number, y: number): Layer => {
  const l = createLayer('shape', c, { name, transform: { position: [x, y] } });
  c.layers.push(l);
  return l;
};

describe('groups in scene scripts', () => {
  it('leaves members where they are and turns around their middle', async () => {
    const s = await scene(`
      const a = scene.create("circle", { name: "A", x: 200, y: 100 });
      const b = scene.create("circle", { name: "B", x: 600, y: 300 });
      const g = scene.group("G", [a, b]);
      if (g.x !== 400 || g.y !== 200) throw new Error("middle is " + g.x + ", " + g.y);
      animate(g, { rotation: 180, duration: 1 });
    `);
    expect(s.at('A')).toEqual([200, 100]);
    expect(s.at('B')).toEqual([600, 300]);
    expect(s.at('A', 1)).toEqual([600, 300]);
  });

  it('measures members where they end up, not where they fly in from', async () => {
    const s = await scene(`
      const letters = [300, 400, 500].map((x, i) => {
        const l = scene.create("text", { name: "L" + i, text: "A", x, y: 200 });
        l.animate({ y: 200, from: { y: 900 }, duration: 1 });
        return l;
      });
      scene.group("Word", letters);
    `);
    expect(s.layer('Word').transform.position.value).toEqual([400, 200]);
    expect(s.at('L1', 1)).toEqual([400, 200]);
  });

  it('moves everything when x or y is given, and rests on a chosen anchor', async () => {
    const s = await scene(`
      const mk = (n, x) => scene.create("rect", { name: n, x, y: 500 });
      scene.group("Moved", [mk("A", 100), mk("B", 300)], { x: 1000 });
      const g = scene.group("Hinged", [mk("C", 100), mk("D", 300)], { anchor: [100, 500] });
      g.rotation = 90;
      scene.group({ name: "Empty" });
      scene.create("rect", { name: "E", x: 50, y: 60, group: "Empty" });
    `);
    expect(s.at('A')).toEqual([900, 500]);
    expect(s.at('B')).toEqual([1100, 500]);
    expect(s.at('C')).toEqual([100, 500]);
    expect(s.at('D')).toEqual([100, 700]);
    expect(s.at('E')).toEqual([50, 60]);
  });

  it('places masks of a group in composition coordinates, others on the layer', async () => {
    const s = await scene(`
      const a = scene.create("circle", { name: "A", x: 200, y: 100 });
      a.mask({ circle: 10 });
      const g = scene.group("G", [a, scene.create("circle", { name: "B", x: 600, y: 300 })]);
      g.mask({ rect: [100, 50] });
      g.mask({ rect: [100, 50], x: 960, y: 20 });
      g.mask({ points: [[0, 0], [10, 0], [10, 10]], x: 5, y: 5 });
    `);
    const box = (l: Layer, i: number) => {
      const p = l.masks[i].path.value.vertices.map((v) => v.p);
      return [Math.min(...p.map((v) => v[0])), Math.min(...p.map((v) => v[1])), Math.max(...p.map((v) => v[0])), Math.max(...p.map((v) => v[1]))].map(Math.round);
    };
    expect(box(s.layer('A'), 0)).toEqual([-10, -10, 10, 10]);
    expect(box(s.layer('G'), 0)).toEqual([350, 175, 450, 225]);
    expect(box(s.layer('G'), 1)).toEqual([910, -5, 1010, 45]);
    expect(box(s.layer('G'), 2)).toEqual([5, 5, 15, 15]);
  });
});

describe('parents in scene scripts', () => {
  it('reads x and y relative to the parent given at creation, on it by default', async () => {
    const s = await scene(`
      const rig = scene.create("null", { name: "Rig", x: 960, y: 540, scale: 2 });
      scene.create("circle", { name: "Moon", x: 100, y: 0, parent: rig });
      scene.create("circle", { name: "Core", parent: rig });
      scene.create("circle", { name: "Low", y: 30, parent: "Rig" });
    `);
    expect(s.at('Moon')).toEqual([1160, 540]);
    expect(s.at('Core')).toEqual([960, 540]);
    expect(s.at('Low')).toEqual([960, 600]);
  });

  it('attaches a placed layer without moving it', async () => {
    const s = await scene(`
      const rig = scene.create("null", { name: "Rig", x: 960, y: 540 });
      const moon = scene.create("circle", { name: "Moon", x: 1160, y: 540 });
      moon.parent(rig);
      if (moon.x !== 200) throw new Error("x is " + moon.x);
      animate(rig, { rotation: 90, duration: 1 });
      const star = scene.create("star", { name: "Star", x: 10, y: 10 });
      star.set({ parent: moon, x: 40, y: 0 });
    `);
    expect(s.at('Moon')).toEqual([1160, 540]);
    expect(s.at('Moon', 1)).toEqual([960, 740]);
    expect(s.at('Star')).toEqual([1200, 540]);
  });

  it('refuses circles with a message that names the layers', async () => {
    await expect(
      scene(`
        const a = scene.create("null", { name: "A" });
        const b = scene.create("null", { name: "B", parent: a });
        a.parent(b);
      `),
    ).rejects.toThrow(/A cannot follow B, because B already follows A/);
  });

  it('offers x, y, scale, rotation and opacity for reading and assigning', async () => {
    const s = await scene(`
      const a = scene.create("circle", { name: "A", x: 200, y: 100 });
      a.x += 50; a.y = a.y * 2; a.scale = a.scale[0] * 1.5; a.rotation = 20; a.opacity /= 2; a.z = 5;
    `);
    const t = s.layer('A').transform;
    expect([t.position.value, t.scale.value, t.rotation.value, t.opacity.value, t.depth.value]).toEqual([[250, 200], [1.5, 1.5], 20, 0.5, 5]);
  });
});

describe('structure in macros', () => {
  it('parents a selection to a new null without moving it', async () => {
    const m = await macro('const c = comp.add("null", { name: "Ctrl", x: 100, y: 50 }); selection.forEach((l) => l.parent(c)); c.rotation = 90;', (c) => [shape(c, 'A', 200, 50), shape(c, 'B', 100, 150)]);
    expect(m.layer('A').parentId).toBe(m.layer('Ctrl').id);
    expect(m.layer('A').transform.position.value).toEqual([100, 0]);
    expect(m.at('A')).toEqual([100, 150]);
  });

  it('groups, joins, leaves, duplicates and dissolves groups', async () => {
    const m = await macro(
      `
      const [a, b, c] = selection;
      const g = comp.group("G", [a, b]);
      g.scale = 2;
      c.joinGroup(g);
      a.joinGroup(null);
      const copy = g.duplicate();
      if (copy.members.length !== 2 || g.members.length !== 2) throw new Error("members");
      const freed = copy.ungroup();
      freed.forEach((l, i) => (l.name = "Freed " + i));
      if (comp.layer("G").groupLayer !== null || b.groupLayer.name !== "G") throw new Error("group");
      b.set({ parent: null, blendMode: "screen", name: "Bee" });
    `,
      (c) => [shape(c, 'A', 200, 100), shape(c, 'B', 600, 300), shape(c, 'C', 50, 50)],
    );
    expect(m.comp.layers.map((l) => l.name).sort()).toEqual(['A', 'Bee', 'C', 'Freed 0', 'Freed 1', 'G']);
    // the group was scaled around 400, 200 after A and B joined, and C joined afterwards
    expect(m.at('A')).toEqual([0, 0]);
    expect(m.at('C')).toEqual([50, 50]);
    expect(m.at('Freed 0')).toEqual(m.at('Bee'));
    expect(m.layer('A').groupId).toBeNull();
    expect(m.layer('Bee').blendMode).toBe('screen');
  });
});

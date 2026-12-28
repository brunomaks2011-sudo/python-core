import { describe, expect, it } from 'vitest';
import {
  CompositionEvaluator, Mat, buildComposition, canParent, cloneLayers, createComposition, createLayer, createProject, declarativeApi, deleteLayers, duplicateLayers,
  evaluateProp, generateCompositionCode, groupLayers, isAnimated, moveToGroup, normalizeGroups, precompose, putOnPlane, reorderLayers, reparentLayers, resetValue, selectionRoots, setSeparatePosition,
  splitLayer, transformDescendants, transformLayer, ungroupLayers, withMembers, type Composition, type Layer, type LayerInit, type LayerType, type Mat2D,
} from '../src';

const comp = (): Composition => createComposition({ width: 1000, height: 600, duration: 10 });

function add(c: Composition, name: string, transform: LayerInit['transform'] = {}, type: LayerType = 'shape'): Layer {
  const l = createLayer(type, c, { name, transform });
  c.layers.push(l);
  return l;
}

const world = (c: Composition, l: Layer, t = 0): Mat2D => new CompositionEvaluator(null, c).worldMatrix(l, t);
const names = (c: Composition) => c.layers.map((l) => l.name);

/** Where a few points of the layer end up on screen. */
const spots = (c: Composition, l: Layer, t = 0) => [[0, 0], [100, 0], [0, 50]].map((p) => Mat.apply(world(c, l, t), p as [number, number]));

function expectSame(a: number[][], b: number[][], digits = 3) {
  a.forEach((p, i) => p.forEach((v, j) => expect(v).toBeCloseTo(b[i][j], digits)));
}

describe('transformLayer', () => {
  const cases: Array<[string, Mat2D]> = [
    ['a move', Mat.translate(120, -40)],
    ['a turn', Mat.multiply(Mat.translate(10, 20), Mat.rotation(0.7))],
    ['a uniform scale', Mat.multiply(Mat.translate(-50, 5), Mat.scaling(2.5, 2.5))],
    ['a mirror', Mat.multiply(Mat.translate(300, 0), Mat.scaling(-1, 1))],
    ['a turned mirror', Mat.multiply(Mat.rotation(2.2), Mat.scaling(1.5, -1.5))],
    ['an uneven scale', Mat.multiply(Mat.rotation(0.4), Mat.scaling(2, 0.5))],
    ['a skew', Mat.multiply(Mat.shearX(0.5), Mat.scaling(1.2, 0.8))],
  ];
  for (const [what, m] of cases) {
    it(`applies ${what} exactly to a static layer`, () => {
      const c = comp();
      const l = add(c, 'A', { position: [220, 130], rotation: 33, scale: [1.5, 0.75], anchor: [12, -8], skew: 14, skewAxis: 20 });
      const before = Mat.multiply(m, world(c, l));
      transformLayer(l, m);
      expectSame([Mat.apply(before, [0, 0]), Mat.apply(before, [80, 0]), Mat.apply(before, [0, 80])], [Mat.apply(world(c, l), [0, 0]), Mat.apply(world(c, l), [80, 0]), Mat.apply(world(c, l), [0, 80])]);
    });
  }

  it('keeps the number of turns and the sign of a flipped scale', () => {
    const c = comp();
    const l = add(c, 'A', { rotation: 725, scale: [-1, 2] });
    transformLayer(l, Mat.scaling(3, 1));
    expect(l.transform.rotation.value).toBeGreaterThan(600);
    expect((l.transform.scale.value as number[])[0]).toBeLessThan(0);
  });

  it('carries animation into the new space, motion path included', () => {
    const c = comp();
    const l = add(c, 'A');
    l.transform.position = { value: [0, 0], keyframes: [{ id: 'a', time: 0, value: [0, 0], outTangent: [50, 0] }, { id: 'b', time: 2, value: [100, 100], inTangent: [0, -50] }] };
    l.transform.rotation = { value: 0, keyframes: [{ id: 'r', time: 0, value: 0 }, { id: 's', time: 2, value: 360 }] };
    const m = Mat.multiply(Mat.translate(500, 100), Mat.multiply(Mat.rotation(Math.PI / 2), Mat.scaling(2, 2)));
    const wanted = [0, 0.4, 1, 1.7, 2].map((t) => Mat.multiply(m, world(c, l, t)));
    transformLayer(l, m);
    [0, 0.4, 1, 1.7, 2].forEach((t, i) => expect(Mat.equals(world(c, l, t), wanted[i], 1e-3)).toBe(true));
    expect(l.transform.rotation.keyframes!.map((k) => k.value)).toEqual([90, 450]);
  });

  it('keeps separate X and Y tracks for a move and joins them for a turn', () => {
    const c = comp();
    const l = add(c, 'A', { position: [100, 50] });
    setSeparatePosition(l, true);
    l.transform.positionX.keyframes = [{ id: 'a', time: 0, value: 100 }, { id: 'b', time: 1, value: 300 }];
    transformLayer(l, Mat.translate(10, 20));
    expect(l.separatePosition).toBe(true);
    expect(l.transform.positionX.keyframes.map((k) => k.value)).toEqual([110, 310]);
    expect(l.transform.positionY.value).toBe(70);
    transformLayer(l, Mat.rotation(Math.PI / 2));
    expect(l.separatePosition).toBe(false);
    expect(evaluateProp(l.transform.position, 1, 'vec2')).toEqual([-70, 310]);
  });
});

describe('parenting', () => {
  it('keeps a layer in place when it gets, changes and loses a parent', () => {
    const c = comp();
    const l = add(c, 'Child', { position: [400, 300], rotation: 20, scale: [1.5, 1.5] });
    const a = add(c, 'A', { position: [100, 100], rotation: 45, scale: [2, 2] }, 'null');
    const b = add(c, 'B', { position: [900, 20], rotation: -10, anchor: [30, 30] }, 'null');
    const before = spots(c, l);
    reparentLayers(c, l, { parentId: a.id });
    expect(l.parentId).toBe(a.id);
    expectSame(spots(c, l), before);
    reparentLayers(c, l, { parentId: b.id });
    expectSame(spots(c, l), before);
    reparentLayers(c, l, { parentId: null });
    expectSame(spots(c, l), before);
    expect(l.transform.rotation.value).toBeCloseTo(20, 4);
  });

  it('uses the place at the given time when the parent is animated', () => {
    const c = comp();
    const l = add(c, 'Child', { position: [400, 300] });
    const p = add(c, 'P', { position: [0, 0] }, 'null');
    p.transform.position.keyframes = [{ id: 'a', time: 0, value: [0, 0] }, { id: 'b', time: 2, value: [200, 0] }];
    reparentLayers(c, l, { parentId: p.id }, 1);
    expect(spots(c, l, 1)[0][0]).toBeCloseTo(400);
    expect(spots(c, l, 2)[0][0]).toBeCloseTo(500);
  });

  it('finds a sensible place when the parent is scaled to nothing right now', () => {
    const c = comp();
    const l = add(c, 'Child', { position: [400, 300] });
    const p = add(c, 'P', { position: [500, 300], scale: [0, 0] }, 'null');
    p.transform.scale.keyframes = [{ id: 'a', time: 0, value: [0, 0] }, { id: 'b', time: 1, value: [1, 1] }];
    reparentLayers(c, l, { parentId: p.id }, 0);
    expect(l.transform.scale.value).toEqual([1, 1]);
    expect(l.transform.position.value).toEqual([-100, 0]);
    expectSame(spots(c, l, 1), [[400, 300], [500, 300], [400, 350]]);
  });

  it('keeps depth, and records what changed on script layers', () => {
    const c = comp();
    const l = add(c, 'Child', { depth: 100 });
    l.script = { scriptId: 's', key: 'k', overrides: [] };
    const p = add(c, 'P', { depth: 40, position: [10, 10] }, 'null');
    reparentLayers(c, l, { parentId: p.id });
    expect(l.transform.depth.value).toBe(60);
    expect(l.script.overrides.sort()).toEqual(['layer.parentId', 'transform.depth', 'transform.position']);
  });

  it('refuses circles, also through groups', () => {
    const c = comp();
    const a = add(c, 'A');
    const b = add(c, 'B');
    b.parentId = a.id;
    expect(canParent(c, a.id, b.id)).toBe(false);
    expect(canParent(c, b.id, a.id)).toBe(true);
    const g = groupLayers(c, [a.id])!;
    expect(canParent(c, g.id, a.id)).toBe(false);
    expect(canParent(c, g.id, b.id)).toBe(false);
    expect([...transformDescendants(c, g.id)].sort()).toEqual([a.id, b.id].sort());
    a.parentId = b.id;
    normalizeGroups(c);
    expect(a.parentId === null || b.parentId === null).toBe(true);
  });

  it('leaves followers where they are when their parent is deleted', () => {
    const c = comp();
    const p = add(c, 'P', { position: [100, 100], rotation: 30 }, 'null');
    const l = add(c, 'Child', { position: [50, 0] });
    l.parentId = p.id;
    const before = spots(c, l);
    deleteLayers(c, [p.id]);
    expect(names(c)).toEqual(['Child']);
    expect(l.parentId).toBeNull();
    expectSame(spots(c, l), before);
  });
});

describe('groups', () => {
  const scene = () => {
    const c = comp();
    const a = add(c, 'A', { position: [200, 100] });
    const x = add(c, 'X');
    const b = add(c, 'B', { position: [600, 300], rotation: 15 });
    return { c, a, x, b };
  };

  it('moves nothing when layers are grouped, and turns around their middle', () => {
    const { c, a, b } = scene();
    const before = [spots(c, a), spots(c, b)];
    const g = groupLayers(c, [a.id, b.id], { name: 'G' })!;
    expect(names(c)).toEqual(['G', 'A', 'B', 'X']);
    expect(g.transform.position.value).toEqual([400, 200]);
    expect(g.transform.anchor.value).toEqual([400, 200]);
    expect(Mat.equals(world(c, g), Mat.identity())).toBe(true);
    expectSame(spots(c, a), before[0]);
    expectSame(spots(c, b), before[1]);
    expect(a.transform.position.value).toEqual([200, 100]);
    g.transform.rotation.value = 180;
    expectSame([spots(c, a)[0]], [[600, 300]]);
  });

  it('starts at rest however it is created', () => {
    const c = comp();
    const g = add(c, 'G', {}, 'group');
    expect(Mat.equals(world(c, g), Mat.identity())).toBe(true);
    expect(resetValue(c, g, 'transform.position')).toEqual([500, 300]);
    g.transform.anchor.value = [100, 50];
    expect(resetValue(c, g, 'transform.position')).toEqual([100, 50]);
    expect(resetValue(c, g, 'transform.anchor')).toEqual([500, 300]);
  });

  it('nests: grouping members makes a group inside their group', () => {
    const { c, a, x, b } = scene();
    const outer = groupLayers(c, [a.id, x.id, b.id], { name: 'Outer' })!;
    outer.transform.position.value = [0, 0];
    outer.transform.scale.value = [0.5, 0.5];
    const before = [spots(c, a), spots(c, b)];
    const inner = groupLayers(c, [a.id, b.id], { name: 'Inner' })!;
    expect(inner.groupId).toBe(outer.id);
    expect(names(c)).toEqual(['Outer', 'Inner', 'A', 'B', 'X']);
    expectSame(spots(c, a), before[0]);
    expectSame(spots(c, b), before[1]);
    expect(selectionRoots(c, [outer.id, a.id, inner.id]).map((l) => l.name)).toEqual(['Outer']);
    expect(withMembers(c, [outer.id]).size).toBe(5);
  });

  it('keeps layers in place when they join or leave a moved group', () => {
    const { c, a, x, b } = scene();
    const g = groupLayers(c, [a.id, b.id], { name: 'G' })!;
    Object.assign(g.transform, { position: { value: [700, 100] }, rotation: { value: 30 }, scale: { value: [2, 2] } });
    const before = [spots(c, a), spots(c, x)];
    reorderLayers(c, [x.id], 2, { groupId: g.id });
    expect(names(c)).toEqual(['G', 'A', 'X', 'B']);
    expect(x.groupId).toBe(g.id);
    reorderLayers(c, [a.id], 4, { groupId: null });
    expect(names(c)).toEqual(['G', 'X', 'B', 'A']);
    expect(a.groupId).toBeNull();
    expectSame(spots(c, a), before[0]);
    expectSame(spots(c, x), before[1]);
    moveToGroup(c, [g.id], g.id);
    expect(g.groupId).toBeNull();
  });

  it('passes a static transform, opacity and timing to the members when ungrouped', () => {
    const { c, a, b } = scene();
    const g = groupLayers(c, [a.id, b.id], { name: 'G' })!;
    Object.assign(g.transform, { position: { value: [700, 100] }, rotation: { value: 30 }, scale: { value: [2, 2] }, opacity: { value: 0.5 } });
    g.inPoint = 1;
    g.blendMode = 'screen';
    const before = [spots(c, a), spots(c, b)];
    const r = ungroupLayers(c, g.id)!;
    expect(r).toMatchObject({ controller: null, lost: ['blending mode'] });
    expect(names(c)).toEqual(['A', 'B', 'X']);
    expectSame(spots(c, a), before[0]);
    expectSame(spots(c, b), before[1]);
    expect(a.transform.opacity.value).toBe(0.5);
    expect([a.inPoint, a.outPoint]).toEqual([1, 10]);
  });

  it('keeps the members of a hidden or silent group hidden or silent', () => {
    const { c, a, b } = scene();
    a.script = { scriptId: 's', key: 'a', overrides: [] };
    const g = groupLayers(c, [a.id, b.id], { name: 'G' })!;
    Object.assign(g, { visible: false, muted: true });
    a.script.overrides = [];
    ungroupLayers(c, g.id);
    for (const l of [a, b]) expect(l).toMatchObject({ visible: false, muted: true });
    expect(a.script.overrides).toEqual(expect.arrayContaining(['layer.visible', 'layer.muted']));
  });

  it('keeps the motion of an animated group in a null object', () => {
    const { c, a, b } = scene();
    const g = groupLayers(c, [a.id, b.id], { name: 'G' })!;
    g.transform.rotation.keyframes = [{ id: 'a', time: 0, value: 0 }, { id: 'b', time: 2, value: 90 }];
    const before = [0, 1, 2].map((t) => spots(c, a, t));
    const r = ungroupLayers(c, g.id)!;
    expect(r.controller?.type).toBe('null');
    expect(a).toMatchObject({ groupId: null, parentId: g.id });
    [0, 1, 2].forEach((t, i) => expectSame(spots(c, a, t), before[i]));
    expect(isAnimated(g.transform.rotation)).toBe(true);
  });

  it('duplicates, splits and copies groups with their members and links', () => {
    const { c, a, x, b } = scene();
    b.parentId = a.id;
    x.matte = { layerId: a.id, mode: 'alpha' };
    const g = groupLayers(c, [a.id, b.id], { name: 'G' })!;
    const [copy] = duplicateLayers(c, [g.id], (l) => `${l.name} 2`);
    expect(names(c)).toEqual(['G 2', 'A', 'B', 'G', 'A', 'B', 'X']);
    expect(c.layers.slice(1, 3).every((l) => l.groupId === copy.id)).toBe(true);
    expect(c.layers[2].parentId).toBe(c.layers[1].id);
    expect(c.layers[5].parentId).toBe(a.id);
    const late = splitLayer(c, g.id, 4)!;
    expect(withMembers(c, [late.id]).size).toBe(3);
    expect([g.outPoint, late.inPoint]).toEqual([4, 4]);
    const { layers } = cloneLayers([x, a]);
    expect(layers[0].matte?.layerId).toBe(layers[1].id);
  });

  it('survives a trip through composition code, whatever its anchor', () => {
    const { c, a, b } = scene();
    const g = groupLayers(c, [a.id, b.id], { name: 'G' })!;
    const rebuild = (code: string) => {
      let out: Composition | undefined;
      const api = { ...declarativeApi, composition: (spec: Parameters<typeof buildComposition>[0]) => (out = buildComposition(spec)) };
      new Function(...Object.keys(api), code)(...Object.values(api));
      return out!;
    };
    for (const anchor of [[400, 200], [0, 0], [500, 300]]) {
      g.transform.anchor.value = anchor;
      const back = rebuild(generateCompositionCode(c)).layers.find((l) => l.name === 'G')!;
      expect(back.transform.anchor.value).toEqual(anchor);
      expect(back.transform.position.value).toEqual([400, 200]);
    }
  });
});

describe('precompose', () => {
  it('takes members, mattes and transforms along and keeps the picture', () => {
    const p = createProject();
    const c = comp();
    p.compositions = [c];
    const cut = add(c, 'Cut', { position: [210, 100] });
    const a = add(c, 'A', { position: [50, 0] });
    const ctrl = add(c, 'Ctrl', { position: [150, 100], rotation: 90 }, 'null');
    const tail = add(c, 'Tail', { position: [10, 0] });
    a.parentId = ctrl.id;
    a.matte = { layerId: cut.id, mode: 'alpha' };
    tail.parentId = a.id;
    const g = groupLayers(c, [ctrl.id], { name: 'G' })!;
    const before = [spots(c, a), spots(c, tail)];
    const nested = precompose(p, c, [a.id], 'Pre');
    expect(names(nested).sort()).toEqual(['A', 'Cut']);
    expect(names(c)).toEqual(['Pre', 'G', 'Ctrl', 'Tail']);
    expect(a.matte?.layerId).toBe(cut.id);
    expectSame(spots(nested, a), before[0]);
    expect(tail.parentId).toBeNull();
    expectSame(spots(c, tail), before[1]);
    const all = precompose(p, c, [g.id], 'Group');
    expect(names(all)).toEqual(['G', 'Ctrl']);
  });

  it('stays inside a group whose members it collapses', () => {
    const p = createProject();
    const c = comp();
    p.compositions = [c];
    const a = add(c, 'A', { position: [200, 100] });
    const b = add(c, 'B', { position: [600, 300] });
    const g = groupLayers(c, [a.id, b.id], { name: 'G' })!;
    g.transform.scale.value = [0.5, 0.5];
    const before = spots(c, a);
    const nested = precompose(p, c, [a.id], 'Pre');
    const pre = c.layers.find((l) => l.name === 'Pre')!;
    expect(pre.groupId).toBe(g.id);
    // nested composition pixels map through the precomp layer (its content is centered on it)
    const m = Mat.multiply(world(c, pre), Mat.multiply(Mat.translate(-500, -300), world(nested, a)));
    expectSame([[0, 0], [100, 0], [0, 50]].map((pt) => Mat.apply(m, pt as [number, number])), before);
  });
});

describe('putOnPlane', () => {
  it('shows the layers on a plane that fills the view of the camera', () => {
    const p = createProject({ width: 1000, height: 600 });
    const c = p.compositions[0];
    const [a, b, d] = ['a', 'b', 'd'].map((name) => add(c, name));
    d.matte = { layerId: b.id, mode: 'alpha' };
    const scene = putOnPlane(p, c, [b.id], 'Card');
    expect(names(c)).toEqual(['a', 'Card', 'd']);
    expect(c.layers[1]).toBe(scene);
    expect(d.matte.layerId).toBe(scene.id);
    expect([a.type, scene.type, scene.props.size.value]).toEqual(['shape', 'scene3d', [1000, 600]]);
    const nested = p.compositions[1];
    expect([nested.name, nested.transparent, names(nested)]).toEqual(['Card', true, ['b']]);
    const [plane] = scene.objects!;
    expect([plane.props.map.value, plane.props.material.value, plane.props.color.value]).toEqual([nested.id, 'basic', '#FFFFFF']);
    const [w, h] = plane.props.size.value as [number, number];
    const [, , distance] = scene.props.cameraPosition.value as number[];
    expect(h / 2 / distance).toBeCloseTo(Math.tan((Number(scene.props.fov.value) * Math.PI) / 360), 4);
    expect(w / h).toBeCloseTo(1000 / 600, 4);
  });

  it('stays in the group', () => {
    const p = createProject();
    const c = p.compositions[0];
    const [a, b] = ['a', 'b'].map((name) => add(c, name));
    const g = groupLayers(c, [a.id, b.id], { name: 'G' })!;
    const scene = putOnPlane(p, c, [b.id]);
    expect(scene.groupId).toBe(g.id);
    expect(names(c)).toEqual(['G', 'a', '3D Plane']);
  });
});

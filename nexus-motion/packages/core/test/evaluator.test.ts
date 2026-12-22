import { describe, expect, it } from 'vitest';
import { CompositionEvaluator, createComposition, createEffect, createLayer, createObject3D, Mat, normalizeGroups, setKeyframe, withinLimits, type PropertyDescriptor } from '../src';

function comp() {
  return createComposition({ width: 1000, height: 500, duration: 10 });
}

describe('Mat.maxScale', () => {
  it('measures the longer axis, whatever the rotation', () => {
    const r = Math.PI / 6;
    const m = { a: 3 * Math.cos(r), b: 3 * Math.sin(r), c: -0.1 * Math.sin(r), d: 0.1 * Math.cos(r), tx: 5, ty: 7 };
    expect(Mat.maxScale(m)).toBeCloseTo(3);
    expect(Mat.maxScale({ ...m, a: 0, b: 0 })).toBeCloseTo(0.1); // seen from the side
    expect(Mat.maxScale({ a: -2, b: 0, c: 0, d: 2, tx: 0, ty: 0 })).toBeCloseTo(2);
  });
});

describe('limits of properties', () => {
  const d = (extra: Partial<PropertyDescriptor>): PropertyDescriptor => ({ key: 'k', label: 'K', type: 'number', default: 5, ...extra });

  it('ends at the hard limits, or far away when there are none', () => {
    expect(withinLimits(3, d({ min: 0, max: 10 }))).toBe(3);
    expect(withinLimits(-3, d({ min: 0, max: 10 }))).toBe(0);
    expect(withinLimits(30, d({ min: 0, max: 10 }))).toBe(10);
    expect(withinLimits(30, d({ softMax: 10 }))).toBe(30); // only the slider ends there
    expect(withinLimits(Infinity, d({}))).toBe(1e9);
    expect(withinLimits(-1e12, d({ unit: 'px' }))).toBe(-1e6);
    expect(withinLimits([4, 1e9], d({ type: 'vec2', default: [0, 0] }))).toEqual([4, 1e6]);
    expect(withinLimits([-1, 2, 3], d({ type: 'vec3', default: [0, 0, 0], min: 0 }))).toEqual([0, 2, 3]);
  });

  it('takes the default for what is no number', () => {
    expect(withinLimits(NaN, d({}))).toBe(5);
    expect(withinLimits('7', d({}))).toBe(5);
    expect(withinLimits([1], d({ type: 'vec2', default: [8, 9] }))).toEqual([1, 9]);
    expect(withinLimits(null as never, d({ type: 'vec2', default: [8, 9] }))).toEqual([8, 9]);
  });

  it('leaves other values and sound points as they are', () => {
    const p = [1, 2] as [number, number];
    expect(withinLimits(p, d({ type: 'vec2', default: [0, 0] }))).toBe(p);
    expect(withinLimits('#ff0000', d({ type: 'color', default: '#000000' }))).toBe('#ff0000');
    expect(withinLimits(true, d({ type: 'boolean', default: false }))).toBe(true);
  });

  it('holds for keyframes and expressions of layers, effects, masks and 3D objects', () => {
    const c = comp();
    const l = createLayer('shape', c);
    l.transform.opacity = { value: 0 };
    setKeyframe(l.transform.opacity, 0, 0);
    setKeyframe(l.transform.opacity, 1, 1);
    l.transform.opacity.keyframes![0].easing = { type: 'spring', stiffness: 300, damping: 4 } as never; // overshoots
    l.props.strokeWidth = { value: -4 };
    l.props.size = { value: [1e12, 20] };
    l.transform.rotation = { value: 0, expression: 'x', expressionEnabled: true };
    const blur = createEffect('blur');
    blur.params.amount = { value: 1e300 };
    l.effects = [blur];
    l.masks = [{ id: 'm', name: 'M', mode: 'add', inverted: false, path: { value: { closed: true, vertices: [] } }, feather: { value: -5 }, opacity: { value: 7 } }];
    const scene = createLayer('scene3d', c);
    const box = createObject3D('box', {});
    box.props.opacity = { value: 9 };
    scene.objects = [box];
    c.layers = [l, scene];
    const ev = new CompositionEvaluator(null, c, { expressions: () => 'oops' });
    for (let t = 0; t <= 1; t += 0.05) expect(ev.transform(l, t).opacity).toBeLessThanOrEqual(1);
    expect(ev.transform(l, 0).rotation).toBe(0);
    expect(ev.props(l, 0)).toMatchObject({ strokeWidth: 0, size: [1e6, 20] });
    expect(ev.value(l, 'props.strokeWidth', 0)).toBe(0);
    expect(ev.effects(l, 0)[0].params.amount).toBeLessThanOrEqual(1e6);
    expect(ev.masks(l, 0)[0]).toMatchObject({ feather: 0, opacity: 1 });
    expect(ev.objects(scene, 0)[0].props.opacity).toBe(1);
  });
});

describe('CompositionEvaluator', () => {
  it('applies parent transforms', () => {
    const c = comp();
    const parent = createLayer('null', c, { transform: { position: [100, 100], rotation: 90 } });
    const child = createLayer('shape', c, { transform: { position: [50, 0] } });
    child.parentId = parent.id;
    c.layers = [child, parent];
    const ev = new CompositionEvaluator(null, c);
    const w = ev.worldMatrix(child, 0);
    const p = Mat.apply(w, [0, 0]);
    expect(p[0]).toBeCloseTo(100);
    expect(p[1]).toBeCloseTo(150);
  });

  it('does not loop forever on parent cycles', () => {
    const c = comp();
    const a = createLayer('null', c);
    const b = createLayer('null', c);
    a.parentId = b.id;
    b.parentId = a.id;
    c.layers = [a, b];
    const ev = new CompositionEvaluator(null, c);
    expect(() => ev.worldMatrix(a, 0)).not.toThrow();
  });

  it('evaluates keyframes in layer time (start offset and stretch)', () => {
    const c = comp();
    const l = createLayer('shape', c);
    l.transform.opacity = { value: 0 };
    setKeyframe(l.transform.opacity, 0, 0);
    setKeyframe(l.transform.opacity, 1, 1);
    l.startTime = 2;
    l.stretch = 2;
    c.layers = [l];
    const ev = new CompositionEvaluator(null, c);
    expect(ev.transform(l, 3).opacity).toBeCloseTo(0.5);
  });

  it('time remapping drives source time', () => {
    const c = comp();
    const l = createLayer('video', c);
    l.timeRemap = { enabled: true, value: 0, keyframes: [{ id: 'a', time: 0, value: 5 }, { id: 'b', time: 10, value: 0 }] };
    c.layers = [l];
    const ev = new CompositionEvaluator(null, c);
    expect(ev.sourceTime(l, 5)).toBeCloseTo(2.5);
  });

  it('builds a 2.5D camera view', () => {
    const c = comp();
    const cam = createLayer('camera', c, { transform: { position: [500, 250] }, props: { zoom: 2, perspective: 1000 } });
    const l = createLayer('shape', c, { transform: { position: [600, 250], depth: 1000 } });
    c.layers = [cam, l];
    const ev = new CompositionEvaluator(null, c);
    const m = ev.renderMatrix(l, 0);
    const p = Mat.apply(m, [0, 0]);
    // offset 100 * zoom 2 * perspective factor 0.5 = 100 from center
    expect(p[0]).toBeCloseTo(600);
    expect(p[1]).toBeCloseTo(250);
  });

  it('decides which layers render (visibility, range, solo, groups, mattes)', () => {
    const c = comp();
    const group = createLayer('group', c, { name: 'G' });
    const member = createLayer('shape', c);
    member.groupId = group.id;
    const hidden = createLayer('shape', c);
    hidden.visible = false;
    const late = createLayer('shape', c, { inPoint: 5 });
    const matte = createLayer('shape', c);
    const user = createLayer('shape', c);
    user.matte = { layerId: matte.id, mode: 'alpha' };
    c.layers = [matte, user, group, member, hidden, late];
    normalizeGroups(c);
    const ev = new CompositionEvaluator(null, c);
    const ids = (t: number) => ev.renderableLayers(t, new Set([matte.id])).map((l) => l.id);
    expect(ids(0)).toEqual([user.id, group.id, member.id]);
    expect(ids(6)).toContain(late.id);
    group.visible = false;
    expect(new CompositionEvaluator(null, c).renderableLayers(0, new Set([matte.id])).map((l) => l.id)).toEqual([user.id]);
    group.visible = true;
    group.solo = true;
    expect(new CompositionEvaluator(null, c).renderableLayers(0, new Set()).map((l) => l.id)).toEqual([group.id, member.id]);
  });
});

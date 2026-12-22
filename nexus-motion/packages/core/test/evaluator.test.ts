import { describe, expect, it } from 'vitest';
import { CompositionEvaluator, createComposition, createLayer, Mat, normalizeGroups, setKeyframe } from '../src';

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

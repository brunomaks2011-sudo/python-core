import { describe, expect, it } from 'vitest';
import {
  createComposition, createLayer, createProject, deleteLayers, easyEase, evaluateProp, layerKeyframeTimes, listLayerProps, moveKeyframes,
  normalizeGroups, precompose, replaceShaderCode, reverseKeyframes, setLayerProp, setPropValue, setSeparatePosition, splitLayer, toggleAnimated, type AnimProp,
} from '../src';

describe('document operations', () => {
  it('sets static values or keyframes like an artist expects', () => {
    const p: AnimProp = { value: 5 };
    setPropValue(p, 7, 1);
    expect(p).toEqual({ value: 7 });
    toggleAnimated(p, 0, 'number');
    expect(p.keyframes).toHaveLength(1);
    setPropValue(p, 20, 2);
    expect(p.keyframes).toHaveLength(2);
    expect(evaluateProp(p, 1, 'number')).toBeCloseTo(13.5);
    toggleAnimated(p, 1, 'number');
    expect(p.keyframes).toBeUndefined();
    expect(p.value).toBeCloseTo(13.5);
  });

  it('moves keyframes and collapses duplicates', () => {
    const p: AnimProp = { value: 0, keyframes: [{ id: 'a', time: 0, value: 0 }, { id: 'b', time: 1, value: 1 }, { id: 'c', time: 2, value: 2 }] };
    moveKeyframes(p, new Set(['b']), 1);
    expect(p.keyframes!.map((k) => k.time)).toEqual([0, 2]);
  });

  it('turns keyframes around', () => {
    const make = (): AnimProp => ({
      value: 0,
      keyframes: [
        { id: 'a', time: 1, value: 0, easing: { type: 'named', name: 'easeInCubic' } },
        { id: 'b', time: 2, value: 50, easing: { type: 'bezier', x1: 0.1, y1: 0.9, x2: 0.4, y2: 1.3 } },
        { id: 'c', time: 5, value: 20, easing: { type: 'hold' } },
      ],
    });
    const [p, old] = [make(), make()];
    reverseKeyframes(p);
    expect(p.keyframes!.map((k) => [k.id, k.time])).toEqual([['c', 1], ['b', 4], ['a', 5]]);
    for (const t of [1, 1.4, 2.7, 3.9, 4, 4.5, 5]) expect(evaluateProp(p, t, 'number'), `at ${t}`).toBeCloseTo(evaluateProp(old, 6 - t, 'number') as number, 4);
    expect(p.keyframes![2].easing).toEqual({ type: 'hold' }); // of the last one: for what comes after it
    reverseKeyframes(p);
    for (const t of [1, 1.4, 2.7, 4.9]) expect(evaluateProp(p, t, 'number')).toBeCloseTo(evaluateProp(old, t, 'number') as number, 4);

    // only some of them; one that lands on another takes its place
    const q = make();
    q.keyframes!.push({ id: 'd', time: 9, value: 7 });
    reverseKeyframes(q, new Set(['a', 'b']));
    expect(q.keyframes!.map((k) => [k.id, k.time])).toEqual([['b', 1], ['a', 2], ['c', 5], ['d', 9]]);
    reverseKeyframes(q, new Set(['a', 'd']), 11); // around another middle
    expect(q.keyframes!.map((k) => [k.id, k.time])).toEqual([['b', 1], ['d', 2], ['c', 5], ['a', 9]]);

    // a curved way stays the same way
    const way = (): AnimProp => ({ value: [0, 0], keyframes: [{ id: 'a', time: 0, value: [0, 0], outTangent: [80, 0] }, { id: 'b', time: 2, value: [100, 100], inTangent: [0, -60] }] });
    const [w, before] = [way(), way()];
    reverseKeyframes(w);
    const at = (prop: AnimProp, t: number) => (evaluateProp(prop, t, 'vec2') as number[]).map((v) => Math.round(v * 100) / 100);
    for (const t of [0, 0.5, 1.3]) expect(at(w, t)).toEqual(at(before, 2 - t));
  });

  it('applies easy ease', () => {
    const p: AnimProp = { value: 0, keyframes: [{ id: 'a', time: 0, value: 0 }, { id: 'b', time: 1, value: 100 }] };
    easyEase(p, new Set(['a', 'b']));
    expect(p.keyframes![0].easing?.type).toBe('bezier');
    expect(evaluateProp(p, 0.5, 'number')).toBeCloseTo(50, 3);
    expect(evaluateProp(p, 0.1, 'number')).toBeLessThan(10);
  });

  it('lists one position or two axis tracks, never both and never twice', () => {
    const l = createLayer('shape', createComposition());
    const positions = () => listLayerProps(l).map((e) => e.path).filter((p) => p.startsWith('transform.position'));
    expect(positions()).toEqual(['transform.position']);
    setSeparatePosition(l, true);
    expect(positions()).toEqual(['transform.positionX', 'transform.positionY']);
    expect(listLayerProps(l).filter((e) => e.path.startsWith('transform.position')).every((e) => !e.descriptor.hidden)).toBe(true);
    const all = listLayerProps(l).map((e) => e.path);
    expect(new Set(all).size).toBe(all.length);
    setSeparatePosition(l, false);
    expect(positions()).toEqual(['transform.position']);
  });

  it('records script overrides when visual edits touch generated layers', () => {
    const c = createComposition();
    const l = createLayer('shape', c);
    l.script = { scriptId: 's1', key: 'title', overrides: [] };
    setLayerProp(l, 'transform.rotation', 45, 0);
    setLayerProp(l, 'props.fill', '#ff0000', 0);
    expect(l.script.overrides).toEqual(['transform.rotation', 'props.fill']);
  });

  it('replaces shader code without losing the values someone set', () => {
    const props: Record<string, AnimProp> = {
      code: { value: 'uniform float uSpeed; // @param default=1\nuniform float uSize; // @param default=0.5\nuniform vec3 uTint; // @param default=#ff0000\nuniform float uGone; // @param default=2' },
      uSpeed: { value: 1 },
      uSize: { value: 0.8 },
      uTint: { value: '#ff0000', keyframes: [{ id: 'k', time: 0, value: '#ff0000' }] },
      uGone: { value: 2 },
      size: { value: [1920, 1080] },
    };
    const code = 'uniform float uSpeed; // @param default=3\nuniform float uSize; // @param default=0.1\nuniform vec3 uTint; // @param default=#00ff00\nuniform float uNew; // @param default=7';
    replaceShaderCode(props, code, 'layer');
    expect(props.uSpeed.value).toBe(3); // was still the old default
    expect(props.uSize.value).toBe(0.8); // set by hand
    expect(props.uTint.keyframes).toHaveLength(1); // animated
    expect(props.uNew.value).toBe(7);
    expect(props.uGone).toBeUndefined();
    expect(props.size.value).toEqual([1920, 1080]);
    expect(props.code.value).toBe(code);
  });

  it('separates and recombines position without losing animation', () => {
    const c = createComposition();
    const l = createLayer('shape', c);
    l.transform.position = { value: [0, 0], keyframes: [{ id: 'a', time: 0, value: [0, 0] }, { id: 'b', time: 1, value: [100, 50] }] };
    setSeparatePosition(l, true);
    expect(evaluateProp(l.transform.positionX, 0.5, 'number')).toBeCloseTo(50);
    setSeparatePosition(l, false);
    expect(evaluateProp(l.transform.position, 0.5, 'vec2')).toEqual([50, 25]);
  });

  it('keeps group members contiguous and cascades deletes', () => {
    const c = createComposition();
    const a = createLayer('shape', c, { name: 'a' });
    const g = createLayer('group', c, { name: 'g' });
    const b = createLayer('shape', c, { name: 'b' });
    a.groupId = g.id;
    b.groupId = g.id;
    c.layers = [a, b, g];
    normalizeGroups(c);
    expect(c.layers.map((l) => l.name)).toEqual(['g', 'a', 'b']);
    deleteLayers(c, new Set([g.id]));
    expect(c.layers).toHaveLength(0);
  });

  it('splits layers and precomposes', () => {
    const project = createProject();
    const c = project.compositions[0];
    const l = createLayer('shape', c);
    l.transform.rotation = { value: 0, keyframes: [{ id: 'a', time: 1, value: 0 }, { id: 'b', time: 4, value: 90 }] };
    c.layers = [l];
    const second = splitLayer(c, l.id, 3)!;
    expect(second.inPoint).toBe(3);
    expect(l.outPoint).toBe(3);
    expect(layerKeyframeTimes(second)).toEqual([1, 4]);
    const nested = precompose(project, c, [l.id, second.id], 'Nested');
    expect(project.compositions).toHaveLength(2);
    expect(nested.layers).toHaveLength(2);
    expect(c.layers).toHaveLength(1);
    expect(c.layers[0].source?.compositionId).toBe(nested.id);
  });
});

import { describe, expect, it } from 'vitest';
import {
  createComposition, createLayer, createProject, deleteLayers, easyEase, evaluateProp, layerKeyframeTimes, listLayerProps, moveKeyframes,
  normalizeGroups, precompose, setLayerProp, setPropValue, setSeparatePosition, splitLayer, toggleAnimated, type AnimProp,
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

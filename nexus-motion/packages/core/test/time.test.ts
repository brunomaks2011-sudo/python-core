import { describe, expect, it } from 'vitest';
import {
  contentLength,
  createAsset,
  createComposition,
  createLayer,
  createProject,
  CompositionEvaluator,
  evaluateProp,
  freezeTime,
  getPropForEdit,
  hasOwnTime,
  remapTime,
  reverseLayer,
  reverseLayers,
  reverseTime,
  setKeyframe,
  type Layer,
  type Project,
} from '../src/index';

function scene(place: Partial<Layer> = {}, loop = false) {
  const project: Project = createProject({ name: 'Time' });
  const comp = project.compositions[0] ?? createComposition({ duration: 20 });
  if (!project.compositions.length) project.compositions.push(comp);
  comp.duration = 20;
  const clip = createAsset({ kind: 'video', name: 'clip.mp4', uri: 'data:,', duration: 4 });
  project.assets.push(clip);
  const layer = createLayer('video', comp, { source: { assetId: clip.id } });
  layer.props.loop.value = loop;
  Object.assign(layer, { startTime: 0, inPoint: 0, outPoint: 4 }, place);
  comp.layers.push(layer);
  const shown = (t: number) => Math.round(new CompositionEvaluator(project, comp).sourceTime(layer, t) * 1000) / 1000;
  return { project, comp, layer, shown };
}

const times = (l: Layer) => l.timeRemap!.keyframes!.map((k) => [k.time, k.value]);

describe('the time of what is in a layer', () => {
  it('is there for footage, compositions and particles', () => {
    expect((['video', 'audio', 'precomp', 'particles', 'text', 'shape', 'image'] as const).map((type) => hasOwnTime({ type }))).toEqual([true, true, true, true, false, false, false]);
  });

  it('lasts as long as the file or the composition', () => {
    const { project, layer, comp } = scene();
    expect(contentLength(project, layer)).toBe(4);
    layer.props.loop.value = true;
    expect(contentLength(project, layer)).toBe(Infinity);
    const inner = createComposition({ duration: 7 });
    project.compositions.push(inner);
    expect(contentLength(project, createLayer('precomp', comp, { source: { compositionId: inner.id } }))).toBe(7);
    expect(contentLength(project, createLayer('particles', comp))).toBe(Infinity);
  });

  it('runs as before when it gets keyframes', () => {
    const { project, layer, shown } = scene({ startTime: 2, inPoint: 3, outPoint: 12, stretch: 2 });
    const before = [3, 5, 8, 9.9].map(shown);
    remapTime(project, layer);
    expect(times(layer)).toEqual([[0.5, 0.5], [4, 4]]); // the file ends before the layer does
    expect([3, 5, 8, 9.9].map(shown)).toEqual(before);
    expect(shown(11)).toBe(4);
  });

  it('runs backwards, and forwards again', () => {
    const { project, layer, shown } = scene({ startTime: 1, inPoint: 2, outPoint: 4 });
    reverseTime(project, layer);
    expect([2, 2.5, 3, 4].map(shown)).toEqual([3, 2.5, 2, 1]);
    reverseTime(project, layer);
    expect([2, 2.5, 3, 4].map(shown)).toEqual([1, 1.5, 2, 3]);
  });

  it('turns around the visible part of a trimmed layer', () => {
    const { project, layer, shown } = scene();
    remapTime(project, layer);
    setKeyframe(layer.timeRemap!, 2, 3);
    Object.assign(layer, { inPoint: 1, outPoint: 3 });
    const before = [1, 1.5, 2, 2.5, 3].map(shown);
    reverseTime(project, layer);
    expect([3, 2.5, 2, 1.5, 1].map(shown)).toEqual(before);
  });

  it('runs backwards with everything that is animated in the layer', () => {
    const { project, comp } = scene();
    const text = Object.assign(createLayer('text', comp), { startTime: 1, inPoint: 1, outPoint: 5 });
    setKeyframe(text.transform.opacity, 0, 0, 'easeOutCubic');
    setKeyframe(text.transform.opacity, 1, 1);
    setKeyframe(text.transform.rotation, 1, 0, 'hold');
    setKeyframe(text.transform.rotation, 2, 90, 'hold');
    setKeyframe(text.transform.rotation, 3, 180);
    setKeyframe(text.props.text, 0, 'one');
    setKeyframe(text.props.text, 1.5, 'two');
    setKeyframe(text.props.text, 3, 'three');
    comp.layers.push(text);
    const look = (t: number) => {
      const ev = new CompositionEvaluator(project, comp);
      return [Math.round(Number(ev.value(text, 'transform.opacity', t)) * 1000) / 1000, ev.value(text, 'transform.rotation', t), ev.value(text, 'props.text', t)];
    };
    const moments = [0.1, 0.4, 0.9, 1.3, 1.7, 2.2, 2.9, 3.1, 3.7];
    const before = moments.map((t) => look(1 + t));
    expect(reverseLayer(project, text)).toEqual(['transform.rotation', 'transform.opacity', 'props.text']);
    expect(moments.map((t) => look(5 - t))).toEqual(before);
    reverseLayer(project, text);
    expect(moments.map((t) => look(1 + t))).toEqual(before);
  });

  it('turns a group around with the layers in it', () => {
    const { project, comp } = scene();
    const group = Object.assign(createLayer('group', comp), { inPoint: 1, outPoint: 7 });
    const [a, b] = [2, 4].map((at) => Object.assign(createLayer('solid', comp), { groupId: group.id, startTime: at, inPoint: at, outPoint: at + 1 }));
    comp.layers.push(group, a, b);
    setKeyframe(a.transform.opacity, 0, 0);
    setKeyframe(a.transform.opacity, 0.5, 1);
    const changed = reverseLayers(project, comp, [a.id, group.id]);
    expect([group, a, b].map((l) => [l.inPoint, l.outPoint])).toEqual([[1, 7], [5, 6], [3, 4]]);
    expect(changed.get(a)).toEqual(['transform.opacity', 'layer.timing']);
    expect([a.transform.opacity.keyframes![0].value, a.startTime + a.transform.opacity.keyframes![0].time]).toEqual([1, 5.5]);
    expect(changed.has(group)).toBe(false);
  });

  it('stands still at what is shown', () => {
    const { project, layer, shown } = scene({ startTime: 1, inPoint: 1, outPoint: 9 });
    freezeTime(project, layer, 3.5);
    expect([1, 3.5, 8].map(shown)).toEqual([2.5, 2.5, 2.5]);
    reverseTime(project, layer); // nothing to turn around
    expect(shown(5)).toBe(2.5);
    remapTime(project, layer);
    reverseTime(project, layer);
    freezeTime(project, layer, 2);
    expect(shown(7)).toBe(3);
    layer.timeRemap = null;
    freezeTime(project, layer, 8); // beyond the end of the file
    expect(shown(1)).toBe(4);
  });

  it('can be set like any other property', () => {
    const { layer } = scene();
    expect(getPropForEdit(layer, 'timeRemap')).toBeUndefined();
    const prop = getPropForEdit(layer, 'timeRemap', () => ({ value: 0 }))!;
    prop.value = 2;
    expect(layer.timeRemap).toEqual({ enabled: true, value: 2 });
    expect(evaluateProp(layer.timeRemap!, 5, 'number')).toBe(2);
  });
});

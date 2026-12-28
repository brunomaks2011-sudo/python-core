import { describe, expect, it } from 'vitest';
import { createAsset, createComposition, createLayer, createObject3D, createProject, remapTime, setKeyframe } from '@nexus/core';
import { collectAudioClips } from '../src/audio/clips';

function setup() {
  const project = createProject({ duration: 10 });
  const main = project.compositions[0];
  const tone = createAsset({ name: 'tone.wav', kind: 'audio', uri: 'data:,' });
  project.assets.push(tone);
  return { project, main, tone };
}

describe('collectAudioClips', () => {
  it('maps a top-level audio layer to root time', () => {
    const { project, main, tone } = setup();
    const a = createLayer('audio', main, { source: { assetId: tone.id }, startTime: 2, inPoint: 3, outPoint: 8 });
    main.layers.push(a);
    const [clip] = collectAudioClips(project, main.id);
    expect(clip.origin).toBe(2);
    expect(clip.rate).toBe(1);
    expect([clip.start, clip.end]).toEqual([3, 8]);
    expect(clip.gain(5)).toBe(1);
  });

  it('follows precomp offsets, stretch and trims', () => {
    const { project, main, tone } = setup();
    const inner = createComposition({ name: 'Inner', duration: 6 });
    project.compositions.push(inner);
    inner.layers.push(createLayer('audio', inner, { source: { assetId: tone.id }, startTime: 1 }));
    const pre = createLayer('precomp', main, { source: { compositionId: inner.id }, startTime: 2, inPoint: 2, outPoint: 9 });
    pre.stretch = 0.5; // nested comp plays 2× faster
    main.layers.push(pre);
    const [clip] = collectAudioClips(project, main.id);
    // inner time t ↦ root 2 + 0.5·t ; audio layer starts at inner 1 → root 2.5
    expect(clip.origin).toBeCloseTo(2.5);
    expect(clip.rate).toBeCloseTo(2);
    // window: precomp [2,9) ∩ inner duration [2, 2 + 0.5·6 = 5) ∩ audio layer [2.5, 2 + 0.5·6) → [2.5, 5)
    expect(clip.start).toBeCloseTo(2.5);
    expect(clip.end).toBeCloseTo(5);
  });

  it('plays what is on 3D objects again and again', () => {
    const { project, main, tone } = setup();
    const inner = createComposition({ name: 'Inner', duration: 4 });
    const film = createAsset({ name: 'film.mp4', kind: 'video', uri: 'data:,', duration: 3 });
    const mute = createAsset({ name: 'mute.mp4', kind: 'video', uri: 'data:,', hasAudio: false });
    const picture = createAsset({ name: 'a.png', kind: 'image', uri: 'data:,' });
    project.compositions.push(inner);
    project.assets.push(film, mute, picture);
    inner.layers.push(createLayer('audio', inner, { source: { assetId: tone.id }, startTime: 1 }));
    const scene = createLayer('scene3d', main, { startTime: 2, inPoint: 1, outPoint: 9 });
    const objects = [inner.id, film.id, inner.id, mute.id, picture.id, ''].map((map) => createObject3D('plane', { map }));
    scene.objects = objects;
    main.layers.push(scene);
    const heard = () => collectAudioClips(project, main.id).map((c) => [c.assetId === tone.id ? 'tone' : 'film', c.origin, c.start, c.end, c.loop]);
    // the composition starts at 2, and so again at 6. Before 2 it is in its last second
    expect(heard()).toEqual([
      ['tone', -1, 1, 2, false],
      ['tone', 3, 3, 6, false],
      ['tone', 7, 7, 9, false],
      ['film', 2, 1, 9, true],
    ]);
    expect(new Set(collectAudioClips(project, main.id).map((c) => c.key)).size).toBe(4);
    objects[1].visible = false;
    setKeyframe(objects[0].props.map, 0, inner.id);
    objects[2].props.map.value = '';
    expect(heard()).toEqual([]);
    objects[2].props.map.value = inner.id;
    // twice as fast by keyframes. The tone begins a second into the composition
    remapTime(project, scene);
    scene.timeRemap!.keyframes = [{ id: 'a', time: 0, value: 0 }, { id: 'b', time: 4, value: 8 }];
    const [clip] = collectAudioClips(project, main.id);
    expect([2.25, 2.75, 3.75, 4.25, 4.75].map((t) => clip.at!(t))).toEqual([-0.5, 0.5, 2.5, -0.5, 0.5]);
    scene.muted = true;
    expect(collectAudioClips(project, main.id)).toEqual([]);
  });

  it('plays a composition that is inside of itself only once', () => {
    const { project, main, tone } = setup();
    const inner = createComposition({ name: 'Inner' });
    project.compositions.push(inner);
    const own = createLayer('audio', inner, { source: { assetId: tone.id } });
    inner.layers.push(own, createLayer('precomp', inner, { source: { compositionId: main.id } }));
    main.layers.push(createLayer('precomp', main, { source: { compositionId: inner.id } }), createLayer('precomp', main, { source: { compositionId: main.id } }));
    expect(collectAudioClips(project, main.id).map((c) => c.layerId)).toEqual([own.id]);
  });

  it('honors mute and solo', () => {
    const { project, main, tone } = setup();
    const a = createLayer('audio', main, { source: { assetId: tone.id } });
    const b = createLayer('audio', main, { source: { assetId: tone.id } });
    main.layers.push(a, b);
    expect(collectAudioClips(project, main.id)).toHaveLength(2);
    a.muted = true;
    expect(collectAudioClips(project, main.id).map((c) => c.layerId)).toEqual([b.id]);
    a.muted = false;
    a.solo = true;
    expect(collectAudioClips(project, main.id).map((c) => c.layerId)).toEqual([a.id]);
  });

  it('evaluates animated volume in root time', () => {
    const { project, main, tone } = setup();
    const a = createLayer('audio', main, { source: { assetId: tone.id }, startTime: 1 });
    setKeyframe(a.props.volume, 0, 0);
    setKeyframe(a.props.volume, 2, 1);
    main.layers.push(a);
    const [clip] = collectAudioClips(project, main.id);
    expect(clip.animated).toBe(true);
    expect(clip.gain(1)).toBeCloseTo(0);
    expect(clip.gain(2)).toBeCloseTo(0.5);
    expect(clip.gain(3)).toBeCloseTo(1);
  });
});

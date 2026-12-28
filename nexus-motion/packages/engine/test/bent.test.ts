import { describe, expect, it } from 'vitest';
import { createAsset, createComposition, createLayer, createProject, type AnimProp, type ExpressionResolver, type Layer, type Project } from '@nexus/core';
import { addPiece, panned, planPiece, type BentMix, type Samples } from '../src/audio/bent';
import { collectAudioClips, isBent } from '../src/audio/clips';

const RATE = 48000;

/** A file whose sound is a function of the time. */
function file(channels: Array<(t: number) => number>, seconds = 4, sampleRate = RATE): Samples {
  const data = channels.map((f) => Float32Array.from({ length: Math.round(seconds * sampleRate) }, (_, i) => f(i / sampleRate)));
  return { sampleRate, length: data[0].length, numberOfChannels: data.length, getChannelData: (c: number) => data[c] as Float32Array<ArrayBuffer> };
}
const tone = (hz: number, level = 0.5) => (t: number) => level * Math.sin(2 * Math.PI * hz * t);

type Keys = Array<[time: number, second: number, easing?: 'hold']>;
const keys = (list: Keys): AnimProp<number> & { enabled: boolean } => ({
  enabled: true,
  value: 0,
  keyframes: list.map(([time, value, easing], i) => ({ id: `k${i}`, time, value, ...(easing && { easing: { type: easing } }) })),
});

function scene(remap: Keys | null, place: Partial<Layer> = {}) {
  const project = createProject({ duration: 10, fps: 25 });
  const main = project.compositions[0];
  const sound = createAsset({ name: 'tone.wav', kind: 'audio', uri: 'data:,', duration: 4 });
  project.assets.push(sound);
  const layer = Object.assign(createLayer('audio', main, { source: { assetId: sound.id } }), { inPoint: 0, outPoint: 10, ...(remap && { timeRemap: keys(remap) }), ...place });
  main.layers.push(layer);
  return { project, main, layer };
}

function render(project: Project, sound: Samples, from: number, to: number, opts: { piece?: number; expressions?: ExpressionResolver } = {}) {
  const clips = collectAudioClips(project, project.compositions[0].id, { expressions: opts.expressions }).filter(isBent);
  const mix: BentMix = { clips, sound: () => sound, rate: RATE, origin: from };
  const length = Math.round((to - from) * RATE);
  const piece = opts.piece ?? length;
  const out = [new Float32Array(length), new Float32Array(length)] as const;
  for (let first = 0; first < length; first += piece) {
    const size = Math.min(piece, length - first);
    addPiece([out[0].subarray(first, first + size), out[1].subarray(first, first + size)], planPiece(mix, first, size), first);
  }
  return out;
}

/** Strength of a tone in a stretch of sound: its amplitude. */
function strength(data: Float32Array, hz: number, from = 0, to = data.length / RATE): number {
  const [a, b] = [Math.round(from * RATE), Math.round(to * RATE)];
  let [c, s, w] = [0, 0, 0];
  for (let i = a; i < b; i++) {
    const window = 0.5 - 0.5 * Math.cos((2 * Math.PI * (i - a)) / (b - a));
    c += data[i] * Math.cos((2 * Math.PI * hz * i) / RATE) * window;
    s += data[i] * Math.sin((2 * Math.PI * hz * i) / RATE) * window;
    w += window;
  }
  return (2 * Math.hypot(c, s)) / w;
}
const loudest = (data: Float32Array, from = 0, to = data.length / RATE) => data.subarray(Math.round(from * RATE), Math.round(to * RATE)).reduce((m, v) => Math.max(m, Math.abs(v)), 0);
/** The biggest step from one sample to the next: a click. */
const step = (data: Float32Array) => data.reduce((m, v, i) => (i ? Math.max(m, Math.abs(v - data[i - 1])) : 0), 0);

describe('sound that does not run evenly', () => {
  const two = file([tone(440), tone(660)]);

  it('is the same as before when its time runs evenly', () => {
    const [left, right] = render(scene([[0, 0], [4, 4]]).project, two, 1, 2);
    expect(strength(left, 440)).toBeCloseTo(0.5, 3);
    expect(strength(right, 660)).toBeCloseTo(0.5, 3);
    expect(strength(left, 660)).toBeLessThan(0.001);
    for (const i of [500, 12_345, 47_000]) expect(left[i]).toBeCloseTo(two.getChannelData(0)[RATE + i], 4);
  });

  it('is higher when it runs faster, and lower when it runs slower', () => {
    const fast = render(scene([[0, 0], [2, 4]]).project, two, 0.5, 1.5)[0];
    expect(strength(fast, 880)).toBeCloseTo(0.5, 3);
    expect(strength(fast, 440)).toBeLessThan(0.001);
    const slow = render(scene([[0, 0], [8, 4]]).project, two, 1, 2)[0];
    expect(strength(slow, 220)).toBeCloseTo(0.5, 3);
  });

  it('leaves out what is too high to be heard, instead of turning it into something else', () => {
    const high = file([tone(10_000)]);
    const [out] = render(scene([[0, 0], [1, 4]]).project, high, 0.1, 0.9); // would be 40 kHz
    expect(loudest(out)).toBeLessThan(0.01);
  });

  it('runs backwards', () => {
    const [out] = render(scene([[0, 4], [4, 0]]).project, two, 0, 4);
    const forward = two.getChannelData(0);
    for (const i of [600, 40_000, 150_001]) expect(out[i]).toBeCloseTo(forward[4 * RATE - i], 3);
  });

  it('is silent while it stands still, and when it is over', () => {
    const [out] = render(scene([[0, 0], [1, 1], [2, 1], [3, 2]]).project, two, 0, 6);
    expect(loudest(out, 0.2, 0.9)).toBeGreaterThan(0.49);
    expect(loudest(out, 1.02, 1.98)).toBe(0);
    expect(loudest(out, 2.1, 2.9)).toBeGreaterThan(0.49);
    expect(loudest(out, 3.02, 6)).toBe(0);
    expect(step(out)).toBeLessThan(0.05);
  });

  it('jumps without a click', () => {
    // from the top of a wave to the bottom of one
    const slow = file([tone(100), tone(100)]);
    const [out] = render(scene([[0, 0], [1.0025, 1.0025, 'hold'], [1.0025001, 3.0075], [2, 4.005]]).project, slow, 0.5, 1.5);
    expect(loudest(out, 0.45, 0.55)).toBeGreaterThan(0.45);
    expect(step(out)).toBeLessThan(0.02);
    expect(strength(out, 100, 0.52, 0.98)).toBeCloseTo(0.5, 2);
  });

  it('sounds the same whatever the pieces it is worked out in', () => {
    const { project, layer } = scene([[0, 0], [0.7, 1.5], [0.70001, 3], [1.2, 2.2], [1.6, 2.2], [3, 4]]);
    layer.props.volume.keyframes = [{ id: 'a', time: 0, value: 0.2 }, { id: 'b', time: 2, value: 1 }];
    const whole = render(project, two, 0, 3);
    const parts = render(project, two, 0, 3, { piece: 1777 });
    for (const c of [0, 1]) expect(loudest(whole[c].map((v, i) => v - parts[c][i]))).toBeLessThan(1e-6);
  });

  it('goes round and round in a loop', () => {
    const { project, layer } = scene([[0, 0], [5, 10]]);
    layer.props.loop.value = true;
    const [out] = render(project, two, 0, 5);
    for (const t of [0.5, 1.95, 2.5, 4.2]) expect(strength(out, 880, t, t + 0.3)).toBeCloseTo(0.5, 2);
  });

  it('reads files with another sample rate', () => {
    const [out] = render(scene([[0, 0], [4, 4]]).project, file([tone(440)], 4, 44_100), 1, 2);
    // one channel in the middle is as loud as a StereoPannerNode makes it
    expect(strength(out, 440)).toBeCloseTo(0.5 * Math.SQRT1_2, 3);
  });

  it('mixes surround sound to left and right', () => {
    const six = file([tone(100), tone(200), tone(300), tone(400), tone(500), tone(600)]);
    const out = render(scene([[0, 0], [4, 4]]).project, six, 1, 2);
    const heard = out.map((data) => [100, 200, 300, 400, 500, 600].map((hz) => Math.round(strength(data, hz) * 200) / 100));
    expect(heard).toEqual([[1, 0, 0.71, 0, 0.71, 0], [0, 1, 0.71, 0, 0, 0.71]]);
  });

  it('moves between left and right by the law of the browser', () => {
    const near = (b: number[]) => b.map((v) => Math.round(v * 1000) / 1000 + 0);
    expect(near(panned(1, 0, false))).toEqual([1, 0, 0, 1]);
    expect(near(panned(1, 1, false))).toEqual([0, 0, 1, 1]);
    expect(near(panned(0.5, -1, false))).toEqual([0.5, 0.5, 0, 0]);
    expect(near(panned(1, 0, true))).toEqual([0.707, 0, 0.707, 0]);
    expect(near(panned(1, -1, true))).toEqual([1, 0, 0, 0]);
  });

  it('follows the time of the compositions around it', () => {
    const { project, main, layer } = scene(null);
    const inner = createComposition({ name: 'Inner', duration: 3, fps: 25 });
    project.compositions.push(inner);
    inner.layers.push({ ...layer, inPoint: 1, outPoint: 3 });
    const pre = Object.assign(createLayer('precomp', main, { source: { compositionId: inner.id } }), { inPoint: 0, outPoint: 9, timeRemap: keys([[0, 3], [1.5, 0], [4.5, 0], [6, 3], [8, 5]]) });
    main.layers.splice(0, 1, pre);
    const [clip] = collectAudioClips(project, main.id);
    expect([clip.at!(0.5), clip.at!(1), clip.at!(1.1), clip.at!(5.5), clip.at!(7)].map((v) => Math.round(v * 1000) / 1000)).toEqual([2, 1, NaN, 2, NaN]);
    const [out] = render(project, two, 0, 9);
    expect(strength(out, 880, 0.1, 0.9)).toBeCloseTo(0.5, 2); // backwards at double speed
    expect(loudest(out, 1.05, 4.9)).toBe(0); // the layer is not there yet, or it stands still
    expect(strength(out, 880, 5.1, 5.9)).toBeCloseTo(0.5, 2);
    expect(loudest(out, 6.05, 9)).toBe(0); // the composition has ended
  });

  it('asks expressions for frames only', () => {
    const { project, layer } = scene(null);
    layer.props.volume.expression = 'beat';
    const asked = new Set<number>();
    const expressions: ExpressionResolver = (_c, _l, path, time) => {
      asked.add(Math.round(time * 25 * 1e6) / 1e6);
      return path === 'props.volume' ? (time < 0.5 ? 0 : 1) : undefined;
    };
    const [out] = render(project, two, 0, 1, { expressions });
    expect([...asked].every(Number.isInteger)).toBe(true);
    expect(asked.size).toBeLessThan(30);
    expect(loudest(out, 0, 0.45)).toBe(0);
    expect(strength(out, 440, 0.55, 0.95)).toBeCloseTo(0.5, 3);

    // time itself
    layer.props.volume.expression = undefined;
    layer.timeRemap = { enabled: true, value: 0, expression: 'time' };
    const [back] = render(project, two, 0, 2, { expressions: (_c, _l, path, time) => (path === 'timeRemap' ? (time < 1 ? 2 * time : time - 1) : undefined) });
    expect(strength(back, 880, 0.1, 0.9)).toBeCloseTo(0.5, 2);
    expect(strength(back, 440, 1.1, 1.9)).toBeCloseTo(0.5, 2);
  });
});

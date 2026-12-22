import { describe, expect, it } from 'vitest';
import { readSound, type Sound } from '@nexus/core';
import { Listener } from '../src/audio/listen';

let seed = 1;
/** -1 to 1, the same on every run. */
const chance = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 31 - 1;
};

class Take {
  readonly data: Float32Array;
  constructor(
    seconds: number,
    readonly rate = 48000,
  ) {
    this.data = new Float32Array(Math.round(seconds * rate));
  }
  /** Add a sound of `length` seconds at `at`. */
  add(at: number, length: number, sample: (t: number) => number): this {
    const from = Math.round(at * this.rate);
    for (let i = Math.max(0, -from); i < length * this.rate && from + i < this.data.length; i++) this.data[from + i] += sample(i / this.rate);
    return this;
  }
  kick(at: number) {
    return this.add(at, 0.25, (t) => 0.8 * Math.sin(2 * Math.PI * (50 * t + (100 / 30) * (1 - Math.exp(-30 * t)))) * Math.exp(-14 * t));
  }
  hat(at: number) {
    let last = 0;
    return this.add(at, 0.05, (t) => {
      const now = chance();
      const v = 0.2 * (now - last) * Math.exp(-70 * t);
      last = now;
      return v;
    });
  }
  noise(level: number) {
    return this.add(0, Infinity, () => level * chance());
  }
  listen(piece = 4096, channels = 1) {
    const l = new Listener(this.rate);
    for (let i = 0; i < this.data.length; i += piece) l.push(Array.from({ length: channels }, () => this.data.subarray(i, i + piece)));
    const { facts, duration } = l.finish();
    return { facts, duration, sound: readSound({ name: 'take', duration, sound: facts }) };
  }
}

/** Kicks on the beat and hats on the eighths. */
function groove(bpm: number, seconds: number, start: number, opts: { loose?: number; swing?: number; noise?: number; rate?: number } = {}) {
  const take = new Take(seconds, opts.rate);
  const beats: number[] = [];
  // not one that is cut off right where it begins
  for (let i = 0; start + (i * 60) / bpm < seconds - 0.05; i++) {
    const at = start + (i * 60) / bpm + (opts.loose ?? 0) * chance();
    beats.push(at);
    take.kick(at).hat(at).hat(at + (30 / bpm) * (1 + (opts.swing ?? 0)));
  }
  if (opts.noise) take.noise(opts.noise);
  return { take, beats };
}

const nearest = (list: readonly number[], t: number) => list.reduce((a, b) => (Math.abs(b - t) < Math.abs(a - t) ? b : a));

function onBeat(sound: Sound, beats: number[], within: number) {
  expect(sound.beats).toHaveLength(beats.length);
  for (const t of sound.beats) expect(Math.abs(t - nearest(beats, t))).toBeLessThan(within);
}

describe('finding the beat', () => {
  it.each([
    [120, 0],
    [92, 0.37],
    [140, 0.2],
  ])('of %i bpm that starts at %f s', (bpm, start) => {
    const { take, beats } = groove(bpm, 16, start);
    const { sound } = take.listen();
    expect(sound.tempo).toBeCloseTo(bpm, 0);
    onBeat(sound, beats, 0.01);
    expect(sound.beats[0]).toBeCloseTo(start, 1);
  });

  it.each([
    [120, 4],
    [90, 4],
    [128, 8],
    [174, 8],
  ])('of %i bpm in a loop of %i beats', (bpm, count) => {
    const { take, beats } = groove(bpm, (count * 60) / bpm, 0);
    const { sound } = take.listen();
    expect(Math.abs(sound.tempo - bpm)).toBeLessThan(0.6);
    onBeat(sound, beats, 0.01);
  });

  it('up to the end, even when something else sounds last', () => {
    const { take, beats } = groove(120, 8.25, 0.25);
    // between two beats, and louder than the hats before
    take.hat(8).hat(8).hat(8);
    onBeat(take.listen().sound, beats, 0.01);
  });

  it('when it is played by people, with swing and hiss', () => {
    const { take, beats } = groove(96, 24, 0.3, { loose: 0.012, swing: 0.33, noise: 0.03 });
    const { sound } = take.listen();
    expect(sound.tempo).toBeCloseTo(96, 0);
    onBeat(sound, beats, 0.025);
  });

  it('in stereo at another rate, in pieces of any length', () => {
    const { take, beats } = groove(110, 12, 0.1, { rate: 44100 });
    const a = take.listen(1000, 2);
    onBeat(a.sound, beats, 0.01);
    expect(take.listen(take.data.length).facts).toEqual(a.facts);
    expect(a.duration).toBeCloseTo(12, 6);
  });

  it('gives none where there is none', () => {
    const talk = new Take(20);
    for (let at = 0.2; at < 19; at += 0.12 + 0.2 * Math.abs(chance()) + (chance() > 0.7 ? 0.4 : 0)) talk.add(at, 0.12, (t) => 0.3 * Math.sin((Math.PI * t) / 0.12) * Math.sign(Math.sin(2 * Math.PI * 140 * t)));
    for (const take of [new Take(10), new Take(20).noise(0.3), talk, new Take(1).kick(0.2), new Take(2).kick(0.5).kick(1.2)]) {
      const { sound } = take.listen();
      expect(sound.tempo).toBe(0);
      expect(sound.beats).toEqual([]);
    }
    expect(talk.listen().sound.hits.length).toBeGreaterThan(30);
  });
});

describe('what is heard when', () => {
  it('finds where something starts', () => {
    const { sound } = new Take(3).kick(0.5).kick(1.2).hat(2).listen();
    expect(sound.hits).toHaveLength(3);
    [0.5, 1.2, 2].forEach((t, i) => expect(Math.abs(sound.hits[i] - t)).toBeLessThan(0.012));
  });

  it('knows how loud each part of the spectrum is', () => {
    const { sound } = new Take(3).kick(0.5).add(1.5, 0.5, (t) => 0.3 * Math.sin(2 * Math.PI * 600 * t)).hat(2.5).listen();
    const at = (t: number) => (['all', 'bass', 'mid', 'treble'] as const).map((p) => sound.level(p, t));
    expect(at(0.2)).toEqual([0, 0, 0, 0]);
    expect(at(0.52)[1]).toBeGreaterThan(0.9);
    expect(at(1.75)[2]).toBeGreaterThan(0.9);
    expect(at(1.75)[1]).toBeLessThan(0.05);
    expect(at(1.75)[3]).toBeLessThan(0.05);
    expect(at(2.51)[3]).toBeGreaterThan(0.7);
    expect(at(2.51)[1]).toBeLessThan(0.1);
    // 600 Hz is a bit below the middle of the bands
    const loudest = Array.from({ length: 21 }, (_, i) => i / 20).reduce((a, b) => (sound.level(b, 1.75) > sound.level(a, 1.75) ? b : a));
    expect(loudest).toBeGreaterThan(0.35);
    expect(loudest).toBeLessThan(0.6);
  });

  it('needs little room for a long file', () => {
    const l = new Listener(8000);
    const second = [new Float32Array(8000)];
    for (let i = 0; i < 620; i++) l.push(second);
    const { facts, duration } = l.finish();
    expect(duration).toBe(620);
    expect(facts.rate).toBe(15);
    expect(facts.levels.length).toBeLessThan(400_000);
  });
});

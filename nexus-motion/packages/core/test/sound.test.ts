import { describe, expect, it } from 'vitest';
import { createComposition, createLayer, readSound, soundPlace, SOUND_VALUES, writeLevels, type SoundFacts } from '../src/index';

/** Four seconds: beats every half second, loud in the bass on the full seconds. */
const facts: SoundFacts = {
  tempo: 120,
  beats: '0 0.5 1 1.5 2 2.5 3 3.5',
  hits: '0.25 3.75',
  rate: 10,
  levels: writeLevels(Uint8Array.from({ length: 40 * SOUND_VALUES }, (_, i) => (Math.floor(i / SOUND_VALUES) % 10 === 0 ? [255, 255, 0, 0][i % SOUND_VALUES] ?? (i % SOUND_VALUES === 4 ? 255 : 0) : 0))),
};

const file = { name: 'song.mp3', duration: 4, sound: facts };

const layer = (place: { startTime: number; inPoint: number; outPoint: number; stretch?: number }, loop = false) => {
  const l = Object.assign(createLayer('audio', createComposition({ duration: 20 })), place);
  l.props.loop.value = loop;
  return soundPlace(l);
};

describe('a sound', () => {
  it('has beats, hits and levels in seconds of the file', () => {
    const s = readSound(file);
    expect([s.tempo, s.duration, s.beats.length, s.hits]).toEqual([120, 4, 8, [0.25, 3.75]]);
    expect(s.level('bass', 1)).toBe(1);
    expect(s.level('bass', 1.05)).toBeCloseTo(0.5);
    expect(s.level('mid', 1)).toBe(0);
    expect([s.level(0, 2), s.level(1, 2), s.level(-5, 2)]).toEqual([1, 0, 1]);
    expect(s.level(0.5 / 11, 2)).toBeCloseTo(0.5);
    expect([s.level('all', -1), s.level('all', 100), s.level('all', NaN)]).toEqual([0, 0, 0]);
    expect(() => s.level('loud' as never, 1)).toThrow('"bass"');
  });

  it('pulses on the beats', () => {
    const s = readSound(file);
    expect([s.pulse(0.4, 1), s.pulse(0.4, 1.2), s.pulse(0.4, 1.45), s.pulse(0.4, -1)]).toEqual([1, expect.closeTo(0.25), 0, 0]);
  });

  it('counts the beats and falls softly', () => {
    const s = readSound({ ...file, sound: { ...facts, beats: '0.5 1 1.5 2' } });
    expect([0, 0.5, 0.75, 1.875, 2, 3].map((t) => s.beat(t))).toEqual([0, 1, 1.5, 3.75, 4, 4]);
    expect(s.level('bass', 1.25)).toBe(0);
    expect(s.level('bass', 1.25, 0.5)).toBeCloseTo(0.5);
    expect(s.level('bass', 1.6, 0.5)).toBe(0);
    expect(s.level('bass', 1, 0.5)).toBe(1);
  });

  it('is where its layer is, at the speed of the layer', () => {
    const s = readSound(file, [layer({ startTime: 2, inPoint: 3, outPoint: 9, stretch: 2 })]);
    expect(s.beats).toEqual([3, 4, 5, 6, 7, 8]);
    expect(s.tempo).toBe(60);
    expect(s.level('bass', 4)).toBe(1);
    expect(s.level('bass', 2)).toBe(0); // before the layer starts
    expect(s.level('bass', 10)).toBe(0);
    expect(s.pulse(0.5, 4)).toBe(1);
  });

  it('can be in several pieces', () => {
    const s = readSound(file, [layer({ startTime: 5, inPoint: 6, outPoint: 7 }), layer({ startTime: 0, inPoint: 0, outPoint: 1 })]);
    expect(s.beats).toEqual([0, 0.5, 6, 6.5]);
    expect([0, 1, 5, 6].map((t) => s.level('bass', t))).toEqual([1, 0, 0, 1]);
    expect(s.beat(6.25)).toBe(3.5);
  });

  it('is silent when nothing is known about it', () => {
    const s = readSound({ name: 'new.mp3', duration: 4 });
    expect([s.name, s.tempo, s.beats, s.level('all', 1, 1), s.pulse(1, 1), s.beat(1)]).toEqual(['new.mp3', 0, [], 0, 0, 0]);
  });

  it('follows a layer whose time is bent', () => {
    const bent = (keys: Array<[number, number]>, loop = false) => {
      const l = Object.assign(createLayer('audio', createComposition({ duration: 20 })), { startTime: 1, inPoint: 1, outPoint: 9 });
      l.props.loop.value = loop;
      l.timeRemap = { enabled: true, value: 0, keyframes: keys.map(([time, value], i) => ({ id: `k${i}`, time, value })) };
      return readSound(file, [soundPlace(l)]);
    };
    const near = (list: readonly number[]) => list.map((t) => Math.round(t * 1000) / 1000);
    // twice as fast, then still
    const fast = bent([[0, 0], [2, 4]]);
    expect(near(fast.beats)).toEqual([1, 1.25, 1.5, 1.75, 2, 2.25, 2.5, 2.75]);
    expect(fast.tempo).toBeCloseTo(240);
    expect(near(fast.hits)).toEqual([1.125, 2.875]);
    expect([1.5, 1.75, 2, 5].map((t) => Math.round(fast.level('bass', t) * 100) / 100)).toEqual([1, 0, 1, 0]);
    // backwards
    const back = bent([[0, 4], [4, 0]]);
    expect(near(back.beats)).toEqual([1.5, 2, 2.5, 3, 3.5, 4, 4.5]); // the one at 0 is where it stops
    expect(back.level('bass', 2)).toBeCloseTo(1);
    expect(back.level('bass', 2.25, 0.5)).toBeCloseTo(0.5, 1);
    // a jump does not sound like everything that is skipped
    const jump = bent([[0, 0], [1, 1], [1.0001, 3], [2, 4]]);
    expect(near(jump.beats)).toEqual([1, 1.5, 2, 2.5].map((t) => (t < 2 ? t : expect.closeTo(t, 1))));
    // twice through the file
    expect(bent([[0, 0], [8, 8]], true).beats).toHaveLength(16);
  });

  it('goes round and round in a loop', () => {
    const s = readSound(file, [layer({ startTime: 1, inPoint: 0, outPoint: 11 }, true)]);
    expect(s.beats).toHaveLength(22);
    expect(s.beats.slice(0, 3)).toEqual([0, 0.5, 1]);
    expect(s.level('bass', 9)).toBe(1);
    expect(s.level('bass', 10)).toBe(1);
    expect(s.hits).toEqual([0.75, 1.25, 4.75, 5.25, 8.75, 9.25]);
  });
});

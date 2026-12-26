import { describe, expect, it } from 'vitest';
import { createComposition, createLayer, evaluateProp, fitKeyframes, setSeparatePosition, trimKeyframes, type Keyframe } from '../src';

const times = (seconds: number, rate = 120) => Array.from({ length: seconds * rate + 1 }, (_, k) => k / rate);
const worst = (frames: Keyframe<number>[], ts: number[], values: number[]) => Math.max(...ts.map((t, k) => Math.abs((evaluateProp({ value: 0, keyframes: frames }, t, 'number') as number) - values[k])));

describe('keyframes for a movement', () => {
  it('needs one segment for a line, a fall and a stop', () => {
    const ts = times(2);
    for (const f of [(t: number) => 5 * t, (t: number) => 1000 * t * t, (t: number) => 300 * (1 - (1 - t / 2) ** 3)]) {
      const values = ts.map(f);
      const frames = fitKeyframes(ts, values, { tolerance: 0.2 });
      expect(frames).toHaveLength(2);
      expect(worst(frames, ts, values)).toBeLessThan(0.21);
    }
    expect(fitKeyframes(ts, ts.map((t) => 5 * t), { tolerance: 0.2 })[0].easing).toEqual({ type: 'linear' });
  });

  it('stops where the speed changes at once and where a movement turns back', () => {
    const ts = times(2);
    const values = ts.map((t) => Math.abs(Math.cos(t * Math.PI)) * 400);
    const breaks = [60, 180];
    const frames = fitKeyframes(ts, values, { tolerance: 0.3, breaks });
    expect(worst(frames, ts, values)).toBeLessThan(0.31);
    for (const time of [0.5, 1, 1.5]) expect(frames.some((k) => Math.abs(k.time - time) < 1e-4)).toBe(true);
    expect(frames.length).toBeLessThan(12);
  });

  it('keeps to the tolerance for any curve', () => {
    const ts = times(4);
    const values = ts.map((t) => 200 * Math.sin(3 * t) + 80 * Math.sin(11 * t + 1) + 30 * t);
    for (const tolerance of [0.1, 1, 5]) expect(worst(fitKeyframes(ts, values, { tolerance }), ts, values)).toBeLessThan(tolerance * 1.05);
    const count = (tolerance: number) => fitKeyframes(ts, values, { tolerance }).length;
    expect(count(5)).toBeLessThan(count(0.1));
  });

  it('leaves out what does not change at the beginning and at the end', () => {
    const ts = times(3);
    const values = ts.map((t) => (t < 1 ? 7 : t > 2 ? 107 : 7 + 100 * (t - 1)));
    const frames = trimKeyframes(fitKeyframes(ts, values, { tolerance: 0.1, breaks: [120, 240] }), 0.1);
    expect(frames.map((k) => [k.time, k.value])).toEqual([[1, 7], [2, 107]]);
    expect(frames[1].easing).toBeUndefined();
    expect(trimKeyframes(fitKeyframes(ts, ts.map(() => 3), { tolerance: 0.1 }))).toHaveLength(1);
    expect(fitKeyframes([], [], { tolerance: 1 })).toEqual([]);
    expect(fitKeyframes([1], [2], { tolerance: 1 })).toMatchObject([{ time: 1, value: 2 }]);
  });
});

describe('separate X and Y', () => {
  it('keeps the way of a layer and its pace, bent or not', () => {
    const comp = createComposition();
    const layer = createLayer('shape', comp);
    layer.transform.position = {
      value: [0, 0],
      keyframes: [
        { id: 'a', time: 0, value: [0, 0], outTangent: [300, 0], easing: { type: 'bezier', x1: 0.4, y1: 0, x2: 0.2, y2: 1 } },
        { id: 'b', time: 1, value: [400, 400], inTangent: [0, -300], easing: { type: 'hold' } },
        { id: 'c', time: 1.5, value: [600, 100], easing: { type: 'linear' } },
        { id: 'd', time: 2, value: [0, 100] },
      ],
    };
    const place = () => times(2, 30).map((t) => (layer.separatePosition ? [evaluateProp(layer.transform.positionX, t, 'number'), evaluateProp(layer.transform.positionY, t, 'number')] : evaluateProp(layer.transform.position, t, 'vec2')) as number[]);
    const before = place();
    setSeparatePosition(layer, true);
    place().forEach((p, k) => expect(Math.hypot(p[0] - before[k][0], p[1] - before[k][1])).toBeLessThan(0.2));
    // straight ways need no more keyframes than before
    expect(layer.transform.positionX.keyframes!.filter((k) => k.time >= 1)).toHaveLength(3);
  });
});

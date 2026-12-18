import { describe, expect, it } from 'vitest';
import { evaluateLooped, evaluateProp, interpolateValue, propVelocity, type AnimProp } from '../src';

const kf = (time: number, value: unknown, easing?: unknown) => ({ id: `k${time}`, time, value, easing }) as never;

describe('keyframe evaluation', () => {
  it('interpolates numbers linearly and clamps outside the range', () => {
    const p: AnimProp = { value: 0, keyframes: [kf(1, 10), kf(3, 30)] };
    expect(evaluateProp(p, 0, 'number')).toBe(10);
    expect(evaluateProp(p, 2, 'number')).toBe(20);
    expect(evaluateProp(p, 9, 'number')).toBe(30);
  });

  it('honors hold and eased segments', () => {
    const hold: AnimProp = { value: 0, keyframes: [kf(0, 0, { type: 'hold' }), kf(1, 100)] };
    expect(evaluateProp(hold, 0.99, 'number')).toBe(0);
    expect(evaluateProp(hold, 1, 'number')).toBe(100);
    const eased: AnimProp = { value: 0, keyframes: [kf(0, 0, { type: 'named', name: 'easeInQuad' }), kf(1, 100)] };
    expect(evaluateProp(eased, 0.5, 'number')).toBeCloseTo(25, 5);
  });

  it('interpolates vectors and colors', () => {
    const p: AnimProp = { value: [0, 0], keyframes: [kf(0, [0, 100]), kf(2, [200, 300])] };
    expect(evaluateProp(p, 1, 'vec2')).toEqual([100, 200]);
    expect(interpolateValue('color', '#000000', '#ffffff', 0.5)).toMatch(/^#80808[0f]|^#7f7f7f/i);
  });

  it('follows spatial bezier tangents for position', () => {
    const p: AnimProp = {
      value: [0, 0],
      keyframes: [
        { id: 'a', time: 0, value: [0, 0], outTangent: [0, -100] },
        { id: 'b', time: 1, value: [100, 0], inTangent: [0, -100] },
      ],
    };
    const mid = evaluateProp(p, 0.5, 'vec2') as number[];
    expect(mid[0]).toBeCloseTo(50, 0);
    expect(mid[1]).toBeLessThan(-50); // arcs upward
  });

  it('loops keyframes (cycle / pingpong / offset)', () => {
    const p: AnimProp = { value: 0, keyframes: [kf(0, 0), kf(1, 10)] };
    expect(evaluateLooped(p, 1.5, 'number', 'cycle')).toBeCloseTo(5);
    expect(evaluateLooped(p, 1.25, 'number', 'pingpong')).toBeCloseTo(7.5);
    expect(evaluateLooped(p, 2.5, 'number', 'offset')).toBeCloseTo(25);
  });

  it('computes velocity numerically', () => {
    const p: AnimProp = { value: 0, keyframes: [kf(0, 0), kf(2, 100)] };
    expect(propVelocity(p, 1, 'number')[0]).toBeCloseTo(50, 3);
  });
});

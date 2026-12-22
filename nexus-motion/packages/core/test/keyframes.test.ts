import { describe, expect, it } from 'vitest';
import { createComposition, createLayer, evaluateLooped, evaluateProp, interpolateValue, propVelocity, shownLayerProps, type AnimProp } from '../src';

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

  it('changes texts, switches and choices at their keyframe, whatever the easing', () => {
    const back = { type: 'named', name: 'easeOutBack' };
    const text: AnimProp = { value: '', keyframes: [kf(0, '3', back), kf(1, '2', back), kf(2, 'Go')] };
    expect([0, 0.99, 1, 1.99, 2, 9].map((t) => evaluateProp(text, t, 'text'))).toEqual(['3', '3', '2', '2', 'Go', 'Go']);
    const on: AnimProp = { value: false, keyframes: [kf(0, false, back), kf(1, true)] };
    expect([0.99, 1].map((t) => evaluateProp(on, t, 'boolean'))).toEqual([false, true]);
  });

  it('lists the settings that matter at any time of a keyframed switch or choice', () => {
    const layer = createLayer('shape', createComposition());
    const shown = () => shownLayerProps(layer).map((e) => e.path);
    layer.props.strokeEnabled.value = false;
    layer.props.shape.value = 'rectangle';
    expect(shown()).toContain('props.cornerRadius');
    expect(shown()).not.toContain('props.stroke');
    layer.props.strokeEnabled.keyframes = [kf(0, false), kf(1, true)];
    layer.props.shape.keyframes = [kf(0, 'rectangle'), kf(1, 'star')];
    expect(shown()).toEqual(expect.arrayContaining(['props.stroke', 'props.cornerRadius', 'props.innerRadius']));
    layer.props.shape = { value: 'ellipse', expression: 'time < 1 ? "polygon" : "star"' };
    expect(shown()).toContain('props.innerRadius');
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

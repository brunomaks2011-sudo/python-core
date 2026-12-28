import { describe, expect, it } from 'vitest';
import { easingFunction, easingToBezier, easingToString, evaluateEasing, listEasingNames, parseEasing, registerEasing, reverseEasing, sampleEasing, springEasing, type Easing } from '../src';

describe('easing', () => {
  it('every named easing starts at 0 and ends at 1', () => {
    for (const name of listEasingNames()) {
      const fn = easingFunction({ type: 'named', name });
      expect(fn(0), name).toBeCloseTo(0, 5);
      expect(fn(1), name).toBeCloseTo(1, 5);
    }
  });

  it('parses the forms users and AI write', () => {
    expect(parseEasing('easeInOut')).toEqual({ type: 'named', name: 'easeInOut' });
    expect(parseEasing('cubic-bezier(0.1, 0.2, 0.3, 0.4)')).toEqual({ type: 'bezier', x1: 0.1, y1: 0.2, x2: 0.3, y2: 0.4 });
    expect(parseEasing([0.42, 0, 0.58, 1])).toMatchObject({ type: 'bezier', x1: 0.42 });
    expect(parseEasing('steps(4)')).toEqual({ type: 'steps', steps: 4 });
    expect(parseEasing('steps(3, start)')).toEqual({ type: 'steps', steps: 3, jump: 'start' });
    expect(parseEasing('spring(200, 20, 1)')).toMatchObject({ type: 'spring', stiffness: 200, damping: 20, mass: 1 });
    expect(parseEasing('hold')).toEqual({ type: 'hold' });
    expect(parseEasing('power2.out').type).not.toBe('linear');
    expect(parseEasing('no-such-curve')).toEqual({ type: 'linear' });
    const sampled = parseEasing((t: number) => t * t);
    expect(sampled.type).toBe('sampled');
    expect(evaluateEasing(sampled, 0.5)).toBeCloseTo(0.25, 3);
  });

  it('takes curves that plugins add by their name, and keeps them when the plugin is gone', () => {
    const remove = registerEasing('my.kit/hop', sampleEasing((t) => t * t));
    const hop = parseEasing('my.kit/hop');
    expect(listEasingNames()).toContain('my.kit/hop');
    remove();
    expect(listEasingNames()).not.toContain('my.kit/hop');
    expect(parseEasing('my.kit/hop')).toEqual({ type: 'linear' });
    // what was used is stored as a curve
    expect(evaluateEasing(hop, 0.5)).toBeCloseTo(0.25, 3);
  });

  it('samples curves that go wrong without breaking', () => {
    expect(sampleEasing(() => NaN)[32]).toBe(0.5);
    expect(sampleEasing((t) => 1 / (t - 0.5))[32]).toBe(0.5);
  });

  it('bezier ease is symmetric for an S-curve', () => {
    const e = parseEasing('easyEase');
    expect(e.type).toBe('bezier');
    expect(evaluateEasing(e, 0.5)).toBeCloseTo(0.5, 4);
    expect(evaluateEasing(e, 0.25) + evaluateEasing(e, 0.75)).toBeCloseTo(1, 4);
  });

  it('springs overshoot and settle', () => {
    const fn = springEasing(170, 8, 1);
    let max = 0;
    for (let i = 0; i <= 200; i++) max = Math.max(max, fn(i / 200));
    expect(max).toBeGreaterThan(1.02);
    expect(fn(0)).toBe(0);
    expect(fn(1)).toBe(1);
    expect(fn(0.999)).toBeCloseTo(1, 2);
    // overdamped never overshoots
    const od = springEasing(100, 60, 1);
    for (let i = 0; i <= 100; i++) expect(od(i / 100)).toBeLessThanOrEqual(1.0001);
  });

  it('gives named easings a bezier form that follows the original curve', () => {
    const exact = ['easeInQuad', 'easeOutQuad', 'easeInCubic', 'easeOutCubic', 'easeInBack', 'easeOutBack', 'material', 'linear'];
    let checked = 0;
    for (const name of listEasingNames()) {
      const b = easingToBezier({ type: 'named', name });
      if (!b) continue;
      checked++;
      const fn = easingFunction({ type: 'named', name });
      const bz = easingFunction({ type: 'bezier', x1: b[0], y1: b[1], x2: b[2], y2: b[3] });
      let worst = 0;
      for (let i = 0; i <= 100; i++) worst = Math.max(worst, Math.abs(fn(i / 100) - bz(i / 100)));
      expect(worst, name).toBeLessThan(exact.includes(name) ? 0.002 : 0.09);
    }
    expect(checked).toBeGreaterThan(30);
    expect(easingToBezier({ type: 'hold' })).toBeNull();
    expect(easingToBezier({ type: 'named', name: 'easeOutBounce' })).toBeNull();
    expect(easingToBezier({ type: 'named', name: 'springWobbly' })).toBeNull();
    expect(easingToBezier({ type: 'named', name: 'easeOut' })).toEqual(easingToBezier({ type: 'named', name: 'easeOutCubic' }));
  });

  it('runs backwards', () => {
    const all: Easing[] = [
      ...listEasingNames().filter((n) => n !== 'hold').map((name) => ({ type: 'named', name }) as const),
      { type: 'linear' },
      { type: 'bezier', x1: 0.1, y1: 0.8, x2: 0.3, y2: 1.4 },
      { type: 'spring', stiffness: 170, damping: 9, mass: 1 },
      { type: 'sampled', values: [0, 0.1, 0.7, 1] },
      { type: 'part', of: { type: 'named', name: 'easeOutBounce' }, from: 0.2, to: 0.9 },
    ];
    for (const easing of all) {
      const back = reverseEasing(easing)!;
      const [fn, other] = [easingFunction(easing), easingFunction(back)];
      for (const t of [0.05, 0.3, 0.5, 0.77, 0.98]) expect(other(t), `${easingToString(easing)} at ${t}`).toBeCloseTo(1 - fn(1 - t), 4);
      const twice = easingFunction(reverseEasing(back));
      for (const t of [0.2, 0.6]) expect(twice(t)).toBeCloseTo(fn(t), 4);
    }
    expect(reverseEasing({ type: 'named', name: 'easeIn' })).toEqual({ type: 'named', name: 'easeOutCubic' });
    expect(reverseEasing({ type: 'named', name: 'easeInOutBack' })).toEqual({ type: 'named', name: 'easeInOutBack' });
    // what holds until the end jumps right away
    const jump = reverseEasing({ type: 'hold' })!;
    expect([0, 0.01, 0.99, 1].map(easingFunction(jump))).toEqual([0, 1, 1, 1]);
    expect(reverseEasing(jump)).toEqual({ type: 'hold' });
    expect([0.2, 0.3, 0.9].map(easingFunction(reverseEasing({ type: 'steps', steps: 4 })))).toEqual([0.25, 0.5, 1]);
    expect(reverseEasing(undefined)).toBeUndefined();
  });

  it('round-trips through the compact string form', () => {
    const cases = [
      { type: 'bezier', x1: 0.12345, y1: 0.5, x2: 0.7, y2: 1.2 },
      { type: 'spring', stiffness: 120, damping: 9, mass: 1.5, velocity: 2 },
      { type: 'steps', steps: 5, jump: 'start' },
      { type: 'named', name: 'easeOutBack' },
      { type: 'hold' },
    ] as const;
    for (const c of cases) expect(parseEasing(easingToString(c)!)).toEqual(c);
  });
});

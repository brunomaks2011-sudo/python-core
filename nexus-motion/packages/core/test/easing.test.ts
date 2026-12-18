import { describe, expect, it } from 'vitest';
import { easingFunction, easingToString, evaluateEasing, listEasingNames, parseEasing, springEasing } from '../src';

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

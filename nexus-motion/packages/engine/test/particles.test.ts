import { describe, expect, it } from 'vitest';
import { particleParams, simulateParticles } from '../src/particles/simulate';

describe('particles', () => {
  const pp = particleParams({ rate: 40, lifetime: 2, speed: 200, seed: 7, maxParticles: 500 });

  it('is a pure function of time (scrubbing/export determinism)', () => {
    const a = simulateParticles(pp, 1.25);
    simulateParticles(pp, 3.0); // unrelated evaluation in between
    const b = simulateParticles(pp, 1.25);
    expect(b.count).toBe(a.count);
    expect(Array.from(b.x.subarray(0, b.count))).toEqual(Array.from(a.x.subarray(0, a.count)));
    expect(Array.from(b.y.subarray(0, b.count))).toEqual(Array.from(a.y.subarray(0, a.count)));
  });

  it('emits at the configured rate until lifetime saturates', () => {
    expect(simulateParticles(pp, 0).count).toBeLessThanOrEqual(1);
    const c1 = simulateParticles(pp, 0.5).count;
    const c2 = simulateParticles(pp, 1).count;
    expect(c1).toBeGreaterThan(10);
    expect(c2).toBeGreaterThan(c1);
    // steady state ≈ rate × lifetime, bounded by the longest randomized lifetime
    const steady = simulateParticles(pp, 10).count;
    expect(steady).toBeGreaterThan(40 * 2 * (1 - pp.lifetimeRandom) - 1);
    expect(steady).toBeLessThanOrEqual(Math.ceil(40 * 2 * (1 + pp.lifetimeRandom)) + 1);
  });

  it('respects maxParticles and differs by seed', () => {
    const capped = simulateParticles(particleParams({ rate: 1000, lifetime: 5, maxParticles: 50 }), 3);
    expect(capped.count).toBe(50);
    const sum = (s: { x: Float32Array; count: number }) => s.x.subarray(0, s.count).reduce((a, b) => a + b, 0);
    const other = simulateParticles({ ...pp, seed: 8 }, 1.25);
    const base = simulateParticles(pp, 1.25);
    expect(sum(other)).not.toBeCloseTo(sum(base), 3);
  });

  it('bursts at time zero', () => {
    const burst = simulateParticles(particleParams({ rate: 0, burst: 25, lifetime: 1 }), 0.1);
    expect(burst.count).toBe(25);
    expect(simulateParticles(particleParams({ rate: 0, burst: 25, lifetime: 1 }), 2).count).toBe(0);
  });

  it('does not count to a billion', () => {
    const huge = particleParams({ rate: 1e9, burst: 1e9, lifetime: 1, maxParticles: 100 });
    const start = performance.now();
    expect(simulateParticles(huge, 0.5).count).toBe(100);
    expect(simulateParticles(huge, 1e6).count).toBe(100);
    expect(simulateParticles({ ...huge, rate: 0 }, 5).count).toBe(0);
    expect(performance.now() - start).toBeLessThan(200);
  });
});

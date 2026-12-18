/**
 * Deterministic pseudo-random helpers. Everything that looks random in NEXUS MOTION
 * (particles, wiggle, procedural scripts) is seeded so that renders are reproducible
 * and scrubbing the timeline always shows the same frame.
 */

/** mulberry32 — tiny, fast, good-enough PRNG. Returns floats in [0, 1). */
export function createRandom(seed: number | string = 1): () => number {
  let a = typeof seed === 'string' ? hashString(seed) : Math.floor(seed * 2654435761) >>> 0 || 0x9e3779b9;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashString(s: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Stateless hash → [0,1) for (seed, index) pairs. */
export function hash01(seed: number, index: number, salt = 0): number {
  let h = (Math.imul(seed | 0, 374761393) + Math.imul(index | 0, 668265263) + Math.imul(salt | 0, 2246822519)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

export class SeededRandom {
  private next: () => number;
  constructor(public readonly seed: number | string = 1) {
    this.next = createRandom(seed);
  }
  float(min = 0, max = 1): number {
    return min + (max - min) * this.next();
  }
  int(min: number, max: number): number {
    return Math.floor(this.float(min, max + 1));
  }
  pick<T>(items: readonly T[]): T {
    return items[Math.floor(this.next() * items.length) % items.length];
  }
  bool(p = 0.5): boolean {
    return this.next() < p;
  }
  gaussian(mean = 0, std = 1): number {
    const u = Math.max(1e-12, this.next());
    const v = this.next();
    return mean + std * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }
  shuffle<T>(items: T[]): T[] {
    const a = items.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }
}

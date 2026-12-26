/** Functions that scripts, macros and plugins all have: random numbers, math, colors, paths. */
import { createRandom, curvePath, hsl, isPathValue, lerpColor, listEasingNames, measurePath, noise3, parseSvgPath, polygonPath, radToDeg, roundTo, starPath, type PathValue } from '@nexus/core';
import { coerce, describe, ScriptError } from './values';

export function pointsPath(points: unknown[], closed: boolean): PathValue {
  const vertices = points.map((pt, i) => {
    if (!Array.isArray(pt) || pt.length < 2) throw new ScriptError(`points[${i}] must be [x, y] (optionally [x, y, inX, inY, outX, outY])`);
    const [x, y, ix = 0, iy = 0, ox = 0, oy = 0] = pt.map(Number);
    return { p: [x, y] as [number, number], i: [ix, iy] as [number, number], o: [ox, oy] as [number, number] };
  });
  return { closed, vertices };
}

/**
 * Random numbers are the same on every run: stable keys and positions are what make
 * re-runs merge cleanly. `reseed` starts both random() and Math.random() again.
 */
export function createHelpers(seedKey: number | string): { helpers: Record<string, unknown>; reseed(key: string): void } {
  let rng = createRandom(seedKey);
  let mathRng = createRandom(`${seedKey}:math`);
  const random = (a?: number, c?: number) => {
    const r = rng();
    if (a === undefined) return r;
    if (c === undefined) return r * a;
    return a + r * (c - a);
  };
  const helpers = {
    stagger: (i: number, step: number, base = 0) => base + i * step,
    random,
    randomInt: (a: number, c: number) => Math.floor(random(a, c + 1)),
    pick: <T>(arr: T[]) => (Array.isArray(arr) && arr.length ? arr[Math.floor(rng() * arr.length)] : undefined),
    seed: (s: number | string) => {
      rng = createRandom(s);
    },
    noise: (x: number, y = 0, z = 0) => noise3(Number(x), Number(y), Number(z)),
    lerp: (a: number, c: number, t: number) => a + (c - a) * t,
    clamp: (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v)),
    map: (v: number, a1: number, a2: number, b1: number, b2: number) => b1 + ((v - a1) / (a2 - a1 || 1)) * (b2 - b1),
    range: (a: number, c?: number, step = 1) => {
      const [lo, hi] = c === undefined ? [0, a] : [a, c];
      const n = Math.max(0, Math.min(100_000, Math.ceil((hi - lo) / (step || 1))));
      return Array.from({ length: n }, (_, i) => lo + i * step);
    },
    hsl: (h: number, s: number, l: number, a = 1) => hsl(h, s, l, a),
    rgb: (r: number, g: number, bb: number, a = 1) => coerce('color', [r, g, bb, a], 'rgb()'),
    mixColor: (a: string, c: string, t: number) => lerpColor(String(a), String(c), Number(t)),
    path: (points: unknown[], closed = true) => pointsPath(points, closed),
    curve: (points: unknown[], closed = false) => curvePath(pointsPath(points, closed).vertices.map((v) => v.p), closed),
    pointOn: (on: unknown, fraction = 0) => {
      const shape = on as { outline?: () => PathValue } | null | undefined;
      const path = typeof shape?.outline === 'function' ? shape.outline() : on;
      if (!isPathValue(path)) throw new ScriptError(`pointOn(path, fraction): expected a path or a shape, got ${describe(path)}`);
      const m = measurePath(path);
      const { point, angle } = m.at(Number(fraction) * m.length);
      return { x: roundTo(point[0], 1000), y: roundTo(point[1], 1000), rotation: roundTo(radToDeg(angle), 1000) };
    },
    svgPath: (d: string) => parseSvgPath(String(d))[0] ?? null,
    polygon: (sides: number, radius: number) => polygonPath(sides, radius),
    starShape: (points: number, outer: number, inner: number) => starPath(points, outer, inner),
    easings: Object.freeze(listEasingNames()),
    Math: Object.create(Math, { random: { value: () => mathRng(), enumerable: false } }) as Math,
    deg: (rad: number) => (rad * 180) / Math.PI,
    rad: (deg: number) => (deg * Math.PI) / 180,
    PI: Math.PI,
    TAU: Math.PI * 2,
  };
  return {
    helpers,
    reseed(key) {
      rng = createRandom(key);
      mathRng = createRandom(`${key}:math`);
    },
  };
}

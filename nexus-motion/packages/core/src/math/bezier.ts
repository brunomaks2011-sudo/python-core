/**
 * Cubic bezier helpers: point evaluation, CSS-style timing-curve solving and
 * arc-length tables for constant-speed motion along spatial curves.
 */
import type { Vec2 } from './vec';

export function cubicPoint1D(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const mt = 1 - t;
  return mt * mt * mt * p0 + 3 * mt * mt * t * p1 + 3 * mt * t * t * p2 + t * t * t * p3;
}

export function cubicPoint(p0: Vec2, p1: Vec2, p2: Vec2, p3: Vec2, t: number): Vec2 {
  return [cubicPoint1D(p0[0], p1[0], p2[0], p3[0], t), cubicPoint1D(p0[1], p1[1], p2[1], p3[1], t)];
}

export function cubicPointN(p0: number[], p1: number[], p2: number[], p3: number[], t: number): number[] {
  const out = new Array<number>(p0.length);
  for (let i = 0; i < p0.length; i++) out[i] = cubicPoint1D(p0[i], p1[i], p2[i], p3[i], t);
  return out;
}

export function cubicDerivative(p0: Vec2, p1: Vec2, p2: Vec2, p3: Vec2, t: number): Vec2 {
  const mt = 1 - t;
  const a = 3 * mt * mt;
  const b = 6 * mt * t;
  const c = 3 * t * t;
  return [
    a * (p1[0] - p0[0]) + b * (p2[0] - p1[0]) + c * (p3[0] - p2[0]),
    a * (p1[1] - p0[1]) + b * (p2[1] - p1[1]) + c * (p3[1] - p2[1]),
  ];
}

/**
 * Solve a CSS-like timing function cubic-bezier(x1, y1, x2, y2) for a given x (progress in time),
 * returning y (progress in value). Uses Newton-Raphson with bisection fallback.
 */
export function solveCubicBezierEasing(x1: number, y1: number, x2: number, y2: number, x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  if (x1 === y1 && x2 === y2) return x; // linear
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;
  const sampleX = (t: number) => ((ax * t + bx) * t + cx) * t;
  const sampleY = (t: number) => ((ay * t + by) * t + cy) * t;
  const sampleDX = (t: number) => (3 * ax * t + 2 * bx) * t + cx;
  let t = x;
  for (let i = 0; i < 8; i++) {
    const err = sampleX(t) - x;
    if (Math.abs(err) < 1e-7) return sampleY(t);
    const d = sampleDX(t);
    if (Math.abs(d) < 1e-6) break;
    t -= err / d;
  }
  let lo = 0;
  let hi = 1;
  t = x;
  for (let i = 0; i < 40; i++) {
    const v = sampleX(t);
    if (Math.abs(v - x) < 1e-7) break;
    if (v < x) lo = t;
    else hi = t;
    t = (lo + hi) / 2;
  }
  return sampleY(t);
}

/** Where on a curve one is after which way. */
export interface ArcLengthTable {
  /** Length up to evenly spaced parameters from 0 to 1. */
  lengths: Float64Array;
  /** How fast the point moves there, per unit of the parameter. */
  speeds: Float64Array;
  total: number;
}

function speedAt(p0: number[], p1: number[], p2: number[], p3: number[], t: number): number {
  const mt = 1 - t;
  let sum = 0;
  for (let k = 0; k < p0.length; k++) {
    const d = 3 * mt * mt * (p1[k] - p0[k]) + 6 * mt * t * (p2[k] - p1[k]) + 3 * t * t * (p3[k] - p2[k]);
    sum += d * d;
  }
  return Math.sqrt(sum);
}

export function buildArcLengthTableN(p0: number[], p1: number[], p2: number[], p3: number[], samples = 32): ArcLengthTable {
  const lengths = new Float64Array(samples + 1);
  const speeds = new Float64Array(samples + 1);
  speeds[0] = speedAt(p0, p1, p2, p3, 0);
  for (let i = 1; i <= samples; i++) {
    speeds[i] = speedAt(p0, p1, p2, p3, i / samples);
    // Simpson's rule
    lengths[i] = lengths[i - 1] + (speeds[i - 1] + 4 * speedAt(p0, p1, p2, p3, (i - 0.5) / samples) + speeds[i]) / (6 * samples);
  }
  return { lengths, speeds, total: lengths[samples] };
}

/** Map a distance fraction (0..1) along the curve to the bezier parameter t. */
export function arcFractionToT(table: ArcLengthTable, fraction: number): number {
  const { lengths, speeds, total } = table;
  const n = lengths.length - 1;
  if (total <= 1e-9) return fraction;
  const target = Math.min(1, Math.max(0, fraction)) * total;
  let lo = 0;
  let hi = n;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (lengths[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  if (lo === 0) return 0;
  const seg = lengths[lo] - lengths[lo - 1];
  if (seg <= 1e-12) return lo / n;
  // between two samples the parameter follows a cubic, so that the speed has no steps
  const u = (target - lengths[lo - 1]) / seg;
  const slope = (speed: number) => Math.min(3, (seg * n) / Math.max(speed, 1e-12));
  const [a, b] = [slope(speeds[lo - 1]), slope(speeds[lo])];
  const f = u * (a + u * (3 - 2 * a - b + u * (a + b - 2)));
  return (lo - 1 + f) / n;
}

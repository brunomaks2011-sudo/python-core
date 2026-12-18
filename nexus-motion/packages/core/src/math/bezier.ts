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

export interface ArcLengthTable {
  /** cumulative lengths at uniformly spaced parameter values 0..1 */
  lengths: Float64Array;
  total: number;
}

export function buildArcLengthTableN(p0: number[], p1: number[], p2: number[], p3: number[], samples = 48): ArcLengthTable {
  const lengths = new Float64Array(samples + 1);
  let prev = p0;
  let total = 0;
  for (let i = 1; i <= samples; i++) {
    const pt = cubicPointN(p0, p1, p2, p3, i / samples);
    let d2 = 0;
    for (let k = 0; k < pt.length; k++) d2 += (pt[k] - prev[k]) ** 2;
    total += Math.sqrt(d2);
    lengths[i] = total;
    prev = pt;
  }
  return { lengths, total };
}

/** Map a distance fraction (0..1) along the curve to the bezier parameter t. */
export function arcFractionToT(table: ArcLengthTable, fraction: number): number {
  const { lengths, total } = table;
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
  const l0 = lengths[lo - 1];
  const l1 = lengths[lo];
  const seg = l1 - l0;
  const f = seg > 1e-12 ? (target - l0) / seg : 0;
  return (lo - 1 + f) / n;
}

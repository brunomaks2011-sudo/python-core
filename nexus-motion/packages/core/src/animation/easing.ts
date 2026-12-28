/**
 * Easing system: named curves (Penner set + aliases), CSS cubic-bezier, steps,
 * physically based springs and sampled custom functions.
 *
 * Every easing maps normalized segment time u ∈ [0,1] to progress (may overshoot).
 */
import { cubicDerivative, cubicPoint, solveCubicBezierEasing } from '../math/bezier';
import { clamp01, type Vec2 } from '../math/vec';
import type { Easing } from '../model/types';

export type EasingFn = (t: number) => number;

const PI = Math.PI;
const c1 = 1.70158;
const c2 = c1 * 1.525;
const c3 = c1 + 1;
const c4 = (2 * PI) / 3;
const c5 = (2 * PI) / 4.5;

function bounceOut(x: number): number {
  const n1 = 7.5625;
  const d1 = 2.75;
  if (x < 1 / d1) return n1 * x * x;
  if (x < 2 / d1) return n1 * (x -= 1.5 / d1) * x + 0.75;
  if (x < 2.5 / d1) return n1 * (x -= 2.25 / d1) * x + 0.9375;
  return n1 * (x -= 2.625 / d1) * x + 0.984375;
}

const BASE: Record<string, EasingFn> = {
  linear: (t) => t,
  easeInQuad: (t) => t * t,
  easeOutQuad: (t) => 1 - (1 - t) * (1 - t),
  easeInOutQuad: (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2),
  easeInCubic: (t) => t * t * t,
  easeOutCubic: (t) => 1 - Math.pow(1 - t, 3),
  easeInOutCubic: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  easeInQuart: (t) => t * t * t * t,
  easeOutQuart: (t) => 1 - Math.pow(1 - t, 4),
  easeInOutQuart: (t) => (t < 0.5 ? 8 * t * t * t * t : 1 - Math.pow(-2 * t + 2, 4) / 2),
  easeInQuint: (t) => t * t * t * t * t,
  easeOutQuint: (t) => 1 - Math.pow(1 - t, 5),
  easeInOutQuint: (t) => (t < 0.5 ? 16 * t * t * t * t * t : 1 - Math.pow(-2 * t + 2, 5) / 2),
  easeInSine: (t) => 1 - Math.cos((t * PI) / 2),
  easeOutSine: (t) => Math.sin((t * PI) / 2),
  easeInOutSine: (t) => -(Math.cos(PI * t) - 1) / 2,
  easeInExpo: (t) => (t === 0 ? 0 : Math.pow(2, 10 * t - 10)),
  easeOutExpo: (t) => (t === 1 ? 1 : 1 - Math.pow(2, -10 * t)),
  easeInOutExpo: (t) => (t === 0 ? 0 : t === 1 ? 1 : t < 0.5 ? Math.pow(2, 20 * t - 10) / 2 : (2 - Math.pow(2, -20 * t + 10)) / 2),
  easeInCirc: (t) => 1 - Math.sqrt(1 - Math.pow(t, 2)),
  easeOutCirc: (t) => Math.sqrt(1 - Math.pow(t - 1, 2)),
  easeInOutCirc: (t) => (t < 0.5 ? (1 - Math.sqrt(1 - Math.pow(2 * t, 2))) / 2 : (Math.sqrt(1 - Math.pow(-2 * t + 2, 2)) + 1) / 2),
  easeInBack: (t) => c3 * t * t * t - c1 * t * t,
  easeOutBack: (t) => 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2),
  easeInOutBack: (t) =>
    t < 0.5 ? (Math.pow(2 * t, 2) * ((c2 + 1) * 2 * t - c2)) / 2 : (Math.pow(2 * t - 2, 2) * ((c2 + 1) * (t * 2 - 2) + c2) + 2) / 2,
  easeInElastic: (t) => (t === 0 ? 0 : t === 1 ? 1 : -Math.pow(2, 10 * t - 10) * Math.sin((t * 10 - 10.75) * c4)),
  easeOutElastic: (t) => (t === 0 ? 0 : t === 1 ? 1 : Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * c4) + 1),
  easeInOutElastic: (t) =>
    t === 0
      ? 0
      : t === 1
        ? 1
        : t < 0.5
          ? -(Math.pow(2, 20 * t - 10) * Math.sin((20 * t - 11.125) * c5)) / 2
          : (Math.pow(2, -20 * t + 10) * Math.sin((20 * t - 11.125) * c5)) / 2 + 1,
  easeInBounce: (t) => 1 - bounceOut(1 - t),
  easeOutBounce: bounceOut,
  easeInOutBounce: (t) => (t < 0.5 ? (1 - bounceOut(1 - 2 * t)) / 2 : (1 + bounceOut(2 * t - 1)) / 2),
};

/** Aliases accepted from scripts, AI output and the UI. */
const ALIASES: Record<string, string> = {
  ease: 'cssEase',
  easeIn: 'easeInCubic',
  easeOut: 'easeOutCubic',
  easeInOut: 'easeInOutCubic',
  in: 'easeInCubic',
  out: 'easeOutCubic',
  inOut: 'easeInOutCubic',
  'ease-in': 'cssEaseIn',
  'ease-out': 'cssEaseOut',
  'ease-in-out': 'cssEaseInOut',
  easyEase: 'easyEase',
  easyEaseIn: 'easyEaseIn',
  easyEaseOut: 'easyEaseOut',
  smooth: 'easeInOutSine',
  smoothstep: 'smoothstep',
  sine: 'easeInOutSine',
  'power1.in': 'easeInQuad',
  'power1.out': 'easeOutQuad',
  'power1.inOut': 'easeInOutQuad',
  'power2.in': 'easeInCubic',
  'power2.out': 'easeOutCubic',
  'power2.inOut': 'easeInOutCubic',
  'power3.in': 'easeInQuart',
  'power3.out': 'easeOutQuart',
  'power3.inOut': 'easeInOutQuart',
  'power4.in': 'easeInQuint',
  'power4.out': 'easeOutQuint',
  'power4.inOut': 'easeInOutQuint',
  'back.in': 'easeInBack',
  'back.out': 'easeOutBack',
  'back.inOut': 'easeInOutBack',
  'elastic.in': 'easeInElastic',
  'elastic.out': 'easeOutElastic',
  'elastic.inOut': 'easeInOutElastic',
  'bounce.in': 'easeInBounce',
  'bounce.out': 'easeOutBounce',
  'bounce.inOut': 'easeInOutBounce',
  'expo.in': 'easeInExpo',
  'expo.out': 'easeOutExpo',
  'expo.inOut': 'easeInOutExpo',
  'circ.in': 'easeInCirc',
  'circ.out': 'easeOutCirc',
  'circ.inOut': 'easeInOutCirc',
  'sine.in': 'easeInSine',
  'sine.out': 'easeOutSine',
  'sine.inOut': 'easeInOutSine',
  bounce: 'easeOutBounce',
  elastic: 'easeOutElastic',
  back: 'easeOutBack',
  overshoot: 'easeOutBack',
};

/** Bezier-defined presets (exactly representable, editable in the graph editor). */
export const BEZIER_PRESETS: Record<string, [number, number, number, number]> = {
  cssEase: [0.25, 0.1, 0.25, 1],
  cssEaseIn: [0.42, 0, 1, 1],
  cssEaseOut: [0, 0, 0.58, 1],
  cssEaseInOut: [0.42, 0, 0.58, 1],
  easyEase: [0.333, 0, 0.667, 1],
  easyEaseIn: [0.333, 0.333, 0.667, 1],
  easyEaseOut: [0.333, 0, 0.667, 0.667],
  smoothstep: [0.45, 0, 0.55, 1],
  material: [0.4, 0, 0.2, 1],
  materialDecelerate: [0, 0, 0.2, 1],
  materialAccelerate: [0.4, 0, 1, 1],
  anticipate: [0.36, 0, 0.66, -0.56],
  snappy: [0.2, 0.9, 0.1, 1],
};

export const SPRING_PRESETS: Record<string, { stiffness: number; damping: number; mass: number }> = {
  spring: { stiffness: 170, damping: 14, mass: 1 },
  springGentle: { stiffness: 120, damping: 14, mass: 1 },
  springWobbly: { stiffness: 180, damping: 8, mass: 1 },
  springStiff: { stiffness: 260, damping: 22, mass: 1 },
  springSlow: { stiffness: 280, damping: 60, mass: 1 },
  springBouncy: { stiffness: 300, damping: 6, mass: 1 },
};

/**
 * Cubic-bezier forms of the named polynomial easings. The one-sided quadratic, cubic and
 * back curves are exact; the rest are close fits. They give named segments draggable handles in the graph
 * editor, where the first drag turns the segment into an ordinary bezier.
 */
const NAMED_AS_BEZIER: Record<string, [number, number, number, number]> = {
  easeInSine: [0.36, 0, 0.67, 0.485],
  easeOutSine: [0.33, 0.515, 0.64, 1],
  easeInOutSine: [0.364, 0, 0.636, 1],
  easeInQuad: [1 / 3, 0, 2 / 3, 1 / 3],
  easeOutQuad: [1 / 3, 2 / 3, 2 / 3, 1],
  easeInOutQuad: [0.445, 0.05, 0.55, 0.95],
  easeInCubic: [1 / 3, 0, 2 / 3, 0],
  easeOutCubic: [1 / 3, 1, 2 / 3, 1],
  easeInOutCubic: [0.65, 0, 0.35, 1],
  easeInQuart: [0.5, 0, 0.75, 0],
  easeOutQuart: [0.25, 1, 0.5, 1],
  easeInOutQuart: [0.76, 0, 0.24, 1],
  easeInQuint: [0.64, 0, 0.78, 0],
  easeOutQuint: [0.22, 1, 0.36, 1],
  easeInOutQuint: [0.83, 0, 0.17, 1],
  easeInExpo: [0.7, 0, 0.84, 0],
  easeOutExpo: [0.16, 1, 0.3, 1],
  easeInOutExpo: [0.87, 0, 0.13, 1],
  easeInCirc: [0.55, 0, 1, 0.45],
  easeOutCirc: [0, 0.55, 0.45, 1],
  easeInOutCirc: [0.85, 0, 0.15, 1],
  easeInBack: [1 / 3, 0, 2 / 3, -c1 / 3],
  easeOutBack: [1 / 3, 1 + c1 / 3, 2 / 3, 1],
  easeInOutBack: [0.68, -0.6, 0.32, 1.6],
};

/** Control points of an easing that has a bezier form; null for hold, springs, steps, etc. */
export function easingToBezier(easing: Easing | undefined): [number, number, number, number] | null {
  if (!easing || easing.type === 'linear') return [1 / 3, 1 / 3, 2 / 3, 2 / 3];
  if (easing.type === 'bezier') return [easing.x1, easing.y1, easing.x2, easing.y2];
  if (easing.type !== 'named') return null;
  const name = ALIASES[easing.name] ?? easing.name;
  if (name === 'linear') return [1 / 3, 1 / 3, 2 / 3, 2 / 3];
  return NAMED_AS_BEZIER[name] ?? BEZIER_PRESETS[name] ?? null;
}

/** Curves that plugins add, by name. */
const added = new Map<string, number[]>();

/**
 * Add an easing by name, as samples of its curve from start to end. parseEasing() turns the
 * name into the samples, so projects that use the curve do not depend on who added it.
 */
export function registerEasing(name: string, values: number[]): () => void {
  added.set(name, values);
  return () => {
    if (added.get(name) === values) added.delete(name);
  };
}

export const EASING_SAMPLES = 65;

/** The curve of an easing function. */
export function sampleEasing(fn: EasingFn, samples = EASING_SAMPLES): number[] {
  return Array.from({ length: samples }, (_, i) => {
    const t = i / (samples - 1);
    const v = Number(fn(t));
    return Number.isFinite(v) ? Math.round(v * 1e5) / 1e5 : t;
  });
}

export function listEasingNames(): string[] {
  return [
    'linear',
    'hold',
    ...Object.keys(BASE).filter((k) => k !== 'linear'),
    ...Object.keys(BEZIER_PRESETS),
    ...Object.keys(SPRING_PRESETS),
    ...added.keys(),
  ];
}

/** Short and foreign names that are understood too, such as easeInOut, ease-out and power2.out. */
export function listEasingAliases(): string[] {
  return Object.keys(ALIASES).filter((k) => ALIASES[k] !== k);
}

export function getNamedEasing(name: string): EasingFn | null {
  const resolved = ALIASES[name] ?? name;
  if (BASE[resolved]) return BASE[resolved];
  const bz = BEZIER_PRESETS[resolved];
  if (bz) return (t) => solveCubicBezierEasing(bz[0], bz[1], bz[2], bz[3], t);
  const sp = SPRING_PRESETS[resolved];
  if (sp) return springEasing(sp.stiffness, sp.damping, sp.mass, 0);
  return null;
}

/* ------------------------------------------------------------------ springs */

const springCache = new Map<string, EasingFn>();

/**
 * Damped harmonic oscillator from 0 → 1, normalized so the segment ends when the
 * spring has settled. Overshoot/bounce shape is physically accurate.
 */
export function springEasing(stiffness: number, damping: number, mass: number, velocity = 0): EasingFn {
  const key = `${stiffness}|${damping}|${mass}|${velocity}`;
  const hit = springCache.get(key);
  if (hit) return hit;
  const k = Math.max(1e-3, stiffness);
  const m = Math.max(1e-3, mass);
  const c = Math.max(0, damping);
  const w0 = Math.sqrt(k / m);
  const zeta = c / (2 * Math.sqrt(k * m));
  const v0 = velocity;
  let disp: (t: number) => number;
  if (zeta < 1) {
    const wd = w0 * Math.sqrt(1 - zeta * zeta);
    // d(t) = e^{-ζω t}(A cos(ωd t) + B sin(ωd t)), d(0) = -1, d'(0) = v0 = -ζωA + Bωd
    const A = -1;
    const B = (v0 + zeta * w0 * A) / wd;
    disp = (t) => Math.exp(-zeta * w0 * t) * (A * Math.cos(wd * t) + B * Math.sin(wd * t));
  } else if (zeta === 1) {
    // d(t) = (A + Bt) e^{-ωt}, d'(0) = B - ωA = v0
    const A = -1;
    const B = v0 + w0 * A;
    disp = (t) => (A + B * t) * Math.exp(-w0 * t);
  } else {
    const s = Math.sqrt(zeta * zeta - 1);
    const r1 = -w0 * (zeta - s);
    const r2 = -w0 * (zeta + s);
    const C2 = (v0 + r1) / (r2 - r1);
    const C1 = -1 - C2;
    disp = (t) => C1 * Math.exp(r1 * t) + C2 * Math.exp(r2 * t);
  }
  // Find settle time: last time |disp| > threshold, scanning in small steps.
  const threshold = 0.0005;
  let T = 0;
  const dt = 1 / 240;
  let quiet = 0;
  for (let t = 0; t < 30; t += dt) {
    if (Math.abs(disp(t)) > threshold) {
      T = t;
      quiet = 0;
    } else if (++quiet > 240) break;
  }
  T = Math.max(T, 0.05);
  const fn: EasingFn = (u) => (u <= 0 ? 0 : u >= 1 ? 1 : 1 + disp(u * T));
  springCache.set(key, fn);
  if (springCache.size > 256) springCache.clear();
  return fn;
}

/* ------------------------------------------------------------------ evaluation */

const sampledCache = new WeakMap<number[], EasingFn>();
const partCache = new WeakMap<Easing, EasingFn>();

export function easingFunction(e: Easing | undefined): EasingFn {
  if (!e) return BASE.linear;
  switch (e.type) {
    case 'linear':
      return BASE.linear;
    case 'hold':
      return () => 0;
    case 'bezier':
      return (t) => solveCubicBezierEasing(e.x1, e.y1, e.x2, e.y2, t);
    case 'named':
      return getNamedEasing(e.name) ?? BASE.linear;
    case 'spring':
      return springEasing(e.stiffness, e.damping, e.mass, e.velocity ?? 0);
    case 'steps': {
      const n = Math.max(1, Math.round(e.steps));
      return e.jump === 'start' ? (t) => Math.min(1, Math.ceil(t * n) / n) : (t) => (t >= 1 ? 1 : Math.floor(t * n) / n);
    }
    case 'sampled': {
      const vals = e.values;
      let fn = sampledCache.get(vals);
      if (!fn) {
        fn = (t: number) => {
          if (vals.length === 0) return t;
          if (t <= 0) return vals[0];
          if (t >= 1) return vals[vals.length - 1];
          const x = t * (vals.length - 1);
          const i = Math.floor(x);
          const f = x - i;
          return vals[i] + (vals[Math.min(vals.length - 1, i + 1)] - vals[i]) * f;
        };
        sampledCache.set(vals, fn);
      }
      return fn;
    }
    case 'part': {
      let fn = partCache.get(e);
      if (!fn) {
        const whole = easingFunction(e.of);
        const [a, b] = [whole(e.from), whole(e.to)];
        fn = Math.abs(b - a) < 1e-9 ? BASE.linear : (t) => (whole(e.from + (e.to - e.from) * t) - a) / (b - a);
        partCache.set(e, fn);
      }
      return fn;
    }
    default:
      return BASE.linear;
  }
}

export function evaluateEasing(e: Easing | undefined, t: number): number {
  return easingFunction(e)(t);
}

const tidy = (v: number) => Math.round(v * 1e6) / 1e6 + 0;

/** The part of a bezier easing between two moments. Mostly it is one again, with its handles within its time. */
function partOfBezier([x1, y1, x2, y2]: [number, number, number, number], from: number, to: number): Easing | null {
  const curve = [[0, 0], [x1, y1], [x2, y2], [1, 1]] as const;
  const [at, slope] = [cubicPoint, cubicDerivative].map((fn) => (t: number) => fn(...(curve as unknown as [Vec2, Vec2, Vec2, Vec2]), t));
  const when = (time: number) => {
    let [lo, hi] = [0, 1];
    for (let i = 0; i < 40; i++) {
      const mid = (lo + hi) / 2;
      if (at(mid)[0] < time) lo = mid;
      else hi = mid;
    }
    return (lo + hi) / 2;
  };
  const [a, b] = [from <= 0 ? 0 : when(from), to >= 1 ? 1 : when(to)];
  const [p, q, dp, dq] = [at(a), at(b), slope(a), slope(b)];
  const [w, h, k] = [q[0] - p[0], q[1] - p[1], (b - a) / 3];
  if (w < 1e-9 || Math.abs(h) < 1e-9) return null;
  const [x1b, x2b] = [tidy((dp[0] * k) / w), tidy(1 - (dq[0] * k) / w)];
  if (x1b > 1 || x2b < 0) return null;
  return { type: 'bezier', x1: x1b, y1: tidy((dp[1] * k) / h), x2: x2b, y2: tidy(1 - (dq[1] * k) / h) };
}

/** The cubic that is closest to a curve from 0 to 1. With its handles at a third and two thirds of the time a bezier is one. */
export function closestCubic(fn: EasingFn): Easing {
  let [aa, ab, bb, ay, by] = [0, 0, 0, 0, 0];
  for (let t = 1 / 64; t < 1; t += 1 / 64) {
    const [a, b, y] = [3 * (1 - t) ** 2 * t, 3 * (1 - t) * t * t, fn(t) - t ** 3];
    [aa, ab, bb, ay, by] = [aa + a * a, ab + a * b, bb + b * b, ay + a * y, by + b * y];
  }
  const det = aa * bb - ab * ab;
  return { type: 'bezier', x1: 1 / 3, y1: tidy((ay * bb - by * ab) / det), x2: 2 / 3, y2: tidy((by * aa - ay * ab) / det) };
}

/** The part of an easing between two moments (0..1), stretched to a whole one. A bezier whenever one runs the same way. */
export function partOfEasing(easing: Easing | undefined, from: number, to: number): Easing {
  if (!easing || easing.type === 'linear') return { type: 'linear' };
  if (easing.type === 'hold' || (from <= 0 && to >= 1)) return easing;
  const exact = easing.type === 'bezier' || (easing.type === 'named' && BEZIER_PRESETS[ALIASES[easing.name] ?? easing.name]);
  const split = exact && partOfBezier(easingToBezier(easing)!, from, to);
  if (split) return split;
  // a part of a part is one of the whole
  const [of, start, span] = easing.type === 'part' ? [easing.of, easing.from, easing.to - easing.from] : [easing, 0, 1];
  const moment = (t: number) => Math.round((start + span * clamp01(t)) * 1e9) / 1e9;
  const part: Easing = { type: 'part', of: JSON.parse(JSON.stringify(of)) as Easing, from: moment(from), to: moment(to) };
  const fn = easingFunction(part);
  const cubic = closestCubic(fn);
  const other = easingFunction(cubic);
  for (let t = 0.5 / 128; t < 1; t += 1 / 128) if (Math.abs(other(t) - fn(t)) > 5e-4) return part;
  return cubic;
}

/** The easing that shows the same movement running backwards. */
export function reverseEasing(easing: Easing | undefined): Easing | undefined {
  if (!easing || easing.type === 'linear') return easing;
  // what jumps at the end jumps at the beginning then
  if (easing.type === 'hold') return { type: 'steps', steps: 1, jump: 'start' };
  if (easing.type === 'steps') {
    if (easing.jump === 'start') return easing.steps === 1 ? { type: 'hold' } : { type: 'steps', steps: easing.steps };
    return { ...easing, jump: 'start' };
  }
  if (easing.type === 'part') return { ...easing, from: easing.to, to: easing.from };
  if (easing.type === 'named') {
    const name = ALIASES[easing.name] ?? easing.name;
    const other = name.replace(/^ease(InOut|In|Out)(?=[A-Z])/, (_, way: string) => `ease${way === 'In' ? 'Out' : way === 'Out' ? 'In' : way}`);
    if (BASE[name] && BASE[other]) return { type: 'named', name: other };
    const curve = BEZIER_PRESETS[name];
    if (curve) return reverseEasing({ type: 'bezier', x1: curve[0], y1: curve[1], x2: curve[2], y2: curve[3] });
  }
  if (easing.type === 'bezier') return { type: 'bezier', x1: tidy(1 - easing.x2), y1: tidy(1 - easing.y2), x2: tidy(1 - easing.x1), y2: tidy(1 - easing.y1) };
  return { type: 'part', of: JSON.parse(JSON.stringify(easing)) as Easing, from: 1, to: 0 };
}

/** How far an easing goes from where it is at a moment until another one, compared to the way it has made then. */
function reach(fn: EasingFn, from: number, to: number): number {
  const start = fn(from);
  let most = 0;
  for (let i = 1; i <= 256; i++) most = Math.max(most, Math.abs(fn(from + ((to - from) * i) / 256) - start));
  return most < 1e-9 ? 0 : most / Math.abs(fn(to) - start);
}

/**
 * The moment at which an easing is divided so that both parts have a way to go. That is the
 * one that is asked for, or one next to it when a swinging easing is back at an end just there.
 */
export function divisionOf(easing: Easing | undefined, at: number): number {
  const fn = easingFunction(easing);
  for (let d = 0; d < 2e-3; d += 1e-4) for (const u of d ? [at + d, at - d] : [at]) if (u > 0 && u < 1 && reach(fn, 0, u) < 1e3 && reach(fn, u, 1) < 1e3) return u;
  return at;
}

/** How far an easing may go beyond its ends where a value was changed. */
const FAR = 2;

/**
 * The part of a swinging easing that comes back to nearly where it began goes far beyond its
 * two ends, compared to the way between them. That is right as long as these are where they
 * were. After one of them has moved, an easing of the same kind that stays near takes its place.
 */
export function calmEasing(easing: Easing | undefined): Easing | undefined {
  if (easing?.type === 'bezier') {
    const near = (y: number) => Math.min(1 + FAR, Math.max(-FAR, y));
    return near(easing.y1) === easing.y1 && near(easing.y2) === easing.y2 ? easing : { ...easing, y1: near(easing.y1), y2: near(easing.y2) };
  }
  if (easing?.type !== 'part') return easing;
  return reach(easingFunction(easing), 0, 1) > 1 + FAR ? easing.of : easing;
}

/**
 * Normalize user/AI provided easing descriptions into an Easing object.
 * Accepts: Easing objects, named strings ("easeInOut", "power2.out", "back.out(1.7)"),
 * "cubic-bezier(a,b,c,d)", "bezier(a,b,c,d)", "steps(n)", "spring(k,c,m)", arrays [x1,y1,x2,y2]
 * and plain functions (sampled at 64 points).
 */
export function parseEasing(input: unknown): Easing {
  if (input == null || input === '') return { type: 'linear' };
  if (typeof input === 'function') {
    return { type: 'sampled', values: sampleEasing(input as EasingFn) };
  }
  if (Array.isArray(input) && input.length === 4) {
    const [x1, y1, x2, y2] = input.map(Number);
    return { type: 'bezier', x1, y1, x2, y2 };
  }
  if (typeof input === 'object') {
    const o = input as Easing;
    if ('type' in o) return o;
    return { type: 'linear' };
  }
  const s = String(input).trim();
  if (s === 'linear') return { type: 'linear' };
  if (s === 'hold' || s === 'step' || s === 'none') return { type: 'hold' };
  const part = s.match(/^part\s*\((.+),\s*([-+\d.e]+)\s*,\s*([-+\d.e]+)\s*\)$/i);
  if (part) return partOfEasing(parseEasing(part[1]), clamp01(Number(part[2]) || 0), clamp01(Number(part[3]) || 0));
  const fn = s.match(/^([a-zA-Z-]+)\s*\(([^)]*)\)$/);
  if (fn) {
    const name = fn[1].toLowerCase();
    const args = fn[2].split(',').map((x) => parseFloat(x.trim())).filter((x) => !Number.isNaN(x));
    if ((name === 'cubic-bezier' || name === 'bezier') && args.length === 4) return { type: 'bezier', x1: args[0], y1: args[1], x2: args[2], y2: args[3] };
    if (name === 'steps' && args.length >= 1) return /start/i.test(fn[2]) ? { type: 'steps', steps: args[0], jump: 'start' } : { type: 'steps', steps: args[0] };
    if (name === 'spring') return { type: 'spring', stiffness: args[0] ?? 170, damping: args[1] ?? 14, mass: args[2] ?? 1, velocity: args[3] ?? 0 };
    // GSAP-like "back.out(1.7)" → just the base curve
    const base = fn[1];
    if (getNamedEasing(base)) return { type: 'named', name: base };
  }
  if (BEZIER_PRESETS[ALIASES[s] ?? s]) {
    const [x1, y1, x2, y2] = BEZIER_PRESETS[ALIASES[s] ?? s];
    return { type: 'bezier', x1, y1, x2, y2 };
  }
  if (SPRING_PRESETS[s]) {
    const p = SPRING_PRESETS[s];
    return { type: 'spring', ...p, velocity: 0 };
  }
  if (getNamedEasing(s)) return { type: 'named', name: s };
  const curve = added.get(s);
  if (curve) return { type: 'sampled', values: [...curve] };
  return { type: 'linear' };
}

/** Human readable label for an easing (timeline tooltips, codegen). */
export function easingLabel(e: Easing | undefined): string {
  if (!e) return 'linear';
  switch (e.type) {
    case 'linear':
    case 'hold':
      return e.type;
    case 'named':
      return e.name;
    case 'bezier': {
      const r = (n: number) => Math.round(n * 1000) / 1000;
      for (const [name, b] of Object.entries(BEZIER_PRESETS)) {
        if (Math.abs(b[0] - e.x1) < 1e-3 && Math.abs(b[1] - e.y1) < 1e-3 && Math.abs(b[2] - e.x2) < 1e-3 && Math.abs(b[3] - e.y2) < 1e-3) return name;
      }
      return `bezier(${r(e.x1)}, ${r(e.y1)}, ${r(e.x2)}, ${r(e.y2)})`;
    }
    case 'spring':
      return `spring(${e.stiffness}, ${e.damping}, ${e.mass})`;
    case 'steps':
      return `steps(${e.steps})`;
    case 'sampled':
      return 'custom';
    case 'part':
      return e.from > e.to ? `${easingLabel(e.of)}, backwards` : `part of ${easingLabel(e.of)}`;
    default:
      return 'linear';
  }
}

/** Serialize an easing back to the compact string form used in generated code (null = not representable). */
export function easingToString(e: Easing | undefined): string | null {
  if (!e) return 'linear';
  const r = (n: number) => Math.round(n * 1e5) / 1e5;
  switch (e.type) {
    case 'sampled':
      return null;
    case 'part': {
      const of = easingToString(e.of);
      return of && `part(${of}, ${e.from}, ${e.to})`;
    }
    case 'bezier': {
      for (const [name, b] of Object.entries(BEZIER_PRESETS)) {
        if (Math.abs(b[0] - e.x1) < 1e-6 && Math.abs(b[1] - e.y1) < 1e-6 && Math.abs(b[2] - e.x2) < 1e-6 && Math.abs(b[3] - e.y2) < 1e-6) return name;
      }
      return `bezier(${r(e.x1)}, ${r(e.y1)}, ${r(e.x2)}, ${r(e.y2)})`;
    }
    case 'spring':
      return `spring(${r(e.stiffness)}, ${r(e.damping)}, ${r(e.mass)}${e.velocity ? `, ${r(e.velocity)}` : ''})`;
    case 'steps':
      return `steps(${e.steps}${e.jump === 'start' ? ', start' : ''})`;
    default:
      return easingLabel(e);
  }
}

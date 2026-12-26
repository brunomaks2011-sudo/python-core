/**
 * Movement along paths: position keyframes made from a path, and the direction in which
 * something moves.
 */
import { measurePath, spatialDirection, type PathMeasure } from '../math/path';
import { clamp01, dot2, len2, norm2, sub2, type Vec2 } from '../math/vec';
import { uid } from '../model/ids';
import type { Easing, Keyframe, PathValue } from '../model/types';
import { easingFunction, partOfEasing } from './easing';
import { findSegment } from './keyframes';

const DEG = 180 / Math.PI;
const tidy = (v: Vec2): Vec2 => [Math.round(v[0] * 1000) / 1000 + 0, Math.round(v[1] * 1000) / 1000 + 0];

/* ---------------------------------------------------------------- keyframes from a path */

/** How far a movement may be from the path, in pixels. */
const TOLERANCE = 0.2;
const SAMPLES = 480;
const SAME = 1e-6;

/** A moment of a movement (0..1) and how far along the path it is. */
type Moment = readonly [u: number, way: number];

/** The moments at which a movement passes vertices of the path. An open path goes straight on beyond its ends, so these do not count. */
function vertexPasses(m: PathMeasure, wayAt: (u: number) => number, samples: Moment[]): Moment[] {
  const passes: Moment[] = [];
  const stops = m.closed ? m.stops.slice(1) : m.stops.slice(1, -1);
  for (let k = 0; k < SAMPLES; k++) {
    const [[u0, w0], [u1, w1]] = [samples[k], samples[k + 1]];
    const up = w1 > w0;
    const [lo, hi] = up ? [w0, w1] : [w1, w0];
    const passed: number[] = [];
    const rounds = m.closed ? [Math.floor(lo / m.length), Math.floor(hi / m.length)] : [0, 0];
    for (let round = rounds[0] - 1; round <= rounds[1]; round++) {
      if (!m.closed && round) continue;
      for (const stop of stops) {
        const way = stop + round * m.length;
        if (up ? way > lo && way <= hi : way >= lo && way < hi) passed.push(way);
      }
    }
    for (const way of up ? passed : passed.reverse()) {
      let [a, b] = [u0, u1];
      for (let i = 0; i < 24; i++) {
        const mid = (a + b) / 2;
        if (wayAt(mid) < way === up) a = mid;
        else b = mid;
      }
      if (b > SAME && b < 1 - SAME) passes.push([b, way]);
    }
  }
  return passes;
}

/**
 * How well one keyframe segment can stand for the movement between two moments, and the
 * moment that is farthest beyond them. Beyond its ends a segment goes straight on.
 */
function fit(m: PathMeasure, a: Moment, b: Moment, samples: Moment[]): { error: number; far: Moment | null } {
  const [lo, hi] = [Math.min(a[1], b[1]), Math.max(a[1], b[1])];
  const between = (stop: number) => {
    const next = m.closed ? stop + Math.ceil((lo + SAME - stop) / m.length) * m.length : stop;
    return next > lo + SAME && next < hi - SAME;
  };
  if ((m.closed ? m.stops.slice(1) : m.stops).some(between)) return { error: Infinity, far: null };
  const curve = m.between(a[1], b[1]);
  let result: { error: number; far: Moment | null } = { error: 0, far: null };
  for (const below of [true, false]) {
    let far: Moment | null = null;
    let most = SAME;
    for (const s of samples) {
      const beyond = below ? lo - s[1] : s[1] - hi;
      if (s[0] > a[0] && s[0] < b[0] && beyond > most) [far, most] = [s, beyond];
    }
    if (!far) continue;
    let error = most;
    if (hi - lo > SAME) {
      const [tip, handle] = below === a[1] < b[1] ? [curve.p0, curve.p1] : [curve.p3, curve.p2];
      const d = norm2(sub2(tip, handle));
      const p = m.at(far[1]).point;
      error = Math.hypot(tip[0] + d[0] * most - p[0], tip[1] + d[1] * most - p[1]);
    }
    if (error > result.error) result = { error, far };
  }
  return result;
}

/** The handles of a curve between two keyframes, or null when it is a straight line. */
function handles(c: { p0: Vec2; p1: Vec2; p2: Vec2; p3: Vec2 }): { out: Vec2; in: Vec2 } | null {
  const [o, i, whole] = [sub2(c.p1, c.p0), sub2(c.p2, c.p3), sub2(c.p3, c.p0)];
  const length = len2(whole);
  const along = (v: Vec2, sign: number) => {
    const ahead = (sign * dot2(v, whole)) / (length || 1);
    return Math.abs(v[0] * whole[1] - v[1] * whole[0]) <= 1e-3 * length && ahead >= -1e-3 && ahead <= length + 1e-3;
  };
  if (len2(o) + len2(i) < 1e-3 || (length > SAME && along(o, 1) && along(i, -1))) return null;
  return { out: tidy(o), in: tidy(i) };
}

/**
 * Keyframes that move something along a path between two times. There is one at each vertex
 * that is passed, with the curve of the path and its part of the easing, so the result can
 * be edited like any other motion path. `from` and `to` are fractions of the path; on a
 * closed one they may go beyond 1 for more than one round.
 */
export function pathKeyframes(path: PathValue, easing: Easing | undefined, start: number, end: number, from = 0, to = 1): Keyframe[] {
  const m = measurePath(path);
  if (!m.closed) [from, to] = [clamp01(from), clamp01(to)];
  const ease = easingFunction(easing);
  const wayAt = (u: number) => (from + (to - from) * (easing?.type === 'hold' && u >= 1 ? 1 : ease(u))) * m.length;
  const frame = (u: number, way: number, e?: Easing): Keyframe => ({ id: uid('kf'), time: start + (end - start) * u, value: tidy(m.at(way).point), ...(e && { easing: e }) });
  if (!(m.length > 0) || from === to || end - start < 1e-6) return [frame(1, wayAt(1))];

  if (easing?.type === 'hold' || easing?.type === 'steps') {
    const count = easing.type === 'steps' ? Math.max(1, Math.round(easing.steps)) : 1;
    const jumps = Array.from({ length: count }, (_, k) => frame(k / count, wayAt((k + 0.5) / count), { type: 'hold' }));
    return [...jumps, frame(1, wayAt(1))];
  }

  const samples = Array.from({ length: SAMPLES + 1 }, (_, k): Moment => [k / SAMPLES, wayAt(k / SAMPLES)]);
  const ahead = [...vertexPasses(m, wayAt, samples), samples[SAMPLES]];
  const moments = [samples[0]];
  for (let k = 0; k < ahead.length; ) {
    const here = moments[moments.length - 1];
    // as far as one segment reaches: what passes a vertex by a hair and comes back needs no keyframes there
    let next = -1;
    let turn: Moment | null = null;
    for (let j = k; j < ahead.length; j++) {
      const { error, far } = fit(m, here, ahead[j], samples);
      if (error <= TOLERANCE) next = j;
      else if (j === k) turn = far;
      if (error === Infinity) break;
    }
    if (next < 0 && turn) moments.push(turn);
    else {
      k = Math.max(next, k);
      moments.push(ahead[k++]);
    }
  }

  return moments.map(([u, way], k) => {
    const [before, after] = [moments[k - 1], moments[k + 1]];
    const rests = after && Math.abs(after[1] - way) < SAME;
    const kf = frame(u, way, after && (rests ? { type: 'linear' } : partOfEasing(easing, u, after[0])));
    const [arrives, leaves] = [before && handles(m.between(before[1], way)), after && handles(m.between(way, after[1]))];
    if (arrives) kf.inTangent = arrives.in;
    if (leaves) kf.outTangent = leaves.out;
    return kf;
  });
}

/* ---------------------------------------------------------------- directions */

/** Less movement than this is none, in pixels. */
const STILL = 1e-6;

const unit = (v: number[]): Vec2 | null => {
  const l = Math.hypot(v[0], v[1]);
  return l > STILL ? [v[0] / l, v[1] / l] : null;
};
const minus = (a: number[], b: number[]): Vec2 => [a[0] - b[0], a[1] - b[1]];
const angle = (d: Vec2) => Math.atan2(d[1], d[0]) * DEG + 0;

/** Directions of the movement between two keyframes, or null when there is none. */
function leg(a: Keyframe, b: Keyframe): { start: Vec2; end: Vec2; at(u: number): Vec2 } | null {
  if (a.easing?.type === 'hold' || b.time - a.time <= 1e-9) return null;
  const [p, q] = [a.value as number[], b.value as number[]];
  const [out, inn] = [a.outTangent ?? [0, 0], b.inTangent ?? [0, 0]];
  const whole = unit(minus(q, p));
  const start = unit(out) ?? unit([q[0] + inn[0] - p[0], q[1] + inn[1] - p[1]]) ?? whole;
  const end = unit([-inn[0], -inn[1]]) ?? unit([q[0] - p[0] - out[0], q[1] - p[1] - out[1]]) ?? whole;
  if (!start || !end) return null;
  const curved = !!unit(out) || !!unit(inn);
  return { start, end, at: (u) => (curved ? (spatialDirection(p, out, inn, q, easingFunction(a.easing)(u)) as Vec2) : start) };
}

/**
 * The direction of a movement given by position keyframes, in degrees clockwise from the
 * right, or null when nothing moves. At rest it is that in which the layer came, or will go.
 * What goes back exactly the way it came is not turned around but moves backwards, like a
 * car in reverse gear.
 */
export function pathHeading(kfs: readonly Keyframe[], time: number): number | null {
  const now = findSegment(kfs, time);
  let gear = 1;
  let last: Vec2 | null = null;
  const heading = (d: Vec2) => angle([d[0] * gear, d[1] * gear]);
  for (let k = 0; k < kfs.length - 1 && (k <= now || !last); k++) {
    const l = leg(kfs[k], kfs[k + 1]);
    if (!l) continue;
    if (k > now) return angle(l.start);
    if (last && last[0] * l.start[0] + last[1] * l.start[1] < -0.9998) gear = -gear;
    if (k === now) return heading(l.at((time - kfs[k].time) / (kfs[k + 1].time - kfs[k].time)));
    last = l.end;
  }
  return last ? heading(last) : null;
}

/**
 * The same for a movement of which only the places are known: `step` is the time between
 * two of them, and `times` are those between which it may begin or stop, in order.
 */
export function measuredHeading(place: (time: number) => Vec2, time: number, step: number, times: readonly number[]): number | null {
  const here = place(time);
  const [came, goes] = [minus(here, place(time - step)), minus(place(time + step), here)];
  const [a, b] = [Math.hypot(...came), Math.hypot(...goes)];
  // a jump, like that of a loop back to its beginning, is no movement
  const now = a > 6 * b && b > STILL ? unit(goes) : b > 6 * a && a > STILL ? unit(came) : (unit([came[0] + goes[0], came[1] + goes[1]]) ?? unit(came));
  if (now) return angle(now);
  const differs = (t: number) => Math.hypot(...minus(place(t), here)) > STILL;
  const search = (list: number[], sign: 1 | -1): number | null => {
    let still = time;
    for (const t of list) {
      if (!differs(t)) {
        still = t;
        continue;
      }
      let away = t;
      while (Math.abs(away - still) > step) {
        const mid = (away + still) / 2;
        if (differs(mid)) away = mid;
        else still = mid;
      }
      const d = unit(minus(place(away), here));
      return d && angle([d[0] * sign, d[1] * sign]);
    }
    return null;
  };
  return search(times.filter((t) => t < time).reverse(), -1) ?? search(times.filter((t) => t > time), 1);
}

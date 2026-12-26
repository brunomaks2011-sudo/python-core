/** Keyframes for a movement of which only the values at many moments are known. */
import { uid } from '../model/ids';
import type { Easing, Keyframe } from '../model/types';

export interface FitOptions {
  /** How far the keyframes may be from the values. */
  tolerance: number;
  /** Places in the list at which the speed changes at once, like where a ball meets the floor. */
  breaks?: readonly number[];
}

const tidy = (v: number, digits: number) => Math.round(v * 10 ** digits) / 10 ** digits + 0;

/** Where the values turn back by more than the tolerance. An easing from one value to another cannot go beyond them. */
function turns(values: readonly number[], tolerance: number): number[] {
  const out: number[] = [];
  let [low, high, way] = [0, 0, 0];
  for (let k = 1; k < values.length; k++) {
    if (values[k] >= values[high]) high = k;
    if (values[k] <= values[low]) low = k;
    if (way >= 0 && values[high] - values[k] > tolerance) {
      if (high) out.push(high);
      [way, low, high] = [-1, k, k];
    } else if (way <= 0 && values[k] - values[low] > tolerance) {
      if (low) out.push(low);
      [way, low, high] = [1, k, k];
    }
  }
  return out;
}

/**
 * As few keyframes as possible that go through a movement. Each segment is a cubic curve of
 * the time, so what falls or slows down evenly needs no more than one.
 */
export function fitKeyframes(times: readonly number[], values: readonly number[], { tolerance, breaks = [] }: FitOptions): Keyframe<number>[] {
  const last = Math.min(times.length, values.length) - 1;
  if (last < 0) return [];

  /** The easing of a segment from one of the values to another, or null when there is none that is close enough. */
  const easing = (from: number, to: number): Easing | null => {
    const [t0, v0] = [times[from], values[from]];
    const [w, h] = [times[to] - t0, values[to] - v0];
    if (to - from < 2) return { type: 'linear' };
    let k = from + 1;
    while (k < to && Math.abs(v0 + (h * (times[k] - t0)) / w - values[k]) <= tolerance) k++;
    if (k === to) return { type: 'linear' };
    if (Math.abs(h) <= tolerance) return null;
    const [least, most] = [Math.min(v0, values[to]) - tolerance, Math.max(v0, values[to]) + tolerance];
    let [aa, ab, bb, ay, by] = [0, 0, 0, 0, 0];
    for (k = from + 1; k < to; k++) {
      if (values[k] < least || values[k] > most) return null;
      const u = (times[k] - t0) / w;
      const [a, b, y] = [3 * (1 - u) ** 2 * u, 3 * (1 - u) * u * u, (values[k] - v0) / h - u ** 3];
      aa += a * a;
      ab += a * b;
      bb += b * b;
      ay += a * y;
      by += b * y;
    }
    const det = aa * bb - ab * ab;
    // two values between the ends fit any curve; what a curve through them does in between nobody knows
    if (to - from < 4 || !(det > 1e-12)) return null;
    const [y1, y2] = [tidy((ay * bb - by * ab) / det, 6), tidy((by * aa - ay * ab) / det, 6)];
    for (k = from + 1; k < to; k++) {
      const u = (times[k] - t0) / w;
      if (Math.abs(v0 + h * (3 * (1 - u) ** 2 * u * y1 + 3 * (1 - u) * u * u * y2 + u ** 3) - values[k]) > tolerance) return null;
    }
    return { type: 'bezier', x1: 1 / 3, y1, x2: 2 / 3, y2 };
  };

  const stops = [...new Set([...breaks, ...turns(values, tolerance), last])].filter((k) => k > 0 && k <= last).sort((a, b) => a - b);
  const frames: Keyframe<number>[] = [];
  const add = (k: number, ease?: Easing) => frames.push({ id: uid('kf'), time: tidy(times[k], 5), value: tidy(values[k], 3), ...(ease && { easing: ease }) });
  let at = 0;
  for (let s = 0; at < last; ) {
    while (stops[s] <= at) s++;
    let to = stops[s];
    let ease = easing(at, to);
    if (ease) {
      // on through what this value does not notice, like the floor in a movement to the side
      for (let further; s + 1 < stops.length && (further = easing(at, stops[s + 1])); s++) [to, ease] = [stops[s + 1], further];
    } else {
      let [good, bad] = [at + 1, to];
      ease = easing(at, good)!;
      while (bad - good > 1) {
        const mid = (good + bad) >> 1;
        const found = easing(at, mid);
        if (found) [good, ease] = [mid, found];
        else bad = mid;
      }
      to = good;
    }
    add(at, ease);
    at = to;
  }
  add(last);
  return frames;
}

/** Without the keyframes at the beginning and the end between which nothing changes. */
export function trimKeyframes(frames: Keyframe<number>[], tolerance = 0): Keyframe<number>[] {
  let [from, to] = [0, frames.length - 1];
  while (from < to && Math.abs(frames[from + 1].value - frames[from].value) <= tolerance) from++;
  while (to > from && Math.abs(frames[to - 1].value - frames[to].value) <= tolerance) to--;
  return frames.slice(from, to + 1).map((k, i, all) => (i === all.length - 1 && k.easing ? { id: k.id, time: k.time, value: k.value } : k));
}

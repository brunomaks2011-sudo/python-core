/**
 * Keyframe evaluation: segment lookup (binary search), easing, spatial bezier
 * motion paths and looping helpers shared by the renderer and expression engine.
 */
import { spatialSegmentPoint } from '../math/path';
import type { AnimProp, Keyframe, PropValue, ValueType } from '../model/types';
import { easingFunction } from './easing';
import { interpolateValue, isContinuous } from './interpolate';

export function isAnimated(prop: AnimProp | undefined | null): boolean {
  return !!prop && !!prop.keyframes && prop.keyframes.length > 0;
}

export function hasExpression(prop: AnimProp | undefined | null): boolean {
  return !!prop && !!prop.expression && prop.expressionEnabled !== false && prop.expression.trim().length > 0;
}

/** Index of the last keyframe with time <= t (or -1). Keyframes must be sorted. */
export function findSegment(kfs: readonly Keyframe[], t: number): number {
  let lo = 0;
  let hi = kfs.length - 1;
  if (hi < 0 || t < kfs[0].time) return -1;
  if (t >= kfs[hi].time) return hi;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (kfs[mid].time <= t) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

const hasTangents = (k: Keyframe) =>
  (!!k.outTangent && k.outTangent.some((v) => Math.abs(v) > 1e-9)) || false;
const hasInTangents = (k: Keyframe) => (!!k.inTangent && k.inTangent.some((v) => Math.abs(v) > 1e-9)) || false;

/** Evaluate a keyframe list at layer time `t`. */
export function evaluateKeyframes(kfs: readonly Keyframe[], t: number, type: ValueType): PropValue {
  const i = findSegment(kfs, t);
  if (i < 0) return kfs[0].value;
  if (i >= kfs.length - 1) return kfs[kfs.length - 1].value;
  const a = kfs[i];
  const b = kfs[i + 1];
  const span = b.time - a.time;
  if (span <= 1e-9) return b.value;
  // a text, a switch or a choice changes at its keyframe, whatever the easing does
  if (a.easing?.type === 'hold' || !isContinuous(type)) return a.value;
  const u = (t - a.time) / span;
  const eased = easingFunction(a.easing)(u);
  if ((type === 'vec2' || type === 'vec3') && (hasTangents(a) || hasInTangents(b))) {
    return spatialSegmentPoint(a.value as number[], a.outTangent ?? [], b.inTangent ?? [], b.value as number[], eased) as PropValue;
  }
  return interpolateValue(type, a.value, b.value, eased);
}

/** Evaluate an animatable property (keyframes or static), ignoring expressions. */
export function evaluateProp<T extends PropValue>(prop: AnimProp<T> | undefined, t: number, type: ValueType, fallback?: T): T {
  if (!prop) return fallback as T;
  if (prop.keyframes && prop.keyframes.length > 0) return evaluateKeyframes(prop.keyframes, t, type) as T;
  return prop.value;
}

/** Numeric velocity (units/second) via central difference; works for numbers and vectors. */
export function propVelocity(prop: AnimProp, t: number, type: ValueType, dt = 1 / 240): number[] {
  const a = evaluateProp(prop, t - dt, type);
  const b = evaluateProp(prop, t + dt, type);
  if (typeof a === 'number' && typeof b === 'number') return [(b - a) / (2 * dt)];
  if (Array.isArray(a) && Array.isArray(b)) return (a as number[]).map((x, k) => (((b as number[])[k] ?? x) - x) / (2 * dt));
  return [0];
}

export type LoopType = 'cycle' | 'pingpong' | 'offset' | 'continue';

/**
 * After Effects style loopOut(): maps time beyond the last keyframe back into the
 * keyframed range. `numKeyframes` = 0 loops the whole range.
 */
export function loopTime(kfs: readonly Keyframe[], t: number, type: LoopType = 'cycle', numKeyframes = 0, direction: 'out' | 'in' = 'out'): { time: number; cycles: number } {
  if (kfs.length < 2) return { time: t, cycles: 0 };
  const lastIdx = kfs.length - 1;
  if (direction === 'out') {
    const end = kfs[lastIdx].time;
    if (t <= end) return { time: t, cycles: 0 };
    const startIdx = numKeyframes > 0 ? Math.max(0, lastIdx - numKeyframes) : 0;
    const start = kfs[startIdx].time;
    const dur = end - start;
    if (dur <= 0) return { time: end, cycles: 0 };
    const elapsed = t - end;
    const cycles = Math.floor(elapsed / dur) + 1;
    const phase = elapsed % dur;
    if (type === 'pingpong') return { time: cycles % 2 === 1 ? end - phase : start + phase, cycles };
    return { time: start + phase, cycles };
  }
  const start = kfs[0].time;
  if (t >= start) return { time: t, cycles: 0 };
  const endIdx = numKeyframes > 0 ? Math.min(lastIdx, numKeyframes) : lastIdx;
  const end = kfs[endIdx].time;
  const dur = end - start;
  if (dur <= 0) return { time: start, cycles: 0 };
  const elapsed = start - t;
  const cycles = Math.floor(elapsed / dur) + 1;
  const phase = elapsed % dur;
  if (type === 'pingpong') return { time: cycles % 2 === 1 ? start + phase : end - phase, cycles };
  return { time: end - phase, cycles };
}

/** Evaluate with After Effects loop semantics (cycle, pingpong, offset, continue). */
export function evaluateLooped(prop: AnimProp, t: number, valueType: ValueType, type: LoopType = 'cycle', numKeyframes = 0, direction: 'out' | 'in' = 'out'): PropValue {
  const kfs = prop.keyframes ?? [];
  if (kfs.length < 2) return evaluateProp(prop, t, valueType);
  const lastIdx = kfs.length - 1;
  const beyond = direction === 'out' ? t > kfs[lastIdx].time : t < kfs[0].time;
  if (!beyond) return evaluateProp(prop, t, valueType);
  if (type === 'continue') {
    const edge = direction === 'out' ? kfs[lastIdx].time : kfs[0].time;
    const v = evaluateProp(prop, edge, valueType);
    const vel = propVelocity(prop, direction === 'out' ? edge - 1e-3 : edge + 1e-3, valueType, 1e-3);
    const dt = t - edge;
    if (typeof v === 'number') return v + vel[0] * dt;
    if (Array.isArray(v)) return (v as number[]).map((x, k) => x + (vel[k] ?? 0) * dt) as PropValue;
    return v;
  }
  const { time, cycles } = loopTime(kfs, t, type, numKeyframes, direction);
  const v = evaluateProp(prop, time, valueType);
  if (type === 'offset') {
    const startIdx = direction === 'out' ? (numKeyframes > 0 ? Math.max(0, lastIdx - numKeyframes) : 0) : 0;
    const endIdx = direction === 'out' ? lastIdx : numKeyframes > 0 ? Math.min(lastIdx, numKeyframes) : lastIdx;
    const a = kfs[startIdx].value;
    const b = kfs[endIdx].value;
    const sign = direction === 'out' ? 1 : -1;
    if (typeof v === 'number') return v + sign * cycles * ((b as number) - (a as number));
    if (Array.isArray(v)) return (v as number[]).map((x, k) => x + sign * cycles * (((b as number[])[k] ?? 0) - ((a as number[])[k] ?? 0))) as PropValue;
  }
  return v;
}

/** Keyframe times (layer time) for navigation. */
export function keyframeTimes(prop: AnimProp | undefined): number[] {
  return prop?.keyframes?.map((k) => k.time) ?? [];
}

export function sortKeyframes<T extends PropValue>(kfs: Keyframe<T>[]): Keyframe<T>[] {
  return kfs.slice().sort((a, b) => a.time - b.time);
}

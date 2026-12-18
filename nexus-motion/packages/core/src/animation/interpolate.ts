/**
 * Value interpolation per value type. Discrete types (booleans, strings, enums...)
 * hold until the next keyframe; colors interpolate in straight RGBA; paths morph.
 */
import { lerpColor, parseColor } from '../math/color';
import { isPathValue, lerpPath, type PathValue } from '../math/path';
import type { PropValue, ValueType } from '../model/types';

export const CONTINUOUS_TYPES: ReadonlySet<ValueType> = new Set(['number', 'angle', 'percent', 'vec2', 'vec3', 'color', 'path']);

export function isContinuous(type: ValueType): boolean {
  return CONTINUOUS_TYPES.has(type);
}

export function interpolateValue(type: ValueType, a: PropValue, b: PropValue, t: number): PropValue {
  switch (type) {
    case 'number':
    case 'angle':
    case 'percent':
      return (a as number) + ((b as number) - (a as number)) * t;
    case 'vec2':
    case 'vec3': {
      const av = a as number[];
      const bv = b as number[];
      const n = Math.max(av.length, bv.length);
      const out = new Array<number>(n);
      for (let k = 0; k < n; k++) {
        const x = av[k] ?? 0;
        const y = bv[k] ?? x;
        out[k] = x + (y - x) * t;
      }
      return out as PropValue;
    }
    case 'color':
      return lerpColor(a as string, b as string, t);
    case 'path':
      return isPathValue(a) && isPathValue(b) ? lerpPath(a as PathValue, b as PathValue, t) : t < 1 ? a : b;
    default:
      return t < 1 ? a : b;
  }
}

/** Guess the value type of a raw value (used by scripts that pass untyped values). */
export function inferValueType(v: unknown): ValueType {
  if (typeof v === 'number') return 'number';
  if (typeof v === 'boolean') return 'boolean';
  if (typeof v === 'string') return /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(v) ? 'color' : 'string';
  if (Array.isArray(v)) return v.length === 3 ? 'vec3' : 'vec2';
  if (isPathValue(v)) return 'path';
  return 'string';
}

/** Convert value to a flat numeric array (graph editor, expression baking). Non-numeric → []. */
export function valueToNumbers(type: ValueType, v: PropValue): number[] {
  switch (type) {
    case 'number':
    case 'angle':
    case 'percent':
      return [Number(v)];
    case 'vec2':
    case 'vec3':
      return (v as number[]).slice();
    case 'color':
      return parseColor(v as string);
    case 'boolean':
      return [v ? 1 : 0];
    default:
      return [];
  }
}

export function dimensionsOf(type: ValueType): number {
  switch (type) {
    case 'number':
    case 'angle':
    case 'percent':
    case 'boolean':
      return 1;
    case 'vec2':
      return 2;
    case 'vec3':
      return 3;
    case 'color':
      return 4;
    default:
      return 0;
  }
}

/** Deep-ish equality for property values. */
export function valuesEqual(a: PropValue, b: PropValue): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, k) => Math.abs((x as number) - (b[k] as number)) < 1e-9);
  if (typeof a === 'object' && typeof b === 'object') return JSON.stringify(a) === JSON.stringify(b);
  return false;
}

export function cloneValue<T extends PropValue>(v: T): T {
  if (Array.isArray(v)) return v.slice() as T;
  if (v && typeof v === 'object') return JSON.parse(JSON.stringify(v)) as T;
  return v;
}

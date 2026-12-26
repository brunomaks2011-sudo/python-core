/** Value coercion shared by the scene API, macros and expressions. */
import { formatColor, isColorString, isPathValue, normalizeColor, type PropValue, type ValueType } from '@nexus/core';

export class ScriptError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ScriptError';
  }
}

/** What create() and set() take for any layer besides its properties. */
export const LAYER_OPTIONS: ReadonlySet<string> = new Set(['key', 'name', 'parent', 'group', 'start', 'inPoint', 'end', 'outPoint', 'duration', 'startTime', 'offset', 'stretch', 'speed', 'blendMode', 'blend', 'motionBlur', 'orient', 'visible', 'muted', 'label', 'asset', 'composition', 'comp', 'matte', 'notes', 'shy', 'collapsed']);

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Convert a script value to the stored representation of a property type. */
export function coerce(type: ValueType, v: unknown, what: string): PropValue {
  switch (type) {
    case 'number':
    case 'angle':
    case 'percent':
      if (isNum(v)) return v;
      if (typeof v === 'boolean') return v ? 1 : 0;
      if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
      throw new ScriptError(`${what}: expected a number, got ${describe(v)}`);
    case 'vec2':
      if (isNum(v)) return [v, v];
      if (Array.isArray(v) && v.length >= 2 && isNum(v[0]) && isNum(v[1])) return [v[0], v[1]];
      if (v && typeof v === 'object' && isNum((v as { x?: number }).x) && isNum((v as { y?: number }).y)) return [(v as { x: number }).x, (v as { y: number }).y];
      throw new ScriptError(`${what}: expected [x, y], got ${describe(v)}`);
    case 'vec3':
      if (isNum(v)) return [v, v, v];
      if (Array.isArray(v) && v.length >= 3 && v.slice(0, 3).every(isNum)) return [v[0], v[1], v[2]];
      if (Array.isArray(v) && v.length === 2 && v.every(isNum)) return [v[0], v[1], 0];
      throw new ScriptError(`${what}: expected [x, y, z], got ${describe(v)}`);
    case 'color':
      if (typeof v === 'string' && isColorString(v)) return normalizeColor(v);
      if (Array.isArray(v) && v.length >= 3 && v.every(isNum)) {
        // 0..1 floats, or 0..255 when any channel is above 1
        const scale = v.slice(0, 3).some((n) => n > 1) ? 1 / 255 : 1;
        const k = (n: number) => Math.max(0, Math.min(1, n));
        const a = v.length > 3 ? (v[3] > 1 ? v[3] / 255 : v[3]) : 1;
        return formatColor([k(v[0] * scale), k(v[1] * scale), k(v[2] * scale), k(a)]);
      }
      throw new ScriptError(`${what}: expected a color like "#00E5FF", got ${describe(v)}`);
    case 'boolean':
      return !!v;
    case 'path':
      if (isPathValue(v)) return v;
      throw new ScriptError(`${what}: expected a path value (use path([...]) or svgPath("M..."))`);
    default:
      if (typeof v === 'string') return v;
      if (isNum(v) || typeof v === 'boolean') return String(v);
      if (v === null || v === undefined) return '';
      throw new ScriptError(`${what}: expected text, got ${describe(v)}`);
  }
}

const simple = (s: string) => s.toLowerCase().replace(/[\s_-]+/g, '');

/** How many letters have to be changed, added, left out or swapped to get from one word to the other. */
function distance(a: string, b: string): number {
  let before: number[] = [];
  let above = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(above[j] + 1, row[j - 1] + 1, above[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], before[j - 2] + 1);
    }
    [before, above] = [above, row];
  }
  return above[b.length];
}

/** The names that are most like this one: with few letters different, or else with the same beginning. */
function similar(name: string, known: Iterable<string>): string[] {
  const word = simple(name.slice(0, 40));
  const far = (k: string): number => {
    const other = simple(k);
    const d = distance(word, other);
    if (d <= Math.max(1, Math.floor(word.length / 3)) && word.length > 1) return d;
    return other.startsWith(word) || (other.length > 3 && word.startsWith(other)) ? 100 : Infinity;
  };
  const all = [...new Set(known)].map((k) => ({ k, d: far(k) }));
  const least = Math.min(...all.map((x) => x.d));
  return least === Infinity ? [] : all.filter((x) => x.d === least).slice(0, 3).map((x) => x.k);
}

/**
 * What a message says after "there is no such name": the names that were probably meant, or
 * all there are, introduced by `what`. Names in `also` are only used for the first.
 */
export function instead(name: string, all: readonly string[], what: string, also: readonly string[] = []): string {
  const near = similar(name, [...all, ...also]).map((k) => JSON.stringify(k));
  if (near.length) return `Did you mean ${near.join(', ').replace(/, ([^,]*)$/, ' or $1')}?`;
  return `${what} ${all.slice(0, 60).join(', ') || '(none)'}`;
}

/** One of the values a property offers, by value or label. Case and hyphens do not matter. */
export function chooseOption(options: ReadonlyArray<{ value: string; label: string }>, v: unknown, what: string): string {
  const s = String(v);
  const found = options.find((o) => o.value === s) ?? options.find((o) => simple(o.value) === simple(s) || simple(o.label) === simple(s));
  if (!found) throw new ScriptError(`${what}: ${describe(v)} is not an option. ${instead(s, options.map((o) => o.value), 'Use')}`);
  return found.value;
}

export function describe(v: unknown): string {
  if (v === null) return 'null';
  if (Array.isArray(v)) return `array(${v.length})`;
  if (typeof v === 'object') return 'object';
  if (typeof v === 'string') return JSON.stringify(v.length > 40 ? v.slice(0, 40) + '…' : v);
  return String(v);
}

/** Deep-copy plain data coming out of user code (drops functions, cycles, prototypes). */
export function plain<T>(v: T, depth = 0): T {
  if (depth > 64) throw new ScriptError('Value is nested too deeply');
  if (v === null || typeof v !== 'object') return (typeof v === 'function' ? undefined : v) as T;
  if (Array.isArray(v)) return v.map((x) => plain(x, depth + 1)) as T;
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) if (typeof x !== 'function') out[k] = plain(x, depth + 1);
  return out as T;
}

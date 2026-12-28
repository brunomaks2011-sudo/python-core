/**
 * Controls: values that code offers for editing outside the code. Scene scripts declare them
 * with controls(), plugins as the `params` of their commands and generators:
 *
 *   { count: 12, color: "#00E5FF", speed: { value: 1, min: 0, max: 4, label: "Speed" } }
 */
import { isColorString, type PropertyDescriptor, type PropValue, type ScriptControl, type ValueType } from '@nexus/core';
import { chooseOption, coerce, describe, ScriptError } from './sandbox/values';

/** Longer lists would not fit any panel. */
const MAX_CONTROLS = 100;

const TYPES: Record<string, ValueType> = {
  number: 'number',
  angle: 'angle',
  percent: 'number',
  boolean: 'boolean',
  color: 'color',
  string: 'string',
  text: 'text',
  vec2: 'vec2',
  point: 'vec2',
  vec3: 'vec3',
  choice: 'enum',
  enum: 'enum',
  font: 'font',
  asset: 'asset',
};
const EMPTY: Partial<Record<ValueType, PropValue>> = { number: 0, angle: 0, boolean: false, color: '#FFFFFF', vec2: [0, 0], vec3: [0, 0, 0], font: 'Inter' };
const SOURCE_KINDS = ['image', 'video', 'audio', 'font', 'model', 'other', 'composition'] as const;

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown, max = 400) => (v === undefined || v === null ? undefined : String(v).slice(0, max));
/** "maxRadius" → "Max radius" */
export const humanize = (key: string) => key.replace(/([a-z\d])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim().toLowerCase().replace(/^./, (c) => c.toUpperCase());

function typeOf(v: unknown): ValueType | null {
  if (typeof v === 'number') return 'number';
  if (typeof v === 'boolean') return 'boolean';
  if (typeof v === 'string') return /^(#|(rgb|hsl)a?\()/i.test(v) && isColorString(v) ? 'color' : v.includes('\n') ? 'text' : 'string';
  if (Array.isArray(v) && v.every((x) => typeof x === 'number')) return v.length === 2 ? 'vec2' : v.length === 3 ? 'vec3' : null;
  return null;
}

function optionList(v: unknown, what: string): Array<{ value: string; label: string }> {
  const entries = Array.isArray(v) ? v.map((o) => (Array.isArray(o) ? o : isObject(o) ? [o.value, o.label ?? o.value] : [o, o])) : isObject(v) ? Object.entries(v) : [];
  const options = entries.slice(0, 200).map(([value, label]) => ({ value: String(value), label: String(label) }));
  if (!options.length) throw new ScriptError(`${what}: options must be a list such as ["soft", "hard"]`);
  return options;
}

function describeControl(key: string, spec: unknown, what: string): PropertyDescriptor {
  const o = isObject(spec) ? spec : { default: spec };
  const given = o.default ?? o.value;
  const percent = o.type === 'percent' || o.display === 'percent';
  const type = o.type !== undefined ? TYPES[String(o.type)] : o.options !== undefined ? 'enum' : typeOf(given);
  if (!type) {
    if (o.type !== undefined) throw new ScriptError(`${what}: unknown type ${describe(o.type)}. Use ${Object.keys(TYPES).join(', ')}`);
    throw new ScriptError(`${what}: give a value, for example ${key}: 10 or ${key}: { value: 10, min: 0, max: 50 }`);
  }
  const d: PropertyDescriptor = { key, label: text(o.label, 80) || humanize(key), type, default: EMPTY[type] ?? '' };
  const num = (k: 'min' | 'max' | 'step') => (o[k] === undefined ? undefined : (coerce('number', o[k], `${what}.${k}`) as number));
  if (type === 'number' || type === 'angle' || type === 'vec2' || type === 'vec3') {
    d.min = num('min') ?? (percent ? 0 : undefined);
    d.max = num('max') ?? (percent ? 1 : undefined);
    d.step = num('step') ?? (percent ? 0.01 : undefined);
    if (percent) d.display = 'percent';
    d.unit = text(o.unit, 12) ?? (type === 'angle' ? '°' : undefined);
    if (d.min !== undefined && d.max !== undefined && d.min > d.max) throw new ScriptError(`${what}: min is larger than max`);
  }
  if (type === 'enum') {
    d.options = optionList(o.options, what);
    d.default = d.options[0].value;
  }
  if (type === 'asset') {
    const kinds = (Array.isArray(o.kinds) ? o.kinds : o.kinds !== undefined ? [o.kinds] : []).map(String);
    const known = SOURCE_KINDS.filter((k) => kinds.includes(k));
    if (known.length) d.assetKinds = known;
  }
  if (type === 'text') d.multiline = true;
  d.group = text(o.group, 60);
  d.description = text(o.description);
  if (given !== undefined) d.default = controlValue(d, given, what);
  for (const k of Object.keys(d) as Array<keyof PropertyDescriptor>) if (d[k] === undefined) delete d[k];
  return d;
}

/** Read a list of controls as authors write it. */
export function describeControls(spec: unknown, what: string): PropertyDescriptor[] {
  if (spec === undefined || spec === null) return [];
  if (!isObject(spec)) throw new ScriptError(`${what} must be an object such as { count: 12, color: "#00E5FF" }`);
  const entries = Object.entries(spec);
  if (entries.length > MAX_CONTROLS) throw new ScriptError(`${what}: at most ${MAX_CONTROLS} values`);
  return entries.map(([key, v]) => {
    if (!/^[A-Za-z_$][\w$]*$/.test(key)) throw new ScriptError(`${what}: ${describe(key)} is not a valid name. Use letters and digits`);
    return describeControl(key, v, `${what}.${key}`);
  });
}

/** A value for a control: converted to its type and kept inside its range. */
export function controlValue(d: PropertyDescriptor, v: unknown, what: string): PropValue {
  if (d.type === 'enum') return chooseOption(d.options ?? [], v, what);
  const value = coerce(d.type, v, what);
  const fit = (n: number) => Math.min(d.max ?? Infinity, Math.max(d.min ?? -Infinity, n));
  if (typeof value === 'number') return fit(value);
  if (Array.isArray(value) && (d.type === 'vec2' || d.type === 'vec3')) return (value as number[]).map(fit) as PropValue;
  return value;
}

/** What the code gets: its defaults, with the values that were given instead. */
export function controlValues(controls: PropertyDescriptor[], given: Record<string, unknown>, what: string): Record<string, PropValue> {
  return Object.fromEntries(controls.map((d) => [d.key, given[d.key] === undefined ? d.default : controlValue(d, given[d.key], `${what}.${d.key}`)]));
}

/**
 * The value of a control that was set outside the code, if it still counts. The last change
 * wins: a new value in the code replaces one that was set for the value before it. The
 * defaults of a generator are not the author's, so those (`always`) make no difference.
 */
export function valueInForce(d: PropertyDescriptor, before: ScriptControl | undefined, always = false): PropValue | undefined {
  if (before?.value === undefined || before.type !== d.type) return undefined;
  if (!always && JSON.stringify(before.default) !== JSON.stringify(d.default)) return undefined;
  try {
    return controlValue(d, before.value, d.key);
  } catch {
    // an option that no longer exists
    return undefined;
  }
}

/** The controls a run declared, with the newest values of those that were changed outside the code. */
export function mergeControls(ran: ScriptControl[], now: ScriptControl[] | undefined): ScriptControl[] {
  const newest = new Map((now ?? []).map((c) => [c.key, c]));
  return ran.map(({ value, ...d }) => {
    // the run knows whether a value still counts; it may have changed again since the run began
    const kept = value === undefined ? undefined : valueInForce(d, newest.get(d.key), true);
    return kept === undefined ? d : { ...d, value: kept };
  });
}

/** Changed values only, by key. */
export const changedControls = (controls: ScriptControl[] | undefined): Record<string, PropValue> => Object.fromEntries((controls ?? []).flatMap((c) => (c.value === undefined ? [] : [[c.key, c.value]])));

/**
 * Pure document operations. They mutate the objects they receive, so call them on
 * immer drafts (the UI) or on private copies (the script runtime). Keeping them
 * here guarantees the timeline, inspector, scripts and AI all edit documents the
 * same way.
 */
import { cloneValue, valuesEqual } from '../animation/interpolate';
import { fitKeyframes } from '../animation/fit';
import { evaluateProp, findSegment } from '../animation/keyframes';
import { calmEasing, divisionOf, easingFunction, parseEasing, partOfEasing, reverseEasing } from '../animation/easing';
import { buildArcLengthTableN } from '../math/bezier';
import { roundHandles, splitSpatial } from '../math/path';
import { uid } from '../model/ids';
import { getPropForEdit, getPropType, findLayer } from '../model/query';
import { parseShaderParams, type ShaderPurpose } from '../shaders/annotations';
import type { AnimProp, Composition, Easing, Keyframe, Layer, PropValue, ValueType } from '../model/types';

const EPS = 1e-6;

/* ---------------------------------------------------------------- keyframes */

export function sortKfs(prop: AnimProp): void {
  if (prop.keyframes) prop.keyframes.sort((a, b) => a.time - b.time);
}

export function findKeyframeAt(prop: AnimProp, time: number, tolerance = 1e-4): Keyframe | undefined {
  const kfs = prop.keyframes ?? [];
  const last = kfs[findSegment(kfs, time + tolerance)];
  return last && last.time >= time - tolerance ? last : undefined;
}

const tidy = (v: number[]) => v.map((x) => Math.round(x * 1000) / 1000 + 0);
const bends = (t: number[] | undefined) => !!t?.some((v) => Math.abs(v) > 1e-9);

/** Put a keyframe between two others, at a moment of the way (0 to 1). Both parts keep their curve and their pace. */
function divide(a: Keyframe, kf: Keyframe, b: Keyframe, u: number): void {
  const { easing } = a;
  if (Array.isArray(a.value) && (bends(a.outTangent) || bends(b.inTangent))) {
    const { before, after } = splitSpatial(a.value as number[], a.outTangent ?? [], b.inTangent ?? [], b.value as number[], easingFunction(easing)(u));
    const bend = (k: Keyframe, side: 'inTangent' | 'outTangent', v: number[]) => {
      if (bends(tidy(v))) k[side] = tidy(v);
      else delete k[side];
    };
    bend(a, 'outTangent', before.o);
    bend(kf, 'inTangent', before.i);
    bend(kf, 'outTangent', after.o);
    bend(b, 'inTangent', after.i);
  }
  if (!easing) return;
  a.easing = partOfEasing(easing, 0, u);
  kf.easing = partOfEasing(easing, u, 1);
}

function addKeyframe(prop: AnimProp, time: number, value: (time: number) => PropValue): Keyframe {
  const kfs = (prop.keyframes ??= []);
  const kf: Keyframe = { id: uid('kf'), time, value: 0 };
  const i = findSegment(kfs, time);
  const [a, b] = [kfs[i], kfs[i + 1]];
  const u = a && b ? divisionOf(a.easing, (time - a.time) / (b.time - a.time)) : 0;
  kf.value = cloneValue(value(u ? a.time + u * (b.time - a.time) : time));
  if (u) divide(a, kf, b, u);
  // what is added at the end goes on like the last segment
  else if (a?.easing) kf.easing = JSON.parse(JSON.stringify(a.easing));
  kfs.splice(i + 1, 0, kf);
  return kfs[i + 1];
}

/** Add a keyframe where the property is at that time. The animation stays as it is. */
export function insertKeyframe(prop: AnimProp, time: number, type: ValueType): Keyframe {
  const short = (v: PropValue) => (typeof v === 'number' ? Math.round(v * 1e4) / 1e4 : Array.isArray(v) ? v.map((n) => Math.round(n * 1e4) / 1e4) : v) as PropValue;
  return findKeyframeAt(prop, time) ?? addKeyframe(prop, time, (t) => short(evaluateProp(prop, t, type)));
}

/** Give a keyframe of a property another value. */
export function changeKeyframe(prop: AnimProp, kf: Keyframe, value: PropValue): void {
  kf.value = cloneValue(value);
  const before = prop.keyframes?.[prop.keyframes.indexOf(kf) - 1];
  for (const k of [before, kf]) if (k?.easing) k.easing = calmEasing(k.easing);
}

/** Insert or replace a keyframe at `time`. Returns the keyframe. */
export function setKeyframe(prop: AnimProp, time: number, value: PropValue, easing?: Easing | string): Keyframe {
  const kf = findKeyframeAt(prop, time) ?? addKeyframe(prop, time, () => value);
  changeKeyframe(prop, kf, value);
  if (easing !== undefined) kf.easing = typeof easing === 'string' ? parseEasing(easing) : easing;
  return kf;
}

/** Put a row of keyframes in the place of those that a property has in the same span of time. */
export function replaceKeyframes(prop: AnimProp, row: Keyframe[]): void {
  if (!row.length) return;
  const [first, last] = [row[0], row[row.length - 1]];
  const [before, after] = [findKeyframeAt(prop, first.time, EPS), findKeyframeAt(prop, last.time, EPS)];
  // the curves that lead to it and on from it stay
  if (before?.inTangent && !first.inTangent) first.inTangent = before.inTangent;
  if (after?.outTangent && !last.outTangent) last.outTangent = after.outTangent;
  if (after?.easing && !last.easing) last.easing = after.easing;
  prop.keyframes = [...(prop.keyframes ?? []).filter((k) => k.time < first.time - EPS || k.time > last.time + EPS), ...row];
  sortKfs(prop);
}

export function removeKeyframe(prop: AnimProp, id: string): void {
  if (!prop.keyframes) return;
  const k = prop.keyframes.find((x) => x.id === id);
  prop.keyframes = prop.keyframes.filter((x) => x.id !== id);
  if (prop.keyframes.length === 0) {
    if (k) prop.value = cloneValue(k.value);
    delete prop.keyframes;
  }
}

/**
 * Set a property value the way an artist expects:
 *  - animated property → create/update a keyframe at `time` (layer time)
 *  - static property → change the static value
 */
export function setPropValue(prop: AnimProp, value: PropValue, time: number, opts: { forceKey?: boolean } = {}): void {
  if ((prop.keyframes && prop.keyframes.length > 0) || opts.forceKey) setKeyframe(prop, time, value);
  else prop.value = cloneValue(value);
}

/** Stopwatch toggle: start animating at `time` with the current value, or remove animation. */
export function toggleAnimated(prop: AnimProp, time: number, typeOfValue: Parameters<typeof evaluateProp>[2]): void {
  if (prop.keyframes && prop.keyframes.length > 0) {
    prop.value = cloneValue(evaluateProp(prop, time, typeOfValue));
    delete prop.keyframes;
  } else {
    prop.keyframes = [{ id: uid('kf'), time, value: cloneValue(prop.value) }];
  }
}

/** Put keyframes in order after some have moved. One that has moved onto another takes its place. */
function settle(prop: AnimProp, moved: ReadonlySet<string>): void {
  sortKfs(prop);
  const out: Keyframe[] = [];
  for (const k of prop.keyframes ?? []) {
    const dup = out.findIndex((o) => Math.abs(o.time - k.time) < EPS);
    if (dup >= 0) {
      if (moved.has(k.id)) out[dup] = k;
    } else out.push(k);
  }
  prop.keyframes = out;
}

export function moveKeyframes(prop: AnimProp, ids: Set<string>, delta: number): void {
  if (!prop.keyframes) return;
  for (const k of prop.keyframes) if (ids.has(k.id)) k.time = Math.max(-3600, k.time + delta);
  settle(prop, ids);
}

/**
 * Let what happens between keyframes run backwards: they change places, and so do their curves.
 * `ends` is the sum of the two times between which they are turned around, usually the first and the last.
 */
export function reverseKeyframes(prop: AnimProp, ids?: ReadonlySet<string>, ends?: number): void {
  const row = (prop.keyframes ?? []).filter((k) => !ids || ids.has(k.id));
  if (!row.length || (row.length < 2 && ends === undefined)) return;
  const sum = ends ?? row[0].time + row[row.length - 1].time;
  const put = <K extends 'easing' | 'inTangent' | 'outTangent'>(k: Keyframe, key: K, v: Keyframe[K]) => {
    if (v) k[key] = v;
    else delete k[key];
  };
  const easings = row.map((k) => k.easing);
  row.forEach((k, i) => {
    k.time = sum - k.time;
    // the way to the next one is now the way that led here
    put(k, 'easing', i ? reverseEasing(easings[i - 1]) : easings[row.length - 1]);
    const { inTangent, outTangent } = k;
    put(k, 'inTangent', outTangent);
    put(k, 'outTangent', inTangent);
  });
  settle(prop, new Set(row.map((k) => k.id)));
}

/** Apply an easing to the segment(s) starting at the given keyframes. */
export function setKeyframeEasing(prop: AnimProp, ids: Set<string>, easing: Easing | string): void {
  const e = typeof easing === 'string' ? parseEasing(easing) : easing;
  for (const k of prop.keyframes ?? []) if (ids.has(k.id)) k.easing = JSON.parse(JSON.stringify(e));
}

/**
 * After Effects "Easy Ease" semantics on selected keyframes: outgoing segments get
 * an ease-out handle, incoming segments an ease-in handle.
 */
export function easyEase(prop: AnimProp, ids: Set<string>, mode: 'both' | 'in' | 'out' = 'both'): void {
  const kfs = prop.keyframes ?? [];
  const toBezier = (k: Keyframe) => {
    if (!k.easing || k.easing.type !== 'bezier') k.easing = { type: 'bezier', x1: 0.333, y1: 0.333, x2: 0.667, y2: 0.667 };
    return k.easing as Extract<Easing, { type: 'bezier' }>;
  };
  kfs.forEach((k, i) => {
    if (!ids.has(k.id)) return;
    if (mode !== 'in' && i < kfs.length - 1) {
      const b = toBezier(k);
      b.x1 = 0.333;
      b.y1 = 0;
    }
    if (mode !== 'out' && i > 0) {
      const b = toBezier(kfs[i - 1]);
      b.x2 = 0.667;
      b.y2 = 1;
    }
  });
}

/* ---------------------------------------------------------------- motion paths */

/** Lead a motion path through its keyframes in round curves; with `ids` only through these. */
export function smoothMotionPath(prop: AnimProp, ids?: ReadonlySet<string>): void {
  const kfs = prop.keyframes ?? [];
  if (kfs.length < 2 || !Array.isArray(kfs[0].value)) return;
  const points = kfs.map((k) => k.value as number[]);
  const last = kfs.length - 1;
  // what ends where it began is round there too
  const loops = last > 2 && Math.hypot(...points[0].map((v, k) => v - points[last][k])) < 0.01;
  const handles = roundHandles(loops ? points.slice(0, last) : points, loops);
  kfs.forEach((k, i) => {
    if (ids && !ids.has(k.id)) return;
    const { i: before, o: after } = handles[i % handles.length];
    if (i > 0) k.inTangent = tidy(before);
    if (i < last) k.outTangent = tidy(after);
  });
}

/** Go straight from keyframe to keyframe; with `ids` only these become corners. */
export function straightenMotionPath(prop: AnimProp, ids?: ReadonlySet<string>): void {
  for (const k of prop.keyframes ?? []) {
    if (ids && !ids.has(k.id)) continue;
    delete k.inTangent;
    delete k.outTangent;
  }
}

/**
 * Move the keyframes in time so that the speed is the same all along the way. The first and
 * the last one stay when they are; with `ids` those of the ones that are given.
 */
export function evenMotionSpeed(prop: AnimProp, ids?: ReadonlySet<string>): void {
  const kfs = prop.keyframes ?? [];
  const chosen = kfs.map((_, i) => i).filter((i) => !ids || ids.has(kfs[i].id));
  const [from, to] = [chosen[0], chosen[chosen.length - 1]];
  if (chosen.length < 2 || !Array.isArray(kfs[0].value)) return;
  const ways = kfs.slice(from, to).map((a, i) => {
    const [b, p, q] = [kfs[from + i + 1], a.value as number[], kfs[from + i + 1].value as number[]];
    const curved = bends(a.outTangent) || bends(b.inTangent);
    return curved ? buildArcLengthTableN(p, p.map((v, k) => v + (a.outTangent?.[k] ?? 0)), q.map((v, k) => v + (b.inTangent?.[k] ?? 0)), q).total : Math.hypot(...p.map((v, k) => q[k] - v));
  });
  const whole = ways.reduce((sum, w) => sum + w, 0);
  if (whole < 1e-6) return;
  const [start, end] = [kfs[from].time, kfs[to].time];
  let way = 0;
  const gone = new Set<string>();
  ways.forEach((w, i) => {
    kfs[from + i].easing = { type: 'linear' };
    way += w;
    if (i === ways.length - 1) return;
    // no time passes where nothing moves
    if (w < 1e-6 || whole - way < 1e-6) gone.add(kfs[from + i + 1].id);
    kfs[from + i + 1].time = start + ((end - start) * way) / whole;
  });
  if (gone.size) prop.keyframes = kfs.filter((k) => !gone.has(k.id));
}

/* ---------------------------------------------------------------- layers */

/** Record that the user changed `path` on a script-generated layer. */
export function markScriptOverride(layer: Layer, path: string): void {
  if (layer.script && !layer.script.overrides.includes(path)) layer.script.overrides.push(path);
}

/** Set a layer property by path at comp time, honoring keyframes. */
export function setLayerProp(layer: Layer, path: string, value: PropValue, compTime: number, opts: { forceKey?: boolean } = {}): void {
  const prop = getPropForEdit(layer, path, () => ({ value: cloneValue(value) }));
  if (!prop) return;
  const lt = (compTime - layer.startTime) / (layer.stretch || 1);
  setPropValue(prop, value, lt, opts);
  markScriptOverride(layer, path);
}

/**
 * Give a shader layer or custom shader effect new code. Parameters that were changed or
 * animated keep their values, the others follow the defaults of the new code, and
 * parameters that no longer exist are removed.
 */
export function replaceShaderCode(props: Record<string, AnimProp>, code: string, purpose: ShaderPurpose): void {
  const old = new Map(parseShaderParams(String(props.code?.value ?? ''), purpose).map((p) => [p.key, p]));
  const next = parseShaderParams(code, purpose);
  const keep = new Set(next.map((p) => p.key));
  for (const key of old.keys()) if (!keep.has(key)) delete props[key];
  for (const p of next) {
    const cur = props[p.key];
    const before = old.get(p.key);
    const untouched = !!cur && !!before && !cur.keyframes?.length && !cur.expression && JSON.stringify(cur.value) === JSON.stringify(before.default);
    if (!cur || untouched || (before && before.type !== p.type)) props[p.key] = { value: cloneValue(p.default) };
  }
  props.code = { value: code };
}

/** One side of a position as a value of its own. On a curved way each side has a pace of its own, which takes more keyframes. */
function oneSide(pos: AnimProp, side: 0 | 1): AnimProp {
  const value = (v: PropValue) => (v as number[])[side];
  const kfs = pos.keyframes ?? [];
  const keyframes = kfs.flatMap((k, i): Keyframe[] => {
    const own = { id: uid('kf'), time: k.time, value: value(k.value), ...(k.easing && { easing: k.easing }) };
    const next = kfs[i + 1];
    if (!next || !(bends(k.outTangent) || bends(next.inTangent)) || (k.easing && k.easing.type === 'hold')) return [own];
    const steps = Math.max(24, Math.min(2000, Math.round((next.time - k.time) * 240)));
    const times = Array.from({ length: steps + 1 }, (_, n) => k.time + ((next.time - k.time) * n) / steps);
    const way = fitKeyframes(times, times.map((t) => value(evaluateProp(pos, t, 'vec2'))), { tolerance: 0.1 });
    return [{ ...own, easing: way[0].easing }, ...way.slice(1, -1)];
  });
  return keyframes.length ? { value: value(pos.value), keyframes } : { value: value(pos.value) };
}

/** Separate / combine position dimensions preserving animation where possible. */
export function setSeparatePosition(layer: Layer, separate: boolean): void {
  if (!!layer.separatePosition === separate) return;
  const pos = layer.transform.position;
  if (separate) {
    layer.transform.positionX = oneSide(pos, 0);
    layer.transform.positionY = oneSide(pos, 1);
  } else {
    const px = layer.transform.positionX;
    const py = layer.transform.positionY;
    const times = [...new Set([...(px?.keyframes ?? []).map((k) => k.time), ...(py?.keyframes ?? []).map((k) => k.time)])].sort((a, b) => a - b);
    const value: [number, number] = [Number(evaluateProp(px, 0, 'number', 0)), Number(evaluateProp(py, 0, 'number', 0))];
    layer.transform.position = times.length
      ? {
          value,
          keyframes: times.map((t) => ({
            id: uid('kf'),
            time: t,
            value: [Number(evaluateProp(px, t, 'number', 0)), Number(evaluateProp(py, t, 'number', 0))],
            easing: (px?.keyframes ?? []).find((k) => Math.abs(k.time - t) < EPS)?.easing ?? (py?.keyframes ?? []).find((k) => Math.abs(k.time - t) < EPS)?.easing,
          })),
        }
      : { value };
    delete layer.transform.positionX;
    delete layer.transform.positionY;
  }
  layer.separatePosition = separate;
}

/** Deep clone a layer with fresh ids (keyframes, effects, masks, objects). */
export function cloneLayer(layer: Layer, opts: { keepScript?: boolean } = {}): Layer {
  const copy: Layer = JSON.parse(JSON.stringify(layer));
  copy.id = uid('ly');
  const reKey = (p: AnimProp) => p.keyframes?.forEach((k) => (k.id = uid('kf')));
  Object.values(copy.transform).forEach(reKey);
  Object.values(copy.props).forEach(reKey);
  copy.effects.forEach((e) => {
    e.id = uid('fx');
    Object.values(e.params).forEach(reKey);
  });
  copy.masks.forEach((m) => {
    m.id = uid('mask');
    reKey(m.path);
    reKey(m.feather);
    reKey(m.opacity);
  });
  const idMap = new Map<string, string>();
  copy.objects?.forEach((o) => {
    const nid = uid('obj');
    idMap.set(o.id, nid);
    o.id = nid;
    Object.values(o.props).forEach(reKey);
  });
  copy.objects?.forEach((o) => {
    if (o.parentId) o.parentId = idMap.get(o.parentId) ?? null;
  });
  if (!opts.keepScript) copy.script = null;
  return copy;
}

/** Shift a layer in time (start, in, out together). */
export function slideLayer(layer: Layer, delta: number): void {
  layer.startTime += delta;
  layer.inPoint += delta;
  layer.outPoint += delta;
}

/** Collect all keyframe times (comp time) of a layer — used by J/K navigation. */
export function layerKeyframeTimes(layer: Layer): number[] {
  const times: number[] = [];
  const add = (p: AnimProp | undefined | null) => p?.keyframes?.forEach((k) => times.push(layer.startTime + k.time * (layer.stretch || 1)));
  Object.values(layer.transform).forEach(add);
  Object.values(layer.props).forEach(add);
  layer.effects.forEach((e) => Object.values(e.params).forEach(add));
  layer.masks.forEach((m) => [m.path, m.feather, m.opacity].forEach(add));
  layer.objects?.forEach((o) => Object.values(o.props).forEach(add));
  add(layer.timeRemap);
  return [...new Set(times.map((t) => Math.round(t * 1e6) / 1e6))].sort((a, b) => a - b);
}

/** Remove keyframes that equal their neighbors (cleanup after scripts / AI). */
export function simplifyKeyframes(layer: Layer, path: string): void {
  const prop = getPropForEdit(layer, path);
  if (!prop?.keyframes || prop.keyframes.length < 3) return;
  const type = getPropType(layer, path);
  void type;
  const k = prop.keyframes;
  const keep: Keyframe[] = [k[0]];
  for (let i = 1; i < k.length - 1; i++) {
    if (!(valuesEqual(k[i - 1].value, k[i].value) && valuesEqual(k[i].value, k[i + 1].value))) keep.push(k[i]);
  }
  keep.push(k[k.length - 1]);
  prop.keyframes = keep;
}

export function getLayer(comp: Composition, id: string): Layer {
  const l = findLayer(comp, id);
  if (!l) throw new Error(`Layer ${id} not found`);
  return l;
}

/**
 * Pure document operations. They mutate the objects they receive, so call them on
 * immer drafts (the UI) or on private copies (the script runtime). Keeping them
 * here guarantees the timeline, inspector, scripts and AI all edit documents the
 * same way.
 */
import { cloneValue, valuesEqual } from '../animation/interpolate';
import { evaluateProp } from '../animation/keyframes';
import { parseEasing } from '../animation/easing';
import { uid } from '../model/ids';
import { getPropForEdit, getPropType, findLayer } from '../model/query';
import { parseShaderParams } from '../shaders/annotations';
import type { AnimProp, Composition, Easing, Keyframe, Layer, PropValue } from '../model/types';

const EPS = 1e-6;

/* ---------------------------------------------------------------- keyframes */

export function sortKfs(prop: AnimProp): void {
  if (prop.keyframes) prop.keyframes.sort((a, b) => a.time - b.time);
}

export function findKeyframeAt(prop: AnimProp, time: number, tolerance = 1e-4): Keyframe | undefined {
  return prop.keyframes?.find((k) => Math.abs(k.time - time) <= tolerance);
}

/** Insert or replace a keyframe at `time`. Returns the keyframe. */
export function setKeyframe(prop: AnimProp, time: number, value: PropValue, easing?: Easing | string): Keyframe {
  prop.keyframes ??= [];
  const existing = findKeyframeAt(prop, time);
  if (existing) {
    existing.value = cloneValue(value);
    if (easing !== undefined) existing.easing = typeof easing === 'string' ? parseEasing(easing) : easing;
    return existing;
  }
  // inherit easing from the segment we split so curves don't change abruptly
  const kf: Keyframe = { id: uid('kf'), time, value: cloneValue(value) };
  if (easing !== undefined) kf.easing = typeof easing === 'string' ? parseEasing(easing) : easing;
  else {
    const prev = [...prop.keyframes].reverse().find((k) => k.time < time);
    if (prev?.easing) kf.easing = JSON.parse(JSON.stringify(prev.easing));
  }
  prop.keyframes.push(kf);
  sortKfs(prop);
  return kf;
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

export function moveKeyframes(prop: AnimProp, ids: Set<string>, delta: number): void {
  if (!prop.keyframes) return;
  for (const k of prop.keyframes) if (ids.has(k.id)) k.time = Math.max(-3600, k.time + delta);
  sortKfs(prop);
  // collapse duplicates at identical times (keep the moved one)
  const out: Keyframe[] = [];
  for (const k of prop.keyframes) {
    const dup = out.findIndex((o) => Math.abs(o.time - k.time) < EPS);
    if (dup >= 0) {
      if (ids.has(k.id)) out[dup] = k;
    } else out.push(k);
  }
  prop.keyframes = out;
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

/** Catmull-Rom spatial tangents for a vec2/vec3 keyframe track (smooth motion path). */
export function smoothSpatialTangents(prop: AnimProp, tension = 0.5): void {
  const kfs = prop.keyframes ?? [];
  if (kfs.length < 2 || !Array.isArray(kfs[0].value)) return;
  const v = (k: Keyframe) => k.value as number[];
  for (let i = 0; i < kfs.length; i++) {
    const prev = kfs[Math.max(0, i - 1)];
    const next = kfs[Math.min(kfs.length - 1, i + 1)];
    const cur = v(kfs[i]);
    const dir = v(next).map((n, d) => (n - v(prev)[d]) * tension);
    const lenPrev = i > 0 ? Math.hypot(...cur.map((c, d) => c - v(prev)[d])) : 0;
    const lenNext = i < kfs.length - 1 ? Math.hypot(...cur.map((c, d) => v(next)[d] - c)) : 0;
    const total = lenPrev + lenNext || 1;
    kfs[i].inTangent = i > 0 ? dir.map((x) => (-x * lenPrev) / total) : undefined;
    kfs[i].outTangent = i < kfs.length - 1 ? dir.map((x) => (x * lenNext) / total) : undefined;
  }
}

export function clearSpatialTangents(prop: AnimProp): void {
  for (const k of prop.keyframes ?? []) {
    delete k.inTangent;
    delete k.outTangent;
  }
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
export function replaceShaderCode(props: Record<string, AnimProp>, code: string): void {
  const old = new Map(parseShaderParams(String(props.code?.value ?? '')).map((p) => [p.key, p]));
  const next = parseShaderParams(code);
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

/** Separate / combine position dimensions preserving animation where possible. */
export function setSeparatePosition(layer: Layer, separate: boolean): void {
  if (!!layer.separatePosition === separate) return;
  const pos = layer.transform.position;
  if (separate) {
    const toAxis = (axis: 0 | 1): AnimProp => ({
      value: (pos.value as number[])[axis],
      keyframes: pos.keyframes?.map((k) => ({ id: uid('kf'), time: k.time, value: (k.value as number[])[axis], easing: k.easing })),
    });
    layer.transform.positionX = toAxis(0);
    layer.transform.positionY = toAxis(1);
    if (!layer.transform.positionX.keyframes?.length) delete layer.transform.positionX.keyframes;
    if (!layer.transform.positionY.keyframes?.length) delete layer.transform.positionY.keyframes;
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

/** Remove keyframes that equal their neighbours (cleanup after scripts / AI). */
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

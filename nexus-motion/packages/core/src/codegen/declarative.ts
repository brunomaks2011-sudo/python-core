/**
 * "Composition as code": lossless conversion between a Composition and a declarative
 * JavaScript description. The generated code runs in the scripting sandbox where the
 * builder functions below are in scope; applying it rebuilds the composition.
 *
 *   composition({ name, width, height, fps, duration, background, layers: [
 *     layer("shape", { id, name, transform: { position: keys([0, [200,300], "easeInOut"], [3, [900,300]]) },
 *                       props: { shape: "ellipse", fill: "#00FFFF" }, effects: [effect("glow", {...})] }),
 *   ]})
 */
import { easingToString, parseEasing } from '../animation/easing';
import { cloneValue, valuesEqual } from '../animation/interpolate';
import { createComposition, createEffect, createLayer, createMask, createObject3D, propDefaults, transformDefaults } from '../model/factory';
import { uid } from '../model/ids';
import { getEffectDescriptor } from '../registry/effects';
import { layerPropDescriptors, TRANSFORM_PROPS } from '../registry/layerTypes';
import { object3DDescriptors } from '../registry/objects3d';
import type { PropertyDescriptor } from '../registry/descriptors';
import { isPathValue, type PathValue } from '../math/path';
import type { AnimProp, Composition, Effect, Keyframe, Layer, LayerType, Marker, Mask, Object3D, Object3DKind, PropValue } from '../model/types';
import { normalizeGroups } from '../project/hierarchy';
import { sameData } from '../project/scriptMerge';

/* ====================================================================== generation */

const round = (n: number) => (Number.isInteger(n) ? n : Math.round(n * 1e6) / 1e6);

function lit(v: unknown, indent = ''): string {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'number') return String(round(v));
  if (typeof v === 'string') return JSON.stringify(v);
  if (typeof v === 'boolean') return String(v);
  if (isPathValue(v)) {
    const verts = v.vertices.map((x) => `[${[x.p[0], x.p[1], x.i[0], x.i[1], x.o[0], x.o[1]].map(round).join(', ')}]`).join(', ');
    return `path([${verts}], ${v.closed})`;
  }
  if (Array.isArray(v)) return `[${v.map((x) => lit(x, indent)).join(', ')}]`;
  if (typeof v === 'object') {
    const entries = Object.entries(v as Record<string, unknown>).filter(([, x]) => x !== undefined);
    if (!entries.length) return '{}';
    return `{ ${entries.map(([k, x]) => `${/^[a-zA-Z_$][\w$]*$/.test(k) ? k : JSON.stringify(k)}: ${lit(x, indent)}`).join(', ')} }`;
  }
  return 'null';
}

function keyframeLit(k: Keyframe): string {
  const parts = [lit(k.time), lit(k.value)];
  const e = k.easing ? easingToString(k.easing) : null;
  const extra: Record<string, unknown> = {};
  if (k.easing && e === null) extra.easing = k.easing;
  if (k.inTangent?.some((x) => x)) extra.in = k.inTangent;
  if (k.outTangent?.some((x) => x)) extra.out = k.outTangent;
  if (e && e !== 'linear') parts.push(lit(e));
  else if (Object.keys(extra).length) parts.push('"linear"');
  if (Object.keys(extra).length) parts.push(lit(extra));
  return `[${parts.join(', ')}]`;
}

function animLit(p: AnimProp): string {
  let base = p.keyframes?.length ? `keys(${p.keyframes.map(keyframeLit).join(', ')})` : lit(p.value);
  if (p.expression) base = `expr(${JSON.stringify(p.expression)}, ${base}${p.expressionEnabled === false ? ', false' : ''})`;
  return base;
}

const asWritten = (v: unknown): string => {
  const p = v as AnimProp & { enabled?: boolean };
  return p && typeof p === 'object' && 'value' in p ? `${animLit(p)} ${p.enabled}` : lit(v);
};

/** Whether two values are the same in the code, where numbers are rounded and keyframes have no ids. */
export const sameAsCode = (a: unknown, b: unknown): boolean => sameData(a, b) || asWritten(a) === asWritten(b);

const isDefault = (p: AnimProp, d: PropertyDescriptor | undefined, def?: PropValue): boolean =>
  !p.keyframes?.length && !p.expression && (def !== undefined ? valuesEqual(p.value, def) : d ? valuesEqual(p.value, d.default) : false);

function propsBlock(rec: Record<string, AnimProp>, descs: PropertyDescriptor[], defaults: Record<string, PropValue> = {}, ind: string): string | null {
  const lines: string[] = [];
  const byKey = new Map(descs.map((d) => [d.key, d]));
  for (const [k, p] of Object.entries(rec)) {
    if (isDefault(p, byKey.get(k), defaults[k])) continue;
    lines.push(`${ind}  ${/^[a-zA-Z_$][\w$]*$/.test(k) ? k : JSON.stringify(k)}: ${animLit(p)},`);
  }
  return lines.length ? `{\n${lines.join('\n')}\n${ind}}` : null;
}

function effectLit(e: Effect, ind: string): string {
  const d = getEffectDescriptor(e.type);
  const descs = d ? (d.dynamicParams ? [...d.params, ...d.dynamicParams(e)] : d.params) : [];
  const params = propsBlock(e.params, descs, {}, ind) ?? '{}';
  const opts: Record<string, unknown> = { id: e.id };
  if (e.name && e.name !== d?.name) opts.name = e.name;
  if (!e.enabled) opts.enabled = false;
  return `effect(${JSON.stringify(e.type)}, ${params}, ${lit(opts)})`;
}

function maskLit(m: Mask): string {
  const o: string[] = [`id: ${JSON.stringify(m.id)}`, `name: ${JSON.stringify(m.name)}`, `mode: ${JSON.stringify(m.mode)}`];
  if (m.inverted) o.push('inverted: true');
  o.push(`path: ${animLit(m.path)}`);
  if (!isDefault(m.feather, undefined, 0)) o.push(`feather: ${animLit(m.feather)}`);
  if (!isDefault(m.opacity, undefined, 1)) o.push(`opacity: ${animLit(m.opacity)}`);
  return `mask({ ${o.join(', ')} })`;
}

function objectLit(o: Object3D, ind: string): string {
  const props = propsBlock(o.props, object3DDescriptors(o.kind), {}, ind + '  ');
  const opts: string[] = [`id: ${JSON.stringify(o.id)}`, `name: ${JSON.stringify(o.name)}`];
  if (!o.visible) opts.push('visible: false');
  if (o.parentId) opts.push(`parent: ${JSON.stringify(o.parentId)}`);
  if (props) opts.push(`props: ${props}`);
  return `object3d(${JSON.stringify(o.kind)}, { ${opts.join(', ')} })`;
}

function layerLit(l: Layer, comp: Composition, ind: string): string {
  const i2 = ind + '  ';
  const lines: string[] = [];
  const push = (k: string, v: string) => lines.push(`${i2}${k}: ${v},`);
  push('id', JSON.stringify(l.id));
  push('name', JSON.stringify(l.name));
  if (l.label) push('label', JSON.stringify(l.label));
  if (!l.visible) push('visible', 'false');
  if (l.solo) push('solo', 'true');
  if (l.locked) push('locked', 'true');
  if (l.shy) push('shy', 'true');
  if (l.muted) push('muted', 'true');
  if (l.inPoint !== 0) push('inPoint', lit(l.inPoint));
  if (Math.abs(l.outPoint - comp.duration) > 1e-9) push('outPoint', lit(l.outPoint));
  if (l.startTime !== 0) push('startTime', lit(l.startTime));
  if ((l.stretch || 1) !== 1) push('stretch', lit(l.stretch));
  if (l.parentId) push('parent', JSON.stringify(l.parentId));
  if (l.groupId) push('group', JSON.stringify(l.groupId));
  if (l.blendMode !== 'normal') push('blendMode', JSON.stringify(l.blendMode));
  if (l.motionBlur) push('motionBlur', 'true');
  if (l.orient) push('orient', 'true');
  if (l.separatePosition) push('separatePosition', 'true');
  if (l.source?.assetId) push('asset', JSON.stringify(l.source.assetId));
  if (l.source?.compositionId) push('composition', JSON.stringify(l.source.compositionId));
  const tr = propsBlock(l.transform, TRANSFORM_PROPS, transformDefaults(l.type, comp), i2);
  if (tr) push('transform', tr);
  const pr = propsBlock(l.props, layerPropDescriptors(l), propDefaults(l.type, comp), i2);
  if (pr) push('props', pr);
  if (l.effects.length) push('effects', `[\n${l.effects.map((e) => `${i2}  ${effectLit(e, i2 + '  ')},`).join('\n')}\n${i2}]`);
  if (l.masks.length) push('masks', `[${l.masks.map(maskLit).join(', ')}]`);
  if (l.matte) push('matte', lit({ layer: l.matte.layerId, mode: l.matte.mode }));
  if (l.timeRemap) push('timeRemap', `{ enabled: ${l.timeRemap.enabled}, value: ${animLit(l.timeRemap)} }`);
  if (l.objects?.length) push('objects', `[\n${l.objects.map((o) => `${i2}  ${objectLit(o, i2 + '  ')},`).join('\n')}\n${i2}]`);
  if (l.script) push('script', lit({ id: l.script.scriptId, key: l.script.key, overrides: l.script.overrides, away: l.script.away }));
  if (l.notes) push('notes', JSON.stringify(l.notes));
  return `layer(${JSON.stringify(l.type)}, {\n${lines.join('\n')}\n${ind}})`;
}

export function generateCompositionCode(comp: Composition): string {
  const header = [
    `// NEXUS MOTION — declarative composition "${comp.name}"`,
    '// Generated from the visual editor. Edit and press Apply (Ctrl+Enter) to rebuild the composition.',
    '// Helpers: composition(), layer(), keys(), expr(), effect(), mask(), marker(), object3d(), path()',
    '',
  ].join('\n');
  const settings: string[] = [
    `  id: ${JSON.stringify(comp.id)},`,
    `  name: ${JSON.stringify(comp.name)},`,
    `  width: ${comp.width}, height: ${comp.height}, fps: ${round(comp.fps)}, duration: ${round(comp.duration)},`,
    `  background: ${JSON.stringify(comp.background)},`,
  ];
  if (comp.transparent) settings.push('  transparent: true,');
  if (comp.workArea[0] !== 0 || Math.abs(comp.workArea[1] - comp.duration) > 1e-9) settings.push(`  workArea: ${lit(comp.workArea)},`);
  const mb = comp.motionBlur;
  if (!mb.enabled || mb.shutterAngle !== 180 || mb.samples !== 12) settings.push(`  motionBlur: ${lit(mb)},`);
  if (comp.markers.length) settings.push(`  markers: [${comp.markers.map((m) => `marker(${lit(m.time)}, ${JSON.stringify(m.label)}${m.color || m.duration ? `, ${lit({ color: m.color, duration: m.duration, id: m.id })}` : `, ${lit({ id: m.id })}`})`).join(', ')}],`);
  const layers = comp.layers.map((l) => `    ${layerLit(l, comp, '    ')},`).join('\n');
  return `${header}composition({\n${settings.join('\n')}\n  layers: [\n${layers}\n  ],\n});\n`;
}

/* ====================================================================== builders (sandbox side) */

type KeyEntry = [number, PropValue, unknown?, { in?: number[]; out?: number[]; easing?: unknown }?] | { t?: number; time?: number; v?: PropValue; value?: PropValue; easing?: unknown };

const ANIM_MARK = '__nexusAnim';

export function keys(...entries: KeyEntry[]): AnimProp {
  const kfs: Keyframe[] = entries.map((e) => {
    if (Array.isArray(e)) {
      const [time, value, easing, extra] = e;
      const kf: Keyframe = { id: uid('kf'), time, value: cloneValue(value) };
      const ez = extra?.easing ?? easing;
      if (ez !== undefined && ez !== 'linear') kf.easing = parseEasing(ez);
      if (extra?.in) kf.inTangent = extra.in;
      if (extra?.out) kf.outTangent = extra.out;
      return kf;
    }
    const kf: Keyframe = { id: uid('kf'), time: Number(e.t ?? e.time ?? 0), value: cloneValue((e.v ?? e.value) as PropValue) };
    if (e.easing !== undefined && e.easing !== 'linear') kf.easing = parseEasing(e.easing);
    return kf;
  });
  kfs.sort((a, b) => a.time - b.time);
  return Object.assign({ value: cloneValue(kfs[0]?.value ?? 0), keyframes: kfs }, { [ANIM_MARK]: true }) as AnimProp;
}

export function expr(code: string, base: PropValue | AnimProp = 0, enabled = true): AnimProp {
  const prop = toAnim(base);
  prop.expression = code;
  if (!enabled) prop.expressionEnabled = false;
  return prop;
}

export function path(vertices: number[][], closed = true): PathValue {
  return { closed, vertices: vertices.map((v) => ({ p: [v[0], v[1]], i: [v[2] ?? 0, v[3] ?? 0], o: [v[4] ?? 0, v[5] ?? 0] })) };
}

function isAnimLike(v: unknown): v is AnimProp {
  return !!v && typeof v === 'object' && !Array.isArray(v) && (ANIM_MARK in (v as object) || ('value' in (v as object) && ('keyframes' in (v as object) || 'expression' in (v as object))));
}

function toAnim(v: PropValue | AnimProp): AnimProp {
  if (isAnimLike(v)) {
    const { [ANIM_MARK]: _m, ...rest } = v as AnimProp & { [ANIM_MARK]?: boolean };
    void _m;
    return rest as AnimProp;
  }
  return { value: cloneValue(v as PropValue) };
}

function applyProps(target: Record<string, AnimProp>, src: Record<string, unknown> | undefined) {
  if (!src) return;
  for (const [k, v] of Object.entries(src)) target[k] = toAnim(v as PropValue);
}

export interface DeclLayerSpec {
  __layer: true;
  type: LayerType;
  spec: Record<string, unknown>;
}

export function layer(type: LayerType, spec: Record<string, unknown> = {}): DeclLayerSpec {
  return { __layer: true, type, spec };
}

export function effect(type: string, params: Record<string, unknown> = {}, opts: { id?: string; name?: string; enabled?: boolean } = {}): Effect {
  const e = createEffect(type, {}, opts.name);
  applyProps(e.params, params);
  if (opts.id) e.id = opts.id;
  if (opts.enabled === false) e.enabled = false;
  return e;
}

export function mask(spec: { id?: string; name?: string; mode?: Mask['mode']; inverted?: boolean; path: PathValue | AnimProp; feather?: unknown; opacity?: unknown }): Mask {
  const m = createMask({ name: spec.name, mode: spec.mode, inverted: spec.inverted });
  if (spec.id) m.id = spec.id;
  m.path = toAnim(spec.path as PropValue) as Mask['path'];
  if (spec.feather !== undefined) m.feather = toAnim(spec.feather as PropValue) as Mask['feather'];
  if (spec.opacity !== undefined) m.opacity = toAnim(spec.opacity as PropValue) as Mask['opacity'];
  return m;
}

export function marker(time: number, label = '', opts: { id?: string; color?: string; duration?: number } = {}): Marker {
  return { id: opts.id ?? uid('mk'), time, label, color: opts.color, duration: opts.duration };
}

export function object3d(kind: Object3DKind, spec: { id?: string; name?: string; visible?: boolean; parent?: string; props?: Record<string, unknown> } = {}): Object3D {
  const o = createObject3D(kind, {}, spec.name);
  if (spec.id) o.id = spec.id;
  if (spec.visible === false) o.visible = false;
  if (spec.parent) o.parentId = spec.parent;
  applyProps(o.props, spec.props);
  return o;
}

export interface DeclCompositionSpec {
  id?: string;
  name?: string;
  width?: number;
  height?: number;
  fps?: number;
  duration?: number;
  background?: string;
  transparent?: boolean;
  workArea?: [number, number];
  motionBlur?: Composition['motionBlur'];
  markers?: Marker[];
  layers?: DeclLayerSpec[];
}

/** Build a Composition from a declarative spec (inverse of generateCompositionCode). */
export function buildComposition(spec: DeclCompositionSpec): Composition {
  const comp = createComposition({ name: spec.name, width: spec.width, height: spec.height, fps: spec.fps, duration: spec.duration, background: spec.background });
  if (spec.id) comp.id = spec.id;
  if (spec.transparent) comp.transparent = true;
  if (spec.workArea) comp.workArea = [spec.workArea[0], spec.workArea[1]];
  if (spec.motionBlur) comp.motionBlur = { ...comp.motionBlur, ...spec.motionBlur };
  comp.markers = spec.markers ?? [];
  comp.layers = (spec.layers ?? []).filter((l) => l && l.__layer).map((decl) => buildLayer(decl, comp));
  normalizeGroups(comp);
  return comp;
}

export function buildLayer(decl: DeclLayerSpec, comp: Composition): Layer {
  const s = decl.spec;
  const l = createLayer(decl.type, comp, { name: s.name as string | undefined });
  if (s.id) l.id = String(s.id);
  if (s.label) l.label = String(s.label);
  if (s.visible === false) l.visible = false;
  if (s.solo) l.solo = true;
  if (s.locked) l.locked = true;
  if (s.shy) l.shy = true;
  if (s.muted) l.muted = true;
  if (typeof s.inPoint === 'number') l.inPoint = s.inPoint;
  if (typeof s.outPoint === 'number') l.outPoint = s.outPoint;
  if (typeof s.startTime === 'number') l.startTime = s.startTime;
  if (typeof s.stretch === 'number') l.stretch = s.stretch;
  if (s.parent) l.parentId = String(s.parent);
  if (s.group) l.groupId = String(s.group);
  if (s.blendMode) l.blendMode = s.blendMode as Layer['blendMode'];
  if (s.motionBlur) l.motionBlur = true;
  if (s.orient) l.orient = true;
  if (s.separatePosition) l.separatePosition = true;
  if (s.asset) l.source = { ...(l.source ?? {}), assetId: String(s.asset) };
  if (s.composition) l.source = { ...(l.source ?? {}), compositionId: String(s.composition) };
  applyProps(l.transform, s.transform as Record<string, unknown>);
  applyProps(l.props, s.props as Record<string, unknown>);
  if (Array.isArray(s.effects)) l.effects = s.effects as Effect[];
  if (Array.isArray(s.masks)) l.masks = s.masks as Mask[];
  if (s.matte && typeof s.matte === 'object') {
    const m = s.matte as { layer: string; mode?: string };
    l.matte = { layerId: m.layer, mode: (m.mode as NonNullable<Layer['matte']>['mode']) ?? 'alpha' };
  }
  if (s.timeRemap && typeof s.timeRemap === 'object') {
    const tr = s.timeRemap as { enabled?: boolean; value: unknown };
    l.timeRemap = { ...(toAnim(tr.value as PropValue) as AnimProp<number>), enabled: tr.enabled !== false };
  }
  if (Array.isArray(s.objects)) l.objects = s.objects as Object3D[];
  if (s.script && typeof s.script === 'object') {
    const sc = s.script as { id: string; key: string; overrides?: string[]; away?: boolean };
    l.script = { scriptId: sc.id, key: sc.key, overrides: sc.overrides ?? [], ...(sc.away && { away: true }) };
  }
  if (typeof s.notes === 'string') l.notes = s.notes;
  return l;
}

/** Everything a declarative scene file can call. */
export const declarativeApi = { keys, expr, path, layer, effect, mask, marker, object3d, buildComposition };

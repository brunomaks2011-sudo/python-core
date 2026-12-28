/**
 * Layer structure: parenting, groups and the order of the stack.
 *
 * A layer's transform is relative to its transform parent: the layer it is parented to
 * or, without one, the group it is in. A group starts with its position and its anchor
 * point in the same place, so a group at rest changes nothing: members keep composition
 * coordinates, and moving, turning or scaling the group acts on all of them around that
 * point.
 *
 * Operations that change what a layer belongs to rewrite its transform so that it stays
 * where it is on screen at the given time (After Effects does the same). Like the
 * operations in ops.ts they mutate the objects they receive, so call them on immer
 * drafts or on private copies.
 */
import { CompositionEvaluator, transformMatrix, type EvaluatorOptions } from '../animation/evaluator';
import { cloneValue } from '../animation/interpolate';
import { evaluateProp, hasExpression, isAnimated } from '../animation/keyframes';
import * as M from '../math/matrix';
import type { Mat2D } from '../math/matrix';
import { roundTo, type Vec2, type Vec3 } from '../math/vec';
import { createComposition, createLayer, createObject3D, descriptorDefault, propDefaults, type LayerInit } from '../model/factory';
import { findLayer, getPropDescriptor, layerIndex } from '../model/query';
import type { AnimProp, Composition, Layer, Object3D, Project, PropValue } from '../model/types';
import { cloneLayer, layerKeyframeTimes, markScriptOverride, setSeparatePosition } from './ops';

const DEG = 180 / Math.PI;
const tidy = (v: number, precision = 1e6) => Math.round(v * precision) / precision + 0;

/* ---------------------------------------------------------------- transforms */

function mapNumber(prop: AnimProp | undefined, fn: (v: number) => number): void {
  if (!prop) return;
  prop.value = tidy(fn(Number(prop.value)));
  prop.keyframes?.forEach((k) => (k.value = tidy(fn(Number(k.value)))));
}

function mapVector(prop: AnimProp | undefined, fn: (v: Vec2) => Vec2, precision = 1e6): void {
  if (!prop) return;
  const map = (v: unknown): Vec2 => fn(v as Vec2).map((n) => tidy(n, precision)) as Vec2;
  prop.value = map(prop.value);
  prop.keyframes?.forEach((k) => (k.value = map(k.value)));
}

const varies = (p: AnimProp | undefined) => isAnimated(p) || hasExpression(p);

function movePosition(layer: Layer, m: Mat2D, time: number): void {
  const tr = layer.transform;
  const turns = Math.abs(m.b) > 1e-9 || Math.abs(m.c) > 1e-9;
  const scripted = hasExpression(tr.positionX) || hasExpression(tr.positionY);
  // turning mixes the axes, so separate tracks have to become one path
  if (layer.separatePosition && turns && !scripted) setSeparatePosition(layer, false);
  if (!layer.separatePosition) {
    mapVector(tr.position, (p) => M.apply(m, p));
    for (const k of tr.position?.keyframes ?? []) {
      if (k.inTangent) k.inTangent = M.applyVector(m, k.inTangent as Vec2);
      if (k.outTangent) k.outTangent = M.applyVector(m, k.outTangent as Vec2);
    }
    markScriptOverride(layer, 'transform.position');
    return;
  }
  if (!turns) {
    mapNumber(tr.positionX, (x) => m.a * x + m.tx);
    mapNumber(tr.positionY, (y) => m.d * y + m.ty);
  } else {
    // an expression drives an axis: keep the tracks and shift them to the new place
    const p: Vec2 = [Number(evaluateProp(tr.positionX, time, 'number', 0)), Number(evaluateProp(tr.positionY, time, 'number', 0))];
    const q = M.apply(m, p);
    mapNumber(tr.positionX, (x) => x + q[0] - p[0]);
    mapNumber(tr.positionY, (y) => y + q[1] - p[1]);
  }
  markScriptOverride(layer, 'transform.positionX');
  markScriptOverride(layer, 'transform.positionY');
}

function turnAndScale(layer: Layer, m: Mat2D, time: number): void {
  const tr = layer.transform;
  const d = M.decompose(m);
  const size = Math.max(d.scaleX, Math.abs(d.scaleY));
  if (size < 1e-9) return;
  const mark = (...keys: string[]) => keys.forEach((k) => markScriptOverride(layer, `transform.${k}`));
  const mirrored = d.scaleY < 0;
  const orthogonal = Math.abs(m.a * m.c + m.b * m.d) <= 1e-6 * size * size;
  const uniform = orthogonal && Math.abs(d.scaleX - Math.abs(d.scaleY)) <= 1e-6 * size;
  let turn = d.rotation * DEG;
  let [sx, sy] = [d.scaleX, d.scaleY];
  // a layer that faces the way it goes is turned by its path, which was changed already
  const headed = !!layer.orient && (layer.separatePosition ? varies(tr.positionX) || varies(tr.positionY) : varies(tr.position));
  const byPath = headed ? turn : 0;
  if (mirrored && Math.abs(turn) > 90) {
    // the same mirror with the smaller turn: flipped horizontally instead of vertically
    turn -= Math.sign(turn) * 180;
    [sx, sy] = [-sx, -sy];
  }
  const names = ['rotation', 'scale', 'skew', 'skewAxis'];
  turn -= byPath;
  if (uniform || headed || names.some((k) => varies(tr[k]))) {
    // exact for uniform scales at every time; for uneven ones the closest that keyframes can express
    if (mirrored || turn) {
      mapNumber(tr.rotation, (r) => (mirrored ? turn - r : r + turn));
      mark('rotation');
    }
    mapVector(tr.scale, ([x, y]) => [x * sx, y * sy], 1e8);
    if (mirrored) {
      mapNumber(tr.skew, (v) => -v);
      mapNumber(tr.skewAxis, (v) => -v);
      mark('skew', 'skewAxis');
    }
    mark('scale');
    return;
  }
  // uneven scale on a static layer: rotation, scale and skew can express any result
  const num = (k: string) => Number(evaluateProp(tr[k], time, 'number', 0));
  const scale = evaluateProp(tr.scale, time, 'vec2', [1, 1]) as Vec2;
  const before = num('rotation');
  const n = M.decompose(M.multiply(m, transformMatrix({ position: [0, 0], anchor: [0, 0], rotation: before, scale, skew: num('skew'), skewAxis: num('skewAxis') })));
  const flip = scale[0] < 0 ? -1 : 1;
  let rotation = n.rotation * DEG + (flip < 0 ? 180 : 0);
  rotation += 360 * Math.round((before + turn - rotation) / 360);
  mapNumber(tr.rotation, () => rotation);
  mapVector(tr.scale, () => [n.scaleX * flip, n.scaleY * flip], 1e8);
  mapNumber(tr.skew, () => -Math.atan(Math.tan(n.skew)) * DEG);
  mapNumber(tr.skewAxis, () => 0);
  mark(...names);
}

/**
 * Put a constant transformation in front of a layer's own transform. Keyframes are
 * rewritten too, so animated layers follow the same path in the new space.
 */
export function transformLayer(layer: Layer, m: Mat2D, layerTime = 0): void {
  if (M.equals(m, M.identity(), 1e-7)) return;
  movePosition(layer, m, layerTime);
  const linear = { ...m, tx: 0, ty: 0 };
  if (!M.equals(linear, M.identity(), 1e-7)) turnAndScale(layer, linear, layerTime);
}

/* ---------------------------------------------------------------- parents */

/** Whether a layer can hang on `parentId` without becoming its own ancestor. */
export function canParent(comp: Composition, layerId: string, parentId: string): boolean {
  const byId = new Map(comp.layers.map((l) => [l.id, l]));
  const seen = new Set<string>();
  for (let cur = byId.get(parentId); cur && !seen.has(cur.id); cur = byId.get(cur.parentId ?? '') ?? byId.get(cur.groupId ?? '')) {
    if (cur.id === layerId) return false;
    seen.add(cur.id);
  }
  return true;
}

/** The same for the objects of a 3D layer. */
export function canParentObject(objects: readonly Object3D[], objectId: string, parentId: string): boolean {
  const seen = new Set<string>();
  for (let id: string | null | undefined = parentId; id && !seen.has(id); id = objects.find((o) => o.id === id)?.parentId) {
    if (id === objectId) return false;
    seen.add(id);
  }
  return true;
}

/** Every layer that follows `layerId`, directly or through others. */
export function transformDescendants(comp: Composition, layerId: string): Set<string> {
  const out = new Set<string>();
  const byId = new Map(comp.layers.map((l) => [l.id, l]));
  const follows = (l: Layer): boolean => {
    const seen = new Set<string>([l.id]);
    for (let p = byId.get(l.parentId ?? '') ?? byId.get(l.groupId ?? ''); p && !seen.has(p.id); p = byId.get(p.parentId ?? '') ?? byId.get(p.groupId ?? '')) {
      if (p.id === layerId) return true;
      seen.add(p.id);
    }
    return false;
  };
  for (const l of comp.layers) if (follows(l)) out.add(l.id);
  return out;
}

export interface NewPlace {
  /** Layer to follow, null for none. Leave out to keep the current one. */
  parentId?: string | null;
  /** Group to belong to, null for the top level. Leave out to keep the current one. */
  groupId?: string | null;
}

const singular = (m: Mat2D) => Math.abs(m.a * m.d - m.b * m.c) < 1e-9;

/** Give layers another parent or group without moving them on screen at `compTime`. */
export function reparentLayers(comp: Composition, layers: Layer | Layer[], to: NewPlace | ((l: Layer) => NewPlace), compTime = 0, options: EvaluatorOptions = {}): void {
  const ev = new CompositionEvaluator(null, comp, options);
  const world = (l: Layer | undefined, t: number) => (l ? ev.worldMatrix(l, t) : M.identity());
  for (const layer of Array.isArray(layers) ? layers : [layers]) {
    const place = typeof to === 'function' ? to(layer) : to;
    const parentId = place.parentId !== undefined ? place.parentId : (layer.parentId ?? null);
    const groupId = place.groupId !== undefined ? place.groupId : (layer.groupId ?? null);
    const from = ev.transformParent(layer);
    const next = ev.layer(parentId) ?? ev.layer(groupId);
    if ((layer.parentId ?? null) !== parentId) markScriptOverride(layer, 'layer.parentId');
    if ((layer.groupId ?? null) !== groupId) markScriptOverride(layer, 'layer.groupId');
    layer.parentId = parentId;
    layer.groupId = groupId;
    if (from === next || from?.id === next?.id) continue;
    // while a parent is scaled to nothing there is no place to keep: use a moment when it is not
    const times = [compTime, ...[from, next].flatMap((l) => (l ? layerKeyframeTimes(l) : []))];
    const time = times.find((t) => !singular(world(from, t)) && !singular(world(next, t)));
    if (time === undefined) continue;
    transformLayer(layer, M.multiply(M.invert(world(next, time)), world(from, time)), ev.localTime(layer, time));
    const depth = (from ? ev.worldDepth(from, time) : 0) - (next ? ev.worldDepth(next, time) : 0);
    if (Math.abs(depth) > 1e-6) {
      mapNumber((layer.transform.depth ??= { value: 0 }), (z) => z + depth);
      markScriptOverride(layer, 'transform.depth');
    }
  }
}

/** What a property goes back to on reset: the value a new layer would have in this place. */
export function resetValue(comp: Composition, layer: Layer, path: string): PropValue | undefined {
  const d = getPropDescriptor(layer, path);
  if (!d) return undefined;
  const middle: Vec2 = [comp.width / 2, comp.height / 2];
  const own = (key: string) => evaluateProp(layer.transform[key], 0, 'vec2', middle) as Vec2;
  if (layer.type === 'group' && path === 'transform.anchor') return own('position');
  if (path.startsWith('transform.position')) {
    // a group rests where its anchor is, a layer that follows another one sits on it
    const follows = findLayer(comp, layer.parentId);
    const rest = layer.type === 'group' ? own('anchor') : follows && follows.type !== 'group' ? ([0, 0] as Vec2) : middle;
    return path.endsWith('X') ? rest[0] : path.endsWith('Y') ? rest[1] : rest;
  }
  const key = path.startsWith('props.') ? path.slice(6) : '';
  return cloneValue(propDefaults(layer.type, comp)[key] ?? descriptorDefault(d));
}

/* ---------------------------------------------------------------- selections */

/** The given layers together with everything inside the groups among them. */
export function withMembers(comp: Composition, ids: Iterable<string>): Set<string> {
  const out = new Set(ids);
  for (let size = -1; size !== out.size; ) {
    size = out.size;
    for (const l of comp.layers) if (l.groupId && out.has(l.groupId)) out.add(l.id);
  }
  return out;
}

/** The given layers without those that are inside another one of them. */
export function selectionRoots(comp: Composition, ids: Iterable<string>): Layer[] {
  const set = new Set(ids);
  const byId = new Map(comp.layers.map((l) => [l.id, l]));
  return comp.layers.filter((l) => {
    if (!set.has(l.id)) return false;
    const seen = new Set([l.id]);
    for (let g = l.groupId; g && !seen.has(g); g = byId.get(g)?.groupId) {
      if (set.has(g)) return false;
      seen.add(g);
    }
    return true;
  });
}

const commonGroup = (layers: Layer[]): string | null => {
  const first = layers[0]?.groupId ?? null;
  return layers.every((l) => (l.groupId ?? null) === first) ? first : null;
};

/* ---------------------------------------------------------------- the stack */

/** Ensure group members directly follow their group (depth-first), fixing invalid references. */
export function normalizeGroups(comp: Composition): void {
  const byId = new Map(comp.layers.map((l) => [l.id, l]));
  for (const l of comp.layers) {
    if (l.groupId) {
      const g = byId.get(l.groupId);
      if (!g || g.type !== 'group' || g.id === l.id) l.groupId = null;
    }
    if (l.parentId && (!byId.has(l.parentId) || l.parentId === l.id)) l.parentId = null;
    if (l.matte && (!byId.has(l.matte.layerId) || l.matte.layerId === l.id)) l.matte = null;
  }
  // break group cycles
  for (const l of comp.layers) {
    const seen = new Set<string>([l.id]);
    let g = l.groupId ? byId.get(l.groupId) : undefined;
    while (g) {
      if (seen.has(g.id)) {
        l.groupId = null;
        break;
      }
      seen.add(g.id);
      g = g.groupId ? byId.get(g.groupId) : undefined;
    }
  }
  // and layers that follow themselves
  for (const l of comp.layers) {
    if (!l.parentId) continue;
    const seen = new Set<string>();
    for (let p = byId.get(l.parentId); p && !seen.has(p.id); p = byId.get(p.parentId ?? '') ?? byId.get(p.groupId ?? '')) {
      if (p.id === l.id) {
        l.parentId = null;
        break;
      }
      seen.add(p.id);
    }
  }
  const members = new Map<string, Layer[]>();
  for (const l of comp.layers) {
    if (!l.groupId) continue;
    const list = members.get(l.groupId);
    if (list) list.push(l);
    else members.set(l.groupId, [l]);
  }
  const out: Layer[] = [];
  const placed = new Set<string>();
  const place = (l: Layer) => {
    if (placed.has(l.id)) return;
    placed.add(l.id);
    out.push(l);
    members.get(l.id)?.forEach(place);
  };
  for (const l of comp.layers) if (!l.groupId) place(l);
  for (const l of comp.layers) place(l);
  comp.layers = out;
}

/**
 * Move layers (by id) to a new stack index. Groups take their members along; members
 * stay in their group unless `to.groupId` names another one (null for the top level).
 */
export function reorderLayers(comp: Composition, ids: string[], targetIndex: number, to: { groupId?: string | null; time?: number } & EvaluatorOptions = {}): void {
  const set = withMembers(comp, ids);
  const order = comp.layers.map((l) => l.id).join();
  const before = comp.layers.slice(0, targetIndex).filter((l) => !set.has(l.id)).length;
  if (to.groupId !== undefined) moveToGroup(comp, ids, to.groupId, to.time, to);
  const rest = comp.layers.filter((l) => !set.has(l.id));
  rest.splice(before, 0, ...comp.layers.filter((l) => set.has(l.id)));
  comp.layers = rest;
  normalizeGroups(comp);
  if (comp.layers.map((l) => l.id).join() !== order) for (const l of comp.layers) if (ids.includes(l.id)) markScriptOverride(l, 'layer.order');
}

/** Copy layers together with the links between them. Links to other layers stay as they are. */
export function cloneLayers(layers: Layer[]): { layers: Layer[]; ids: Map<string, string> } {
  const ids = new Map<string, string>();
  const copies = layers.map((l) => {
    const c = cloneLayer(l);
    ids.set(l.id, c.id);
    return c;
  });
  const follow = <T extends string | null | undefined>(id: T): T => (id ? ((ids.get(id) as T | undefined) ?? id) : id);
  for (const c of copies) {
    c.parentId = follow(c.parentId);
    c.groupId = follow(c.groupId);
    if (c.matte) c.matte = { ...c.matte, layerId: follow(c.matte.layerId) };
  }
  return { layers: copies, ids };
}

/** Duplicate layers, groups with their members. Each copy goes right above its original. */
export function duplicateLayers(comp: Composition, ids: Iterable<string>, name: (layer: Layer) => string = (l) => `${l.name} copy`): Layer[] {
  const roots = selectionRoots(comp, ids);
  const all = withMembers(comp, roots.map((l) => l.id));
  const { layers, ids: map } = cloneLayers(comp.layers.filter((l) => all.has(l.id)));
  const byId = new Map(layers.map((l) => [l.id, l]));
  const out: Layer[] = [];
  for (const root of roots) {
    const copy = byId.get(map.get(root.id)!)!;
    copy.name = name(root);
    const inside = new Set([...withMembers(comp, [root.id])].map((id) => map.get(id)));
    comp.layers.splice(comp.layers.indexOf(root), 0, copy, ...layers.filter((l) => l !== copy && inside.has(l.id)));
    out.push(copy);
  }
  normalizeGroups(comp);
  return out;
}

/** Split a layer at comp time into two layers (like Ctrl+Shift+D). Returns the later part. */
export function splitLayer(comp: Composition, layerId: string, compTime: number): Layer | null {
  const layer = findLayer(comp, layerId);
  if (!layer || compTime <= layer.inPoint || compTime >= layer.outPoint) return null;
  const [second] = duplicateLayers(comp, [layerId], (l) => `${l.name} (2)`);
  second.inPoint = compTime;
  layer.outPoint = compTime;
  markScriptOverride(layer, 'layer.timing');
  return second;
}

/** Delete layers, groups with their members. Layers that followed a deleted one stay where they are. Returns what is gone. */
export function deleteLayers(comp: Composition, ids: Iterable<string>, compTime = 0, options: EvaluatorOptions = {}): Layer[] {
  const gone = withMembers(comp, ids);
  reparentLayers(
    comp,
    comp.layers.filter((l) => !gone.has(l.id) && l.parentId && gone.has(l.parentId)),
    { parentId: null },
    compTime,
    options,
  );
  const deleted = comp.layers.filter((l) => gone.has(l.id));
  comp.layers = comp.layers.filter((l) => !gone.has(l.id));
  normalizeGroups(comp);
  return deleted;
}

/* ---------------------------------------------------------------- groups */

/** Middle of the layers' anchor points, in composition space. */
export function layersCenter(comp: Composition, layers: Layer[], compTime = 0, options: EvaluatorOptions = {}): Vec2 {
  const ev = new CompositionEvaluator(null, comp, options);
  const pts = layers.map((l) => M.apply(ev.worldMatrix(l, compTime), ev.transform(l, compTime).anchor));
  if (!pts.length) return [comp.width / 2, comp.height / 2];
  const mid = (i: 0 | 1) => (Math.min(...pts.map((p) => p[i])) + Math.max(...pts.map((p) => p[i]))) / 2;
  return [tidy(mid(0), 100), tidy(mid(1), 100)];
}

/** Put a group's anchor and position on one point (its parent's space): it is then at rest. */
export function setGroupPivot(group: Layer, pivot: Vec2): void {
  group.transform.anchor = { value: [pivot[0], pivot[1]] };
  group.transform.position = { value: [pivot[0], pivot[1]] };
}

export interface GroupInit extends LayerInit {
  /** Point the group turns and scales around (composition space). Default: the middle of its members. */
  pivot?: Vec2;
}

/** Put layers into a new group at the place of the topmost one. Nothing moves on screen. */
export function groupLayers(comp: Composition, ids: Iterable<string>, init: GroupInit = {}, compTime = 0, options: EvaluatorOptions = {}): Layer | null {
  const roots = selectionRoots(comp, ids);
  if (!roots.length) return null;
  const outer = commonGroup(roots);
  const group = createLayer('group', comp, init);
  group.groupId = outer;
  let pivot = init.pivot ?? layersCenter(comp, roots, compTime, options);
  const host = findLayer(comp, outer);
  if (host) {
    const w = new CompositionEvaluator(null, comp, options).worldMatrix(host, compTime);
    if (!singular(w)) pivot = M.apply(M.invert(w), pivot);
  }
  setGroupPivot(group, [tidy(pivot[0], 100), tidy(pivot[1], 100)]);
  comp.layers.splice(comp.layers.indexOf(roots[0]), 0, group);
  reparentLayers(comp, roots, { groupId: group.id }, compTime, options);
  normalizeGroups(comp);
  return group;
}

/** Move layers into a group, or to the top level with null. They keep their place on screen. */
export function moveToGroup(comp: Composition, ids: Iterable<string>, groupId: string | null, compTime = 0, options: EvaluatorOptions = {}): void {
  const target = findLayer(comp, groupId);
  if (groupId && target?.type !== 'group') return;
  const moving = selectionRoots(comp, ids).filter((l) => (l.groupId ?? null) !== groupId && !(groupId && withMembers(comp, [l.id]).has(groupId)));
  reparentLayers(comp, moving, { groupId }, compTime, options);
  normalizeGroups(comp);
}

export interface UngroupResult {
  members: string[];
  /** The group had animation, so it lives on as a null object that the members follow. */
  controller: Layer | null;
  /** What only applied to the group as a whole and is gone now, e.g. "effects". */
  lost: string[];
}

const MOTION = ['position', 'positionX', 'positionY', 'anchor', 'rotation', 'scale', 'skew', 'skewAxis', 'depth'];

/** Dissolve a group. Its position, rotation, scale, opacity and timing pass to its members. */
export function ungroupLayers(comp: Composition, groupId: string, compTime = 0, options: EvaluatorOptions = {}): UngroupResult | null {
  const group = findLayer(comp, groupId);
  if (group?.type !== 'group') return null;
  const members = comp.layers.filter((l) => l.groupId === groupId);
  const lost: string[] = [];
  if (group.effects.some((e) => e.enabled)) lost.push('effects');
  if (group.masks.some((m) => m.mode !== 'none')) lost.push('masks');
  if (group.matte) lost.push('track matte');
  if (group.blendMode !== 'normal') lost.push('blending mode');
  const fade = group.transform.opacity;
  if (varies(fade)) lost.push('opacity animation');
  const alpha = varies(fade) ? 1 : Number(fade?.value ?? 1);
  for (const m of members) {
    if (alpha !== 1) {
      mapNumber((m.transform.opacity ??= { value: 1 }), (v) => v * alpha);
      markScriptOverride(m, 'transform.opacity');
    }
    const start = Math.max(m.inPoint, group.inPoint);
    const end = Math.min(m.outPoint, group.outPoint);
    if (end > start && (start !== m.inPoint || end !== m.outPoint)) {
      m.inPoint = start;
      m.outPoint = end;
      markScriptOverride(m, 'layer.timing');
    }
    if (!group.visible && m.visible) {
      m.visible = false;
      markScriptOverride(m, 'layer.visible');
    }
    if (group.muted && !m.muted) {
      m.muted = true;
      markScriptOverride(m, 'layer.muted');
    }
  }
  const outer = group.groupId ?? null;
  const moves = MOTION.some((k) => varies(group.transform[k]));
  if (moves && members.length) {
    group.type = 'null';
    group.script = null;
    Object.assign(group, { props: {}, effects: [], masks: [], matte: null, blendMode: 'normal' });
    group.transform.opacity = { value: 1 };
    reparentLayers(comp, members, (m) => ({ parentId: m.parentId ?? group.id, groupId: outer }), compTime, options);
  } else {
    const followers = comp.layers.filter((l) => l.parentId === groupId);
    reparentLayers(comp, members, (m) => ({ parentId: m.parentId && m.parentId !== groupId ? m.parentId : (group.parentId ?? null), groupId: outer }), compTime, options);
    reparentLayers(comp, followers.filter((l) => l.parentId === groupId), { parentId: group.parentId ?? null }, compTime, options);
    comp.layers = comp.layers.filter((l) => l.id !== groupId);
  }
  normalizeGroups(comp);
  return { members: members.map((m) => m.id), controller: moves && members.length ? group : null, lost };
}

/* ---------------------------------------------------------------- compositions */

/** Collapse a set of layers into a new composition and replace them with a precomp layer. */
export function precompose(project: Project, comp: Composition, layerIds: Iterable<string>, name = 'Precomp', compTime = 0, options: EvaluatorOptions = {}): Composition {
  const ids = withMembers(comp, layerIds);
  // a matte that nothing else needs moves along with the layer it cuts out
  for (const l of comp.layers) {
    if (ids.has(l.id) && l.matte && !comp.layers.some((o) => !ids.has(o.id) && o.matte?.layerId === l.matte!.layerId)) ids.add(l.matte.layerId);
  }
  const roots = selectionRoots(comp, ids);
  const outer = commonGroup(roots);
  const nested = createComposition({ name, width: comp.width, height: comp.height, fps: comp.fps, duration: comp.duration, background: comp.background });
  nested.transparent = true;
  // what stays behind cannot carry the layers any more, nor the other way round
  const moving = comp.layers.filter((l) => ids.has(l.id));
  const atRoot = new Set(roots.map((l) => l.id));
  reparentLayers(comp, moving, (l) => ({ parentId: l.parentId && ids.has(l.parentId) ? l.parentId : null, groupId: atRoot.has(l.id) ? outer : l.groupId }), compTime, options);
  reparentLayers(comp, comp.layers.filter((l) => !ids.has(l.id) && l.parentId && ids.has(l.parentId)), { parentId: null }, compTime, options);
  const pre = createLayer('precomp', comp, { name, source: { compositionId: nested.id } });
  pre.groupId = outer;
  if (roots.length === 1) for (const l of comp.layers) if (!ids.has(l.id) && l.matte?.layerId === roots[0].id) l.matte = { ...l.matte, layerId: pre.id };
  const first = layerIndex(comp, moving[0]?.id ?? '');
  for (const l of roots) l.groupId = null;
  // scripts go on with their layers in there
  for (const l of moving) if (l.script) l.script = { ...l.script, away: true };
  nested.layers = moving;
  comp.layers = comp.layers.filter((l) => !ids.has(l.id));
  comp.layers.splice(Math.max(0, first), 0, pre);
  normalizeGroups(comp);
  normalizeGroups(nested);
  project.compositions.push(nested);
  return nested;
}

/** How far the camera of a new scene is away from the plane, and its field of view. */
const PLANE_DISTANCE = 7;
const PLANE_FOV = 45;

/**
 * Put layers into space: they get a composition of their own, which a new 3D scene shows on a
 * plane. The plane fills the view of the scene's camera exactly, so everything looks as it did
 * until the plane or the camera is moved. Returns the new layer.
 */
export function putOnPlane(project: Project, comp: Composition, layerIds: Iterable<string>, name = '3D Plane', compTime = 0, options: EvaluatorOptions = {}): Layer {
  const nested = precompose(project, comp, layerIds, name, compTime, options);
  const at = comp.layers.findIndex((l) => l.source?.compositionId === nested.id);
  const pre = comp.layers[at];
  const height = 2 * PLANE_DISTANCE * Math.tan((PLANE_FOV * Math.PI) / 360);
  const size: Vec2 = [roundTo((height * comp.width) / comp.height, 10000), roundTo(height, 10000)];
  // no light and no tone mapping: the colors stay as they are
  const props = { cameraPosition: [0, 0, PLANE_DISTANCE] as Vec3, cameraTarget: [0, 0, 0] as Vec3, fov: PLANE_FOV, toneMapping: 'none' };
  const scene: Layer = { ...createLayer('scene3d', comp, { name, props }), id: pre.id, groupId: pre.groupId };
  scene.objects = [createObject3D('plane', { size, map: nested.id, material: 'basic', color: '#FFFFFF' }, 'Plane')];
  comp.layers[at] = scene;
  return scene;
}

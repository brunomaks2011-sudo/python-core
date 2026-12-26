/**
 * Merging scene-script output into a composition.
 *
 * Scene scripts generate layers that carry a ScriptBinding { scriptId, key, overrides }.
 * When the script runs again, layers are matched by key: the regenerated layer replaces
 * the old one, but every property the user edited visually (recorded in `overrides`)
 * is carried over, together with solo and lock, which scripts know nothing about. Layers the
 * script no longer produces are removed; layers not created by the script are untouched and
 * keep their place in the stack, like layers of the script that were moved by hand.
 * This is what makes code and visual editing coexist non-destructively.
 */
import type { AnimProp, Composition, Layer, Project } from '../model/types';
import { getProp, getPropForEdit } from '../model/query';
import { normalizeGroups } from './hierarchy';
import { markScriptOverride, setSeparatePosition } from './ops';

/** Layer-level fields a user can override on script layers (`layer.<field>` paths). */
export const LAYER_OVERRIDE_FIELDS = ['name', 'blendMode', 'parentId', 'groupId', 'matte', 'effects', 'masks', 'motionBlur', 'orient', 'timing', 'timeRemap', 'objects', 'source', 'order', 'visible', 'muted', 'shy', 'collapsed', 'label', 'notes'] as const;
export type LayerOverrideField = (typeof LAYER_OVERRIDE_FIELDS)[number];

/** Switches, for which missing is the same as off. */
const SWITCHES = ['visible', 'muted', 'motionBlur', 'orient', 'shy', 'collapsed'] as const;

const clone = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

/** Forget overrides (e.g. "Reset to script" in the inspector). Without paths, clears all. */
export function clearScriptOverrides(layer: Layer, paths?: string[]): void {
  if (!layer.script) return;
  layer.script.overrides = paths ? layer.script.overrides.filter((p) => !paths.includes(p)) : [];
}

function copyLayerField(out: Layer, old: Layer, field: string): void {
  switch (field) {
    case 'timing':
      out.inPoint = old.inPoint;
      out.outPoint = old.outPoint;
      out.startTime = old.startTime;
      out.stretch = old.stretch;
      break;
    case 'name':
    case 'blendMode':
    case 'parentId':
    case 'groupId':
    case 'matte':
    case 'effects':
    case 'masks':
    case 'motionBlur':
    case 'orient':
    case 'timeRemap':
    case 'objects':
    case 'source':
    case 'visible':
    case 'muted':
    case 'shy':
    case 'collapsed':
    case 'label':
    case 'notes':
      (out as unknown as Record<string, unknown>)[field] = clone((old as unknown as Record<string, unknown>)[field]);
      break;
  }
}

/**
 * Give items the ids of those they replace: the ones of the same kind and name, or else of
 * the same kind in the same place. Returns new id → old id.
 */
function adoptIds<T extends { id: string; name?: string }>(now: T[], before: T[], kind: (x: T) => string): Map<string, string> {
  const free = new Set(before);
  const ids = new Map<string, string>();
  const adopt = (x: T, o: T | undefined) => {
    if (!o) return;
    free.delete(o);
    ids.set(x.id, o.id);
  };
  for (const x of now) adopt(x, before.find((o) => free.has(o) && kind(o) === kind(x) && o.name === x.name));
  now.forEach((x, i) => {
    const o = before[i];
    if (!ids.has(x.id) && o && free.has(o) && kind(o) === kind(x)) adopt(x, o);
  });
  for (const x of now) x.id = ids.get(x.id) ?? x.id;
  return ids;
}

/** Effects, masks and objects keep their ids across runs, so that selections, diagnostics
 * and override paths (which embed those ids) stay valid. */
function adoptChildIds(out: Layer, old: Layer): void {
  adoptIds(out.effects, old.effects, (e) => e.type);
  adoptIds(out.masks, old.masks, () => 'mask');
  const ids = adoptIds(out.objects ?? [], old.objects ?? [], (o) => o.kind);
  for (const o of out.objects ?? []) if (o.parentId) o.parentId = ids.get(o.parentId) ?? o.parentId;
}

function mergeLayer(old: Layer, gen: Layer): Layer {
  const out: Layer = { ...gen, id: old.id, solo: old.solo, locked: old.locked };
  adoptChildIds(out, old);
  const overrides = [...(old.script?.overrides ?? [])];
  // an edited position keeps the form it was edited in (one path, or separate X and Y)
  if (overrides.some((p) => p.startsWith('transform.position'))) setSeparatePosition(out, !!old.separatePosition);
  for (const path of overrides) {
    if (path.startsWith('layer.')) {
      copyLayerField(out, old, path.slice(6));
      continue;
    }
    const src = getProp(old, path);
    if (!src) continue;
    const dst = getPropForEdit(out, path, () => clone(src));
    if (dst && dst !== src) {
      const copy = clone(src) as AnimProp;
      for (const k of Object.keys(dst)) delete (dst as unknown as Record<string, unknown>)[k];
      Object.assign(dst, copy);
    }
  }
  out.script = { scriptId: gen.script!.scriptId, key: gen.script!.key, overrides };
  return out;
}

/** Structural equality in which missing, undefined and null entries are the same. */
export function sameData(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a == null || b == null) return a == null && b == null;
  if (typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => sameData(x, b[i]));
  const x = a as Record<string, unknown>;
  const y = b as Record<string, unknown>;
  return [...new Set([...Object.keys(x), ...Object.keys(y)])].every((k) => sameData(x[k], y[k]));
}

/**
 * Record every difference between two versions of the project as user overrides on the
 * script-generated layers concerned. Macros edit layers without going through the UI
 * actions that normally do this; without it the next run of the scene script would undo
 * their work.
 */
export function recordScriptOverrides(before: Pick<Project, 'compositions'>, after: Pick<Project, 'compositions'>): void {
  const old = new Map<string, Layer>();
  for (const c of before.compositions) for (const l of c.layers) if (l.script) old.set(l.id, l);
  if (!old.size) return;
  for (const c of after.compositions) {
    for (const l of c.layers) {
      const o = l.script ? old.get(l.id) : undefined;
      if (!o) continue;
      const props = (base: string, a: Record<string, unknown>, b: Record<string, unknown>) => {
        for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) if (!sameData(a[k], b[k])) markScriptOverride(l, `${base}.${k}`);
      };
      /** Compare item by item while the list itself is unchanged, else override the list. */
      const list = <T extends { id: string }>(field: 'effects' | 'masks' | 'objects', a: T[], b: T[], props_: (x: T) => Record<string, unknown>, rest: (x: T) => unknown) => {
        if (a.length !== b.length || a.some((x, i) => x.id !== b[i].id || !sameData(rest(x), rest(b[i])))) markScriptOverride(l, `layer.${field}`);
        else a.forEach((x, i) => props(`${field}.${x.id}`, props_(x), props_(b[i])));
      };
      props('transform', o.transform, l.transform);
      props('props', o.props, l.props);
      if (!!o.separatePosition !== !!l.separatePosition) for (const k of ['position', 'positionX', 'positionY']) markScriptOverride(l, `transform.${k}`);
      if (o.inPoint !== l.inPoint || o.outPoint !== l.outPoint || o.startTime !== l.startTime || o.stretch !== l.stretch) markScriptOverride(l, 'layer.timing');
      for (const f of ['name', 'blendMode', 'parentId', 'groupId', 'matte', 'timeRemap', 'source', 'label'] as const) if (!sameData(o[f], l[f])) markScriptOverride(l, `layer.${f}`);
      for (const f of SWITCHES) if (!!o[f] !== !!l[f]) markScriptOverride(l, `layer.${f}`);
      if ((o.notes ?? '') !== (l.notes ?? '')) markScriptOverride(l, 'layer.notes');
      list('effects', o.effects, l.effects, (e) => e.params, ({ params: _p, ...e }) => e);
      list('masks', o.masks, l.masks, ({ path, feather, opacity }) => ({ path, feather, opacity }), ({ path: _a, feather: _b, opacity: _c, ...m }) => m);
      list('objects', o.objects ?? [], l.objects ?? [], (x) => x.props, ({ props: _p, ...x }) => x);
    }
  }
}

/**
 * The stack after a run. Layers of the script are in the order the script gives them. What was put between
 * them by hand stays below the same neighbor, or at the top or the bottom if that is where it was.
 */
function mergeOrder(before: Layer[], made: Layer[]): Layer[] {
  const byId = new Map(made.map((l) => [l.id, l]));
  const ordered = made.filter((l) => !l.script!.overrides.includes('layer.order'));
  const ids = new Set(ordered.map((l) => l.id));
  let left = before.filter((l) => ids.has(l.id)).length;
  const top: Layer[] = [];
  const bottom: Layer[] = [];
  const below = new Map<string, Layer[]>();
  let neighbor: Layer[] | null = null;
  for (const l of before) {
    if (ids.has(l.id)) {
      below.set(l.id, (neighbor = []));
      left--;
    } else (!left ? bottom : (neighbor ?? top)).push(byId.get(l.id) ?? l);
  }
  return [...top, ...ordered.flatMap((l) => [l, ...(below.get(l.id) ?? [])]), ...bottom];
}

export interface MergeStats {
  added: number;
  updated: number;
  removed: number;
}

/**
 * Replace the layers of `scriptId` in `comp` by `generated` (top-first order), keeping
 * user overrides. Generated layers must carry `script` bindings with unique keys.
 */
export function mergeScriptLayers(comp: Composition, scriptId: string, generated: Layer[]): MergeStats {
  const existing = new Map<string, Layer>();
  for (const l of comp.layers) if (l.script?.scriptId === scriptId) existing.set(l.script.key, l);
  const stats: MergeStats = { added: 0, updated: 0, removed: 0 };
  const idMap = new Map<string, string>();
  const result: Layer[] = [];
  const seen = new Set<string>();
  for (const g of generated) {
    const key = g.script?.key;
    if (!key || seen.has(key)) continue;
    seen.add(key);
    g.script = { scriptId, key, overrides: [] };
    const old = existing.get(key);
    if (old && old.type === g.type) {
      idMap.set(g.id, old.id);
      result.push(mergeLayer(old, g));
      existing.delete(key);
      stats.updated++;
    } else {
      result.push(g);
      stats.added++;
    }
  }
  stats.removed = existing.size;
  const removedIds = new Set([...existing.values()].map((l) => l.id));
  const remap = (id: string | null | undefined) => (id ? (idMap.get(id) ?? id) : id);
  for (const l of result) {
    l.parentId = remap(l.parentId) ?? null;
    l.groupId = remap(l.groupId) ?? null;
    if (l.matte) l.matte = { ...l.matte, layerId: remap(l.matte.layerId)! };
  }
  comp.layers = mergeOrder(comp.layers.filter((l) => !removedIds.has(l.id)), result);
  // drop references to layers that no longer exist
  const alive = new Set(comp.layers.map((l) => l.id));
  for (const l of comp.layers) {
    if (l.parentId && (!alive.has(l.parentId) || removedIds.has(l.parentId))) l.parentId = null;
    if (l.groupId && !alive.has(l.groupId)) l.groupId = null;
    if (l.matte && !alive.has(l.matte.layerId)) l.matte = null;
  }
  normalizeGroups(comp);
  return stats;
}

/** Remove every layer generated by a script (e.g. when the script is deleted). */
export function removeScriptLayers(comp: Composition, scriptId: string): number {
  return mergeScriptLayers(comp, scriptId, []).removed;
}

/** Detach layers from their script so they become ordinary, hand-editable layers. */
export function bakeScriptLayers(comp: Composition, scriptId: string): number {
  let n = 0;
  for (const l of comp.layers) {
    if (l.script?.scriptId === scriptId) {
      l.script = null;
      n++;
    }
  }
  return n;
}

/**
 * Merging scene-script output into a project.
 *
 * Scene scripts generate layers that carry a ScriptBinding { scriptId, key, overrides }.
 * When the script runs again, layers are matched by key: the regenerated layer replaces
 * the old one, but every property the user edited visually (recorded in `overrides`)
 * is carried over, together with solo and lock, which scripts know nothing about. Layers the
 * script no longer produces are removed; layers not created by the script are untouched and
 * keep their place in the stack, like layers of the script that were moved by hand. Layers that
 * were pre-composed are updated in the composition they are in now, and what was deleted or
 * detached by hand is not made again (`Script.released`).
 * This is what makes code and visual editing coexist non-destructively.
 */
import type { AnimProp, Composition, Layer, Project, Script, ScriptBinding } from '../model/types';
import { getProp, getPropForEdit } from '../model/query';
import { normalizeGroups, reparentLayers } from './hierarchy';
import { markScriptOverride, setSeparatePosition } from './ops';

/** Layer-level fields a user can override on script layers (`layer.<field>` paths). */
export const LAYER_OVERRIDE_FIELDS = ['name', 'blendMode', 'parentId', 'groupId', 'matte', 'effects', 'masks', 'motionBlur', 'orient', 'timing', 'timeRemap', 'objects', 'source', 'order', 'visible', 'muted', 'shy', 'collapsed', 'label', 'notes'] as const;
export type LayerOverrideField = (typeof LAYER_OVERRIDE_FIELDS)[number];

/** Switches, for which missing is the same as off. */
const SWITCHES = ['visible', 'muted', 'motionBlur', 'orient', 'shy', 'collapsed'] as const;

const clone = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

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
 * The items with the ids of those they replace: the ones of the same kind and name, or else of
 * the same kind in the same place. `ids` leads from new ids to old ones.
 */
function adoptIds<T extends { id: string; name?: string }>(now: T[], before: T[], kind: (x: T) => string): { items: T[]; ids: Map<string, string> } {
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
  return { items: now.map((x) => (ids.has(x.id) ? { ...x, id: ids.get(x.id)! } : x)), ids };
}

/** Effects, masks and objects keep their ids across runs, so that selections, diagnostics
 * and override paths (which embed those ids) stay valid. */
function adoptChildIds(out: Layer, old: Layer): void {
  out.effects = adoptIds(out.effects, old.effects, (e) => e.type).items;
  out.masks = adoptIds(out.masks, old.masks, () => 'mask').items;
  if (!out.objects) return;
  const { items, ids } = adoptIds(out.objects, old.objects ?? [], (o) => o.kind);
  out.objects = items.map((o) => (o.parentId && ids.has(o.parentId) ? { ...o, parentId: ids.get(o.parentId) } : o));
}

/** `gen` stays as it is: the result of one run is merged many times while a control is dragged. */
function mergeLayer(old: Layer, gen: Layer): Layer {
  const overrides = [...(old.script?.overrides ?? [])];
  const out: Layer = { ...(overrides.length ? clone(gen) : gen), id: old.id, solo: old.solo, locked: old.locked };
  adoptChildIds(out, old);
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
 * Scripts leave these layers to the user from now on: they were deleted by hand (`gone`), or live on
 * as ordinary layers. Without a note of it the next run would make them again.
 */
export function releaseFromScripts(project: Pick<Project, 'scripts'>, layers: Iterable<Pick<Layer, 'id' | 'script'>>, gone: boolean): void {
  const keys = new Map<string, Record<string, string | null>>();
  for (const { id, script } of layers) if (script) keys.set(script.scriptId, Object.assign(keys.get(script.scriptId) ?? {}, { [script.key]: gone ? null : id }));
  if (!project.scripts.some((s) => keys.has(s.id))) return;
  project.scripts = project.scripts.map((s) => (keys.has(s.id) ? { ...s, released: { ...s.released, ...keys.get(s.id) } } : s));
}

/**
 * Record every difference between two versions of the project as edits by the user on the
 * script-generated layers concerned. Macros edit layers without going through the UI
 * actions that normally do this; without it the next run of the scene script would undo
 * their work.
 */
export function recordScriptOverrides(before: Pick<Project, 'compositions'>, after: Pick<Project, 'compositions' | 'scripts'>, same: (a: unknown, b: unknown) => boolean = sameData): void {
  const old = new Map<string, Layer>();
  for (const c of before.compositions) for (const l of c.layers) if (l.script) old.set(l.id, l);
  if (!old.size) return;
  const now = new Map(after.compositions.flatMap((c) => c.layers).map((l) => [l.id, l]));
  // unless the composition was deleted that the script works in
  const at = new Map(after.scripts.filter((s) => after.compositions.some((c) => c.id === s.compositionId)).map((s) => [s.id, s]));
  const taken = [...old.values()].filter((l) => !now.get(l.id)?.script && at.has(l.script!.scriptId));
  releaseFromScripts(after, taken.filter((l) => !now.has(l.id)), true);
  releaseFromScripts(after, taken.filter((l) => now.has(l.id)), false);
  for (const c of after.compositions) {
    for (const l of c.layers) {
      const o = l.script ? old.get(l.id) : undefined;
      if (!o) continue;
      const props = (base: string, a: Record<string, unknown>, b: Record<string, unknown>) => {
        for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) if (!same(a[k], b[k])) markScriptOverride(l, `${base}.${k}`);
      };
      /** Compare item by item while the list itself is unchanged, else override the list. */
      const list = <T extends { id: string }>(field: 'effects' | 'masks' | 'objects', a: T[], b: T[], props_: (x: T) => Record<string, unknown>, rest: (x: T) => unknown) => {
        if (a.length !== b.length || a.some((x, i) => x.id !== b[i].id || !same(rest(x), rest(b[i])))) markScriptOverride(l, `layer.${field}`);
        else a.forEach((x, i) => props(`${field}.${x.id}`, props_(x), props_(b[i])));
      };
      props('transform', o.transform, l.transform);
      props('props', o.props, l.props);
      if (!!o.separatePosition !== !!l.separatePosition) for (const k of ['position', 'positionX', 'positionY']) markScriptOverride(l, `transform.${k}`);
      if ((['inPoint', 'outPoint', 'startTime', 'stretch'] as const).some((k) => !same(o[k], l[k]))) markScriptOverride(l, 'layer.timing');
      for (const f of ['name', 'blendMode', 'parentId', 'groupId', 'matte', 'timeRemap', 'source', 'label'] as const) if (!same(o[f], l[f])) markScriptOverride(l, `layer.${f}`);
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
  const here = new Set(before.map((l) => l.id));
  const ordered = made.filter((l) => !here.has(l.id) || !l.script!.overrides.includes('layer.order'));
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

/** What a run needs to know about the script. */
type Maker = Pick<Script, 'id' | 'compositionId' | 'released'>;

/** The generated layers that a script leaves out: deleted by hand, or new ones for a group that was deleted with all that was in it. */
function deletedByHand(generated: Layer[], released: ReadonlyMap<string, string | null>, exists: (l: Layer) => boolean): (l: Layer) => boolean {
  const byId = new Map(generated.map((g) => [g.id, g]));
  /** Groups with something in them that is still there. If such a one is gone, it was ungrouped. */
  const alive = new Set(generated.filter(exists).map((g) => g.groupId));
  const gone = (l: Layer, depth = 0): boolean => {
    const fate = released.get(l.script!.key);
    if (fate !== undefined) return fate === null;
    const group = byId.get(l.groupId ?? '');
    return !exists(l) && !!group && depth < 64 && !alive.has(group.id) && gone(group, depth + 1);
  };
  return gone;
}

/**
 * Replace the layers of a script by `generated` (top-first order), which carry `script` bindings
 * with unique keys. What was changed by hand stays: properties, the composition that a layer was
 * put into, and that a layer is gone. If `project` is an earlier state than the one that is seen,
 * `seen` are the layers of the script now.
 */
export function mergeScriptLayers(project: Pick<Project, 'compositions'>, script: Maker, generated: Layer[], seen?: Layer[]): MergeStats {
  const stats: MergeStats = { added: 0, updated: 0, removed: 0 };
  const target = project.compositions.find((c) => c.id === script.compositionId);
  if (!target) return stats;
  const mine = (l: Layer) => l.script?.scriptId === script.id;
  const existing = new Map<string, { layer: Layer; home: Composition }>();
  // the target counts last. A layer of an earlier target moves to the one of now
  for (const c of [...project.compositions.filter((x) => x.id !== target.id), target]) {
    for (const l of c.layers) if (mine(l)) existing.set(l.script!.key, { layer: l, home: l.script!.away ? c : target });
  }
  const exists = (l: Layer) => existing.has(l.script!.key);
  const now = new Map((seen ?? [...existing.values()].map((x) => x.layer)).map((l) => [l.script!.key, l]));
  const keys = new Set<string>();
  generated = generated.filter((g) => g.script?.key && !keys.has(g.script.key) && keys.add(g.script.key));

  const released = new Map(Object.entries(script.released ?? {}));
  const gone = deletedByHand(generated, released, exists);
  const lost = new Set(generated.filter((g) => gone(g)).map((g) => g.id));
  if (lost.size) {
    // what followed a deleted layer stays where the script puts it
    const loose = (g: Layer) => !!g.parentId && lost.has(g.parentId);
    generated = generated.map((g) => (loose(g) ? clone(g) : g));
    reparentLayers({ ...target, layers: generated }, generated.filter(loose), { parentId: null });
  }

  const byId = new Map(generated.map((g) => [g.id, g]));
  /** New layers go where the group is that they belong to, or else the layer that they follow. */
  const homeOf = (g: Layer | undefined, depth = 0): Composition => (g && depth < 64 ? (existing.get(g.script!.key)?.home ?? homeOf(byId.get(g.groupId || g.parentId || ''), depth + 1)) : target);
  /** Ids in `generated` → ids in the project. */
  const ids = new Map<string, string>();
  const made = new Map<Composition, Layer[]>(project.compositions.map((c) => [c, []]));
  for (const g of generated) {
    const { key } = g.script!;
    const own = released.get(key);
    if (own) ids.set(g.id, own);
    if (own || lost.has(g.id)) continue;
    const old = [existing.get(key)?.layer, now.get(key)].find((l) => l?.type === g.type);
    const home = homeOf(g);
    const layer = old ? mergeLayer(old, g) : { ...g };
    layer.script = { scriptId: script.id, key, overrides: old ? layer.script!.overrides : [], ...(home !== target && { away: true }) };
    stats[now.delete(key) ? 'updated' : 'added']++;
    ids.set(g.id, layer.id);
    made.get(home)!.push(layer);
  }
  stats.removed = now.size;

  const follow = (id: string | null | undefined) => (id ? (ids.get(id) ?? id) : null);
  for (const [c, layers] of made) {
    if (!layers.length && !c.layers.some(mine)) continue;
    for (const l of layers) {
      l.parentId = follow(l.parentId);
      l.groupId = follow(l.groupId);
      if (l.matte) l.matte = { ...l.matte, layerId: follow(l.matte.layerId)! };
    }
    const kept = new Set(layers.map((l) => l.id));
    c.layers = mergeOrder(c.layers.filter((l) => !mine(l) || kept.has(l.id)), layers);
    // drop references to layers that no longer exist, or not here
    const alive = new Set(c.layers.map((l) => l.id));
    for (const l of c.layers) {
      if (l.parentId && !alive.has(l.parentId)) l.parentId = null;
      if (l.groupId && !alive.has(l.groupId)) l.groupId = null;
      if (l.matte && !alive.has(l.matte.layerId)) l.matte = null;
    }
    normalizeGroups(c);
  }

  // what the script stops making, it may make again later
  const left = [...released].filter(([key]) => keys.has(key));
  if (!left.length) delete script.released;
  else if (left.length < released.size) script.released = Object.fromEntries(left);
  return stats;
}

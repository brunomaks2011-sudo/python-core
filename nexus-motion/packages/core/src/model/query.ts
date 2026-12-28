/**
 * Lookups and property-path addressing.
 *
 * Property paths (stable across renames, used by the timeline, scripts, expressions
 * and script overrides):
 *   transform.<key>            layer.transform[key]
 *   props.<key>                layer.props[key]
 *   effects.<effectId>.<param> layer.effects[i].params[param]
 *   masks.<maskId>.<field>     field ∈ path | feather | opacity
 *   objects.<objectId>.<key>   scene3d object property
 *   timeRemap                  layer.timeRemap
 */
import type { AnimProp, Composition, Effect, ID, Layer, Mask, Object3D, Project, PropValue, ValueType } from './types';
import { effectParamDescriptors } from '../registry/effects';
import { layerPropDescriptors, TRANSFORM_PROPS } from '../registry/layerTypes';
import { object3DDescriptors } from '../registry/objects3d';
import type { PropertyDescriptor } from '../registry/descriptors';
import { isContinuous } from '../animation/interpolate';
import { hasExpression } from '../animation/keyframes';

export function findComposition(project: Project, id: string | null | undefined): Composition | undefined {
  if (!id) return undefined;
  return project.compositions.find((c) => c.id === id);
}

/**
 * The composition that one enters through a layer: that of a precomp layer, or the only one on
 * the objects of a 3D scene. With `objectId` it is the one on that object.
 */
export function compositionIn(project: Pick<Project, 'compositions'>, layer: Layer, objectId?: ID): Composition | undefined {
  if (layer.type === 'precomp') return project.compositions.find((c) => c.id === layer.source?.compositionId);
  const maps = (layer.objects ?? []).filter((o) => !objectId || o.id === objectId).map((o) => o.props.map?.value);
  const shown = project.compositions.filter((c) => maps.includes(c.id));
  return shown.length === 1 ? shown[0] : undefined;
}

/** Whether there can be sound in a layer, so that muting it makes sense. */
export function layerCanSound(layer: Pick<Layer, 'type' | 'objects'>): boolean {
  if (layer.type === 'scene3d') return !!layer.objects?.some((o) => o.props.map?.value);
  return layer.type === 'audio' || layer.type === 'video' || layer.type === 'precomp' || layer.type === 'group';
}

const indexes = new WeakMap<readonly Layer[], Map<string, Layer>>();

export function findLayer(comp: Composition, id: string | null | undefined): Layer | undefined {
  if (!id) return undefined;
  const { layers } = comp;
  // the studio freezes its projects: lists that never change are worth an index
  if (layers.length < 16 || !Object.isFrozen(layers)) return layers.find((l) => l.id === id);
  let index = indexes.get(layers);
  if (!index) {
    index = new Map();
    for (const l of layers) if (!index.has(l.id)) index.set(l.id, l);
    indexes.set(layers, index);
  }
  return index.get(id);
}

export function findLayerAnywhere(project: Project, id: string): { comp: Composition; layer: Layer } | undefined {
  for (const comp of project.compositions) {
    const layer = comp.layers.find((l) => l.id === id);
    if (layer) return { comp, layer };
  }
  return undefined;
}

export function findLayerByName(comp: Composition, name: string): Layer | undefined {
  return comp.layers.find((l) => l.name === name);
}

export interface ParsedPath {
  kind: 'transform' | 'props' | 'effects' | 'masks' | 'objects' | 'timeRemap';
  ownerId?: string;
  key: string;
}

export function parsePropPath(path: string): ParsedPath | null {
  const parts = path.split('.');
  switch (parts[0]) {
    case 'transform':
    case 'props':
      return parts.length === 2 ? { kind: parts[0], key: parts[1] } : null;
    case 'effects':
    case 'masks':
    case 'objects':
      return parts.length === 3 ? { kind: parts[0], ownerId: parts[1], key: parts[2] } : null;
    case 'timeRemap':
      return { kind: 'timeRemap', key: 'timeRemap' };
    default:
      return null;
  }
}

export function getProp(layer: Layer, path: string): AnimProp | undefined {
  const p = parsePropPath(path);
  if (!p) return undefined;
  switch (p.kind) {
    case 'transform':
      return layer.transform[p.key];
    case 'props':
      return layer.props[p.key];
    case 'effects':
      return layer.effects.find((e) => e.id === p.ownerId)?.params[p.key];
    case 'masks': {
      const m = layer.masks.find((x) => x.id === p.ownerId);
      if (!m) return undefined;
      return (m as unknown as Record<string, AnimProp>)[p.key];
    }
    case 'objects':
      return layer.objects?.find((o) => o.id === p.ownerId)?.props[p.key];
    case 'timeRemap':
      return layer.timeRemap ?? undefined;
  }
}

/** Mutable access for immer drafts. Creates the transform/props entry if missing. */
export function getPropForEdit(layer: Layer, path: string, create?: () => AnimProp): AnimProp | undefined {
  const p = parsePropPath(path);
  if (!p) return undefined;
  const ensure = (rec: Record<string, AnimProp>) => {
    if (!rec[p.key] && create) rec[p.key] = create();
    return rec[p.key];
  };
  switch (p.kind) {
    case 'transform':
      return ensure(layer.transform);
    case 'props':
      return ensure(layer.props);
    case 'effects': {
      const e = layer.effects.find((x) => x.id === p.ownerId);
      return e ? ensure(e.params) : undefined;
    }
    case 'masks': {
      const m = layer.masks.find((x) => x.id === p.ownerId);
      return m ? (m as unknown as Record<string, AnimProp>)[p.key] : undefined;
    }
    case 'objects': {
      const o = layer.objects?.find((x) => x.id === p.ownerId);
      return o ? ensure(o.props) : undefined;
    }
    case 'timeRemap':
      if (!layer.timeRemap && create) layer.timeRemap = { ...(create() as AnimProp<number>), enabled: true };
      return layer.timeRemap ?? undefined;
  }
}

const MASK_DESCRIPTORS: Record<string, PropertyDescriptor> = {
  path: { key: 'path', label: 'Mask Path', type: 'path', default: { closed: true, vertices: [] } },
  feather: { key: 'feather', label: 'Mask Feather', type: 'number', default: 0, min: 0, unit: 'px' },
  opacity: { key: 'opacity', label: 'Mask Opacity', type: 'number', default: 1, min: 0, max: 1, display: 'percent' },
};

const TIME_REMAP_DESCRIPTOR: PropertyDescriptor = { key: 'timeRemap', label: 'Time Remap', type: 'number', default: 0, unit: 's', min: 0 };

export function getPropDescriptor(layer: Layer, path: string): PropertyDescriptor | undefined {
  const p = parsePropPath(path);
  if (!p) return undefined;
  switch (p.kind) {
    case 'transform':
      return TRANSFORM_PROPS.find((d) => d.key === p.key);
    case 'props':
      return layerPropDescriptors(layer).find((d) => d.key === p.key);
    case 'effects': {
      const e = layer.effects.find((x) => x.id === p.ownerId);
      return e ? effectParamDescriptors(e).find((d) => d.key === p.key) : undefined;
    }
    case 'masks':
      return MASK_DESCRIPTORS[p.key];
    case 'objects': {
      const o = layer.objects?.find((x) => x.id === p.ownerId);
      return o ? object3DDescriptors(o.kind).find((d) => d.key === p.key) : undefined;
    }
    case 'timeRemap':
      return TIME_REMAP_DESCRIPTOR;
  }
}

export function getPropType(layer: Layer, path: string): ValueType {
  return getPropDescriptor(layer, path)?.type ?? 'number';
}

/** How expressions call the parts of a transform that have another name there. */
const TRANSFORM_NAMES: Record<string, string> = { anchor: 'anchorPoint', positionX: 'xPosition', positionY: 'yPosition' };
const MASK_NAMES: Record<string, string> = { path: 'maskPath', feather: 'maskFeather', opacity: 'maskOpacity' };

/** The way to a property in an expression of the same composition: `thisComp.layer("Title").opacity`. */
export function propReference(comp: Composition, layer: Layer, path: string): string | null {
  const p = parsePropPath(path);
  if (!p) return null;
  /** By name; by number if another one before it has the same name. */
  const pick = <T extends { id: string }>(all: T[], id: string | undefined, name: (item: T) => string): string => {
    const at = all.findIndex((x) => x.id === id);
    return at < 0 || all.findIndex((x) => name(x) === name(all[at])) !== at ? String(at + 1) : JSON.stringify(name(all[at]));
  };
  const from = `thisComp.layer(${pick(comp.layers, layer.id, (l) => l.name)})`;
  switch (p.kind) {
    case 'transform':
      return `${from}.${TRANSFORM_NAMES[p.key] ?? p.key}`;
    case 'props':
      return `${from}.props.${p.key}`;
    case 'effects':
      return `${from}.effect(${pick(layer.effects, p.ownerId, (e) => e.name ?? e.type)})(${JSON.stringify(p.key)})`;
    case 'masks':
      return `${from}.mask(${pick(layer.masks, p.ownerId, (m) => m.name)}).${MASK_NAMES[p.key] ?? p.key}`;
    case 'objects':
      return `${from}.object(${pick(layer.objects ?? [], p.ownerId, (o) => o.name)}).${p.key}`;
    case 'timeRemap':
      return `${from}.timeRemap`;
  }
}

export interface PropEntry {
  path: string;
  prop: AnimProp;
  descriptor: PropertyDescriptor;
  /** Group label shown in the timeline/inspector. */
  group: string;
}

/** Enumerate every animatable property of a layer in display order. */
export function listLayerProps(layer: Layer): PropEntry[] {
  const out: PropEntry[] = [];
  for (const d of TRANSFORM_PROPS) {
    // A layer has either one position or separate X/Y tracks, never both.
    const axis = d.key === 'positionX' || d.key === 'positionY';
    if (axis ? !layer.separatePosition : d.key === 'position' && layer.separatePosition) continue;
    const prop = layer.transform[d.key];
    if (prop) out.push({ path: `transform.${d.key}`, prop, descriptor: axis ? { ...d, hidden: false } : d, group: 'Transform' });
  }
  for (const d of layerPropDescriptors(layer)) {
    const prop = layer.props[d.key];
    if (prop) out.push({ path: `props.${d.key}`, prop, descriptor: d, group: d.group ?? 'Contents' });
  }
  for (const m of layer.masks) {
    for (const k of ['path', 'feather', 'opacity'] as const) out.push({ path: `masks.${m.id}.${k}`, prop: m[k] as AnimProp, descriptor: MASK_DESCRIPTORS[k], group: `Mask: ${m.name}` });
  }
  for (const e of layer.effects) {
    for (const d of effectParamDescriptors(e)) {
      const prop = e.params[d.key];
      if (prop) out.push({ path: `effects.${e.id}.${d.key}`, prop, descriptor: d, group: `Effect: ${e.name ?? e.type}` });
    }
  }
  for (const o of layer.objects ?? []) {
    for (const d of object3DDescriptors(o.kind)) {
      const prop = o.props[d.key];
      if (prop) out.push({ path: `objects.${o.id}.${d.key}`, prop, descriptor: d, group: `3D: ${o.name}` });
    }
  }
  if (layer.timeRemap?.enabled) out.push({ path: 'timeRemap', prop: layer.timeRemap, descriptor: TIME_REMAP_DESCRIPTOR, group: 'Time' });
  return out;
}

/** What a switch or a choice is at some time: with keyframes or an expression it can be several things. */
function choices({ prop, descriptor }: PropEntry): PropValue[] {
  if (isContinuous(descriptor.type)) return [prop.value];
  if (hasExpression(prop)) return descriptor.type === 'boolean' ? [true, false] : (descriptor.options?.map((o) => o.value) ?? [prop.value]);
  return prop.keyframes?.length ? [...new Set(prop.keyframes.map((k) => k.value))] : [prop.value];
}

/** The entries that matter with the settings the layer has: no corner radius for a circle, for example. */
export function shownLayerProps(layer: Layer): PropEntry[] {
  const all = listLayerProps(layer);
  const owner = (path: string) => path.slice(0, path.lastIndexOf('.'));
  /** Every mix of settings that there is over time, by owner. */
  const mixes = new Map<string, Array<Record<string, PropValue>>>();
  for (const e of all) {
    const o = owner(e.path);
    const mix = mixes.get(o) ?? [{}];
    const [first, ...others] = choices(e);
    const more = mix.length * (others.length + 1) <= 256 ? others.flatMap((v) => mix.map((m) => ({ ...m, [e.descriptor.key]: v }))) : [];
    for (const m of mix) m[e.descriptor.key] = first;
    mixes.set(o, [...mix, ...more]);
  }
  return all.filter(({ path, descriptor: d }) => !d.hidden && (!d.showIf || mixes.get(owner(path))!.some(d.showIf)));
}

export function findEffect(layer: Layer, id: string): Effect | undefined {
  return layer.effects.find((e) => e.id === id);
}
export function findMask(layer: Layer, id: string): Mask | undefined {
  return layer.masks.find((m) => m.id === id);
}
export function findObject(layer: Layer, id: string): Object3D | undefined {
  return layer.objects?.find((o) => o.id === id);
}

/** Layers whose output feeds a track matte (rendered off-screen, hidden in the stack). */
export function matteSourceIds(comp: Composition): Set<string> {
  const s = new Set<string>();
  for (const l of comp.layers) if (l.matte?.layerId) s.add(l.matte.layerId);
  return s;
}

/**
 * The texts among the values of a layer, with the keys of their properties. Some of them name
 * a file or a composition: the texture of a 3D object, the map of an effect, a font.
 */
export function textValues(layer: Layer): Array<[key: string, holder: { value: string }]> {
  const records = [layer.props, ...layer.effects.map((e) => e.params), ...(layer.objects ?? []).map((o) => o.props)];
  const values = records.flatMap(Object.entries).flatMap(([key, p]) => [p, ...(p.keyframes ?? [])].map((x) => [key, x] as [string, { value: PropValue }]));
  return values.filter((v): v is [string, { value: string }] => typeof v[1].value === 'string');
}

/** What a layer may show of the project: the ids of compositions are among these. */
export const namesIn = (layer: Layer): string[] => [...(layer.source?.compositionId ? [layer.source.compositionId] : []), ...textValues(layer).map(([, x]) => x.value)];

/** A composition and all those that it is in: nested, on 3D objects or in effects, however deep. None of them can be put into it. */
export function compositionsAround(project: Project, compId: string, names = namesIn): Set<string> {
  const around = new Set([compId]);
  let left = project.compositions.filter((c) => c.id !== compId);
  for (let before = 0; before < around.size; ) {
    before = around.size;
    left = left.filter((c) => {
      if (!c.layers.some((l) => names(l).some((id) => around.has(id)))) return true;
      around.add(c.id);
      return false;
    });
  }
  return around;
}

/** Whether a composition would be inside of itself with another one in it. */
export const wouldCreateCycle = (project: Project, hostCompId: string, nestedCompId: string): boolean => compositionsAround(project, hostCompId).has(nestedCompId);

/** Group membership helpers (members are contiguous directly below their group layer). */
export function groupMembers(comp: Composition, groupId: string): Layer[] {
  return comp.layers.filter((l) => l.groupId === groupId);
}

export function isDescendantGroup(comp: Composition, layer: Layer, groupId: string): boolean {
  let g = layer.groupId;
  const guard = new Set<string>();
  while (g && !guard.has(g)) {
    if (g === groupId) return true;
    guard.add(g);
    g = findLayer(comp, g)?.groupId ?? null;
  }
  return false;
}

export function layerIndex(comp: Composition, id: string): number {
  return comp.layers.findIndex((l) => l.id === id);
}

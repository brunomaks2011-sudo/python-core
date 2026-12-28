/** Timeline row model: which rows are visible, and mapping between time and pixels. */
import { isAnimated, hasExpression, readSound, shownLayerProps, soundPlace, withMembers, type AnimProp, type Asset, type Composition, type Layer, type PropEntry, type PropertyDescriptor, type SoundFacts } from '@nexus/core';

export const ROW_H = 24;

const beatCache = new WeakMap<Layer, { sound: SoundFacts; beats: readonly number[]; tempo: number }>();

/**
 * The beats of the music in a layer, in seconds of the composition. None when they would be
 * closer than `apart` seconds: too close to be seen, or to be hit.
 */
export function layerBeats(layer: Layer, assets: readonly Asset[], apart: number): readonly number[] {
  if (layer.type !== 'audio' && layer.type !== 'video') return [];
  const file = assets.find((a) => a.id === layer.source?.assetId);
  if (!file?.sound?.tempo) return [];
  let hit = beatCache.get(layer);
  if (hit?.sound !== file.sound) {
    const { beats, tempo } = readSound(file, [soundPlace(layer)]);
    beatCache.set(layer, (hit = { sound: file.sound, beats, tempo }));
  }
  return 60 / hit.tempo < apart ? [] : hit.beats;
}

export type Row =
  | { kind: 'layer'; key: string; layer: Layer; depth: number; index: number }
  | { kind: 'group'; key: string; layer: Layer; group: string; depth: number; entries: PropEntry[]; open: boolean }
  | { kind: 'prop'; key: string; layer: Layer; depth: number; path: string; prop: AnimProp; d: PropertyDescriptor };

export interface RowOptions {
  expanded: Record<string, boolean>;
  groups: Record<string, boolean>;
  hideShy: boolean;
  animatedOnly: boolean;
  filter: string;
}

/** Twirling a group open shows its members; this key in `groups` tells whether its own properties show too. */
export const ownProps = (groupId: string) => `${groupId}|own`;

export function buildRows(comp: Composition, o: RowOptions): Row[] {
  const rows: Row[] = [];
  const byId = new Map(comp.layers.map((l) => [l.id, l]));
  const depthOf = (l: Layer) => {
    let d = 0;
    let g = l.groupId ? byId.get(l.groupId) : undefined;
    const seen = new Set<string>();
    while (g && !seen.has(g.id)) {
      seen.add(g.id);
      d++;
      g = g.groupId ? byId.get(g.groupId) : undefined;
    }
    return d;
  };
  const collapsedAncestor = (l: Layer) => {
    let g = l.groupId ? byId.get(l.groupId) : undefined;
    const seen = new Set<string>();
    while (g && !seen.has(g.id)) {
      seen.add(g.id);
      if (o.expanded[g.id] === false || (o.expanded[g.id] === undefined && g.collapsed)) return true;
      g = g.groupId ? byId.get(g.groupId) : undefined;
    }
    return false;
  };
  const filter = o.filter.trim().toLowerCase();
  comp.layers.forEach((layer, index) => {
    if (o.hideShy && layer.shy) return;
    if (filter && !layer.name.toLowerCase().includes(filter)) return;
    if (!filter && collapsedAncestor(layer)) return;
    const depth = filter ? 0 : depthOf(layer);
    rows.push({ kind: 'layer', key: layer.id, layer, depth, index });
    const open = o.animatedOnly || (layer.type === 'group' ? !!o.groups[ownProps(layer.id)] : !!o.expanded[layer.id]);
    if (!open) return;
    let entries = shownLayerProps(layer).filter((e) => e.descriptor.type !== 'code');
    if (o.animatedOnly) entries = entries.filter((e) => isAnimated(e.prop) || hasExpression(e.prop));
    const groups = new Map<string, PropEntry[]>();
    for (const e of entries) {
      if (!groups.has(e.group)) groups.set(e.group, []);
      groups.get(e.group)!.push(e);
    }
    for (const [group, list] of groups) {
      const gk = `${layer.id}|${group}`;
      const anyAnimated = list.some((e) => isAnimated(e.prop) || hasExpression(e.prop));
      const gOpen = o.groups[gk] ?? (o.animatedOnly || anyAnimated);
      rows.push({ kind: 'group', key: gk, layer, group, depth: depth + 1, entries: list, open: gOpen });
      if (!gOpen) continue;
      for (const e of list) rows.push({ kind: 'prop', key: `${layer.id}|${e.path}`, layer, depth: depth + 2, path: e.path, prop: e.prop, d: e.descriptor });
    }
  });
  return rows;
}

export interface LayerDrop {
  /** Stack index to insert at. */
  index: number;
  /** Group that takes the layers in, null for the top level; undefined leaves them in their group. */
  groupId?: string | null;
  /** Marker: px from the top of the list, and its indentation level. */
  y: number;
  depth: number;
  /** The pointer is on a group rather than between two layers. */
  into: boolean;
}

/**
 * Where dragged layers land. Between two rows the level is free within what the
 * neighbors allow, so `wanted` (the level the pointer asks for) decides whether a layer
 * dropped below the last member of a group still belongs to it.
 */
export function layerDropAt(comp: Composition, rows: Row[], ids: string[], y: number, wanted: number, regroup = true): LayerDrop {
  const moving = withMembers(comp, ids);
  const stay = rows.flatMap((row, i) => (row.kind === 'layer' && !moving.has(row.layer.id) ? [{ row, y: i * ROW_H }] : []));
  const over = stay.find((r) => r.row.layer.type === 'group' && y > r.y + ROW_H * 0.25 && y < r.y + ROW_H * 0.75);
  if (over && regroup) return { index: over.row.index + 1, groupId: over.row.layer.id, y: over.y, depth: over.row.depth, into: true };
  const k = stay.findIndex((r) => y < r.y + ROW_H / 2);
  const next = k < 0 ? undefined : stay[k];
  const prev = k < 0 ? stay.at(-1) : stay[k - 1];
  const place = { index: next ? next.row.index : comp.layers.length, y: next ? next.y : rows.length * ROW_H, into: false };
  if (!regroup) return { ...place, depth: 0 };
  const shows = (g: Layer) => rows.some((r) => r.kind === 'layer' && r.layer.groupId === g.id) || !comp.layers.some((l) => l.groupId === g.id);
  const min = next?.row.depth ?? 0;
  const max = prev ? prev.row.depth + (prev.row.layer.type === 'group' && shows(prev.row.layer) ? 1 : 0) : 0;
  const depth = Math.max(min, Math.min(max, wanted));
  if (next && depth === next.row.depth) return { ...place, depth, groupId: next.row.layer.groupId ?? null };
  if (!prev || depth === 0) return { ...place, depth, groupId: null };
  if (depth > prev.row.depth) return { ...place, depth, groupId: prev.row.layer.id };
  let l: Layer | undefined = prev.row.layer;
  for (let d = prev.row.depth; d > depth; d--) l = comp.layers.find((x) => x.id === l?.groupId);
  return { ...place, depth, groupId: l?.groupId ?? null };
}

export interface TimeScale {
  pxPerSec: number;
  scrollX: number;
  /** Left padding inside the track area. */
  pad: number;
}

export const timeToX = (s: TimeScale, t: number) => s.pad + t * s.pxPerSec - s.scrollX;
export const xToTime = (s: TimeScale, x: number) => (x + s.scrollX - s.pad) / s.pxPerSec;

/** Nice ruler step (seconds) for a given scale. */
export function rulerStep(pxPerSec: number, fps: number): { major: number; minor: number; frames: boolean } {
  const frameW = pxPerSec / fps;
  if (frameW >= 14) return { major: 1 / fps * Math.max(1, Math.round(60 / frameW)), minor: 1 / fps, frames: true };
  const candidates = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
  for (const c of candidates) {
    if (c * pxPerSec >= 70) return { major: c, minor: c / (c >= 1 ? 4 : 5), frames: false };
  }
  return { major: 600, minor: 60, frames: false };
}

/** Keyframes of a row in comp time. */
export function rowKeyTimes(layer: Layer, prop: AnimProp): Array<{ id: string; t: number; easing?: string }> {
  return (prop.keyframes ?? []).map((k) => ({ id: k.id, t: layer.startTime + k.time * (layer.stretch || 1), easing: k.easing?.type === 'named' ? k.easing.name : k.easing?.type }));
}

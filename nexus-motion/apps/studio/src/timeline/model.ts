/** Timeline row model: which rows are visible, and mapping between time and pixels. */
import { isAnimated, hasExpression, listLayerProps, type AnimProp, type Composition, type Layer, type PropEntry, type PropValue, type PropertyDescriptor } from '@nexus/core';

export const ROW_H = 24;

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

function visibleEntries(layer: Layer): PropEntry[] {
  const values: Record<string, PropValue> = {};
  for (const [k, p] of Object.entries(layer.props)) values[k] = p.value;
  return listLayerProps(layer).filter((e) => {
    if (e.descriptor.hidden && !(layer.separatePosition && (e.path === 'transform.positionX' || e.path === 'transform.positionY'))) return false;
    if (e.descriptor.type === 'code') return false;
    if (e.path.startsWith('props.') && e.descriptor.showIf && !e.descriptor.showIf(values)) return false;
    return true;
  });
}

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
    const open = layer.type !== 'group' && (!!o.expanded[layer.id] || o.animatedOnly);
    if (!open) return;
    let entries = visibleEntries(layer);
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

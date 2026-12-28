/**
 * Describes the open project to a model: composition settings, layers with the values that
 * differ from the defaults, animation, assets and scripts. Names match the script API.
 */
import {
  effectParamDescriptors,
  evaluateProp,
  findComposition,
  getEffectDescriptor,
  getLayerType,
  getPropType,
  layerPropDescriptors,
  object3DDescriptors,
  TRANSFORM_PROPS,
  type Asset,
  type AnimProp,
  type Composition,
  type Layer,
  type Project,
  type PropertyDescriptor,
} from '@nexus/core';

export interface ContextOptions {
  project: Project;
  compId: string | null;
  selection?: string[];
  /** Playhead, composition seconds. */
  time?: number;
  /** Describe layers (default true). */
  layers?: boolean;
  /** Rough limit in characters. */
  limit?: number;
}

const round = (v: number, d = 3) => Math.round(v * 10 ** d) / 10 ** d;

function plain(v: unknown): string {
  if (typeof v === 'number') return String(round(v));
  if (typeof v === 'string') return JSON.stringify(v.length > 80 ? `${v.slice(0, 77)}...` : v);
  if (typeof v === 'boolean') return String(v);
  if (Array.isArray(v)) return `[${v.map(plain).join(', ')}]`;
  if (v && typeof v === 'object' && 'vertices' in v) return `path(${(v as { vertices: unknown[] }).vertices.length} points)`;
  return JSON.stringify(v);
}

const easingName = (e: unknown): string => {
  if (!e) return '';
  if (typeof e === 'string') return ` ${e}`;
  const o = e as { type?: string; name?: string };
  return o.name ? ` ${o.name}` : o.type && o.type !== 'linear' ? ` ${o.type}` : '';
};

function animation(p: AnimProp, value: (v: unknown) => string = plain): string {
  const k = p.keyframes ?? [];
  if (k.length) {
    // the easing belongs to the segment after a keyframe, so the last one has none
    const at = (x: (typeof k)[number]) => `${round(x.time)}s: ${value(x.value)}${x === k[k.length - 1] ? '' : easingName(x.easing)}`;
    const shown = k.length > 6 ? [...k.slice(0, 3).map(at), `… ${k.length - 5} more …`, ...k.slice(-2).map(at)] : k.map(at);
    return `{${shown.join('; ')}}`;
  }
  return value(p.value);
}

const isDefault = (p: AnimProp, d: PropertyDescriptor) => !p.keyframes?.length && !p.expression && JSON.stringify(p.value) === JSON.stringify(d.default);

function entries(record: Record<string, AnimProp>, descs: PropertyDescriptor[], project: Project): string[] {
  const out: string[] = [];
  // files and compositions go by their names, as in scripts
  const named = (v: unknown) => plain([...project.assets, ...project.compositions].find((x) => x.id === v)?.name ?? v);
  for (const d of descs) {
    const p = record[d.key];
    if (!p || isDefault(p, d)) continue;
    if (d.type === 'code') {
      out.push(`${d.key}: GLSL (${String(p.value).split('\n').length} lines)`);
      continue;
    }
    const expr = p.expression && p.expressionEnabled !== false ? ` expression ${plain(p.expression)}` : '';
    out.push(`${d.key}: ${animation(p, d.type === 'asset' || d.type === 'font' ? named : plain)}${expr}`);
  }
  return out;
}

/** One layer in full: every non-default value, keyframe (layer time), effect and mask. */
export function describeLayer(layer: Layer, comp: Composition, project: Project): string {
  const name = (id: string | null | undefined) => comp.layers.find((l) => l.id === id)?.name;
  const bits: string[] = [];
  const transform = layer.separatePosition
    ? [
        ...(['positionX', 'positionY'] as const).flatMap((k) => (layer.transform[k] ? [`${k === 'positionX' ? 'x' : 'y'}: ${animation(layer.transform[k])}`] : [])),
        ...entries(layer.transform, TRANSFORM_PROPS.filter((d) => !d.key.startsWith('position')), project),
      ]
    : [`position: ${animation(layer.transform.position)}${layer.transform.position.expression ? ` expression ${plain(layer.transform.position.expression)}` : ''}`, ...entries(layer.transform, TRANSFORM_PROPS.filter((d) => !d.key.startsWith('position')), project)];
  bits.push(...transform, ...entries(layer.props, layerPropDescriptors(layer), project));
  const source = layer.source?.assetId ? project.assets.find((a) => a.id === layer.source!.assetId)?.name : layer.source?.compositionId ? findComposition(project, layer.source.compositionId)?.name : null;
  if (source) bits.push(`source: ${JSON.stringify(source)}`);
  if (layer.blendMode !== 'normal') bits.push(`blendMode: ${layer.blendMode}`);
  if (layer.parentId) bits.push(`parent: ${JSON.stringify(name(layer.parentId) ?? '?')}`);
  if (layer.groupId) bits.push(`in group: ${JSON.stringify(name(layer.groupId) ?? '?')}`);
  if (layer.matte) bits.push(`matte: ${JSON.stringify(name(layer.matte.layerId) ?? '?')} (${layer.matte.mode})`);
  if (layer.startTime) bits.push(`layer time 0 is at ${round(layer.startTime)}s`);
  for (const e of layer.effects) bits.push(`effect ${e.type}${e.name && e.name !== e.type && e.name !== getEffectDescriptor(e.type)?.name ? ` ${JSON.stringify(e.name)}` : ''}${e.enabled ? '' : ' (off)'} {${entries(e.params, effectParamDescriptors(e), project).join(', ')}}`);
  if (layer.masks.length) bits.push(`${layer.masks.length} mask${layer.masks.length > 1 ? 's' : ''}`);
  for (const o of layer.objects ?? []) bits.push(`3D ${o.kind} ${JSON.stringify(o.name)} {${entries(o.props, object3DDescriptors(o.kind), project).join(', ')}}`);
  return bits.join(', ');
}

function head(layer: Layer, index: number, project: Project, selected: boolean): string {
  const flags = [selected && 'selected', !layer.visible && 'hidden', layer.locked && 'locked', layer.script && `made by script ${JSON.stringify(project.scripts.find((s) => s.id === layer.script!.scriptId)?.name ?? '?')}`].filter(Boolean);
  return `${index}. ${JSON.stringify(layer.name)} ${getLayerType(layer.type) ? layer.type : 'unknown'} ${round(layer.inPoint, 2)}–${round(layer.outPoint, 2)}s${flags.length ? ` [${flags.join(', ')}]` : ''}`;
}

/** Text for the user turn. It is data about the project, never instructions. */
export function projectContext(o: ContextOptions): string {
  const { project } = o;
  const comp = findComposition(project, o.compId);
  const selection = new Set(o.selection ?? []);
  const limit = o.limit ?? 24_000;
  const lines: string[] = [];
  if (comp) {
    lines.push(`Composition ${JSON.stringify(comp.name)}: ${comp.width}x${comp.height} px, ${comp.fps} fps, ${round(comp.duration)} s, background ${comp.background}${comp.transparent ? ' (transparent)' : ''}`);
    if (o.time !== undefined) lines.push(`Playhead: ${round(o.time)} s`);
    if (o.layers !== false) {
      if (!comp.layers.length) lines.push('It has no layers yet.');
      else {
        const picked = comp.layers.filter((l) => selection.has(l.id)).map((l) => l.name);
        lines.push(`Selected: ${picked.length ? picked.map((x) => JSON.stringify(x)).join(', ') : 'nothing'}`);
        lines.push('Layers, top first (values that differ from the defaults; keyframes as time: value in layer time):');
        const rows = comp.layers.map((l, i) => ({ l, short: head(l, i + 1, project, selection.has(l.id)) }));
        let used = lines.join('\n').length + rows.reduce((n, r) => n + r.short.length + 1, 0);
        // selected layers first, then from the top, as long as the budget lasts
        const full = new Map<string, string>();
        for (const r of [...rows.filter((x) => selection.has(x.l.id)), ...rows.filter((x) => !selection.has(x.l.id))]) {
          const text = describeLayer(r.l, comp, project);
          const max = selection.has(r.l.id) ? 6000 : 1500;
          const cut = text.length > max ? `${text.slice(0, max)} …` : text;
          if (used + cut.length > limit) continue;
          used += cut.length;
          full.set(r.l.id, cut);
        }
        const shown = rows.slice(0, 400);
        for (const r of shown) lines.push(full.has(r.l.id) ? `${r.short}: ${full.get(r.l.id)}` : r.short);
        if (rows.length > shown.length) lines.push(`… and ${rows.length - shown.length} more layers`);
      }
    }
    for (const s of project.scripts) {
      const set = s.compositionId === comp.id ? (s.controls ?? []).filter((c) => c.value !== undefined) : [];
      if (set.length) lines.push(`Set by the user in the fields of the script ${JSON.stringify(s.name)}, instead of the values in its code: ${set.map((c) => `${c.key}: ${plain(c.value)}`).join(', ')}`);
    }
    if (comp.markers.length) lines.push(`Markers: ${comp.markers.slice(0, 40).map((m) => `${round(m.time, 2)}s ${JSON.stringify(m.label)}`).join(', ')}`);
  }
  const assets = project.assets.slice(0, 60);
  if (assets.length) {
    lines.push(
      `Assets: ${assets
        .map((a) => `${JSON.stringify(a.name)} (${[a.kind, a.width && a.height ? `${a.width}x${a.height}` : '', a.duration ? `${round(a.duration, 1)} s` : '', beat(a)].filter(Boolean).join(', ')})`)
        .join(', ')}${project.assets.length > assets.length ? ` and ${project.assets.length - assets.length} more` : ''}`,
    );
  }
  const others = project.compositions.filter((c) => c.id !== comp?.id).slice(0, 30);
  if (others.length) lines.push(`Other compositions: ${others.map((c) => `${JSON.stringify(c.name)} (${c.width}x${c.height}, ${round(c.duration, 1)} s)`).join(', ')}`);
  const mods = project.scripts.filter((s) => s.kind === 'module').slice(0, 20);
  if (mods.length) lines.push(`Script modules: ${mods.map((s) => JSON.stringify(s.name)).join(', ')}`);
  const own = project.scripts.filter((s) => s.kind === 'plugin').slice(0, 20);
  if (own.length) lines.push(`Plugins written in this project: ${own.map((s) => JSON.stringify(s.name)).join(', ')}`);
  return lines.join('\n');
}

/** "120 bpm from 0.25 s", for files with music. */
const beat = ({ sound }: Asset) => (sound?.tempo ? `${round(sound.tempo, 1)} bpm from ${round(parseFloat(sound.beats), 2)} s` : '');

/** Current value of a property, for prompts about one property. */
export function describeProperty(layer: Layer, path: string, prop: AnimProp, compTime: number): string {
  const t = (compTime - layer.startTime) / (layer.stretch || 1);
  return `${path} of ${JSON.stringify(layer.name)}, now ${plain(evaluateProp(prop, t, getPropType(layer, path)))}${prop.keyframes?.length ? `, keyframes ${animation(prop)}` : ''}`;
}

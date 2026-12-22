/**
 * Project (de)serialization, validation and repair.
 *
 * The native format is a UTF-8 JSON document (`*.nexus`). Asset bytes are referenced,
 * not embedded (except tiny data: URIs). `migrateProject` upgrades older versions
 * and fills defaults so a damaged autosave still opens.
 */
import { createComposition, createTransform } from '../model/factory';
import { uid, nowIso } from '../model/ids';
import { normalizeGroups } from './hierarchy';
import { effectParamDescriptors } from '../registry/effects';
import { getLayerType } from '../registry/layerTypes';
import { PROJECT_FORMAT, PROJECT_VERSION, type AIProjectConfig, type AnimProp, type Composition, type CarriedPlugin, type Layer, type Project } from '../model/types';

export const PROJECT_EXTENSION = '.nexus';
export const PROJECT_MIME = 'application/x-nexus-motion+json';

/** Pure serialization; callers that save set `modifiedAt` themselves (see touchProject). */
export function serializeProject(project: Project, pretty = true): string {
  return JSON.stringify(project, null, pretty ? 2 : undefined);
}

/** Copy of a project stamped with the current modification time. */
export function touchProject(project: Project): Project {
  return { ...project, modifiedAt: nowIso() };
}

export class ProjectFormatError extends Error {}

export function parseProject(text: string): Project {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (e) {
    throw new ProjectFormatError(`Not a valid NEXUS MOTION project (JSON error: ${(e as Error).message})`);
  }
  return migrateProject(data);
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

function repairAnim(p: unknown, fallback: AnimProp['value']): AnimProp {
  if (!isObj(p) || !('value' in p)) return { value: fallback };
  const prop = p as unknown as AnimProp;
  if (prop.keyframes && !Array.isArray(prop.keyframes)) delete prop.keyframes;
  if (prop.keyframes) {
    prop.keyframes = prop.keyframes.filter((k) => isObj(k) && typeof k.time === 'number' && 'value' in k);
    for (const k of prop.keyframes) if (!k.id) k.id = uid('kf');
    prop.keyframes.sort((a, b) => a.time - b.time);
    if (prop.keyframes.length === 0) delete prop.keyframes;
  }
  return prop;
}

function repairAI(v: unknown): AIProjectConfig {
  const ai = isObj(v) ? v : {};
  const str = (x: unknown): x is string => typeof x === 'string';
  const routing = Object.entries(isObj(ai.routing) ? ai.routing : {}).filter(([, r]) => isObj(r) && str(r.provider) && str(r.model));
  const history = (Array.isArray(ai.history) ? ai.history : []).filter((h) => isObj(h) && str(h.id) && str(h.task) && str(h.prompt) && str(h.createdAt) && str(h.provider) && str(h.model));
  return { ...(str(ai.styleGuide) ? { styleGuide: ai.styleGuide } : {}), routing: Object.fromEntries(routing), history } as AIProjectConfig;
}

function repairLayer(l: Record<string, unknown>, comp: Composition): Layer {
  const layer = l as unknown as Layer;
  layer.id ||= uid('ly');
  layer.name ??= 'Layer';
  layer.visible ??= true;
  layer.solo ??= false;
  layer.locked ??= false;
  layer.inPoint ??= 0;
  layer.outPoint ??= comp.duration;
  layer.startTime ??= 0;
  layer.stretch ||= 1;
  layer.blendMode ??= 'normal';
  layer.effects = Array.isArray(layer.effects) ? layer.effects : [];
  layer.masks = Array.isArray(layer.masks) ? layer.masks : [];
  const tDefaults = createTransform(layer.type, comp);
  layer.transform = isObj(layer.transform) ? layer.transform : {};
  for (const [k, def] of Object.entries(tDefaults)) layer.transform[k] = repairAnim(layer.transform[k], def.value);
  if (layer.separatePosition) {
    const pos = layer.transform.position.value as number[];
    layer.transform.positionX = repairAnim(layer.transform.positionX, pos[0]);
    layer.transform.positionY = repairAnim(layer.transform.positionY, pos[1]);
  }
  layer.props = isObj(layer.props) ? layer.props : {};
  const desc = getLayerType(layer.type);
  for (const d of desc?.props ?? []) layer.props[d.key] = repairAnim(layer.props[d.key], d.default);
  for (const e of layer.effects) {
    e.id ||= uid('fx');
    e.enabled ??= true;
    e.params = isObj(e.params) ? e.params : {};
    for (const d of effectParamDescriptors(e)) e.params[d.key] = repairAnim(e.params[d.key], d.default);
  }
  for (const m of layer.masks) {
    m.id ||= uid('mask');
    m.mode ??= 'add';
    m.inverted ??= false;
    m.feather = repairAnim(m.feather, 0) as typeof m.feather;
    m.opacity = repairAnim(m.opacity, 1) as typeof m.opacity;
  }
  if (layer.type === 'scene3d') layer.objects = Array.isArray(layer.objects) ? layer.objects : [];
  return layer;
}

function repairPlugins(v: unknown): Record<string, CarriedPlugin> {
  const out: Record<string, CarriedPlugin> = {};
  if (!isObj(v)) return out;
  for (const [id, p] of Object.entries(v)) {
    if (!isObj(p) || typeof p.code !== 'string') continue;
    out[id] = { name: String(p.name ?? id), version: String(p.version ?? ''), language: p.language === 'typescript' ? 'typescript' : 'javascript', code: p.code };
  }
  return out;
}

export function migrateProject(data: unknown): Project {
  if (!isObj(data)) throw new ProjectFormatError('Project file is empty or not an object');
  if (data.format !== undefined && data.format !== PROJECT_FORMAT) throw new ProjectFormatError(`Unsupported format "${String(data.format)}"`);
  if (data.format === undefined && !Array.isArray(data.compositions)) throw new ProjectFormatError('This file is not a NEXUS MOTION project');
  const version = typeof data.version === 'number' ? data.version : 1;
  if (version > PROJECT_VERSION) throw new ProjectFormatError(`Project was saved by a newer version of NEXUS MOTION (format v${version}).`);
  const p = data as unknown as Project;
  p.format = PROJECT_FORMAT;
  p.version = PROJECT_VERSION;
  p.id ||= uid('prj');
  p.name ||= 'Untitled Project';
  p.createdAt ||= nowIso();
  p.modifiedAt ||= nowIso();
  p.settings = { defaultWidth: 1920, defaultHeight: 1080, defaultFps: 30, defaultDuration: 10, autosaveMinutes: 2, ...(isObj(p.settings) ? p.settings : {}) };
  p.assets = Array.isArray(p.assets) ? p.assets : [];
  p.scripts = Array.isArray(p.scripts) ? p.scripts : [];
  for (const s of p.scripts) if (s.controls !== undefined && !Array.isArray(s.controls)) delete s.controls;
  p.plugins = repairPlugins(p.plugins);
  p.folders = Array.isArray(p.folders) ? p.folders : [];
  p.renderQueue = Array.isArray(p.renderQueue) ? p.renderQueue : [];
  p.ai = repairAI(p.ai);
  p.compositions = Array.isArray(p.compositions) ? p.compositions : [];
  if (p.compositions.length === 0) p.compositions.push(createComposition({ name: 'Main' }));
  for (const c of p.compositions) {
    const base = createComposition();
    c.id ||= uid('comp');
    c.name ||= 'Composition';
    c.width = c.width > 0 ? c.width : base.width;
    c.height = c.height > 0 ? c.height : base.height;
    c.fps = c.fps > 0 ? c.fps : base.fps;
    c.duration = c.duration > 0 ? c.duration : base.duration;
    c.background ||= base.background;
    c.markers = Array.isArray(c.markers) ? c.markers : [];
    c.workArea = Array.isArray(c.workArea) && c.workArea.length === 2 ? c.workArea : [0, c.duration];
    c.motionBlur = { ...base.motionBlur, ...(isObj(c.motionBlur) ? c.motionBlur : {}) };
    c.layers = Array.isArray(c.layers) ? c.layers.filter(isObj).map((l) => repairLayer(l as unknown as Record<string, unknown>, c)) : [];
    normalizeGroups(c);
  }
  if (!p.activeCompositionId || !p.compositions.some((c) => c.id === p.activeCompositionId)) p.activeCompositionId = p.compositions[0].id;
  return p;
}

/** Collect asset ids actually used by the project (for "collect files" / cleanup). */
export function usedAssetIds(project: Project): Set<string> {
  const used = new Set<string>();
  for (const c of project.compositions)
    for (const l of c.layers) {
      if (l.source?.assetId) used.add(l.source.assetId);
      for (const o of l.objects ?? []) {
        if (o.assetId) used.add(o.assetId);
        const a = o.props.asset?.value;
        if (typeof a === 'string' && a) used.add(a);
        const m = o.props.map?.value;
        if (typeof m === 'string' && m) used.add(m);
      }
      for (const e of l.effects) {
        const m = e.params.map?.value;
        if (typeof m === 'string' && m) used.add(m);
      }
    }
  return used;
}

/**
 * Document actions: every visual edit in the studio goes through these functions, which
 * use the same core operations as scripts and the AI, record one undo step each, and
 * mark edited script-generated layers so their next script run keeps the change.
 */
import {
  adaptToTexture,
  canParent,
  canParentObject,
  changeKeyframe,
  cloneLayers,
  clonePath,
  cloneValue,
  CompositionEvaluator,
  createComposition,
  createEffect,
  createLayer,
  createMask,
  createObject3D,
  createScript,
  DEFAULT_SCENE_SCRIPT,
  deleteLayers as coreDeleteLayers,
  duplicateLayers as coreDuplicateLayers,
  easyEase,
  ellipsePath,
  evaluateProp,
  findComposition,
  findLayer,
  getEffectDescriptor,
  getProp,
  getPropDescriptor,
  getPropForEdit,
  getPropType,
  groupLayers as coreGroupLayers,
  insertKeyframe,
  isMadeOf,
  isPathValue,
  layerIndex,
  letGo,
  markScriptOverride,
  Mat,
  moveKeyframes,
  moveToFolder,
  normalizeGroups,
  OBJECT3D_LABELS,
  precompose as corePrecompose,
  putOnPlane as corePutOnPlane,
  projectItems,
  rectPath,
  removeFolder,
  freezeTime,
  hasOwnTime,
  remapTime,
  releaseFromScripts,
  removeKeyframe,
  reorderLayers,
  reparentLayers,
  replaceShaderCode,
  resetValue,
  reverseKeyframes,
  reverseLayers as coreReverseLayers,
  selectionRoots,
  setKeyframe,
  setKeyframeEasing,
  setLayerProp,
  setSeparatePosition,
  slideLayer,
  sortKfs,
  splitLayer,
  starPath,
  tidyPath,
  toggleAnimated,
  translatePath,
  uid,
  ungroupLayers,
  withMembers,
  wouldCreateCycle,
  type AnimProp,
  type Composition,
  type CompositionInit,
  type Easing,
  type Effect,
  type Layer,
  type LayerInit,
  type LayerType,
  type Marker,
  type MaskMode,
  type MatteMode,
  type Object3D,
  type Object3DKind,
  type PathValue,
  type Project,
  type PropValue,
  type Script,
  type ScriptKind,
  type TrackMatte,
  type Vec2,
} from '@nexus/core';
import type { Draft } from 'immer';
import { engineHost } from '../services/engineHost';
import { doc } from './doc';
import { editor, useEditor } from './editor';
import { pluginStarter } from './pluginStarter';

type D = Draft<Project>;

const compOf = (p: D, compId = useEditor.getState().compId): Composition | undefined => (compId ? (p.compositions.find((c) => c.id === compId) as Composition | undefined) : undefined);

function activeComp(): Composition | undefined {
  return editor.comp();
}

/** Lets the hierarchy operations see values that expressions produce. */
const live = () => ({ expressions: engineHost.expressions.resolver });

function eachLayer(p: D, ids: string[], fn: (l: Layer, comp: Composition) => void, compId?: string) {
  const comp = compOf(p, compId);
  if (!comp) return;
  const byId = ids.length > 1 ? new Map(comp.layers.map((l) => [l.id, l])) : null;
  for (const id of ids) {
    const l = byId ? byId.get(id) : findLayer(comp, id);
    if (l) fn(l, comp);
  }
}

/** A change of the same kind to several layers, as one undo step. */
export function editLayers(label: string, ids: string[], opts: { merge?: string }, change: (l: Layer) => void): void {
  doc.apply(label, (p) => eachLayer(p, ids, change), opts);
}

/** Keyframe selection key helpers. */
export const keyId = (layerId: string, path: string, kfId: string) => `${layerId}|${path}|${kfId}`;
export function parseKeyId(k: string): { layerId: string; path: string; kfId: string } {
  const [layerId, path, kfId] = k.split('|');
  return { layerId, path, kfId };
}
function groupKeys(keys: string[]): Map<string, Map<string, Set<string>>> {
  const out = new Map<string, Map<string, Set<string>>>();
  for (const k of keys) {
    const { layerId, path, kfId } = parseKeyId(k);
    if (!out.has(layerId)) out.set(layerId, new Map());
    const m = out.get(layerId)!;
    if (!m.has(path)) m.set(path, new Set());
    m.get(path)!.add(kfId);
  }
  return out;
}

/* ================================================================== compositions */

export function newComposition(init: CompositionInit & { open?: boolean } = {}): string {
  const project = doc.project;
  const comp = createComposition({
    width: project.settings.defaultWidth,
    height: project.settings.defaultHeight,
    fps: project.settings.defaultFps,
    duration: project.settings.defaultDuration,
    name: `Comp ${project.compositions.length + 1}`,
    ...init,
  });
  doc.apply('New composition', (p) => {
    p.compositions.push(comp);
    p.activeCompositionId = comp.id;
  });
  if (init.open !== false) editor.openComp(comp.id);
  return comp.id;
}

export function updateComposition(compId: string, patch: Partial<Pick<Composition, 'name' | 'width' | 'height' | 'fps' | 'duration' | 'background' | 'transparent' | 'workArea' | 'motionBlur' | 'notes'>>, label = 'Composition settings', merge?: string): void {
  doc.apply(
    label,
    (p) => {
      const c = compOf(p, compId);
      if (!c) return;
      const oldDuration = c.duration;
      Object.assign(c, JSON.parse(JSON.stringify(patch)));
      if (patch.duration !== undefined) {
        c.duration = Math.max(1 / c.fps, patch.duration);
        if (c.workArea[1] >= oldDuration - 1e-6 || c.workArea[1] > c.duration) c.workArea = [Math.min(c.workArea[0], c.duration), c.duration];
      }
      if (patch.width !== undefined) c.width = Math.max(16, Math.min(8192, Math.round(patch.width)));
      if (patch.height !== undefined) c.height = Math.max(16, Math.min(8192, Math.round(patch.height)));
      if (patch.fps !== undefined) c.fps = Math.max(1, Math.min(240, patch.fps));
    },
    { merge },
  );
}

export function updateProjectSettings(patch: Partial<Project['settings']>): void {
  doc.apply('Project settings', (p) => {
    Object.assign(p.settings, patch);
  });
}

export function duplicateComposition(compId: string): string | null {
  const src = findComposition(doc.project, compId);
  if (!src) return null;
  const copy: Composition = { ...structuredClone(src), id: uid('comp'), name: `${src.name} copy`, layers: cloneLayers(src.layers).layers };
  doc.apply('Duplicate composition', (p) => {
    p.compositions.push(copy);
  });
  return copy.id;
}

export function setWorkArea(start: number, end: number): void {
  const comp = activeComp();
  if (!comp) return;
  const a = Math.max(0, Math.min(start, end));
  const b = Math.min(comp.duration, Math.max(start, end));
  if (b - a < 1 / comp.fps) return;
  updateComposition(comp.id, { workArea: [a, b] }, 'Set work area', 'work-area');
}

export function addMarker(time = editor.time(), label = ''): void {
  const comp = activeComp();
  if (!comp) return;
  const m: Marker = { id: uid('mk'), time, label, color: '#ffb020' };
  doc.apply('Add marker', (p) => {
    compOf(p, comp.id)?.markers.push(m);
  });
}

export function updateMarker(id: string, patch: Partial<Marker>, merge?: string): void {
  doc.apply(
    'Edit marker',
    (p) => {
      const m = compOf(p)?.markers.find((x) => x.id === id);
      if (m) Object.assign(m, patch);
    },
    { merge },
  );
}

export function deleteMarker(id: string): void {
  doc.apply('Delete marker', (p) => {
    const c = compOf(p);
    if (c) c.markers = c.markers.filter((m) => m.id !== id);
  });
}

/* ================================================================== layers */

export interface AddLayerOptions extends LayerInit {
  select?: boolean;
  compId?: string;
  /** Stack index (0 = top). Defaults to above the topmost selected layer, else the top. */
  index?: number;
  mutate?: (layer: Layer) => void;
}

export function addLayer(type: LayerType, opts: AddLayerOptions = {}): string | null {
  const compId = opts.compId ?? useEditor.getState().compId;
  const comp = findComposition(doc.project, compId);
  if (!comp) return null;
  const layer = createLayer(type, comp, opts);
  if (opts.inPoint === undefined && type !== 'audio' && type !== 'video') {
    layer.inPoint = 0;
  }
  opts.mutate?.(layer);
  const sel = useEditor.getState().selection.layers;
  const selIdx = sel.length ? Math.min(...sel.map((id) => layerIndex(comp, id)).filter((i) => i >= 0)) : -1;
  const index = opts.index ?? (Number.isFinite(selIdx) && selIdx >= 0 ? selIdx : 0);
  doc.apply(`Add ${layer.name}`, (p) => {
    const c = compOf(p, comp.id);
    if (!c) return;
    c.layers.splice(Math.max(0, Math.min(index, c.layers.length)), 0, layer);
    normalizeGroups(c);
  });
  if (opts.select !== false) editor.selectLayers([layer.id]);
  return layer.id;
}

/** A 3D scene that shows something straight away: one lit object, ready to edit or animate. */
export function addScene3D(starter: 'box' | 'text3d'): string | null {
  const name = starter === 'text3d' ? '3D Text' : '3D Scene';
  return addLayer('scene3d', {
    name,
    mutate: (l) => {
      l.objects = [
        starter === 'text3d'
          ? createObject3D('text3d', { rotation: [0, -18, 0], metalness: 0.4 }, 'Text')
          : createObject3D('box', { rotation: [18, 32, 0] }, 'Box'),
        createObject3D('directionalLight', { position: [3, 5, 4] }, 'Key Light'),
        createObject3D('pointLight', { position: [-4, 1.5, 3], color: '#7C4DFF', intensity: 20, castShadow: false }, 'Rim Light'),
      ];
    },
  });
}

/** Layer for an imported asset (image/video/audio/3D model). */
export function addAssetLayer(assetId: string, opts: { time?: number; index?: number; compId?: string } = {}): string | null {
  const asset = doc.project.assets.find((a) => a.id === assetId);
  const compId = opts.compId ?? useEditor.getState().compId;
  const comp = findComposition(doc.project, compId);
  if (!asset || !comp) return null;
  const start = opts.time ?? 0;
  const name = asset.name.replace(/\.[a-z0-9]+$/i, '');
  if (asset.kind === 'model') {
    return addLayer('scene3d', {
      name,
      compId: comp.id,
      index: opts.index,
      mutate: (l) => {
        l.objects = [createObject3D('model', { asset: asset.id }, name), createObject3D('directionalLight', {}, 'Key Light')];
      },
    });
  }
  if (asset.kind === 'font') return null;
  const type: LayerType = asset.kind === 'image' ? 'image' : asset.kind === 'video' ? 'video' : asset.kind === 'audio' ? 'audio' : 'image';
  const timed = type === 'video' || type === 'audio';
  const end = timed && asset.duration ? Math.min(comp.duration, start + asset.duration) : comp.duration;
  let scale = 1;
  if (asset.width && asset.height && type !== 'audio') scale = Math.min(1, comp.width / asset.width, comp.height / asset.height);
  return addLayer(type, {
    name,
    compId: comp.id,
    index: opts.index,
    source: { assetId: asset.id },
    inPoint: start,
    startTime: start,
    outPoint: Math.max(start + 1 / comp.fps, end),
    transform: scale < 1 ? { scale: [scale, scale] } : {},
  });
}

export function addPrecompLayer(nestedCompId: string, opts: { time?: number; index?: number } = {}): string | null {
  const host = activeComp();
  const nested = findComposition(doc.project, nestedCompId);
  if (!host || !nested) return null;
  if (wouldCreateCycle(doc.project, host.id, nested.id)) return null;
  const start = opts.time ?? 0;
  return addLayer('precomp', { name: nested.name, source: { compositionId: nested.id }, index: opts.index, inPoint: start, startTime: start, outPoint: Math.max(start + 1 / host.fps, Math.min(host.duration, start + nested.duration)) });
}

export function deleteLayers(ids = useEditor.getState().selection.layers): void {
  if (!ids.length) return;
  doc.apply(ids.length > 1 ? 'Delete layers' : 'Delete layer', (p) => {
    const c = compOf(p);
    if (c) releaseFromScripts(p as Project, coreDeleteLayers(c, ids, editor.time(), live()), true);
  });
  editor.selectLayers([]);
}

export function duplicateLayers(ids = useEditor.getState().selection.layers): void {
  if (!activeComp() || !ids.length) return;
  const created: string[] = [];
  doc.apply('Duplicate', (p) => {
    const c = compOf(p);
    if (!c) return;
    const free = freeNames(c.layers);
    created.push(...coreDuplicateLayers(c, ids, (l) => free(l.name)).map((l) => l.id));
  });
  editor.selectLayers(created);
}

/** Gives out names with the next free number: a copy of "Box" is "Box 2", the next one "Box 3". */
function freeNames(named: ReadonlyArray<{ name: string }>): (name: string, first?: number) => string {
  const taken = new Set(named.map((l) => l.name));
  const next = new Map<string, number>();
  return (name, first = 2) => {
    const base = name.replace(/\s+\d+$/, '');
    let n = next.get(base) ?? first;
    while (taken.has(`${base} ${n}`)) n++;
    next.set(base, n + 1);
    return `${base} ${n}`;
  };
}

export type LayerFieldPatch = Partial<Pick<Layer, 'name' | 'visible' | 'solo' | 'locked' | 'shy' | 'muted' | 'label' | 'blendMode' | 'motionBlur' | 'orient' | 'notes' | 'collapsed'>>;

export function setLayerFields(ids: string[], patch: LayerFieldPatch, label = 'Layer settings'): void {
  doc.apply(label, (p) =>
    eachLayer(p, ids, (l) => {
      Object.assign(l, patch);
      // solo and lock are for the one who works: scripts leave them alone anyway
      for (const k of Object.keys(patch)) if (k !== 'solo' && k !== 'locked') markScriptOverride(l, `layer.${k}`);
    }),
  );
}

/** Whether all of the layers turn the way they move. */
export function isOriented(ids: string[]): boolean {
  const comp = activeComp();
  return !!comp && ids.length > 0 && ids.every((id) => findLayer(comp, id)?.orient);
}

export function toggleOrient(ids: string[]): void {
  const on = !isOriented(ids);
  setLayerFields(ids, { orient: on }, on ? 'Orient to path' : 'Stop orienting to path');
}

/** Show or hide layers. Sound layers have nothing to see: they fall silent instead. */
export function toggleLayers(ids: string[]): void {
  const comp = activeComp();
  const first = comp && ids.length ? findLayer(comp, ids[0]) : undefined;
  if (!first) return;
  const on = first.type === 'audio' ? !!first.muted : !first.visible;
  doc.apply(on ? 'Turn layers on' : 'Turn layers off', (p) =>
    eachLayer(p, ids, (l) => {
      const field = l.type === 'audio' ? 'muted' : 'visible';
      l[field] = field === 'muted' ? !on : on;
      markScriptOverride(l, `layer.${field}`);
    }),
  );
}

export function renameLayer(id: string, name: string): void {
  if (!name.trim()) return;
  setLayerFields([id], { name: name.trim() }, 'Rename layer');
}

/** Move layers in the stack, and into another group (null: the top level) when one is given. */
export function moveLayers(ids: string[], targetIndex: number, groupId?: string | null): void {
  doc.apply('Reorder layers', (p) => {
    const c = compOf(p);
    if (c) reorderLayers(c, ids, targetIndex, { groupId, time: editor.time(), ...live() });
  });
}

export function arrangeLayers(mode: 'front' | 'forward' | 'backward' | 'back', ids = useEditor.getState().selection.layers): void {
  const comp = activeComp();
  if (!comp || !ids.length) return;
  const idxs = ids.map((id) => layerIndex(comp, id)).filter((i) => i >= 0);
  const min = Math.min(...idxs);
  const max = Math.max(...idxs);
  const target = mode === 'front' ? 0 : mode === 'back' ? comp.layers.length : mode === 'forward' ? Math.max(0, min - 1) : max + 2;
  moveLayers(ids, target);
}

/** Let layers follow another one (or none). They stay where they are on screen. */
export function setParent(childIds: string[], parentId: string | null): void {
  doc.apply('Set parent', (p) => {
    const c = compOf(p);
    if (!c) return;
    const layers = childIds.flatMap((id) => findLayer(c, id) ?? []).filter((l) => !parentId || canParent(c, l.id, parentId));
    reparentLayers(c, layers, { parentId }, editor.time(), live());
  });
}

export function setMatte(id: string, matte: TrackMatte | null): void {
  doc.apply('Track matte', (p) =>
    eachLayer(p, [id], (l) => {
      l.matte = matte && matte.layerId !== id ? matte : null;
      markScriptOverride(l, 'layer.matte');
    }),
  );
}

/** Use the layer directly above as an alpha/luma matte (AE style). */
export function setMatteFromAbove(id: string, mode: MatteMode | null): void {
  const comp = activeComp();
  if (!comp) return;
  const idx = layerIndex(comp, id);
  const above = comp.layers[idx - 1];
  if (!mode) return setMatte(id, null);
  if (!above) return;
  setMatte(id, { layerId: above.id, mode });
}

/** Middle of what layers show right now, in composition space. */
function visibleCenter(comp: Composition, layers: Layer[]): Vec2 | undefined {
  const ev = new CompositionEvaluator(null, comp, live());
  const pts = layers.flatMap((l) => {
    const b = engineHost.geometry(l.id)?.bounds;
    if (!b || !(b.width > 0) || !(b.height > 0)) return [];
    const m = ev.worldMatrix(l, editor.time());
    const [r, d] = [b.x + b.width, b.y + b.height];
    return ([[b.x, b.y], [r, b.y], [r, d], [b.x, d]] as Vec2[]).map((q) => Mat.apply(m, q));
  });
  if (!pts.length) return undefined;
  const mid = (i: 0 | 1) => (Math.min(...pts.map((q) => q[i])) + Math.max(...pts.map((q) => q[i]))) / 2;
  return [mid(0), mid(1)];
}

export function groupLayers(ids = useEditor.getState().selection.layers): string | null {
  const comp = activeComp();
  if (!comp || !ids.length) return null;
  const pivot = visibleCenter(comp, selectionRoots(comp, ids));
  let id: string | null = null;
  doc.apply('Group layers', (p) => {
    const c = compOf(p);
    if (c) id = coreGroupLayers(c, ids, { name: freeNames(c.layers)('Group', 1), pivot }, editor.time(), live())?.id ?? null;
  });
  if (!id) return null;
  editor.selectLayers([id]);
  editor.toggleExpanded(id, true);
  return id;
}

export interface Ungrouped {
  name: string;
  /** The group was animated and lives on as a null object that its members follow. */
  controller: boolean;
  /** What applied to the group as a whole and is gone, e.g. "effects". */
  lost: string[];
}

export function ungroup(ids = useEditor.getState().selection.layers): Ungrouped[] {
  const out: Ungrouped[] = [];
  const freed: string[] = [];
  doc.apply('Ungroup', (p) => {
    const c = compOf(p);
    if (!c) return;
    for (const id of ids) {
      const { name = '', script } = findLayer(c, id) ?? {};
      const r = ungroupLayers(c, id, editor.time(), live());
      if (!r) continue;
      releaseFromScripts(p as Project, [{ id, script }], !r.controller);
      out.push({ name, controller: !!r.controller, lost: r.lost });
      freed.push(...r.members);
    }
  });
  if (out.length) editor.selectLayers(freed);
  return out;
}

export function precompose(ids = useEditor.getState().selection.layers, name?: string): string | null {
  const comp = activeComp();
  if (!comp || !ids.length) return null;
  let nestedId: string | null = null;
  doc.apply('Pre-compose', (p) => {
    const c = compOf(p);
    if (!c) return;
    const nested = corePrecompose(p as Project, c, ids, name ?? `${comp.name} Precomp ${p.compositions.length}`, editor.time(), live());
    nestedId = nested.id;
  });
  return nestedId;
}

/** Pre-compose layers and show them on a plane in a new 3D scene. */
export function putOnPlane(ids = useEditor.getState().selection.layers): string | null {
  const comp = activeComp();
  if (!comp || !ids.length) return null;
  const only = ids.length === 1 ? findLayer(comp, ids[0]) : undefined;
  let plane: { layerId: string; objectId: string } | null = null;
  doc.apply('Put on 3D plane', (p) => {
    const c = compOf(p);
    if (!c) return;
    const scene = corePutOnPlane(p as Project, c, ids, only ? `${only.name} 3D` : `3D Plane ${p.compositions.length}`, editor.time(), live());
    plane = { layerId: scene.id, objectId: scene.objects![0].id };
  });
  if (!plane) return null;
  editor.select({ layers: [(plane as { layerId: string }).layerId], object: plane });
  return (plane as { layerId: string }).layerId;
}

export function splitLayers(ids = useEditor.getState().selection.layers, time = editor.time()): void {
  doc.apply('Split layer', (p) => {
    const c = compOf(p);
    if (!c) return;
    for (const id of ids) splitLayer(c, id, time);
  });
}

/** Set in/out points of layers to the playhead. `trim` keeps content in place (Alt+[ / Alt+]). */
export function setLayerTiming(ids: string[], edge: 'in' | 'out', time: number, trim: boolean): void {
  doc.apply(trim ? 'Trim layer' : 'Move layer', (p) =>
    eachLayer(p, ids, (l) => {
      if (trim) {
        if (edge === 'in' && time < l.outPoint) l.inPoint = time;
        if (edge === 'out' && time > l.inPoint) l.outPoint = time;
      } else {
        slideLayer(l, edge === 'in' ? time - l.inPoint : time - l.outPoint);
      }
      markScriptOverride(l, 'layer.timing');
    }),
  );
}

/** Drag preview helpers (used inside transactions). */
export function timingPreview(ids: string[], mode: 'move' | 'in' | 'out', delta: number): void {
  doc.preview((p) =>
    eachLayer(p, ids, (l) => {
      if (mode === 'move') slideLayer(l, delta);
      else if (mode === 'in') l.inPoint = Math.min(l.outPoint - 0.001, l.inPoint + delta);
      else l.outPoint = Math.max(l.inPoint + 0.001, l.outPoint + delta);
      markScriptOverride(l, 'layer.timing');
    }),
  );
}

export function setStretch(id: string, stretch: number): void {
  doc.apply('Time stretch', (p) =>
    eachLayer(p, [id], (l) => {
      const s = Math.max(0.01, Math.min(100, stretch));
      const factor = s / (l.stretch || 1);
      l.outPoint = l.startTime + (l.outPoint - l.startTime) * factor;
      l.inPoint = l.startTime + (l.inPoint - l.startTime) * factor;
      l.stretch = s;
      markScriptOverride(l, 'layer.timing');
    }),
  );
}

/** Layers among these with something in them that runs: a video, a sound, a composition, particles. */
export const withOwnTime = (ids: string[]): Layer[] => (activeComp()?.layers ?? []).filter((l) => ids.includes(l.id) && (hasOwnTime(l) || !!l.timeRemap?.enabled));

/** Give the content of layers keyframes for its time, or take them away when all of them have some. */
export function toggleTimeRemap(ids: string[]): void {
  const layers = withOwnTime(ids);
  if (!layers.length) return;
  const on = layers.some((l) => !l.timeRemap?.enabled);
  doc.apply(on ? 'Time remapping' : 'Remove time remapping', (p) =>
    eachLayer(p, layers.map((l) => l.id), (l) => {
      if (!on) l.timeRemap = null;
      else if (!l.timeRemap?.enabled) remapTime(p, l);
      markScriptOverride(l, 'layer.timeRemap');
    }),
  );
  if (on) for (const l of layers) editor.toggleExpanded(l.id, true);
}

/** Let the content of layers stand still at what it shows at a time. */
export function freezeLayers(ids: string[], time = editor.time()): void {
  doc.apply('Freeze frame', (p) =>
    eachLayer(p, withOwnTime(ids).map((l) => l.id), (l) => {
      freezeTime(p, l, time);
      markScriptOverride(l, 'layer.timeRemap');
    }),
  );
}

/** Let layers run backwards. Returns how many have something in them that could be turned around. */
export function reverseLayers(ids: string[]): number {
  let changed = 0;
  doc.apply('Reverse', (p) => {
    const comp = compOf(p);
    if (!comp) return;
    const all = coreReverseLayers(p, comp, ids);
    for (const [l, paths] of all) for (const path of paths) markScriptOverride(l, path);
    changed = all.size;
  });
  return changed;
}

export function toggleSeparatePosition(id: string): void {
  doc.apply('Separate dimensions', (p) =>
    eachLayer(p, [id], (l) => {
      setSeparatePosition(l, !l.separatePosition);
      markScriptOverride(l, 'transform.position');
      markScriptOverride(l, 'transform.positionX');
      markScriptOverride(l, 'transform.positionY');
    }),
  );
}

/** Detach a layer from its scene script (it will no longer be regenerated). */
export function detachFromScript(ids: string[]): void {
  doc.apply('Detach from script', (p) =>
    eachLayer(p, ids, (l) => {
      releaseFromScripts(p as Project, [l], false);
      l.script = null;
    }),
  );
}

export function setLayerSource(id: string, source: Layer['source']): void {
  doc.apply('Replace source', (p) =>
    eachLayer(p, [id], (l) => {
      l.source = source ? { ...source } : null;
      markScriptOverride(l, 'layer.source');
    }),
  );
}

/* ================================================================== properties */

export function propLabel(layer: Layer, path: string): string {
  return getPropDescriptor(layer, path)?.label ?? path.split('.').pop() ?? path;
}

/** Set a property on layers, keyframing it when it is animated. */
export function setProp(ids: string[], path: string, value: PropValue, opts: { merge?: string; compTime?: number; forceKey?: boolean; label?: string } = {}): void {
  const t = opts.compTime ?? editor.time();
  const comp = activeComp();
  const first = comp && findLayer(comp, ids[0]);
  const label = opts.label ?? (first ? `Change ${propLabel(first, path)}` : 'Change property');
  doc.apply(
    label,
    (p) =>
      eachLayer(p, ids, (l) => {
        const textured = l.objects?.find((o) => path === `objects.${o.id}.map`);
        const before = String(textured?.props.map.value ?? '');
        setLayerProp(l, path, value, t, { forceKey: opts.forceKey });
        if (textured) for (const key of adaptToTexture(p, textured, before)) markScriptOverride(l, `objects.${textured.id}.${key}`);
      }),
    { merge: opts.merge },
  );
}

/** Replace the code of a shader layer ('props.code') or custom shader effect, parameters included. */
export function setShaderCode(layerId: string, path: string, code: string, label = 'Edit shader code'): void {
  doc.apply(label, (p) =>
    eachLayer(p, [layerId], (l) => {
      const effect = path.startsWith('effects.') ? l.effects.find((e) => e.id === path.split('.')[1]) : null;
      replaceShaderCode(effect ? effect.params : l.props, code, effect ? 'effect' : 'layer');
      markScriptOverride(l, effect ? 'layer.effects' : 'props.code');
    }),
  );
}

/** Same as setProp, inside an open transaction (drags). Values are computed by `fn` per layer. */
export function previewProps(ids: string[], fn: (layer: Layer) => Array<[string, PropValue]>, compTime = editor.time()): void {
  doc.preview((p) =>
    eachLayer(p, ids, (l) => {
      for (const [path, value] of fn(l)) setLayerProp(l, path, value, compTime);
    }),
  );
}

export function toggleStopwatch(layerId: string, path: string): void {
  const comp = activeComp();
  const layer = comp && findLayer(comp, layerId);
  if (!layer) return;
  const t = (editor.time() - layer.startTime) / (layer.stretch || 1);
  doc.apply('Toggle animation', (p) =>
    eachLayer(p, [layerId], (l) => {
      const prop = getPropForEdit(l, path);
      if (!prop) return;
      toggleAnimated(prop, t, getPropType(l, path));
      markScriptOverride(l, path);
    }),
  );
}

export function addKeyframeAtPlayhead(layerId: string, path: string): void {
  addKeyframes(layerId, [path], editor.time());
}

/** Keyframes at a time of the composition, without a change of the animation. */
export function addKeyframes(layerId: string, paths: string[], time: number): void {
  doc.apply('Add keyframe', (p) =>
    eachLayer(p, [layerId], (l) => {
      for (const path of paths) {
        const prop = getPropForEdit(l, path);
        if (!prop) continue;
        insertKeyframe(prop, (time - l.startTime) / (l.stretch || 1), getPropType(l, path));
        markScriptOverride(l, path);
      }
    }),
  );
}

/**
 * Null or nothing takes the expression away. With a label the change is a step of its own to
 * undo, otherwise it joins the edits before it. Typing leaves an expression off that is off.
 */
export function setExpression(layerId: string, path: string, code: string | null, { label, typing }: { label?: string; typing?: boolean } = {}): void {
  doc.apply(
    label ?? (code?.trim() ? 'Edit expression' : 'Remove expression'),
    (p) =>
      eachLayer(p, [layerId], (l) => {
        const prop = getPropForEdit(l, path);
        if (!prop) return;
        if (code == null || !code.trim()) {
          delete prop.expression;
          delete prop.expressionEnabled;
        } else {
          prop.expressionEnabled = !(typing && prop.expression && prop.expressionEnabled === false);
          prop.expression = code;
        }
        markScriptOverride(l, path);
      }),
    label ? {} : { merge: `expr:${layerId}:${path}` },
  );
}

export function toggleExpressionEnabled(layerId: string, path: string): void {
  doc.apply('Toggle expression', (p) =>
    eachLayer(p, [layerId], (l) => {
      const prop = getPropForEdit(l, path);
      if (prop?.expression) prop.expressionEnabled = prop.expressionEnabled === false;
    }),
  );
}

/** Back to the value that a new layer would have, without keyframes and expression. */
export function resetProp(ids: string[], path: string): void {
  const layer = findLayer(activeComp() ?? ({ layers: [] } as unknown as Composition), ids[0]);
  if (!layer) return;
  doc.apply(`Reset ${propLabel(layer, path)}`, (p) =>
    eachLayer(p, ids, (l, comp) => {
      const prop = getPropForEdit(l, path);
      const value = resetValue(comp, l, path);
      if (!prop || value === undefined) return;
      prop.value = value;
      delete prop.keyframes;
      delete prop.expression;
      delete prop.expressionEnabled;
      markScriptOverride(l, path);
    }),
  );
}

/* ================================================================== keyframes */

export function deleteKeys(keys = useEditor.getState().selection.keys): void {
  if (!keys.length) return;
  doc.apply('Delete keyframes', (p) => {
    for (const [layerId, paths] of groupKeys(keys)) {
      eachLayer(p, [layerId], (l) => {
        for (const [path, ids] of paths) {
          const prop = getPropForEdit(l, path);
          if (!prop) continue;
          for (const id of ids) removeKeyframe(prop, id);
          markScriptOverride(l, path);
        }
      });
    }
  });
  editor.select({ keys: [] });
}

/** Move keyframes by `delta` comp seconds (inside a transaction for drags, or as one step). */
export function moveKeys(keys: string[], delta: number, preview = false): void {
  const recipe = (p: D) => {
    for (const [layerId, paths] of groupKeys(keys)) {
      eachLayer(p, [layerId], (l) => {
        for (const [path, ids] of paths) {
          const prop = getPropForEdit(l, path);
          if (!prop) continue;
          moveKeyframes(prop, ids, delta / (l.stretch || 1));
          markScriptOverride(l, path);
        }
      });
    }
  };
  if (preview) doc.preview(recipe);
  else doc.apply('Move keyframes', recipe);
}

export function setKeysEasing(keys: string[], easing: Easing | string): void {
  if (!keys.length) return;
  doc.apply('Keyframe interpolation', (p) => {
    for (const [layerId, paths] of groupKeys(keys)) {
      eachLayer(p, [layerId], (l) => {
        for (const [path, ids] of paths) {
          const prop = getPropForEdit(l, path);
          if (!prop) continue;
          setKeyframeEasing(prop, ids, easing);
          markScriptOverride(l, path);
        }
      });
    }
  });
}

/** Let what happens between the selected keyframes run backwards, as one block. */
export function reverseKeys(keys: string[]): void {
  const comp = activeComp();
  const times = keys.flatMap((key) => {
    const { layerId, path, kfId } = parseKeyId(key);
    const layer = comp && findLayer(comp, layerId);
    const kf = layer && getProp(layer, path)?.keyframes?.find((k) => k.id === kfId);
    return kf ? [layer.startTime + kf.time * (layer.stretch || 1)] : [];
  });
  if (times.length < 2) return;
  const ends = Math.min(...times) + Math.max(...times);
  doc.apply('Reverse keyframes', (p) => {
    for (const [layerId, paths] of groupKeys(keys)) {
      eachLayer(p, [layerId], (l) => {
        for (const [path, ids] of paths) {
          const prop = getPropForEdit(l, path);
          if (!prop) continue;
          reverseKeyframes(prop, ids, (ends - 2 * l.startTime) / (l.stretch || 1));
          markScriptOverride(l, path);
        }
      });
    }
  });
}

/** Keyframes hold their value until the next one, or go there evenly when all of them hold already. */
export function toggleHold(keys: string[]): void {
  const comp = activeComp();
  const holds = keys.every((key) => {
    const { layerId, path, kfId } = parseKeyId(key);
    const layer = comp && findLayer(comp, layerId);
    return (layer && getProp(layer, path))?.keyframes?.find((k) => k.id === kfId)?.easing?.type === 'hold';
  });
  setKeysEasing(keys, { type: holds ? 'linear' : 'hold' });
}

export function easyEaseKeys(keys: string[], mode: 'both' | 'in' | 'out' = 'both'): void {
  if (!keys.length) return;
  doc.apply(mode === 'both' ? 'Easy ease' : mode === 'in' ? 'Easy ease in' : 'Easy ease out', (p) => {
    for (const [layerId, paths] of groupKeys(keys)) {
      eachLayer(p, [layerId], (l) => {
        for (const [path, ids] of paths) {
          const prop = getPropForEdit(l, path);
          if (!prop) continue;
          easyEase(prop, ids, mode);
          markScriptOverride(l, path);
        }
      });
    }
  });
}

export function setKeyframeValue(key: string, value: PropValue): void {
  const { layerId, path, kfId } = parseKeyId(key);
  doc.apply('Edit keyframe', (p) =>
    eachLayer(p, [layerId], (l) => {
      const prop = getPropForEdit(l, path);
      const kf = prop?.keyframes?.find((k) => k.id === kfId);
      if (prop && kf) changeKeyframe(prop, kf, value);
      markScriptOverride(l, path);
    }),
  );
}

/** Graph editor bezier handle edit (inside a transaction). */
export function previewKeyEasing(key: string, easing: Easing): void {
  const { layerId, path, kfId } = parseKeyId(key);
  doc.preview((p) =>
    eachLayer(p, [layerId], (l) => {
      const kf = getPropForEdit(l, path)?.keyframes?.find((k) => k.id === kfId);
      if (kf) kf.easing = easing;
      markScriptOverride(l, path);
    }),
  );
}

/** Graph editor drag: set keyframe values and/or layer-times inside a transaction. */
export function previewKeyEdits(edits: Array<{ key: string; value?: PropValue; time?: number }>): void {
  doc.preview((p) => {
    for (const e of edits) {
      const { layerId, path, kfId } = parseKeyId(e.key);
      eachLayer(p, [layerId], (l) => {
        const prop = getPropForEdit(l, path);
        const kf = prop?.keyframes?.find((k) => k.id === kfId);
        if (!prop || !kf) return;
        if (e.value !== undefined) changeKeyframe(prop, kf, e.value);
        if (e.time !== undefined) {
          kf.time = e.time;
          sortKfs(prop);
        }
        markScriptOverride(l, path);
      });
    }
  });
}

/* ================================================================== paths */

export interface MotionPoint {
  value: Vec2;
  inTangent: Vec2;
  outTangent: Vec2;
}

/** Move a keyframe of a motion path, or bend the path there. Without a label inside an open transaction. */
export function setMotionPoint(key: string, point: MotionPoint, label?: string): void {
  const { layerId, path, kfId } = parseKeyId(key);
  const recipe = (p: D) =>
    eachLayer(p, [layerId], (l) => {
      const prop = getPropForEdit(l, path);
      const kfs = prop?.keyframes ?? [];
      const i = kfs.findIndex((k) => k.id === kfId);
      if (!prop || i < 0) return;
      changeKeyframe(prop, kfs[i], point.value);
      // nothing comes before the first keyframe or after the last one
      const bent = (t: Vec2, ok: boolean) => ok && (t[0] !== 0 || t[1] !== 0);
      if (bent(point.inTangent, i > 0)) kfs[i].inTangent = [...point.inTangent];
      else delete kfs[i].inTangent;
      if (bent(point.outTangent, i < kfs.length - 1)) kfs[i].outTangent = [...point.outTangent];
      else delete kfs[i].outTangent;
      markScriptOverride(l, path);
    });
  if (label) doc.apply(label, recipe);
  else doc.preview(recipe);
}

const POSITION = ['transform.position', 'transform.positionX', 'transform.positionY'];

/** A change of motion paths: of the selected position keyframes, or of whole layers when there are none. */
export function editMotionPaths(label: string, change: (position: AnimProp, ids?: Set<string>) => void): void {
  const { layers, keys } = useEditor.getState().selection;
  const chosen = groupKeys(keys.filter((k) => POSITION.includes(parseKeyId(k).path)));
  doc.apply(label, (p) =>
    eachLayer(p, chosen.size ? [...chosen.keys()] : layers, (l) => {
      const ids = chosen.get(l.id);
      const times = POSITION.flatMap((path) => getPropForEdit(l, path)?.keyframes?.filter((k) => ids?.get(path)?.has(k.id)).map((k) => k.time) ?? []);
      if (l.separatePosition) {
        setSeparatePosition(l, false);
        POSITION.forEach((path) => markScriptOverride(l, path));
      }
      const { position } = l.transform;
      if ((position.keyframes?.length ?? 0) < 2) return;
      change(position, ids && new Set(position.keyframes!.filter((k) => times.some((t) => Math.abs(t - k.time) < 1e-4)).map((k) => k.id)));
      markScriptOverride(l, 'transform.position');
    }),
  );
}

/**
 * Add or remove vertices of a path. An animated one is changed in all keyframes that have as
 * many as the path that is seen, so that it still turns from one into the other smoothly.
 */
export function changeVertices(layerId: string, path: string, seen: PathValue, label: string, change: (path: PathValue) => PathValue): void {
  let found = false;
  doc.apply(label, (p) =>
    eachLayer(p, [layerId], (l) => {
      const prop = getPropForEdit(l, path);
      if (!prop) return;
      const changed = (v: PropValue): PropValue => {
        if (!isPathValue(v) || v.vertices.length !== seen.vertices.length) return v;
        found = true;
        return tidyPath(change(clonePath(v)));
      };
      for (const k of prop.keyframes ?? []) k.value = changed(k.value);
      if (!prop.keyframes?.length) prop.value = changed(prop.value);
      if (found) markScriptOverride(l, path);
    }),
  );
  // between keyframes that differ: a keyframe of its own
  if (!found) setProp([layerId], path, tidyPath(change(seen)), { label });
}

let keyClipboard: Array<{ path: string; time: number; value: PropValue; easing?: Easing }> = [];

export function copyKeys(keys = useEditor.getState().selection.keys): number {
  const comp = activeComp();
  if (!comp) return 0;
  const out: typeof keyClipboard = [];
  for (const k of keys) {
    const { layerId, path, kfId } = parseKeyId(k);
    const l = findLayer(comp, layerId);
    const kf = l && getPropForEdit(l, path)?.keyframes?.find((x) => x.id === kfId);
    if (l && kf) out.push({ path, time: l.startTime + kf.time * (l.stretch || 1), value: cloneValue(kf.value), easing: kf.easing });
  }
  if (!out.length) return 0;
  const t0 = Math.min(...out.map((k) => k.time));
  keyClipboard = out.map((k) => ({ ...k, time: k.time - t0 }));
  return out.length;
}

export function pasteKeys(layerIds = useEditor.getState().selection.layers, at = editor.time()): number {
  if (!keyClipboard.length || !layerIds.length) return 0;
  let n = 0;
  doc.apply('Paste keyframes', (p) =>
    eachLayer(p, layerIds, (l) => {
      for (const k of keyClipboard) {
        const prop = getPropForEdit(l, k.path);
        if (!prop) continue;
        setKeyframe(prop, (at + k.time - l.startTime) / (l.stretch || 1), k.value, k.easing);
        markScriptOverride(l, k.path);
        n++;
      }
    }),
  );
  return n;
}

/* ================================================================== effects */

export function addEffect(type: string, ids = useEditor.getState().selection.layers): string | null {
  const desc = getEffectDescriptor(type);
  if (!desc || !ids.length) return null;
  let lastId: string | null = null;
  doc.apply(`Add ${desc.name}`, (p) =>
    eachLayer(p, ids, (l) => {
      const fx = createEffect(type);
      lastId = fx.id;
      l.effects.push(fx);
      markScriptOverride(l, 'layer.effects');
    }),
  );
  if (lastId && ids.length === 1) editor.select({ effect: { layerId: ids[0], effectId: lastId } });
  return lastId;
}

export function updateEffect(layerId: string, effectId: string, fn: (fx: Effect, layer: Layer) => void, label = 'Edit effect'): void {
  doc.apply(label, (p) =>
    eachLayer(p, [layerId], (l) => {
      const fx = l.effects.find((e) => e.id === effectId);
      if (fx) fn(fx, l);
      markScriptOverride(l, 'layer.effects');
    }),
  );
}

export function removeEffect(layerId: string, effectId: string): void {
  doc.apply('Remove effect', (p) =>
    eachLayer(p, [layerId], (l) => {
      l.effects = l.effects.filter((e) => e.id !== effectId);
      markScriptOverride(l, 'layer.effects');
    }),
  );
}

export function moveEffect(layerId: string, effectId: string, dir: -1 | 1): void {
  doc.apply('Reorder effects', (p) =>
    eachLayer(p, [layerId], (l) => {
      const i = l.effects.findIndex((e) => e.id === effectId);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= l.effects.length) return;
      const [fx] = l.effects.splice(i, 1);
      l.effects.splice(j, 0, fx);
      markScriptOverride(l, 'layer.effects');
    }),
  );
}

export function duplicateEffect(layerId: string, effectId: string): void {
  doc.apply('Duplicate effect', (p) =>
    eachLayer(p, [layerId], (l) => {
      const i = l.effects.findIndex((e) => e.id === effectId);
      if (i < 0) return;
      l.effects.splice(i + 1, 0, twin(l.effects[i], 'fx'));
      markScriptOverride(l, 'layer.effects');
    }),
  );
}

export function resetEffect(layerId: string, effectId: string): void {
  updateEffect(
    layerId,
    effectId,
    (fx) => {
      const fresh = createEffect(fx.type);
      const keep = fx.type === 'customShader' ? { code: fx.params.code } : {};
      fx.params = { ...fresh.params, ...keep } as Record<string, AnimProp>;
    },
    'Reset effect',
  );
}

/* ================================================================== masks */

export function addMask(layerId: string, shape: 'rect' | 'ellipse' | 'star' | PathValue = 'rect', name?: string): string | null {
  const comp = activeComp();
  const layer = comp && findLayer(comp, layerId);
  if (!layer) return null;
  let path: PathValue;
  if (typeof shape === 'object') path = shape;
  else {
    // most of what the layer shows now
    const b = engineHost.geometry(layerId)?.bounds;
    const seen = b && b.width > 1 && b.height > 1 ? b : { x: -250, y: -250, width: 500, height: 500 };
    const w = seen.width * 0.8;
    const h = seen.height * 0.8;
    path = shape === 'ellipse' ? ellipsePath(w, h) : shape === 'star' ? starPath(5, Math.min(w, h) / 2, Math.min(w, h) / 4.4) : rectPath(w, h);
    path = translatePath(path, seen.x + seen.width / 2, seen.y + seen.height / 2);
  }
  const m = createMask({ name: name ?? `Mask ${layer.masks.length + 1}`, path });
  doc.apply('Add mask', (p) =>
    eachLayer(p, [layerId], (l) => {
      l.masks.push(m);
      markScriptOverride(l, 'layer.masks');
    }),
  );
  editor.select({ mask: { layerId, maskId: m.id } });
  return m.id;
}

export function updateMask(layerId: string, maskId: string, patch: { name?: string; mode?: MaskMode; inverted?: boolean }): void {
  doc.apply('Edit mask', (p) =>
    eachLayer(p, [layerId], (l) => {
      const m = l.masks.find((x) => x.id === maskId);
      if (m) Object.assign(m, patch);
      markScriptOverride(l, 'layer.masks');
    }),
  );
}

export function removeMask(layerId: string, maskId: string): void {
  doc.apply('Delete mask', (p) =>
    eachLayer(p, [layerId], (l) => {
      l.masks = l.masks.filter((m) => m.id !== maskId);
      markScriptOverride(l, 'layer.masks');
    }),
  );
}

export function duplicateMask(layerId: string, maskId: string): void {
  let copy = '';
  doc.apply('Duplicate mask', (p) =>
    eachLayer(p, [layerId], (l) => {
      const i = l.masks.findIndex((m) => m.id === maskId);
      if (i < 0) return;
      const mask = twin(l.masks[i], 'mask');
      copy = mask.id;
      mask.name = freeNames(l.masks)(mask.name);
      l.masks.splice(i + 1, 0, mask);
      markScriptOverride(l, 'layer.masks');
    }),
  );
  if (copy) editor.select({ mask: { layerId, maskId: copy } });
}

/** A copy with ids of its own, for the thing itself and for its keyframes. */
function twin<T extends { id: string }>(of: T, kind: string): T {
  const copy: T = JSON.parse(JSON.stringify(of), (key, value) => {
    if (key === 'keyframes' && Array.isArray(value)) for (const k of value) k.id = uid('kf');
    return value;
  });
  copy.id = uid(kind);
  return copy;
}

/* ================================================================== 3D objects */

export function addObject3D(layerId: string, kind: Object3DKind): string | null {
  const o = createObject3D(kind);
  let ok = false;
  doc.apply(`Add ${OBJECT3D_LABELS[kind]}`, (p) =>
    eachLayer(p, [layerId], (l) => {
      if (l.type !== 'scene3d') return;
      const others = l.objects ?? [];
      l.objects = [...others, others.some((x) => x.name === o.name) ? { ...o, name: freeNames(others)(o.name) } : o];
      ok = true;
      markScriptOverride(l, 'layer.objects');
    }),
  );
  if (ok) editor.select({ object: { layerId, objectId: o.id } });
  return ok ? o.id : null;
}

export function updateObject3D(layerId: string, objectId: string, patch: { name?: string; visible?: boolean; parentId?: string | null }): void {
  doc.apply('Edit 3D object', (p) =>
    eachLayer(p, [layerId], (l) => {
      const o = l.objects?.find((x) => x.id === objectId);
      if (!o || (patch.parentId && !canParentObject(l.objects!, objectId, patch.parentId))) return;
      Object.assign(o, patch);
      markScriptOverride(l, 'layer.objects');
    }),
  );
}

/** Copy an object with everything that follows it. The copy is at the same place. */
export function duplicateObject3D(layerId: string, objectId: string): void {
  const ids = new Map<string, string>();
  doc.apply('Duplicate 3D object', (p) =>
    eachLayer(p, [layerId], (l) => {
      const objects = l.objects ?? [];
      const copies: Object3D[] = [];
      const name = freeNames(objects);
      const add = (id: string) => {
        const o = objects.find((x) => x.id === id);
        if (!o || ids.has(id)) return;
        const copy = twin(o, 'obj');
        copy.name = name(o.name);
        ids.set(id, copy.id);
        copy.parentId = (o.parentId && ids.get(o.parentId)) || o.parentId;
        copies.push(copy);
        for (const child of objects) if (child.parentId === id) add(child.id);
      };
      add(objectId);
      if (!copies.length) return;
      l.objects = [...objects, ...copies];
      markScriptOverride(l, 'layer.objects');
    }),
  );
  const copy = ids.get(objectId);
  if (copy) editor.select({ object: { layerId, objectId: copy } });
}

export function removeObject3D(layerId: string, objectId: string): void {
  doc.apply('Delete 3D object', (p) =>
    eachLayer(p, [layerId], (l) => {
      l.objects = (l.objects ?? []).filter((o) => o.id !== objectId).map((o) => (o.parentId === objectId ? { ...o, parentId: null } : o));
      markScriptOverride(l, 'layer.objects');
    }),
  );
}

/* ================================================================== scripts */

const SCRIPT_TEMPLATES: Record<Exclude<ScriptKind, 'plugin'>, string> = {
  scene: DEFAULT_SCENE_SCRIPT,
  module: `// Module script: export reusable helpers and import them from scene scripts with
//   import { orbit } from "./${'Helpers'}";

export function orbit(layer, { cx = 960, cy = 540, radius = 300, turns = 1, duration = 4 } = {}) {
  layer.expression("position", \`[\${cx} + Math.cos(time / \${duration} * Math.PI * 2 * \${turns}) * \${radius}, \${cy} + Math.sin(time / \${duration} * Math.PI * 2 * \${turns}) * \${radius}]\`);
  return layer;
}
`,
  macro: `// Macro: runs once on the current project (undoable). Selected layers are in \`selection\`.
for (const layer of selection) {
  layer.animate({ from: { opacity: 0, y: layer.get("y") + 40 }, opacity: 1, y: layer.get("y"), duration: 0.6, delay: time - layer.inPoint, easing: "easeOutCubic" });
}
console.log(\`Animated \${selection.length} layer(s) in at \${time.toFixed(2)}s\`);
`,
};

export function newScript(kind: ScriptKind = 'scene', init: Partial<Script> = {}, opts: { merge?: string; label?: string; open?: boolean } = {}): string {
  const compId = useEditor.getState().compId;
  const n = doc.project.scripts.filter((s) => s.kind === kind).length + 1;
  const name = init.name ?? (kind === 'scene' ? `Scene ${n}` : kind === 'module' ? (n === 1 ? 'Helpers' : `Helpers${n}`) : kind === 'macro' ? `Macro ${n}` : n === 1 ? 'My Plugin' : `My Plugin ${n}`);
  const script = createScript({
    kind,
    name,
    code: init.code ?? (kind === 'plugin' ? pluginStarter(n === 1 ? 'my.plugin' : `my.plugin-${n}`, name) : SCRIPT_TEMPLATES[kind]),
    compositionId: kind === 'scene' ? (init.compositionId ?? compId) : null,
    live: kind === 'scene' ? (init.live ?? true) : false,
    language: init.language ?? 'javascript',
    origin: init.origin ?? 'user',
  });
  doc.apply(
    opts.label ?? 'New script',
    (p) => {
      p.scripts.push(script);
    },
    { merge: opts.merge },
  );
  if (opts.open !== false) editor.openTab(script.id);
  return script.id;
}

export function updateScript(id: string, patch: Partial<Pick<Script, 'name' | 'code' | 'live' | 'language' | 'compositionId' | 'kind'>>, opts: { merge?: string; label?: string } = {}): void {
  doc.apply(
    opts.label ?? (patch.code !== undefined ? 'Edit script' : 'Script settings'),
    (p) => {
      const s = p.scripts.find((x) => x.id === id);
      if (!s) return;
      Object.assign(s, patch);
      s.modifiedAt = new Date().toISOString();
    },
    { merge: opts.merge },
  );
}

/* ================================================================== items of the Project panel */

/** Rename a composition, script, file or folder. */
export function renameItem(id: string, name: string): void {
  doc.apply('Rename', (p) => {
    const item = projectItems(p).find((x) => x.id === id) ?? p.folders.find((f) => f.id === id);
    if (item && name.trim()) item.name = name.trim();
  });
}

/**
 * Remove compositions, scripts and files. Layers that show one of them go too. What a script
 * made stays as ordinary layers, unless `made` says otherwise. The project keeps at least one
 * composition: the open one, when all are to go.
 */
export function deleteItems(ids: string[], opts: { made?: boolean } = {}): void {
  const gone = new Set(ids);
  if (doc.project.compositions.every((c) => gone.has(c.id))) gone.delete(useEditor.getState().compId ?? doc.project.compositions[0].id);
  const has = (id: string | null | undefined) => !!id && gone.has(id);
  const items = projectItems(doc.project).filter((x) => gone.has(x.id));
  if (!items.length) return;
  doc.apply(items.length > 1 ? `Delete ${items.length} items` : `Delete ${items[0].name}`, (p) => {
    // layers of scripts that were pre-composed go with their composition
    for (const c of p.compositions) if (has(c.id)) releaseFromScripts(p as Project, c.layers.filter((l) => l.script?.away), true);
    p.compositions = p.compositions.filter((c) => !has(c.id));
    p.scripts = p.scripts.filter((s) => !has(s.id));
    p.assets = p.assets.filter((a) => !has(a.id));
    p.renderQueue = p.renderQueue.filter((j) => !has(j.compositionId));
    for (const s of p.scripts) if (has(s.compositionId)) s.compositionId = null;
    for (const c of p.compositions) {
      const doomed = c.layers.filter((l) => isMadeOf(l, gone) || (opts.made && has(l.script?.scriptId)));
      if (doomed.length) coreDeleteLayers(c as Composition, doomed.map((l) => l.id), editor.time(c.id), live());
      for (const l of c.layers) {
        if (has(l.script?.scriptId)) l.script = null;
        letGo(l, gone);
      }
    }
    if (has(p.activeCompositionId)) p.activeCompositionId = p.compositions[0].id;
  });
}

/** Put compositions and files into the open composition. The first one is on top. */
export function placeItems(ids: string[], opts: { time?: number; index?: number } = {}): string[] {
  const layers: string[] = [];
  doc.together(ids.length > 1 ? `Add ${ids.length} layers` : 'Add layer', () => {
    // every new layer goes on top of those before it
    for (const id of [...ids].reverse()) {
      const layer = findComposition(doc.project, id) ? addPrecompLayer(id, opts) : addAssetLayer(id, opts);
      if (layer) layers.unshift(layer);
    }
  });
  if (layers.length) editor.selectLayers(layers);
  return layers;
}

export function moveItems(ids: string[], folderId: string | null): void {
  doc.apply('Move to folder', (p) => moveToFolder(p, ids, folderId));
}

/** A new folder, with these items in it. */
export function newFolder(name: string, opts: { parentId?: string | null; items?: string[] } = {}): string {
  const id = uid('folder');
  doc.apply('New folder', (p) => {
    p.folders.push({ id, name: name.trim() || 'Folder', parentId: opts.parentId ?? null });
    moveToFolder(p, opts.items ?? [], id);
  });
  return id;
}

/** Remove a folder. Its contents stay in the project. */
export function deleteFolder(id: string): void {
  doc.apply('Remove folder', (p) => removeFolder(p, id));
}

/* ================================================================== clipboard (layers) */

/**
 * Copied layers. One that follows a layer or sits in a group outside the copied set also
 * has a `free` version, written out for a composition in which that layer is missing.
 */
let layerClipboard: Array<{ layer: Layer; free?: Layer }> = [];

export function copyLayers(ids = useEditor.getState().selection.layers): number {
  const comp = activeComp();
  if (!comp || !ids.length) return 0;
  const all = withMembers(comp, ids);
  const bound = new Set(comp.layers.filter((l) => all.has(l.id) && [l.parentId, l.groupId].some((id) => id && !all.has(id))).map((l) => l.id));
  let free: Composition | undefined;
  if (bound.size) {
    free = structuredClone(comp);
    reparentLayers(free, free.layers.filter((l) => bound.has(l.id)), (l) => ({ parentId: l.parentId && all.has(l.parentId) ? l.parentId : null, groupId: l.groupId && all.has(l.groupId) ? l.groupId : null }), editor.time(), live());
  }
  layerClipboard = comp.layers.filter((l) => all.has(l.id)).map((l) => ({ layer: structuredClone(l), free: bound.has(l.id) ? findLayer(free!, l.id) : undefined }));
  return selectionRoots(comp, ids).length;
}

export function cutLayers(): number {
  const n = copyLayers();
  if (n) deleteLayers();
  return n;
}

export function pasteLayers(): number {
  const comp = activeComp();
  if (!comp || !layerClipboard.length) return 0;
  const known = new Set([...comp.layers.map((l) => l.id), ...layerClipboard.map((e) => e.layer.id)]);
  const { layers: copies, ids } = cloneLayers(layerClipboard.map(({ layer, free }) => (free && [layer.parentId, layer.groupId].some((id) => id && !known.has(id)) ? free : layer)));
  doc.apply('Paste layers', (p) => {
    const c = compOf(p);
    if (!c) return;
    c.layers.unshift(...copies);
    normalizeGroups(c);
  });
  const roots = selectionRoots({ ...comp, layers: copies }, ids.values());
  editor.selectLayers(roots.map((l) => l.id));
  return roots.length;
}

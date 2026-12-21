/**
 * Document actions: every visual edit in the studio goes through these functions, which
 * use the same core operations as scripts and the AI, record one undo step each, and
 * mark edited script-generated layers so their next script run keeps the change.
 */
import {
  LABEL_COLORS,
  OBJECT3D_LABELS,
  cloneLayer,
  cloneValue,
  createComposition,
  createEffect,
  createLayer,
  createMask,
  createObject3D,
  createScript,
  deleteLayers as coreDeleteLayers,
  descriptorDefault,
  easyEase,
  ellipsePath,
  evaluateProp,
  findComposition,
  findLayer,
  getEffectDescriptor,
  getPropDescriptor,
  getPropForEdit,
  getPropType,
  layerIndex,
  markScriptOverride,
  moveKeyframes,
  normalizeGroups,
  precompose as corePrecompose,
  rectPath,
  removeKeyframe,
  reorderLayers,
  replaceShaderCode,
  setKeyframe,
  setKeyframeEasing,
  setLayerProp,
  setSeparatePosition,
  slideLayer,
  sortKfs,
  splitLayer,
  starPath,
  toggleAnimated,
  uid,
  wouldCreateCycle,
  DEFAULT_SCENE_SCRIPT,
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
  type Object3DKind,
  type PathValue,
  type Project,
  type PropValue,
  type Script,
  type ScriptKind,
  type TrackMatte,
} from '@nexus/core';
import type { Draft } from 'immer';
import { doc } from './doc';
import { editor, useEditor } from './editor';

type D = Draft<Project>;

const compOf = (p: D, compId = useEditor.getState().compId): Composition | undefined => (compId ? (p.compositions.find((c) => c.id === compId) as Composition | undefined) : undefined);

function activeComp(): Composition | undefined {
  return editor.comp();
}

function eachLayer(p: D, ids: string[], fn: (l: Layer, comp: Composition) => void, compId?: string) {
  const comp = compOf(p, compId);
  if (!comp) return;
  for (const id of ids) {
    const l = findLayer(comp, id);
    if (l) fn(l, comp);
  }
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
  const copy: Composition = JSON.parse(JSON.stringify(src));
  copy.id = uid('comp');
  copy.name = `${src.name} copy`;
  const idMap = new Map<string, string>();
  copy.layers = copy.layers.map((l) => {
    const c = cloneLayer(l);
    idMap.set(l.id, c.id);
    return c;
  });
  for (const l of copy.layers) {
    if (l.parentId) l.parentId = idMap.get(l.parentId) ?? null;
    if (l.groupId) l.groupId = idMap.get(l.groupId) ?? null;
    if (l.matte) l.matte = idMap.has(l.matte.layerId) ? { ...l.matte, layerId: idMap.get(l.matte.layerId)! } : null;
  }
  doc.apply('Duplicate composition', (p) => {
    p.compositions.push(copy);
  });
  return copy.id;
}

export function deleteComposition(compId: string): void {
  doc.apply('Delete composition', (p) => {
    if (p.compositions.length <= 1) return;
    p.compositions = p.compositions.filter((c) => c.id !== compId);
    // precomp layers pointing to it become empty references
    for (const c of p.compositions) for (const l of c.layers) if (l.source?.compositionId === compId) l.source = { ...l.source, compositionId: null };
    for (const s of p.scripts) if (s.compositionId === compId) s.compositionId = null;
    p.renderQueue = p.renderQueue.filter((j) => j.compositionId !== compId);
    if (p.activeCompositionId === compId) p.activeCompositionId = p.compositions[0]?.id ?? null;
  });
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
        l.objects = [createObject3D('model', { scale: [1, 1, 1] }, name), createObject3D('directionalLight', {}, 'Key Light')];
        l.objects[0].assetId = asset.id;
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

export function addPrecompLayer(nestedCompId: string, opts: { index?: number } = {}): string | null {
  const host = activeComp();
  const nested = findComposition(doc.project, nestedCompId);
  if (!host || !nested) return null;
  if (wouldCreateCycle(doc.project, host.id, nested.id)) return null;
  return addLayer('precomp', { name: nested.name, source: { compositionId: nested.id }, index: opts.index, outPoint: Math.min(host.duration, nested.duration) });
}

export function deleteLayers(ids = useEditor.getState().selection.layers): void {
  if (!ids.length) return;
  doc.apply(ids.length > 1 ? 'Delete layers' : 'Delete layer', (p) => {
    const c = compOf(p);
    if (c) coreDeleteLayers(c, new Set(ids));
  });
  editor.selectLayers([]);
}

export function duplicateLayers(ids = useEditor.getState().selection.layers): void {
  const comp = activeComp();
  if (!comp || !ids.length) return;
  const created: string[] = [];
  doc.apply('Duplicate', (p) => {
    const c = compOf(p);
    if (!c) return;
    const ordered = c.layers.filter((l) => ids.includes(l.id));
    for (const l of ordered) {
      const copy = cloneLayer(l);
      copy.name = nextName(c, l.name);
      const idx = c.layers.findIndex((x) => x.id === l.id);
      c.layers.splice(idx, 0, copy);
      created.push(copy.id);
    }
    normalizeGroups(c);
  });
  editor.selectLayers(created);
}

function nextName(comp: Composition, name: string): string {
  const base = name.replace(/\s+\d+$/, '');
  let n = 2;
  const names = new Set(comp.layers.map((l) => l.name));
  while (names.has(`${base} ${n}`)) n++;
  return `${base} ${n}`;
}

export type LayerFieldPatch = Partial<Pick<Layer, 'name' | 'visible' | 'solo' | 'locked' | 'shy' | 'muted' | 'label' | 'blendMode' | 'motionBlur' | 'notes' | 'collapsed'>>;

const FIELD_OVERRIDES: Record<string, string> = { name: 'layer.name', blendMode: 'layer.blendMode', motionBlur: 'layer.motionBlur' };

export function setLayerFields(ids: string[], patch: LayerFieldPatch, label = 'Layer settings'): void {
  doc.apply(label, (p) =>
    eachLayer(p, ids, (l) => {
      Object.assign(l, patch);
      for (const k of Object.keys(patch)) if (FIELD_OVERRIDES[k]) markScriptOverride(l, FIELD_OVERRIDES[k]);
    }),
  );
}

export function renameLayer(id: string, name: string): void {
  if (!name.trim()) return;
  setLayerFields([id], { name: name.trim() }, 'Rename layer');
}

export function moveLayers(ids: string[], targetIndex: number): void {
  doc.apply('Reorder layers', (p) => {
    const c = compOf(p);
    if (c) reorderLayers(c, ids, targetIndex);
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

export function setParent(childIds: string[], parentId: string | null): void {
  doc.apply('Set parent', (p) => {
    const c = compOf(p);
    if (!c) return;
    for (const id of childIds) {
      const l = findLayer(c, id);
      if (!l || id === parentId) continue;
      // refuse cycles
      let cur = parentId ? findLayer(c, parentId) : undefined;
      let cycle = false;
      while (cur) {
        if (cur.id === id) {
          cycle = true;
          break;
        }
        cur = cur.parentId ? findLayer(c, cur.parentId) : undefined;
      }
      if (cycle) continue;
      l.parentId = parentId;
      markScriptOverride(l, 'layer.parentId');
    }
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

export function groupLayers(ids = useEditor.getState().selection.layers): string | null {
  const comp = activeComp();
  if (!comp || !ids.length) return null;
  const group = createLayer('group', comp, { name: nextName(comp, 'Group') });
  const firstIdx = Math.min(...ids.map((id) => layerIndex(comp, id)));
  doc.apply('Group layers', (p) => {
    const c = compOf(p);
    if (!c) return;
    c.layers.splice(firstIdx, 0, group);
    for (const id of ids) {
      const l = findLayer(c, id);
      if (l) {
        l.groupId = group.id;
        markScriptOverride(l, 'layer.groupId');
      }
    }
    normalizeGroups(c);
  });
  editor.selectLayers([group.id]);
  editor.toggleExpanded(group.id, true);
  return group.id;
}

export function ungroup(groupId: string): void {
  doc.apply('Ungroup', (p) => {
    const c = compOf(p);
    const g = c && findLayer(c, groupId);
    if (!c || !g) return;
    for (const l of c.layers) if (l.groupId === groupId) l.groupId = g.groupId ?? null;
    c.layers = c.layers.filter((l) => l.id !== groupId);
    normalizeGroups(c);
  });
}

export function precompose(ids = useEditor.getState().selection.layers, name?: string): string | null {
  const comp = activeComp();
  if (!comp || !ids.length) return null;
  let nestedId: string | null = null;
  doc.apply('Pre-compose', (p) => {
    const c = compOf(p);
    if (!c) return;
    const nested = corePrecompose(p as Project, c, ids, name ?? `${comp.name} Precomp ${p.compositions.length}`);
    nestedId = nested.id;
  });
  return nestedId;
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

export function toggleTimeRemap(id: string): void {
  doc.apply('Time remap', (p) =>
    eachLayer(p, [id], (l) => {
      if (l.timeRemap?.enabled) {
        l.timeRemap = null;
      } else {
        const dur = (l.outPoint - l.startTime) / (l.stretch || 1);
        l.timeRemap = { enabled: true, value: 0, keyframes: [{ id: uid('kf'), time: 0, value: 0 }, { id: uid('kf'), time: dur, value: dur }] };
      }
      markScriptOverride(l, 'layer.timeRemap');
    }),
  );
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
  doc.apply(label, (p) => eachLayer(p, ids, (l) => setLayerProp(l, path, value, t, { forceKey: opts.forceKey })), { merge: opts.merge });
}

/** Replace the code of a shader layer ('props.code') or custom shader effect, parameters included. */
export function setShaderCode(layerId: string, path: string, code: string, label = 'Edit shader code'): void {
  doc.apply(label, (p) =>
    eachLayer(p, [layerId], (l) => {
      const effect = path.startsWith('effects.') ? l.effects.find((e) => e.id === path.split('.')[1]) : null;
      replaceShaderCode(effect ? effect.params : l.props, code);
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
  const comp = activeComp();
  const layer = comp && findLayer(comp, layerId);
  if (!layer) return;
  const lt = (editor.time() - layer.startTime) / (layer.stretch || 1);
  doc.apply('Add keyframe', (p) =>
    eachLayer(p, [layerId], (l) => {
      const prop = getPropForEdit(l, path);
      if (!prop) return;
      const v = evaluateProp(prop, lt, getPropType(l, path));
      setKeyframe(prop, lt, v);
      markScriptOverride(l, path);
    }),
  );
}

export function setExpression(layerId: string, path: string, code: string | null, enabled = true): void {
  doc.apply(
    code == null ? 'Remove expression' : 'Edit expression',
    (p) =>
      eachLayer(p, [layerId], (l) => {
        const prop = getPropForEdit(l, path);
        if (!prop) return;
        if (code == null || !code.trim()) {
          delete prop.expression;
          delete prop.expressionEnabled;
        } else {
          prop.expression = code;
          prop.expressionEnabled = enabled;
        }
        markScriptOverride(l, path);
      }),
    { merge: `expr:${layerId}:${path}` },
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

export function resetProp(layerId: string, path: string): void {
  const comp = activeComp();
  const layer = comp && findLayer(comp, layerId);
  if (!layer) return;
  const d = getPropDescriptor(layer, path);
  if (!d) return;
  let def = descriptorDefault(d);
  if (path === 'transform.position' && comp) def = [comp.width / 2, comp.height / 2];
  doc.apply('Reset property', (p) =>
    eachLayer(p, [layerId], (l) => {
      const prop = getPropForEdit(l, path);
      if (!prop) return;
      prop.value = cloneValue(def);
      delete prop.keyframes;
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
      const kf = getPropForEdit(l, path)?.keyframes?.find((k) => k.id === kfId);
      if (kf) kf.value = cloneValue(value);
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
        if (e.value !== undefined) kf.value = cloneValue(e.value);
        if (e.time !== undefined) {
          kf.time = e.time;
          sortKfs(prop);
        }
        markScriptOverride(l, path);
      });
    }
  });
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
      const copy: Effect = JSON.parse(JSON.stringify(l.effects[i]));
      copy.id = uid('fx');
      for (const prm of Object.values(copy.params)) prm.keyframes?.forEach((k) => (k.id = uid('kf')));
      l.effects.splice(i + 1, 0, copy);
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
    const size = (layer.props.size?.value as [number, number] | undefined) ?? [400, 400];
    const w = size[0] * 0.8;
    const h = size[1] * 0.8;
    path = shape === 'ellipse' ? ellipsePath(w, h) : shape === 'star' ? starPath(5, Math.min(w, h) / 2, Math.min(w, h) / 4.4) : rectPath(w, h);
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

/* ================================================================== 3D objects */

export function addObject3D(layerId: string, kind: Object3DKind): string | null {
  const o = createObject3D(kind, {}, OBJECT3D_LABELS[kind]);
  let ok = false;
  doc.apply(`Add ${OBJECT3D_LABELS[kind]}`, (p) =>
    eachLayer(p, [layerId], (l) => {
      if (l.type !== 'scene3d') return;
      l.objects = [...(l.objects ?? []), o];
      ok = true;
      markScriptOverride(l, 'layer.objects');
    }),
  );
  if (ok) editor.select({ object: { layerId, objectId: o.id } });
  return ok ? o.id : null;
}

export function updateObject3D(layerId: string, objectId: string, patch: { name?: string; visible?: boolean; parentId?: string | null; assetId?: string | null }): void {
  doc.apply('Edit 3D object', (p) =>
    eachLayer(p, [layerId], (l) => {
      const o = l.objects?.find((x) => x.id === objectId);
      if (o) Object.assign(o, patch);
      markScriptOverride(l, 'layer.objects');
    }),
  );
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

const SCRIPT_TEMPLATES: Record<ScriptKind, string> = {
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

export function newScript(kind: ScriptKind = 'scene', init: Partial<Script> = {}): string {
  const compId = useEditor.getState().compId;
  const n = doc.project.scripts.filter((s) => s.kind === kind).length + 1;
  const name = init.name ?? (kind === 'scene' ? `Scene ${n}` : kind === 'module' ? (n === 1 ? 'Helpers' : `Helpers${n}`) : `Macro ${n}`);
  const script = createScript({
    kind,
    name,
    code: init.code ?? SCRIPT_TEMPLATES[kind],
    compositionId: kind === 'scene' ? (init.compositionId ?? compId) : null,
    live: kind === 'scene' ? (init.live ?? true) : false,
    language: init.language ?? 'javascript',
    origin: init.origin ?? 'user',
  });
  doc.apply('New script', (p) => {
    p.scripts.push(script);
  });
  editor.openTab(script.id);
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

export function deleteScript(id: string, removeLayers: boolean): void {
  doc.apply('Delete script', (p) => {
    p.scripts = p.scripts.filter((s) => s.id !== id);
    for (const c of p.compositions) {
      if (removeLayers) coreDeleteLayers(c as Composition, new Set(c.layers.filter((l) => l.script?.scriptId === id).map((l) => l.id)));
      else for (const l of c.layers) if (l.script?.scriptId === id) l.script = null;
    }
  });
  editor.closeTab(id);
}

/* ================================================================== assets */

export function renameAsset(id: string, name: string): void {
  doc.apply('Rename asset', (p) => {
    const a = p.assets.find((x) => x.id === id);
    if (a && name.trim()) a.name = name.trim();
  });
}

export function deleteAssets(ids: string[]): void {
  doc.apply('Delete assets', (p) => {
    const set = new Set(ids);
    p.assets = p.assets.filter((a) => !set.has(a.id));
    for (const c of p.compositions) {
      coreDeleteLayers(c as Composition, new Set(c.layers.filter((l) => l.source?.assetId && set.has(l.source.assetId)).map((l) => l.id)));
      for (const l of c.layers) for (const o of l.objects ?? []) if (o.assetId && set.has(o.assetId)) o.assetId = null;
    }
  });
  editor.select({ assets: [] });
}

/* ================================================================== clipboard (layers) */

let layerClipboard: Layer[] = [];

export function copyLayers(ids = useEditor.getState().selection.layers): number {
  const comp = activeComp();
  if (!comp) return 0;
  layerClipboard = comp.layers.filter((l) => ids.includes(l.id)).map((l) => JSON.parse(JSON.stringify(l)));
  return layerClipboard.length;
}

export function cutLayers(): number {
  const n = copyLayers();
  if (n) deleteLayers();
  return n;
}

export function pasteLayers(): number {
  const comp = activeComp();
  if (!comp || !layerClipboard.length) return 0;
  const map = new Map<string, string>();
  const copies = layerClipboard.map((l) => {
    const c = cloneLayer(l);
    map.set(l.id, c.id);
    return c;
  });
  for (const c of copies) {
    if (c.parentId) c.parentId = map.get(c.parentId) ?? (findLayer(comp, c.parentId) ? c.parentId : null);
    if (c.groupId) c.groupId = map.get(c.groupId) ?? null;
    if (c.matte) c.matte = map.has(c.matte.layerId) ? { ...c.matte, layerId: map.get(c.matte.layerId)! } : findLayer(comp, c.matte.layerId) ? c.matte : null;
    if (c.label === undefined) c.label = LABEL_COLORS[0];
  }
  doc.apply('Paste layers', (p) => {
    const c = compOf(p);
    if (!c) return;
    c.layers.unshift(...copies);
    normalizeGroups(c);
  });
  editor.selectLayers(copies.map((c) => c.id));
  return copies.length;
}

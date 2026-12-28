/**
 * Editor (view) state: active composition, playhead, selection, tools and panel view
 * settings. Not part of the document and not undoable (like selection in other DCC apps).
 */
import { create } from 'zustand';
import { findComposition, projectItems, type Composition } from '@nexus/core';
import { useDoc } from './doc';

export type Tool = 'select' | 'hand' | 'zoom' | 'rotate' | 'anchor' | 'rect' | 'ellipse' | 'star' | 'pen' | 'text' | 'orbit';
export type Resolution = 'auto' | 1 | 0.5 | 0.333 | 0.25;

export interface Selection {
  layers: string[];
  /** Selected keyframes: `${layerId}|${path}|${keyframeId}` */
  keys: string[];
  /** Selected property rows: `${layerId}|${path}` */
  props: string[];
  /** What is selected in the Project panel: compositions, scripts, files. */
  items: string[];
  /** Effect highlighted in the inspector. */
  effect: { layerId: string; effectId: string } | null;
  /** Selected mask / 3D object (inspector focus). */
  mask: { layerId: string; maskId: string } | null;
  object: { layerId: string; objectId: string } | null;
}

export const EMPTY_SELECTION: Selection = { layers: [], keys: [], props: [], items: [], effect: null, mask: null, object: null };

export interface ViewerSettings {
  zoom: number | 'fit';
  pan: [number, number];
  resolution: Resolution;
  grid: boolean;
  safe: boolean;
  checker: boolean;
  motionPaths: boolean;
  /** Mask mode: shape tools draw masks on the selected layer instead of new shape layers. */
  maskMode: boolean;
}

export interface TimelineSettings {
  /** Pixels per second; null = fit the composition. */
  pxPerSec: number | null;
  scrollX: number;
  scrollY: number;
  expanded: Record<string, boolean>;
  /** Expanded property groups `${layerId}|${group}` */
  groups: Record<string, boolean>;
  graph: boolean;
  hideShy: boolean;
  /** Only properties with keyframes or an expression, of all layers. */
  animatedOnly: boolean;
  snapping: boolean;
}

/** How loud the preview is played on this computer. It is no part of the project. */
export interface PreviewSound {
  /** 0 to 1 */
  volume: number;
  muted: boolean;
}

export interface EditorState {
  compId: string | null;
  /** Playhead per composition (composition seconds). */
  times: Record<string, number>;
  selection: Selection;
  playing: boolean;
  loop: boolean;
  sound: PreviewSound;
  tool: Tool;
  viewer: ViewerSettings;
  timeline: TimelineSettings;
  /** Code editor tabs: script ids, 'comp-code:<compId>', 'prop:<layerId>|<path>' (code properties) or 'expr:<layerId>|<path>' (expressions). */
  openTabs: string[];
  activeTab: string | null;
  /** Composition breadcrumb (nested comps opened from precomp layers). */
  compTrail: string[];
}

export const useEditor = create<EditorState>(() => ({
  compId: null,
  times: {},
  selection: EMPTY_SELECTION,
  playing: false,
  loop: true,
  sound: { volume: 1, muted: false },
  tool: 'select',
  viewer: { zoom: 'fit', pan: [0, 0], resolution: 'auto', grid: false, safe: false, checker: false, motionPaths: true, maskMode: false },
  timeline: { pxPerSec: null, scrollX: 0, scrollY: 0, expanded: {}, groups: {}, graph: false, hideShy: false, animatedOnly: false, snapping: true },
  openTabs: [],
  activeTab: null,
  compTrail: [],
}));

export const editor = {
  get state(): EditorState {
    return useEditor.getState();
  },
  comp(): Composition | undefined {
    return findComposition(useDoc.getState().project, useEditor.getState().compId);
  },
  time(compId = useEditor.getState().compId): number {
    return compId ? (useEditor.getState().times[compId] ?? 0) : 0;
  },
  setTime(t: number, compId = useEditor.getState().compId): void {
    if (!compId) return;
    const comp = findComposition(useDoc.getState().project, compId);
    const max = comp ? Math.max(0, comp.duration - 1 / comp.fps) : t;
    const clamped = Math.max(0, Math.min(max, t));
    const s = useEditor.getState();
    if (s.times[compId] === clamped) return;
    useEditor.setState({ times: { ...s.times, [compId]: clamped } });
  },
  /** Snap to the frame grid of the active composition. */
  setFrameTime(t: number): void {
    const comp = editor.comp();
    if (!comp) return;
    editor.setTime(Math.round(t * comp.fps) / comp.fps);
  },
  stepFrames(n: number): void {
    const comp = editor.comp();
    if (!comp) return;
    const frame = Math.round(editor.time() * comp.fps) + n;
    editor.setTime(frame / comp.fps);
  },
  openComp(compId: string, opts: { trail?: boolean } = {}): void {
    const s = useEditor.getState();
    if (s.compId === compId) return;
    const compTrail = opts.trail && s.compId ? [...s.compTrail, s.compId] : [];
    useEditor.setState({ compId, selection: EMPTY_SELECTION, playing: false, compTrail });
  },
  select(patch: Partial<Selection>): void {
    // one part of a layer at a time
    const part = patch.effect || patch.mask || patch.object ? { effect: null, mask: null, object: null } : {};
    useEditor.setState((s) => ({ selection: { ...s.selection, ...part, ...patch } }));
  },
  /** What is selected in layers (keyframes, an effect, a mask, a 3D object) gives way to the layers themselves. */
  wholeLayers(): void {
    const { keys, effect, mask, object } = useEditor.getState().selection;
    if (keys.length || effect || mask || object) editor.select({ keys: [], effect: null, mask: null, object: null });
  },
  selectLayers(ids: string[], mode: 'replace' | 'add' | 'toggle' = 'replace'): void {
    const cur = useEditor.getState().selection.layers;
    let layers: string[];
    if (mode === 'replace') layers = ids;
    else if (mode === 'add') layers = [...new Set([...cur, ...ids])];
    else {
      const set = new Set(cur);
      for (const id of ids) {
        if (set.has(id)) set.delete(id);
        else set.add(id);
      }
      layers = [...set];
    }
    useEditor.setState((s) => ({
      selection: {
        ...s.selection,
        layers,
        effect: s.selection.effect && layers.includes(s.selection.effect.layerId) ? s.selection.effect : null,
        mask: s.selection.mask && layers.includes(s.selection.mask.layerId) ? s.selection.mask : null,
        object: s.selection.object && layers.includes(s.selection.object.layerId) ? s.selection.object : null,
      },
    }));
  },
  clearSelection(): void {
    useEditor.setState({ selection: EMPTY_SELECTION });
  },
  setTool(tool: Tool): void {
    useEditor.setState({ tool });
  },
  viewer(patch: Partial<ViewerSettings>): void {
    useEditor.setState((s) => ({ viewer: { ...s.viewer, ...patch } }));
  },
  sound(patch: Partial<PreviewSound>): void {
    useEditor.setState((s) => ({ sound: { ...s.sound, ...patch } }));
  },
  timeline(patch: Partial<TimelineSettings>): void {
    useEditor.setState((s) => ({ timeline: { ...s.timeline, ...patch } }));
  },
  toggleExpanded(layerId: string, open?: boolean): void {
    useEditor.setState((s) => ({
      timeline: { ...s.timeline, expanded: { ...s.timeline.expanded, [layerId]: open ?? !s.timeline.expanded[layerId] } },
    }));
  },
  openTab(id: string): void {
    useEditor.setState((s) => ({ openTabs: s.openTabs.includes(id) ? s.openTabs : [...s.openTabs, id], activeTab: id }));
  },
  closeTab(id: string): void {
    useEditor.setState((s) => {
      const openTabs = s.openTabs.filter((t) => t !== id);
      const idx = s.openTabs.indexOf(id);
      const activeTab = s.activeTab === id ? (openTabs[Math.min(idx, openTabs.length - 1)] ?? null) : s.activeTab;
      return { openTabs, activeTab };
    });
  },
};

/** What was selected in earlier states of the document: undo and redo bring it back. */
const selectionAt = new WeakMap<Composition[], { compId: string | null; selection: Selection }>();

/** Keep selection and tabs consistent when the document changes (undo, delete...). */
useDoc.subscribe((s, prev) => {
  if (s.project === prev.project) return;
  const e = useEditor.getState();
  const edited = s.project.compositions !== prev.project.compositions;
  if (edited) selectionAt.set(prev.project.compositions, { compId: e.compId, selection: e.selection });
  const project = s.project;
  let compId = e.compId;
  if (!compId || !findComposition(project, compId)) compId = project.activeCompositionId && findComposition(project, project.activeCompositionId) ? project.activeCompositionId : (project.compositions[0]?.id ?? null);
  const comp = findComposition(project, compId);
  const ids = new Set(comp?.layers.map((l) => l.id) ?? []);
  const before = edited ? selectionAt.get(s.project.compositions) : undefined;
  const sel = before?.compId === compId ? before.selection : e.selection;
  const layers = sel.layers.filter((id) => ids.has(id));
  const keys = sel.keys.filter((k) => ids.has(k.split('|')[0]));
  const props = sel.props.filter((k) => ids.has(k.split('|')[0]));
  const itemIds = new Set(projectItems(project).map((x) => x.id));
  const items = sel.items.filter((id) => itemIds.has(id));
  const scriptIds = new Set(project.scripts.map((x) => x.id));
  const compIds = new Set(project.compositions.map((c) => c.id));
  const layerIds = new Set(project.compositions.flatMap((c) => c.layers.map((l) => l.id)));
  const tabOk = (t: string) =>
    scriptIds.has(t) || (t.startsWith('comp-code:') && compIds.has(t.slice(10))) || (/^(prop|expr):/.test(t) && layerIds.has(t.slice(5, t.indexOf('|'))));
  const openTabs = e.openTabs.filter(tabOk);
  const changed =
    compId !== e.compId ||
    sel !== e.selection ||
    layers.length !== sel.layers.length ||
    keys.length !== sel.keys.length ||
    props.length !== sel.props.length ||
    items.length !== sel.items.length ||
    openTabs.length !== e.openTabs.length;
  if (!changed) return;
  useEditor.setState({
    compId,
    selection: {
      ...sel,
      layers,
      keys,
      props,
      items,
      effect: sel.effect && ids.has(sel.effect.layerId) ? sel.effect : null,
      mask: sel.mask && ids.has(sel.mask.layerId) ? sel.mask : null,
      object: sel.object && ids.has(sel.object.layerId) ? sel.object : null,
    },
    openTabs,
    activeTab: e.activeTab && tabOk(e.activeTab) ? e.activeTab : (openTabs[0] ?? null),
    compTrail: e.compTrail.filter((c) => compIds.has(c)),
  });
});

/** Measurements published by panels (fit zoom of the viewer, fit scale of the timeline). */
export const viewMetrics = { fitZoom: 0.5, fitPxPerSec: 100 };

/**
 * Viewer: the GPU-rendered composition with interactive overlays — selection, move /
 * scale / rotate / anchor gizmos, motion paths, mask & path vertex editing, shape, pen and
 * text tools, objects and camera of 3D layers, hand/zoom navigation, grid and safe areas.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Crosshair,
  Camera,
  Circle,
  Grid3x3,
  Hand,
  MousePointer2,
  Orbit,
  PenTool,
  RotateCw,
  ScanLine,
  Square,
  Star,
  Type as TypeIcon,
  ZoomIn,
  Route,
  Scissors,
} from 'lucide-react';
import {
  Mat,
  ellipsePath,
  findComposition,
  findLayer,
  getPropType,
  evaluateProp,
  isAnimated,
  rectPath,
  roundTo as round,
  starPath,
  type Composition,
  type Layer,
  type Mat2D,
  type PathValue,
  type PathVertex,
  type Vec2,
  type Vec3,
} from '@nexus/core';
import * as A from '../state/actions';
import { doc, useDoc } from '../state/doc';
import { editor, useEditor, viewMetrics, type Resolution, type Tool } from '../state/editor';
import { ui, useUI } from '../state/ui';
import { engineHost } from '../services/engineHost';
import { nudge, run } from '../services/commands';
import { importFiles } from '../services/assets';
import { dragKind, dropped, take } from '../services/drags';
import { Select } from '../components/fields';
import { useBlockBrowserWheelZoom } from '../components/hooks';
import { FloorGrid, SceneOverlay } from './SceneOverlay';
import { panned, pixelAt, pull, type Handle, type HandleDrag } from './handles';
import { anchorMoved, dragState, evaluator, movedPosition, rotatedValue, scaledValue, type LayerDragState } from './transforms';

type Drag =
  /** `object`: what a click without moving selects. */
  | { kind: 'move'; start: Vec2; states: LayerDragState[]; moved?: boolean; object?: { layerId: string; objectId: string } }
  | { kind: 'object'; start: Vec2; layerId: string; objectId: string; handle: Handle; toLayer: Mat2D; pull: HandleDrag; moved?: boolean }
  | { kind: 'scale'; start: Vec2; state: LayerDragState; axis: 'x' | 'y' | 'xy' }
  | { kind: 'rotate'; start: Vec2; states: LayerDragState[] }
  | { kind: 'anchor'; start: Vec2; state: LayerDragState; anchor: Vec2; snaps: Vec2[] }
  | { kind: 'vertex'; start: Vec2; state: LayerDragState; path: string; index: number; part: 'p' | 'i' | 'o'; base: PathValue }
  | { kind: 'pan'; startClient: Vec2; pan: [number, number] }
  | { kind: 'marquee'; start: Vec2; cur: Vec2; additive: boolean }
  | { kind: 'shape'; start: Vec2; cur: Vec2; tool: 'rect' | 'ellipse' | 'star' }
  | { kind: 'orbit'; startClient: Vec2; layerId: string; camPos: Vec3; target: Vec3 }
  | { kind: 'pan-camera'; layerId: string; toLayer: Mat2D; at: (point: Vec2) => [Vec3, Vec3] | null }
  | { kind: 'pen-handle'; index: number };

const TOOLS: Array<{ id: Tool; icon: typeof Hand; label: string; key: string }> = [
  { id: 'select', icon: MousePointer2, label: 'Selection', key: 'V' },
  { id: 'hand', icon: Hand, label: 'Hand (hold Space)', key: 'H' },
  { id: 'zoom', icon: ZoomIn, label: 'Zoom (Alt: out)', key: 'Z' },
  { id: 'rotate', icon: RotateCw, label: 'Rotation', key: 'W' },
  { id: 'anchor', icon: Crosshair, label: 'Anchor point (click or drag to place, snaps to the layer box)', key: 'Y' },
  { id: 'rect', icon: Square, label: 'Rectangle', key: 'Q' },
  { id: 'ellipse', icon: Circle, label: 'Ellipse', key: 'Q' },
  { id: 'star', icon: Star, label: 'Star', key: 'Q' },
  { id: 'pen', icon: PenTool, label: 'Pen (click: corner, drag: curve, Enter: finish)', key: 'G' },
  { id: 'text', icon: TypeIcon, label: 'Text', key: 'T' },
  { id: 'orbit', icon: Orbit, label: '3D camera (drag: turn, Shift+drag: move, wheel: distance)', key: 'O' },
];

/** Pixels of the screen that the pointer may move in a click. */
const CLICK = 3;

const ZOOMS = [0.1, 0.25, 0.333, 0.5, 0.75, 1, 1.5, 2, 3, 4, 8];

export function ViewerPanel() {
  const project = useDoc((s) => s.project);
  const compId = useEditor((s) => s.compId);
  const comp = findComposition(project, compId);
  return (
    <div className="panel" data-panel="viewer">
      <ViewerToolbar comp={comp} />
      {comp ? <ViewerStage comp={comp} /> : <div className="empty grow">No composition. Create one with Composition ▸ New (Ctrl+N).</div>}
      <Transport comp={comp} />
    </div>
  );
}

function ViewerToolbar({ comp }: { comp?: Composition }) {
  const tool = useEditor((s) => s.tool);
  const v = useEditor((s) => s.viewer);
  const trail = useEditor((s) => s.compTrail);
  const project = useDoc((s) => s.project);
  const zoomLabel = v.zoom === 'fit' ? 'fit' : String(v.zoom);
  return (
    <div className="panel-toolbar wraps">
      {TOOLS.map((t) => (
        <button key={t.id} className={`icon-btn${tool === t.id ? ' on' : ''}`} title={`${t.label} (${t.key})`} onClick={() => editor.setTool(t.id)} data-tool={t.id}>
          <t.icon />
        </button>
      ))}
      <span className="sep" />
      <button className={`icon-btn${v.maskMode ? ' on' : ''}`} title="Mask mode: shape and pen tools draw masks on the selected layer" onClick={() => editor.viewer({ maskMode: !v.maskMode })}>
        <Scissors />
      </button>
      <span className="sep" />
      {trail.length ? (
        <span className="row" style={{ gap: 2, fontSize: 11 }}>
          {trail.map((id) => (
            <button key={id} className="btn small ghost" onClick={() => useEditor.setState((s) => ({ compId: id, compTrail: s.compTrail.slice(0, s.compTrail.indexOf(id)) }))}>
              {findComposition(project, id)?.name ?? '?'} ›
            </button>
          ))}
        </span>
      ) : null}
      <Select
        value={comp?.id ?? ''}
        options={project.compositions.map((c) => ({ value: c.id, label: c.name }))}
        onChange={(id) => editor.openComp(id)}
        style={{ maxWidth: 150 }}
        title="Composition"
      />
      <span className="grow" />
      <Select
        value={zoomLabel}
        options={[{ value: 'fit', label: 'Fit' }, ...ZOOMS.map((z) => ({ value: String(z), label: `${Math.round(z * 100)}%` })), ...(v.zoom !== 'fit' && !ZOOMS.includes(v.zoom) ? [{ value: String(v.zoom), label: `${Math.round(v.zoom * 100)}%` }] : [])]}
        onChange={(z) => editor.viewer({ zoom: z === 'fit' ? 'fit' : Number(z), pan: [0, 0] })}
        style={{ maxWidth: 64 }}
        title="Zoom"
      />
      <Select
        value={String(v.resolution)}
        options={[
          { value: 'auto', label: 'Auto' },
          { value: '1', label: 'Full' },
          { value: '0.5', label: 'Half' },
          { value: '0.333', label: 'Third' },
          { value: '0.25', label: 'Quarter' },
        ]}
        onChange={(r) => editor.viewer({ resolution: (r === 'auto' ? 'auto' : Number(r)) as Resolution })}
        style={{ maxWidth: 70 }}
        title="Resolution of the preview"
      />
    </div>
  );
}

/** What is drawn over the picture. */
function ViewOptions() {
  const v = useEditor((s) => s.viewer);
  return (
    <>
      <button className={`icon-btn${v.grid ? ' on' : ''}`} title="Grid" onClick={() => editor.viewer({ grid: !v.grid })}>
        <Grid3x3 />
      </button>
      <button className={`icon-btn${v.safe ? ' on' : ''}`} title="Title / action safe" onClick={() => editor.viewer({ safe: !v.safe })}>
        <ScanLine />
      </button>
      <button className={`icon-btn${v.motionPaths ? ' on' : ''}`} title="Motion paths" onClick={() => editor.viewer({ motionPaths: !v.motionPaths })}>
        <Route />
      </button>
      <button className={`icon-btn${v.checker ? ' on' : ''}`} title="Transparency grid" onClick={() => editor.viewer({ checker: !v.checker })}>
        <svg viewBox="0 0 16 16" fill="currentColor">
          <rect x="2" y="2" width="4" height="4" />
          <rect x="10" y="2" width="4" height="4" />
          <rect x="6" y="6" width="4" height="4" />
          <rect x="2" y="10" width="4" height="4" />
          <rect x="10" y="10" width="4" height="4" />
        </svg>
      </button>
      <button className="icon-btn" title="Save frame as PNG" onClick={() => run('file.snapshot')}>
        <Camera />
      </button>
      <span className="sep" />
    </>
  );
}

function ViewerStage({ comp }: { comp: Composition }) {
  const host = useRef<HTMLDivElement>(null);
  useBlockBrowserWheelZoom(host);
  const stage = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<[number, number]>([800, 450]);
  const [, setTick] = useState(0);
  const v = useEditor((s) => s.viewer);
  const tool = useEditor((s) => s.tool);
  const selection = useEditor((s) => s.selection);
  const time = useEditor((s) => s.times[comp.id] ?? 0);
  const engineError = useState<string | null>(null);
  const graphics = useUI((s) => s.graphics);
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const [spaceHand, setSpaceHand] = useState(false);
  const [pen, setPen] = useState<PathVertex[] | null>(null);
  const [textEdit, setTextEdit] = useState<{ layerId: string; at: Vec2; value: string } | null>(null);
  const [dropping, setDropping] = useState(false);

  // fit / zoom
  const fit = Math.max(0.02, Math.min((size[0] - 40) / comp.width, (size[1] - 40) / comp.height));
  viewMetrics.fitZoom = fit;
  const zoom = v.zoom === 'fit' ? fit : v.zoom;
  const left = Math.round((size[0] - comp.width * zoom) / 2 + v.pan[0]);
  const top = Math.round((size[1] - comp.height * zoom) / 2 + v.pan[1]);
  const toScreen = useCallback((p: Vec2): Vec2 => [left + p[0] * zoom, top + p[1] * zoom], [left, top, zoom]);

  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize([el.clientWidth, el.clientHeight]));
    ro.observe(el);
    setSize([el.clientWidth, el.clientHeight]);
    return () => ro.disconnect();
  }, []);

  // attach the engine canvas
  useEffect(() => {
    let cancelled = false;
    engineHost.init().then(
      (engine) => {
        if (cancelled || !stage.current) return;
        if (engine.canvas.parentElement !== stage.current) stage.current.appendChild(engine.canvas);
        engineHost.invalidate();
      },
      (err) => engineError[1](String(err?.message ?? err)),
    );
    const off = engineHost.onFrame(() => setTick((n) => (n + 1) % 1_000_000));
    return () => {
      cancelled = true;
      off();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // render resolution
  useEffect(() => {
    const dpr = window.devicePixelRatio || 1;
    const q = v.resolution === 'auto' ? Math.min(1, Math.max(0.25, Math.ceil(zoom * dpr * 4) / 4)) : v.resolution;
    engineHost.setViewQuality(q);
  }, [v.resolution, zoom]);

  // space = temporary hand
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !e.repeat && host.current?.matches(':hover') && !isTyping(e)) setSpaceHand(true);
    };
    const up = (e: KeyboardEvent) => e.code === 'Space' && setSpaceHand(false);
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, []);

  // pen: Enter finishes, Escape cancels
  useEffect(() => {
    if (!pen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        finishPen(pen, false);
      } else if (e.key === 'Escape') setPen(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const effectiveTool: Tool = spaceHand ? 'hand' : tool;
  const compPoint = (e: { clientX: number; clientY: number }): Vec2 => {
    const r = host.current!.getBoundingClientRect();
    return [(e.clientX - r.left - left) / zoom, (e.clientY - r.top - top) / zoom];
  };
  const setDragBoth = (d: Drag | null) => {
    dragRef.current = d;
    setDrag(d);
  };

  const selectedLayers = selection.layers.map((id) => findLayer(comp, id)).filter((l): l is Layer => !!l);

  function finishPen(verts: PathVertex[], closed: boolean) {
    setPen(null);
    if (verts.length < 2) return;
    const target = useEditor.getState().viewer.maskMode ? selectedLayers[0] : undefined;
    if (target) {
      const st = dragState(comp, target.id, editor.time());
      if (!st) return;
      const local = verts.map((vx) => {
        const p = Mat.apply(st.inverse, vx.p as Vec2);
        return { p, i: Mat.applyVector(st.inverse, vx.i as Vec2), o: Mat.applyVector(st.inverse, vx.o as Vec2) };
      });
      A.addMask(target.id, { closed, vertices: local });
      return;
    }
    const xs = verts.map((p) => p.p[0]);
    const ys = verts.map((p) => p.p[1]);
    const cx = round((Math.min(...xs) + Math.max(...xs)) / 2);
    const cy = round((Math.min(...ys) + Math.max(...ys)) / 2);
    const path: PathValue = { closed, vertices: verts.map((p) => ({ p: [round(p.p[0] - cx), round(p.p[1] - cy)], i: p.i, o: p.o })) };
    A.addLayer('shape', {
      name: 'Path',
      transform: { position: [cx, cy] },
      props: { shape: 'path', path, fillEnabled: closed, strokeEnabled: true, stroke: '#ffffff', strokeWidth: 6 },
    });
  }

  /** Start moving a layer's anchor point; `grab` is the comp point that sticks to the cursor. */
  function beginAnchorDrag(state: LayerDragState, grab: Vec2): Extract<Drag, { kind: 'anchor' }> | null {
    const g = engineHost.geometry(state.id);
    if (!g) return null;
    const q = g.quad as Vec2[];
    const mid = (a: Vec2, b: Vec2): Vec2 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const snaps = [...q, mid(q[0], q[1]), mid(q[1], q[2]), mid(q[2], q[3]), mid(q[3], q[0]), mid(q[0], q[2])];
    doc.begin('Move anchor point');
    const d = { kind: 'anchor' as const, start: grab, state, anchor: g.anchor as Vec2, snaps };
    setDragBoth(d);
    return d;
  }

  function previewAnchor(d: Extract<Drag, { kind: 'anchor' }>, pt: Vec2, t: number, free: boolean) {
    let target: Vec2 = [d.anchor[0] + pt[0] - d.start[0], d.anchor[1] + pt[1] - d.start[1]];
    if (!free) {
      const near = d.snaps
        .map((p) => ({ p, dist: Math.hypot(p[0] - target[0], p[1] - target[1]) * zoom }))
        .sort((a, b) => a.dist - b.dist)[0];
      if (near && near.dist < 8) target = near.p;
    }
    A.previewProps([d.state.id], () => anchorMoved(d.state, [target[0] - d.anchor[0], target[1] - d.anchor[1]]), t);
  }

  /** The 3D layer whose objects are being worked on, not the layer as a whole. */
  const inScene = selectedLayers.length === 1 && selection.object?.layerId === selectedLayers[0].id && selectedLayers[0].objects?.some((o) => o.id === selection.object!.objectId) ? selectedLayers[0] : null;

  function pickObject(layerId: string, pt: Vec2) {
    const g = engineHost.geometry(layerId);
    return (g && engineHost.scene3d(layerId)?.pick(Mat.apply(Mat.invert(g.matrix), pt))) ?? null;
  }

  /** Select an object of a 3D layer and take hold of it. `grabbed`: the point of the scene under the pointer. */
  function takeObject(layer: Layer, objectId: string, handle: Handle, pt: Vec2, grabbed?: Vec3) {
    if (selectedLayers.length !== 1 || selectedLayers[0].id !== layer.id) editor.selectLayers([layer.id]);
    editor.select({ object: { layerId: layer.id, objectId } });
    const g = engineHost.geometry(layer.id);
    const scene = engineHost.scene3d(layer.id);
    const place = scene?.place(objectId);
    const object = evaluator(comp).objects(layer, editor.time()).find((o) => o.id === objectId);
    if (!g || !scene || !place || !object || layer.locked) return;
    const toLayer = Mat.invert(g.matrix);
    const pulled = pull(handle, scene.view, place, object.props, Mat.apply(toLayer, pt), pixelAt(scene.view, place, g.matrix, zoom), grabbed);
    if (!pulled) return;
    doc.begin(pulled.label);
    setDragBoth({ kind: 'object', start: pt, layerId: layer.id, objectId, handle, toLayer, pull: pulled });
  }

  /** A press inside of a scene takes one of its objects, or goes back to the whole layer. */
  function pressScene(scene: Layer, hit: string | null, pt: Vec2, turn: boolean): boolean {
    if (hit !== scene.id) return false;
    const picked = pickObject(scene.id, pt);
    if (!picked) return false;
    if (turn) editor.select({ object: { layerId: scene.id, objectId: picked.id } });
    else takeObject(scene, picked.id, { move: 'free' }, pt, picked.at);
    return true;
  }

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button === 1 || (e.button === 0 && effectiveTool === 'hand')) {
      host.current!.setPointerCapture(e.pointerId);
      setDragBoth({ kind: 'pan', startClient: [e.clientX, e.clientY], pan: [...v.pan] });
      return;
    }
    if (e.button !== 0) return;
    host.current!.focus();
    const pt = compPoint(e);
    const t = editor.time();
    const handle = (e.target as Element).closest('[data-handle]')?.getAttribute('data-handle');
    host.current!.setPointerCapture(e.pointerId);

    if (handle) {
      const [kind, layerId, ...rest] = handle.split(':');
      const st = dragState(comp, layerId, t);
      if (!st) return;
      if (kind === 'object') {
        const [objectId, move, axis] = rest;
        takeObject(st.layer, objectId, (axis === undefined ? { move } : { move, axis: Number(axis) }) as Handle, pt);
      } else if (kind === 'scale') {
        doc.begin('Scale');
        setDragBoth({ kind: 'scale', start: pt, state: st, axis: rest[0] as 'x' | 'y' | 'xy' });
      } else if (kind === 'rotate') {
        doc.begin('Rotate');
        setDragBoth({ kind: 'rotate', start: pt, states: [st] });
      } else if (kind === 'anchor') {
        beginAnchorDrag(st, pt);
      } else if (kind === 'vertex') {
        const [path, index, part] = [rest[0], Number(rest[1]), (rest[2] ?? 'p') as 'p' | 'i' | 'o'];
        const layer = findLayer(comp, layerId)!;
        const prop = path === 'props.path' ? layer.props.path : layer.masks.find((m) => `masks.${m.id}.path` === path)?.path;
        if (!prop) return;
        const base = evaluateProp(prop, (t - layer.startTime) / (layer.stretch || 1), 'path') as PathValue;
        doc.begin('Edit path');
        setDragBoth({ kind: 'vertex', start: pt, state: st, path, index, part, base });
      }
      return;
    }

    switch (effectiveTool) {
      case 'zoom': {
        const k = e.altKey ? 0.5 : 2;
        const nz = Math.max(0.05, Math.min(16, zoom * k));
        // keep the clicked point under the cursor
        const r = host.current!.getBoundingClientRect();
        const sx = e.clientX - r.left;
        const sy = e.clientY - r.top;
        const nl = sx - pt[0] * nz;
        const nt = sy - pt[1] * nz;
        editor.viewer({ zoom: nz, pan: [nl - (size[0] - comp.width * nz) / 2, nt - (size[1] - comp.height * nz) / 2] });
        return;
      }
      case 'rect':
      case 'ellipse':
      case 'star':
        setDragBoth({ kind: 'shape', start: pt, cur: pt, tool: effectiveTool });
        return;
      case 'pen': {
        const verts = pen ?? [];
        if (verts.length > 2) {
          const first = toScreen(verts[0].p as Vec2);
          const r = host.current!.getBoundingClientRect();
          if (Math.hypot(first[0] - (e.clientX - r.left), first[1] - (e.clientY - r.top)) < 8) {
            finishPen(verts, true);
            return;
          }
        }
        const next = [...verts, { p: [round(pt[0]), round(pt[1])] as [number, number], i: [0, 0] as [number, number], o: [0, 0] as [number, number] }];
        setPen(next);
        setDragBoth({ kind: 'pen-handle', index: next.length - 1 });
        return;
      }
      case 'text': {
        const id = A.addLayer('text', { name: 'Text', transform: { position: [round(pt[0]), round(pt[1])] }, props: { text: 'Text', fontSize: Math.round(Math.max(24, comp.height / 12)) } });
        if (id) setTextEdit({ layerId: id, at: pt, value: '' });
        editor.setTool('select');
        return;
      }
      case 'orbit': {
        const l = selectedLayers.find((x) => x.type === 'scene3d') ?? comp.layers.find((x) => x.type === 'scene3d');
        if (!l) {
          ui.toast('Select a 3D Scene layer to orbit its camera', 'info');
          return;
        }
        const props = evaluator(comp).props(l, t);
        const [camPos, target] = [props.cameraPosition as Vec3, props.cameraTarget as Vec3];
        const g = engineHost.geometry(l.id);
        const view = engineHost.scene3d(l.id)?.view;
        if (e.shiftKey) {
          if (!g || !view) return;
          const toLayer = Mat.invert(g.matrix);
          doc.begin('Move camera');
          setDragBoth({ kind: 'pan-camera', layerId: l.id, toLayer, at: panned(view, camPos, target, Mat.apply(toLayer, pt)) });
          return;
        }
        doc.begin('Orbit camera');
        setDragBoth({ kind: 'orbit', startClient: [e.clientX, e.clientY], layerId: l.id, camPos, target });
        return;
      }
      case 'anchor': {
        const hit = engineHost.hitTest(pt);
        const current = selection.layers.length === 1 ? selection.layers[0] : null;
        if (hit && hit !== current) {
          editor.selectLayers([hit]);
          return;
        }
        const st = current ? dragState(comp, current, t) : null;
        const g = current ? engineHost.geometry(current) : null;
        if (!st || !g || st.layer.locked) return;
        // place the anchor under the cursor, then keep dragging it
        const d = beginAnchorDrag(st, g.anchor as Vec2);
        if (d) previewAnchor(d, pt, t, e.ctrlKey || e.metaKey);
        return;
      }
      case 'rotate': {
        if (inScene) {
          // the rings turn the object; elsewhere a press selects
          const hit = engineHost.hitTest(pt);
          if (!pressScene(inScene, hit, pt, true)) editor.wholeLayers();
          return;
        }
        const ids = selection.layers.length ? selection.layers : [];
        const states = ids.map((id) => dragState(comp, id, t)).filter((s): s is LayerDragState => !!s && !s.layer.locked);
        if (!states.length) return;
        doc.begin('Rotate');
        setDragBoth({ kind: 'rotate', start: pt, states });
        return;
      }
      default: {
        const hit = engineHost.hitTest(pt);
        if (hit) {
          if (e.shiftKey || e.metaKey || e.ctrlKey) {
            editor.selectLayers([hit], 'toggle');
            return;
          }
          if (inScene && pressScene(inScene, hit, pt, false)) return;
          const object = pickObject(hit, pt)?.id;
          if (!selection.layers.includes(hit)) editor.selectLayers([hit]);
          editor.wholeLayers();
          const ids = selection.layers.includes(hit) ? selection.layers : [hit];
          const states = ids.map((id) => dragState(comp, id, t)).filter((s): s is LayerDragState => !!s && !s.layer.locked);
          if (!states.length) return;
          doc.begin(states.length > 1 ? 'Move layers' : `Move ${states[0].layer.name}`);
          setDragBoth({ kind: 'move', start: pt, states, object: object ? { layerId: hit, objectId: object } : undefined });
        } else {
          setDragBoth({ kind: 'marquee', start: pt, cur: pt, additive: e.shiftKey });
          if (!e.shiftKey) {
            editor.selectLayers([]);
            editor.wholeLayers();
          }
        }
      }
    }
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d) return;
    const pt = compPoint(e);
    const t = editor.time();
    switch (d.kind) {
      case 'pan':
        editor.viewer({ zoom, pan: [d.pan[0] + e.clientX - d.startClient[0], d.pan[1] + e.clientY - d.startClient[1]] });
        break;
      case 'move': {
        let delta: Vec2 = [pt[0] - d.start[0], pt[1] - d.start[1]];
        if (!d.moved && Math.hypot(delta[0], delta[1]) * zoom < CLICK) break;
        d.moved = true;
        if (e.shiftKey) delta = Math.abs(delta[0]) > Math.abs(delta[1]) ? [delta[0], 0] : [0, delta[1]];
        const byId = new Map(d.states.map((s) => [s.id, s]));
        A.previewProps(d.states.map((s) => s.id), (l) => movedPosition(byId.get(l.id)!, delta), t);
        break;
      }
      case 'scale': {
        const s = scaledValue(d.state, d.start, pt, d.axis, e.shiftKey);
        A.previewProps([d.state.id], () => [['transform.scale', s]], t);
        break;
      }
      case 'rotate': {
        const byId = new Map(d.states.map((s) => [s.id, s]));
        A.previewProps(d.states.map((s) => s.id), (l) => [['transform.rotation', rotatedValue(byId.get(l.id)!, d.start, pt, e.shiftKey)]], t);
        break;
      }
      case 'anchor':
        previewAnchor(d, pt, t, e.ctrlKey || e.metaKey);
        break;
      case 'object': {
        if (!d.moved && Math.hypot(pt[0] - d.start[0], pt[1] - d.start[1]) * zoom < CLICK) break;
        d.moved = true;
        const value = d.pull.at(Mat.apply(d.toLayer, pt), e.shiftKey);
        if (value) A.previewProps([d.layerId], () => [[`objects.${d.objectId}.${d.pull.prop}`, value]], t);
        break;
      }
      case 'pan-camera': {
        const moved = d.at(Mat.apply(d.toLayer, pt));
        if (moved) A.previewProps([d.layerId], () => [['props.cameraPosition', moved[0]], ['props.cameraTarget', moved[1]]], t);
        break;
      }
      case 'vertex': {
        const dl = Mat.applyVector(d.state.inverse, [pt[0] - d.start[0], pt[1] - d.start[1]]);
        const next: PathValue = JSON.parse(JSON.stringify(d.base));
        const vx = next.vertices[d.index];
        if (!vx) break;
        if (d.part === 'p') vx.p = [round(vx.p[0] + dl[0]), round(vx.p[1] + dl[1])];
        else {
          const key = d.part;
          vx[key] = [round(vx[key][0] + dl[0]), round(vx[key][1] + dl[1])];
          if (!e.altKey) {
            const other = key === 'i' ? 'o' : 'i';
            vx[other] = [-vx[key][0], -vx[key][1]];
          }
        }
        A.previewProps([d.state.id], () => [[d.path, next]], t);
        break;
      }
      case 'marquee':
      case 'shape':
        setDragBoth({ ...d, cur: pt });
        break;
      case 'orbit': {
        const dx = (e.clientX - d.startClient[0]) * 0.008;
        const dy = (e.clientY - d.startClient[1]) * 0.008;
        const off = [d.camPos[0] - d.target[0], d.camPos[1] - d.target[1], d.camPos[2] - d.target[2]];
        const r = Math.hypot(off[0], off[1], off[2]) || 1;
        let az = Math.atan2(off[0], off[2]) - dx;
        let el = Math.asin(Math.max(-1, Math.min(1, off[1] / r))) + dy;
        el = Math.max(-1.5, Math.min(1.5, el));
        az = Number(az.toFixed(4));
        const pos: Vec3 = [round(d.target[0] + r * Math.cos(el) * Math.sin(az), 1000), round(d.target[1] + r * Math.sin(el), 1000), round(d.target[2] + r * Math.cos(el) * Math.cos(az), 1000)];
        A.previewProps([d.layerId], () => [['props.cameraPosition', pos]], t);
        break;
      }
      case 'pen-handle': {
        setPen((verts) => {
          if (!verts) return verts;
          const copy = verts.slice();
          const vx = copy[d.index];
          const o: [number, number] = [round(pt[0] - vx.p[0]), round(pt[1] - vx.p[1])];
          if (Math.hypot(o[0], o[1]) < 3 / zoom) return verts;
          copy[d.index] = { ...vx, o, i: [-o[0], -o[1]] };
          return copy;
        });
        break;
      }
    }
  };

  const onPointerUp = (e: React.PointerEvent) => {
    const d = dragRef.current;
    setDragBoth(null);
    host.current?.releasePointerCapture?.(e.pointerId);
    if (!d) return;
    switch (d.kind) {
      case 'move':
        doc.commit();
        if (d.object && !d.moved && d.states.length === 1) editor.select({ object: d.object });
        break;
      case 'scale':
      case 'rotate':
      case 'anchor':
      case 'vertex':
      case 'object':
      case 'orbit':
      case 'pan-camera':
        doc.commit();
        break;
      case 'marquee': {
        const [x0, x1] = [Math.min(d.start[0], d.cur[0]), Math.max(d.start[0], d.cur[0])];
        const [y0, y1] = [Math.min(d.start[1], d.cur[1]), Math.max(d.start[1], d.cur[1])];
        if (x1 - x0 < 2 / zoom && y1 - y0 < 2 / zoom) break;
        const ids = comp.layers
          .filter((l) => l.visible && !l.locked)
          .filter((l) => {
            const g = engineHost.geometry(l.id);
            return g?.quad.some((p) => p[0] >= x0 && p[0] <= x1 && p[1] >= y0 && p[1] <= y1);
          })
          .map((l) => l.id);
        editor.selectLayers(ids, d.additive ? 'add' : 'replace');
        break;
      }
      case 'shape': {
        const [x0, x1] = [Math.min(d.start[0], d.cur[0]), Math.max(d.start[0], d.cur[0])];
        const [y0, y1] = [Math.min(d.start[1], d.cur[1]), Math.max(d.start[1], d.cur[1])];
        let w = x1 - x0;
        let h = y1 - y0;
        if (w < 4 && h < 4) {
          w = h = Math.round(Math.min(comp.width, comp.height) / 4);
        }
        if (e.shiftKey) w = h = Math.max(w, h);
        const cx = round(w === x1 - x0 ? (x0 + x1) / 2 : d.start[0]);
        const cy = round(h === y1 - y0 ? (y0 + y1) / 2 : d.start[1]);
        const target = v.maskMode ? selectedLayers[0] : undefined;
        if (target) {
          const st = dragState(comp, target.id, editor.time());
          if (!st) break;
          const corners: Vec2[] = [Mat.apply(st.inverse, [x0, y0]), Mat.apply(st.inverse, [x1, y1])];
          const lw = Math.abs(corners[1][0] - corners[0][0]);
          const lh = Math.abs(corners[1][1] - corners[0][1]);
          const lc: Vec2 = [(corners[0][0] + corners[1][0]) / 2, (corners[0][1] + corners[1][1]) / 2];
          const path = d.tool === 'ellipse' ? ellipsePath(lw, lh, lc[0], lc[1]) : d.tool === 'star' ? starPath(5, Math.min(lw, lh) / 2, Math.min(lw, lh) / 4.4, 0, lc[0], lc[1]) : rectPath(lw, lh, 0, lc[0], lc[1]);
          A.addMask(target.id, path);
          editor.selectLayers([target.id]);
          break;
        }
        const name = d.tool === 'rect' ? 'Rectangle' : d.tool === 'ellipse' ? 'Ellipse' : 'Star';
        A.addLayer('shape', {
          name,
          transform: { position: [cx, cy] },
          props:
            d.tool === 'star'
              ? { shape: 'star', outerRadius: round(Math.min(w, h) / 2), innerRadius: round(Math.min(w, h) / 4.4), points: 5 }
              : { shape: d.tool === 'rect' ? 'rectangle' : 'ellipse', size: [round(w), round(h)] },
        });
        break;
      }
    }
  };

  const onWheel = (e: React.WheelEvent) => {
    const orbiting = effectiveTool === 'orbit' && (selectedLayers.find((l) => l.type === 'scene3d') ?? comp.layers.find((l) => l.type === 'scene3d'));
    if (orbiting && !e.ctrlKey) {
      const l = orbiting;
      const ev = evaluator(comp);
      const p = ev.props(l, editor.time());
      const pos = p.cameraPosition as Vec3;
      const tg = p.cameraTarget as Vec3;
      const k = Math.exp(e.deltaY * 0.001);
      const next: Vec3 = [round(tg[0] + (pos[0] - tg[0]) * k, 1000), round(tg[1] + (pos[1] - tg[1]) * k, 1000), round(tg[2] + (pos[2] - tg[2]) * k, 1000)];
      A.setProp([l.id], 'props.cameraPosition', next, { merge: 'dolly', label: 'Dolly camera' });
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) {
      const r = host.current!.getBoundingClientRect();
      const pt = compPoint(e);
      const nz = Math.max(0.05, Math.min(16, zoom * Math.exp(-e.deltaY * 0.0015)));
      const sx = e.clientX - r.left;
      const sy = e.clientY - r.top;
      editor.viewer({ zoom: nz, pan: [sx - pt[0] * nz - (size[0] - comp.width * nz) / 2, sy - pt[1] * nz - (size[1] - comp.height * nz) / 2] });
    } else {
      editor.viewer({ zoom, pan: [v.pan[0] - e.deltaX, v.pan[1] - e.deltaY] });
    }
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const step = e.shiftKey ? 10 : 1;
    const map: Record<string, Vec2> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (map[e.key] && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      nudge(map[e.key][0], map[e.key][1]);
    } else if (e.key === 'Escape' && inScene && !pen) editor.select({ object: null });
  };

  const onDrop = async (e: React.DragEvent) => {
    if (!dragKind(e)) return;
    take(e);
    setDropping(false);
    const { items, effect, files } = dropped(e);
    const pt = compPoint(e);
    if (effect) {
      const hit = engineHost.hitTest(pt) ?? selection.layers[0];
      if (hit) A.addEffect(effect, [hit]);
      else ui.toast('Drop effects onto a layer', 'info');
      return;
    }
    const ids = items.length ? items : files.length ? await importFiles(files) : [];
    if (!ids.length) return;
    doc.together(ids.length > 1 ? `Add ${ids.length} layers` : 'Add layer', () => {
      const layers = A.placeItems(ids, { time: editor.time() });
      if (layers.length && pt[0] >= 0 && pt[1] >= 0 && pt[0] <= comp.width && pt[1] <= comp.height) A.setProp(layers, 'transform.position', [round(pt[0]), round(pt[1])], { label: 'Place layer' });
    });
  };

  const cursor = effectiveTool === 'hand' ? (drag?.kind === 'pan' ? 'grabbing' : 'grab') : effectiveTool === 'zoom' ? 'zoom-in' : ['rect', 'ellipse', 'star', 'pen'].includes(effectiveTool) ? 'crosshair' : effectiveTool === 'text' ? 'text' : effectiveTool === 'orbit' ? 'move' : effectiveTool === 'anchor' ? 'crosshair' : 'default';

  return (
    <div
      ref={host}
      className="viewer"
      tabIndex={0}
      style={{ cursor }}
      data-testid="viewer"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onDoubleClick={(e) => {
        if (pen) {
          finishPen(pen.slice(0, -1).length >= 2 ? pen.slice(0, -1) : pen, false);
          return;
        }
        const hit = engineHost.hitTest(compPoint(e));
        const l = hit ? findLayer(comp, hit) : undefined;
        if (l?.type === 'precomp' && l.source?.compositionId) editor.openComp(l.source.compositionId, { trail: true });
        else if (l?.type === 'text') setTextEdit({ layerId: l.id, at: compPoint(e), value: String(evaluateProp(l.props.text, (editor.time() - l.startTime) / (l.stretch || 1), 'text', '')) });
      }}
      onWheel={onWheel}
      onKeyDown={onKeyDown}
      onDragOver={(e) => {
        if (!dragKind(e)) return;
        take(e);
        setDropping(true);
      }}
      onDragLeave={() => setDropping(false)}
      onDrop={onDrop}
    >
      <div
        ref={stage}
        className={`viewer-stage${v.checker || comp.transparent ? ' checker' : ''}`}
        style={{ left, top, width: comp.width * zoom, height: comp.height * zoom, background: v.checker || comp.transparent ? undefined : comp.background, boxShadow: '0 0 0 1px rgba(255,255,255,0.06), 0 12px 50px rgba(0,0,0,0.5)' }}
      />
      <Overlay comp={comp} time={time} toScreen={toScreen} zoom={zoom} left={left} top={top} drag={drag} pen={pen} selectedLayers={selectedLayers} inScene={!!inScene} tool={effectiveTool} />
      {textEdit ? (
        <textarea
          autoFocus
          className="input"
          style={{ position: 'absolute', left: toScreen(textEdit.at)[0] - 120, top: toScreen(textEdit.at)[1] - 18, width: 240, height: 60, zIndex: 5, fontSize: 14 }}
          placeholder="Type text, Ctrl+Enter to finish"
          defaultValue={textEdit.value}
          onPointerDown={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Escape') setTextEdit(null);
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) (e.target as HTMLTextAreaElement).blur();
          }}
          onBlur={(e) => {
            const val = e.target.value;
            if (val.trim()) A.setProp([textEdit.layerId], 'props.text', val, { label: 'Edit text' });
            setTextEdit(null);
          }}
        />
      ) : null}
      {engineError[0] ? <div className="callout err" style={{ position: 'absolute', left: 12, top: 12, right: 12 }}>GPU renderer unavailable: {engineError[0]}</div> : null}
      {graphics !== 'ok' ? (
        <div className={`callout ${graphics === 'gone' ? 'err' : 'warn'}`} data-testid="graphics-lost" style={{ position: 'absolute', left: 12, top: 12, right: 12 }}>
          {graphics === 'gone' ? 'The graphics driver stopped and did not start again. Save the project, then restart NEXUS MOTION.' : 'The graphics driver is starting again…'}
        </div>
      ) : null}
      {dropping ? <div className="drop-hint">Drop to add to composition</div> : null}
      <ViewerInfo comp={comp} zoom={zoom} />
    </div>
  );
}

function ViewerInfo({ comp, zoom }: { comp: Composition; zoom: number }) {
  const renderMs = useUI((s) => s.renderMs);
  const fps = useUI((s) => s.fps);
  const playing = useEditor((s) => s.playing);
  const diag = useUI((s) => s.engineDiagnostics);
  const issues = Object.values(diag);
  return (
    <div className="viewer-info">
      {comp.width}×{comp.height} · {comp.fps} fps · {Math.round(zoom * 100)}% · {renderMs.toFixed(1)} ms{playing ? ` · ${fps.toFixed(0)} fps` : ''} · q{engineHost.quality.toFixed(2)}
      {issues.length ? <span style={{ color: 'var(--warn)' }}> · {issues.length} issue{issues.length > 1 ? 's' : ''}: {issues[0]}</span> : null}
    </div>
  );
}

/* ------------------------------------------------------------------ overlay */

function Overlay({ comp, time, toScreen, zoom, left, top, drag, pen, selectedLayers, inScene, tool }: { comp: Composition; time: number; toScreen: (p: Vec2) => Vec2; zoom: number; left: number; top: number; drag: Drag | null; pen: PathVertex[] | null; selectedLayers: Layer[]; inScene: boolean; tool: Tool }) {
  const v = useEditor((s) => s.viewer);
  const selMask = useEditor((s) => s.selection.mask);
  const selObject = useEditor((s) => s.selection.object);
  const w = comp.width * zoom;
  const h = comp.height * zoom;
  const pts = (q: Vec2[]) => q.map((p) => toScreen(p).join(',')).join(' ');
  const showHandles = tool === 'select' || tool === 'rotate';
  const els: React.ReactNode[] = [];
  const space = selectedLayers.length === 1 && selectedLayers[0].type === 'scene3d' ? engineHost.scene3d(selectedLayers[0].id) : null;

  if (v.grid && !space) {
    const step = comp.width >= 1280 ? 100 : 50;
    const lines: React.ReactNode[] = [];
    for (let x = step; x < comp.width; x += step) lines.push(<line key={`gx${x}`} x1={left + x * zoom} y1={top} x2={left + x * zoom} y2={top + h} />);
    for (let y = step; y < comp.height; y += step) lines.push(<line key={`gy${y}`} x1={left} y1={top + y * zoom} x2={left + w} y2={top + y * zoom} />);
    els.push(
      <g key="grid" stroke="rgba(255,255,255,0.09)" strokeWidth={1}>
        {lines}
        <line x1={left + w / 2} y1={top} x2={left + w / 2} y2={top + h} stroke="rgba(0,229,255,0.25)" />
        <line x1={left} y1={top + h / 2} x2={left + w} y2={top + h / 2} stroke="rgba(0,229,255,0.25)" />
      </g>,
    );
  }
  if (v.safe) {
    els.push(
      <g key="safe" fill="none" stroke="rgba(255,255,255,0.35)" strokeDasharray="4 4">
        <rect x={left + w * 0.05} y={top + h * 0.05} width={w * 0.9} height={h * 0.9} />
        <rect x={left + w * 0.1} y={top + h * 0.1} width={w * 0.8} height={h * 0.8} />
      </g>,
    );
  }

  for (const layer of selectedLayers) {
    const g = engineHost.geometry(layer.id);
    // motion path
    if (v.motionPaths && (isAnimated(layer.transform.position) || (layer.separatePosition && (isAnimated(layer.transform.positionX) || isAnimated(layer.transform.positionY))))) {
      els.push(<MotionPath key={`mp${layer.id}`} comp={comp} layer={layer} toScreen={toScreen} />);
    }
    if (!g) continue;
    const quad = g.quad as Vec2[];
    if (space && v.grid) els.push(<FloorGrid key="floor" scene={space} matrix={g.matrix} toScreen={toScreen} clip={pts(quad)} />);
    els.push(<polygon key={`q${layer.id}`} points={pts(quad)} fill="none" stroke={layer.locked ? '#8d96a8' : '#00e5ff'} strokeWidth={1.2} strokeOpacity={inScene ? 0.35 : 1} />);
    if (showHandles && !layer.locked && selectedLayers.length === 1 && !inScene) {
      const sq = quad.map(toScreen);
      const mid = (a: Vec2, b: Vec2): Vec2 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const handles: Array<{ p: Vec2; axis: 'x' | 'y' | 'xy' }> = [
        { p: sq[0], axis: 'xy' },
        { p: sq[1], axis: 'xy' },
        { p: sq[2], axis: 'xy' },
        { p: sq[3], axis: 'xy' },
        { p: mid(sq[0], sq[1]), axis: 'y' },
        { p: mid(sq[2], sq[3]), axis: 'y' },
        { p: mid(sq[1], sq[2]), axis: 'x' },
        { p: mid(sq[3], sq[0]), axis: 'x' },
      ];
      const topMid = mid(sq[0], sq[1]);
      const center = mid(sq[0], sq[2]);
      const dir = [topMid[0] - center[0], topMid[1] - center[1]];
      const len = Math.hypot(dir[0], dir[1]) || 1;
      const rot: Vec2 = [topMid[0] + (dir[0] / len) * 26, topMid[1] + (dir[1] / len) * 26];
      els.push(
        <g key={`h${layer.id}`}>
          <line x1={topMid[0]} y1={topMid[1]} x2={rot[0]} y2={rot[1]} stroke="#00e5ff" strokeWidth={1} />
          <circle className="handle" data-handle={`rotate:${layer.id}`} cx={rot[0]} cy={rot[1]} r={5} fill="#0b0d12" stroke="#00e5ff" strokeWidth={1.5} style={{ cursor: 'grab' }} />
          {handles.map((hd, i) => (
            <rect
              key={i}
              className="handle"
              data-handle={`scale:${layer.id}:${hd.axis}`}
              x={hd.p[0] - 4}
              y={hd.p[1] - 4}
              width={8}
              height={8}
              fill="#0b0d12"
              stroke="#00e5ff"
              strokeWidth={1.5}
              style={{ cursor: hd.axis === 'x' ? 'ew-resize' : hd.axis === 'y' ? 'ns-resize' : 'nwse-resize' }}
            />
          ))}
        </g>,
      );
    }
    if (space && showHandles) {
      const selected = inScene ? selObject!.objectId : null;
      els.push(<SceneOverlay key={`s${layer.id}`} layer={layer} scene={space} matrix={g.matrix} toScreen={toScreen} zoom={zoom} selected={selected} tool={tool} held={drag?.kind === 'object' ? drag.handle : null} />);
      if (inScene) continue;
    }
    // anchor point: only a mark unless the anchor tool is active, so dragging a layer by its center moves it
    const a = toScreen(g.anchor as Vec2);
    const grabAnchor = tool === 'anchor' && !layer.locked && selectedLayers.length === 1;
    els.push(
      <g key={`a${layer.id}`} className={grabAnchor ? 'handle' : undefined} data-handle={grabAnchor ? `anchor:${layer.id}` : undefined} data-anchor={layer.id} style={grabAnchor ? { cursor: 'move' } : undefined}>
        <circle cx={a[0]} cy={a[1]} r={6} fill={grabAnchor ? 'rgba(0,229,255,0.35)' : 'none'} stroke="#fff" strokeWidth={1} />
        <line x1={a[0] - 9} y1={a[1]} x2={a[0] + 9} y2={a[1]} stroke="#fff" strokeWidth={1} />
        <line x1={a[0]} y1={a[1] - 9} x2={a[0]} y2={a[1] + 9} stroke="#fff" strokeWidth={1} />
      </g>,
    );
    // editable paths: shape path and masks
    if (selectedLayers.length === 1 && showHandles) {
      const paths: Array<{ path: string; value: PathValue; color: string }> = [];
      const lt = (time - layer.startTime) / (layer.stretch || 1);
      if (layer.type === 'shape' && layer.props.shape?.value === 'path' && layer.props.path) paths.push({ path: 'props.path', value: evaluateProp(layer.props.path, lt, 'path') as PathValue, color: '#ffc94a' });
      for (const m of layer.masks) if (!selMask || selMask.maskId === m.id) paths.push({ path: `masks.${m.id}.path`, value: evaluateProp(m.path, lt, 'path') as PathValue, color: '#ff6bd6' });
      for (const pth of paths) els.push(<EditablePath key={pth.path} layerId={layer.id} matrix={g.matrix} {...pth} toScreen={toScreen} />);
    }
  }

  if (drag?.kind === 'marquee' || drag?.kind === 'shape') {
    const a = toScreen(drag.start);
    const b = toScreen(drag.cur);
    const x = Math.min(a[0], b[0]);
    const y = Math.min(a[1], b[1]);
    const rw = Math.abs(a[0] - b[0]);
    const rh = Math.abs(a[1] - b[1]);
    if (drag.kind === 'shape' && drag.tool === 'ellipse') els.push(<ellipse key="drag" cx={x + rw / 2} cy={y + rh / 2} rx={rw / 2} ry={rh / 2} fill="rgba(0,229,255,0.08)" stroke="#00e5ff" strokeDasharray="4 3" />);
    else els.push(<rect key="drag" x={x} y={y} width={rw} height={rh} fill="rgba(0,229,255,0.08)" stroke="#00e5ff" strokeDasharray="4 3" />);
  }

  if (pen?.length) {
    const d = pen
      .map((vx, i) => {
        const p = toScreen(vx.p as Vec2);
        if (i === 0) return `M${p[0]},${p[1]}`;
        const prev = pen[i - 1];
        const c1 = toScreen([prev.p[0] + prev.o[0], prev.p[1] + prev.o[1]]);
        const c2 = toScreen([vx.p[0] + vx.i[0], vx.p[1] + vx.i[1]]);
        return `C${c1[0]},${c1[1]} ${c2[0]},${c2[1]} ${p[0]},${p[1]}`;
      })
      .join(' ');
    els.push(
      <g key="pen">
        <path d={d} fill="none" stroke="#ffc94a" strokeWidth={1.5} />
        {pen.map((vx, i) => {
          const p = toScreen(vx.p as Vec2);
          return <rect key={i} x={p[0] - 3.5} y={p[1] - 3.5} width={7} height={7} fill={i === 0 ? '#ffc94a' : '#0b0d12'} stroke="#ffc94a" />;
        })}
      </g>,
    );
  }

  return (
    <svg className="viewer-overlay" width="100%" height="100%">
      <rect x={left - 0.5} y={top - 0.5} width={w + 1} height={h + 1} fill="none" stroke="rgba(255,255,255,0.12)" />
      {els}
    </svg>
  );
}

function MotionPath({ comp, layer, toScreen }: { comp: Composition; layer: Layer; toScreen: (p: Vec2) => Vec2 }) {
  const ev = evaluator(comp);
  const a = Math.max(layer.inPoint, 0);
  const b = Math.min(layer.outPoint, comp.duration);
  const n = Math.min(400, Math.max(2, Math.round((b - a) * comp.fps)));
  const anchorAt = (t: number): Vec2 => Mat.apply(ev.renderMatrix(layer, t), ev.transform(layer, t).anchor);
  const pts: string[] = [];
  for (let i = 0; i <= n; i++) pts.push(toScreen(anchorAt(a + ((b - a) * i) / n)).join(','));
  const prop = layer.separatePosition ? layer.transform.positionX : layer.transform.position;
  const keys = (prop?.keyframes ?? []).map((k) => layer.startTime + k.time * (layer.stretch || 1)).filter((t) => t >= a && t <= b);
  return (
    <g pointerEvents="none">
      <polyline points={pts.join(' ')} fill="none" stroke="rgba(255,201,74,0.65)" strokeWidth={1} strokeDasharray="3 3" />
      {keys.map((t, i) => {
        const p = toScreen(anchorAt(t));
        return <rect key={i} x={p[0] - 3} y={p[1] - 3} width={6} height={6} fill="#ffc94a" transform={`rotate(45 ${p[0]} ${p[1]})`} />;
      })}
    </g>
  );
}

function EditablePath({ layerId, matrix, path, value, color, toScreen }: { layerId: string; matrix: import('@nexus/core').Mat2D; path: string; value: PathValue; color: string; toScreen: (p: Vec2) => Vec2 }) {
  if (!value?.vertices?.length) return null;
  const P = (p: number[]) => toScreen(Mat.apply(matrix, p as Vec2));
  const vs = value.vertices;
  const segs: string[] = [];
  vs.forEach((vx, i) => {
    const p = P(vx.p);
    if (i === 0) segs.push(`M${p[0]},${p[1]}`);
    else {
      const prev = vs[i - 1];
      const c1 = P([prev.p[0] + prev.o[0], prev.p[1] + prev.o[1]]);
      const c2 = P([vx.p[0] + vx.i[0], vx.p[1] + vx.i[1]]);
      segs.push(`C${c1[0]},${c1[1]} ${c2[0]},${c2[1]} ${p[0]},${p[1]}`);
    }
  });
  if (value.closed && vs.length > 2) {
    const last = vs[vs.length - 1];
    const first = vs[0];
    const c1 = P([last.p[0] + last.o[0], last.p[1] + last.o[1]]);
    const c2 = P([first.p[0] + first.i[0], first.p[1] + first.i[1]]);
    const p = P(first.p);
    segs.push(`C${c1[0]},${c1[1]} ${c2[0]},${c2[1]} ${p[0]},${p[1]}Z`);
  }
  return (
    <g>
      <path d={segs.join(' ')} fill="none" stroke={color} strokeWidth={1.2} pointerEvents="none" />
      {vs.map((vx, i) => {
        const p = P(vx.p);
        const hasT = (t: number[]) => Math.abs(t[0]) > 0.01 || Math.abs(t[1]) > 0.01;
        const ti = P([vx.p[0] + vx.i[0], vx.p[1] + vx.i[1]]);
        const to = P([vx.p[0] + vx.o[0], vx.p[1] + vx.o[1]]);
        return (
          <g key={i}>
            {hasT(vx.i) ? (
              <>
                <line x1={p[0]} y1={p[1]} x2={ti[0]} y2={ti[1]} stroke={color} strokeWidth={0.8} pointerEvents="none" />
                <circle className="handle" data-handle={`vertex:${layerId}:${path}:${i}:i`} cx={ti[0]} cy={ti[1]} r={3.5} fill={color} style={{ cursor: 'crosshair' }} />
              </>
            ) : null}
            {hasT(vx.o) ? (
              <>
                <line x1={p[0]} y1={p[1]} x2={to[0]} y2={to[1]} stroke={color} strokeWidth={0.8} pointerEvents="none" />
                <circle className="handle" data-handle={`vertex:${layerId}:${path}:${i}:o`} cx={to[0]} cy={to[1]} r={3.5} fill={color} style={{ cursor: 'crosshair' }} />
              </>
            ) : null}
            <rect className="handle" data-handle={`vertex:${layerId}:${path}:${i}:p`} x={p[0] - 4} y={p[1] - 4} width={8} height={8} fill="#0b0d12" stroke={color} strokeWidth={1.5} style={{ cursor: 'move' }} />
          </g>
        );
      })}
    </g>
  );
}

/* ------------------------------------------------------------------ transport */

export function formatTimecode(t: number, fps: number): string {
  const total = Math.round(t * fps);
  const f = total % Math.round(fps);
  const s = Math.floor(total / Math.round(fps));
  const hh = Math.floor(s / 3600);
  const mm = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  const pad = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${pad(hh)}:${pad(mm)}:${pad(ss)}:${pad(f, String(Math.round(fps) - 1).length)}`;
}

function Transport({ comp }: { comp?: Composition }) {
  const playing = useEditor((s) => s.playing);
  const loop = useEditor((s) => s.loop);
  const time = useEditor((s) => (s.compId ? (s.times[s.compId] ?? 0) : 0));
  const [levels, setLevels] = useState<[number, number]>([0, 0]);
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    if (!playing) {
      setLevels([0, 0]);
      return;
    }
    let raf = 0;
    const tick = () => {
      const l = engineHost.audio?.levels() ?? [0, 0];
      setLevels([Math.min(1, l[0] * 2.5), Math.min(1, l[1] * 2.5)]);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);
  if (!comp) return null;
  const frame = Math.round(time * comp.fps);
  return (
    <div className="transport">
      <button className="icon-btn" title="Go to start (Home)" onClick={() => editor.setTime(comp.workArea[0])}>
        <svg viewBox="0 0 24 24" fill="currentColor">
          <path d="M6 5h2v14H6zM20 5v14L9 12z" />
        </svg>
      </button>
      <button className="icon-btn" title="Previous frame (PageUp)" onClick={() => editor.stepFrames(-1)}>
        <svg viewBox="0 0 24 24" fill="currentColor">
          <path d="M18 5v14L7 12zM5 5h2v14H5z" opacity=".9" />
        </svg>
      </button>
      <button className={`icon-btn${playing ? ' on' : ''}`} title="Play / pause (Space)" onClick={() => engineHost.toggle()} data-testid="play">
        {playing ? (
          <svg viewBox="0 0 24 24" fill="currentColor">
            <path d="M6 5h4v14H6zM14 5h4v14h-4z" />
          </svg>
        ) : (
          <svg viewBox="0 0 24 24" fill="currentColor">
            <path d="M7 4l13 8-13 8z" />
          </svg>
        )}
      </button>
      <button className="icon-btn" title="Next frame (PageDown)" onClick={() => editor.stepFrames(1)}>
        <svg viewBox="0 0 24 24" fill="currentColor">
          <path d="M6 5v14l11-7zM17 5h2v14h-2z" opacity=".9" />
        </svg>
      </button>
      <button className="icon-btn" title="Go to end (End)" onClick={() => editor.setTime(comp.workArea[1] - 1 / comp.fps)}>
        <svg viewBox="0 0 24 24" fill="currentColor">
          <path d="M16 5h2v14h-2zM4 5v14l11-7z" />
        </svg>
      </button>
      <button className={`icon-btn${loop ? ' on' : ''}`} title="Loop work area" onClick={() => useEditor.setState({ loop: !loop })}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M17 2l4 4-4 4" />
          <path d="M3 11v-1a4 4 0 0 1 4-4h14M7 22l-4-4 4-4" />
          <path d="M21 13v1a4 4 0 0 1-4 4H3" />
        </svg>
      </button>
      {editing ? (
        <input
          className="input mono"
          autoFocus
          defaultValue={String(frame)}
          style={{ width: 92 }}
          onBlur={(e) => {
            setEditing(false);
            const val = e.target.value.trim();
            if (/^\d+$/.test(val)) editor.setTime(Number(val) / comp.fps);
            else if (/^[\d:]+$/.test(val)) {
              const parts = val.split(':').map(Number);
              while (parts.length < 4) parts.unshift(0);
              editor.setTime(parts[0] * 3600 + parts[1] * 60 + parts[2] + parts[3] / comp.fps);
            }
          }}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
            if (e.key === 'Escape') setEditing(false);
          }}
        />
      ) : (
        <span className="timecode" title="Click to type a frame number or timecode" onClick={() => setEditing(true)} data-testid="timecode">
          {formatTimecode(time, comp.fps)}
        </span>
      )}
      <span className="faint mono" style={{ fontSize: 11 }}>
        f{frame}
      </span>
      <span className="grow" />
      <ViewOptions />
      <div className="meter" title="Audio level">
        <span style={{ transform: `scaleX(${levels[0]})` }} />
        <span style={{ transform: `scaleX(${levels[1]})` }} />
      </div>
    </div>
  );
}

function isTyping(e: KeyboardEvent): boolean {
  const el = e.target as HTMLElement;
  return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable || !!el.closest?.('.monaco-editor');
}

export { getPropType };

/**
 * Timeline: layer stack with switches and parenting, expandable properties with inline
 * value editing, keyframe dope sheet (select, drag, marquee, easing menu, copy/paste),
 * layer bars (move, trim), work area, markers, snapping, zoom, audio waveforms and a
 * graph editor for animation curves.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, Eye, EyeOff, Lock, Unlock, Search, Plus, Magnet, LineChart, Ghost, SlidersHorizontal, Volume2, VolumeX, Sparkles as AnimIcon } from 'lucide-react';
import {
  compositionIn,
  findComposition,
  getProp,
  hasExpression,
  isAnimated,
  isAnimatableDescriptor,
  layerKeyframeTimes,
  listLayerProps,
  type Composition,
  type Layer,
} from '@nexus/core';
import * as A from '../state/actions';
import { doc, useDoc } from '../state/doc';
import { editor, useEditor, viewMetrics } from '../state/editor';
import { ui, useUI } from '../state/ui';
import { engineHost } from '../services/engineHost';
import { run } from '../services/commands';
import { importFiles } from '../services/assets';
import { dragKind, dropped, take } from '../services/drags';
import { openMenu, cmd, SEP } from '../components/Menu';
import { newLayerMenu } from '../components/pluginMenus';
import { useBlockBrowserWheelZoom } from '../components/hooks';
import { LAYER_ICONS } from '../components/icons';
import { ParentSelect } from '../components/ParentSelect';
import { ValueEditor, displayValue, propEditHandler } from '../components/PropEditor';
import { buildRows, layerBeats, layerDropAt, ownProps, ROW_H, rowKeyTimes, timeToX, xToTime, type LayerDrop, type Row, type TimeScale } from './model';
import { drawRuler, drawTracks } from './draw';
import { GraphEditor } from './GraphEditor';
import { keyMenu, layerMenu, propMenu } from './menus';

const PAD = 12;
/** Work area, times and markers, one below the other. */
const RULER_H = 36;

export function TimelinePanel() {
  const project = useDoc((s) => s.project);
  const compId = useEditor((s) => s.compId);
  const comp = findComposition(project, compId);
  if (!comp) return <div className="panel"><div className="empty">No composition open.</div></div>;
  return <Timeline comp={comp} />;
}

type TrackDrag =
  | { kind: 'scrub' }
  // `edges` (times that may snap) and `targets` are captured when the drag starts: the
  // document changes underneath the drag, so reading them later would snap to moved copies.
  | { kind: 'keys'; startX: number; keys: string[]; lastDelta: number; edges: number[]; targets: number[] }
  | { kind: 'layer'; mode: 'move' | 'in' | 'out'; startX: number; ids: string[]; lastDelta: number; edges: number[]; targets: number[] }
  | { kind: 'marquee'; x0: number; y0: number; x1: number; y1: number; additive: boolean }
  | { kind: 'workarea'; mode: 'start' | 'end' | 'move'; startX: number; wa: [number, number] }
  | { kind: 'marker'; id: string; startX: number; t0: number }
  | { kind: 'reorder'; ids: string[]; startX: number; startY: number; drop: LayerDrop | null };

function Timeline({ comp }: { comp: Composition }) {
  const tl = useEditor((s) => s.timeline);
  const selection = useEditor((s) => s.selection);
  const time = useEditor((s) => s.times[comp.id] ?? 0);
  const assets = useDoc((s) => s.project.assets);
  const [filter, setFilter] = useState('');
  const [leftW, setLeftW] = useState(340);
  const root = useRef<HTMLDivElement>(null);
  const trackHost = useRef<HTMLDivElement>(null);
  useBlockBrowserWheelZoom(root);
  const trackCanvas = useRef<HTMLCanvasElement>(null);
  const rulerCanvas = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState<[number, number]>([600, 200]);
  const drag = useRef<TrackDrag | null>(null);
  const [marquee, setMarquee] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [snapX, setSnapX] = useState<number | null>(null);
  const [drop, setDrop] = useState<LayerDrop | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [, setPeaksTick] = useState(0);
  useUI((s) => s.canvasTick);

  const rows = useMemo(
    () => buildRows(comp, { expanded: tl.expanded, groups: tl.groups, hideShy: tl.hideShy, animatedOnly: tl.animatedOnly, filter }),
    [comp, tl.expanded, tl.groups, tl.hideShy, tl.animatedOnly, filter],
  );

  const trackW = size[0];
  const bodyH = size[1];
  const fitPx = Math.max(2, (trackW - PAD * 2) / Math.max(comp.duration, 0.1));
  viewMetrics.fitPxPerSec = fitPx;
  const pxPerSec = tl.pxPerSec ?? fitPx;
  const maxScrollX = Math.max(0, comp.duration * pxPerSec + PAD * 2 - trackW);
  const scrollX = Math.max(0, Math.min(maxScrollX, tl.pxPerSec == null ? 0 : tl.scrollX));
  const scale: TimeScale = { pxPerSec, scrollX, pad: PAD };
  const contentH = rows.length * ROW_H;
  const maxScrollY = Math.max(0, contentH - bodyH + ROW_H);
  const scrollY = Math.max(0, Math.min(maxScrollY, tl.scrollY));
  const selLayers = useMemo(() => new Set(selection.layers), [selection.layers]);
  const selKeys = useMemo(() => new Set(selection.keys), [selection.keys]);

  useLayoutEffect(() => {
    const el = trackHost.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize([el.clientWidth, el.clientHeight]));
    ro.observe(el);
    setSize([el.clientWidth, el.clientHeight]);
    return () => ro.disconnect();
  }, []);

  // waveform decoding finishes asynchronously
  useEffect(() => {
    const audio = engineHost.audio;
    if (!audio) return;
    const ids = comp.layers.filter((l) => (l.type === 'audio' || l.type === 'video') && l.source?.assetId).map((l) => l.source!.assetId!);
    if (!ids.length) return;
    let alive = true;
    void audio.preload(useDoc.getState().project, comp.id).then(() => alive && setPeaksTick((n) => n + 1));
    return () => {
      alive = false;
    };
  }, [comp]);

  // draw
  useEffect(() => {
    const c = trackCanvas.current;
    const r = rulerCanvas.current;
    const dpr = window.devicePixelRatio || 1;
    if (c && !tl.graph) {
      c.width = Math.round(trackW * dpr);
      c.height = Math.round(bodyH * dpr);
      const ctx = c.getContext('2d')!;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawTracks(ctx, {
        width: trackW,
        height: bodyH,
        rows,
        scrollY,
        scale,
        comp,
        time,
        selectedLayers: selLayers,
        selectedKeys: selKeys,
        peaks: (l) => (l.source?.assetId ? (engineHost.audio?.peaks(l.source.assetId, 100) ?? null) : null),
        beats: (l) => layerBeats(l, assets, 6 / pxPerSec),
        marquee,
        snapX,
      });
    }
    if (r) {
      r.width = Math.round(trackW * dpr);
      r.height = Math.round(RULER_H * dpr);
      const ctx = r.getContext('2d')!;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawRuler(ctx, trackW, RULER_H, scale, comp, time);
    }
  });

  // keep the playhead visible during playback
  const playing = useEditor((s) => s.playing);
  useEffect(() => {
    if (!playing || tl.pxPerSec == null) return;
    const x = timeToX(scale, time);
    if (x > trackW - 20 || x < 0) editor.timeline({ scrollX: Math.max(0, time * pxPerSec - 40) });
  }, [time, playing]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ------------------------------------------------------------ helpers */

  const quantize = (t: number) => Math.round(t * comp.fps) / comp.fps;
  /** Beats to snap to, when there is room between them. */
  const beatsOf = (l: Layer) => layerBeats(l, assets, 20 / pxPerSec);
  /** Times worth snapping to, without the keyframes and layers being dragged. */
  const snapTargets = (skip: { keys?: Set<string>; layers?: Set<string> } = {}): number[] => {
    const ts: number[] = [editor.time(), 0, comp.duration, comp.workArea[0], comp.workArea[1], ...comp.markers.map((m) => m.time)];
    for (const l of comp.layers) {
      if (skip.layers?.has(l.id)) continue;
      ts.push(l.inPoint, l.outPoint, ...beatsOf(l));
      for (const en of listLayerProps(l)) for (const k of rowKeyTimes(l, en.prop)) if (!skip.keys?.has(A.keyId(l.id, en.path, k.id))) ts.push(k.t);
    }
    return ts;
  };
  /** Drag distance in seconds: whole frames, or exactly onto a target when an edge is close. */
  const snapDelta = (edges: number[], raw: number, targets: number[]): number => {
    let best: { delta: number; at: number } | null = null;
    if (tl.snapping) {
      let dist = 6 / pxPerSec;
      for (const e of edges) {
        for (const t of targets) {
          const d = Math.abs(e + raw - t);
          if (d < dist) {
            dist = d;
            best = { delta: t - e, at: t };
          }
        }
      }
    }
    setSnapX(best ? timeToX(scale, best.at) : null);
    if (best) return best.delta;
    return edges.length ? quantize(edges[0] + raw) - edges[0] : quantize(raw);
  };
  /** Comp times of keyframes, the grabbed one first so it leads frame rounding. */
  const keyEdges = (keys: string[], grabbed?: string): number[] => {
    const out: number[] = [];
    for (const k of grabbed ? [grabbed, ...keys.filter((q) => q !== grabbed)] : keys) {
      const { layerId, path, kfId } = A.parseKeyId(k);
      const l = comp.layers.find((q) => q.id === layerId);
      const kf = l && getProp(l, path)?.keyframes?.find((q) => q.id === kfId);
      if (l && kf) out.push(l.startTime + kf.time * (l.stretch || 1));
    }
    return out;
  };
  const rowAt = (y: number): Row | undefined => rows[Math.floor((y + scrollY) / ROW_H)];
  const keyAt = (row: Row | undefined, x: number): string | null => {
    if (!row || row.kind !== 'prop') return null;
    let best: string | null = null;
    let bestD = 7;
    for (const k of rowKeyTimes(row.layer, row.prop)) {
      const d = Math.abs(timeToX(scale, k.t) - x);
      if (d < bestD) {
        bestD = d;
        best = A.keyId(row.layer.id, row.path, k.id);
      }
    }
    return best;
  };
  const localXY = (e: { clientX: number; clientY: number }, el: HTMLElement): [number, number] => {
    const r = el.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  const scrubTo = (x: number, e?: { altKey?: boolean }) => {
    const t = Math.max(0, Math.min(comp.duration, xToTime(scale, x)));
    const snapped = tl.snapping && !e?.altKey ? snapPlayhead(t) : Math.round(t * comp.fps) / comp.fps;
    editor.setTime(snapped);
    engineHost.scrubAudio(snapped);
  };
  const snapPlayhead = (t: number) => {
    const thr = 5 / pxPerSec;
    for (const s of [0, comp.workArea[0], comp.workArea[1], ...comp.markers.map((m) => m.time), ...comp.layers.flatMap((l) => (selLayers.has(l.id) ? [l.inPoint, ...layerKeyframeTimes(l), ...beatsOf(l)] : beatsOf(l)))]) {
      if (Math.abs(s - t) < thr) return Math.round(s * comp.fps) / comp.fps;
    }
    return Math.round(t * comp.fps) / comp.fps;
  };

  /* ------------------------------------------------------------ ruler events */

  const onRulerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    const [x, y] = localXY(e, e.currentTarget);
    e.currentTarget.setPointerCapture(e.pointerId);
    const marker = comp.markers.find((m) => Math.abs(timeToX(scale, m.time) - x) < 6 && y > RULER_H - 15);
    if (marker) {
      if (e.detail === 2) {
        void ui.prompt('Marker', 'Label', marker.label).then((label) => label != null && A.updateMarker(marker.id, { label }));
        return;
      }
      doc.begin('Move marker');
      drag.current = { kind: 'marker', id: marker.id, startX: x, t0: marker.time };
      return;
    }
    if (y < 9) {
      const a = timeToX(scale, comp.workArea[0]);
      const b = timeToX(scale, comp.workArea[1]);
      const mode = Math.abs(x - a) < 6 ? 'start' : Math.abs(x - b) < 6 ? 'end' : x > a && x < b ? 'move' : null;
      if (mode) {
        doc.begin('Work area');
        drag.current = { kind: 'workarea', mode, startX: x, wa: [...comp.workArea] as [number, number] };
        return;
      }
    }
    drag.current = { kind: 'scrub' };
    scrubTo(x, e);
  };
  const onRulerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const d = drag.current;
    if (!d) return;
    const [x] = localXY(e, e.currentTarget);
    if (d.kind === 'scrub') scrubTo(x, e);
    else if (d.kind === 'workarea') {
      const dt = (x - d.startX) / pxPerSec;
      const q = (t: number) => Math.max(0, Math.min(comp.duration, Math.round(t * comp.fps) / comp.fps));
      let [a, b] = d.wa;
      if (d.mode === 'start') a = Math.min(q(a + dt), b - 1 / comp.fps);
      else if (d.mode === 'end') b = Math.max(q(b + dt), a + 1 / comp.fps);
      else {
        const len = b - a;
        a = Math.max(0, Math.min(comp.duration - len, q(a + dt)));
        b = a + len;
      }
      doc.preview((p) => {
        const c = p.compositions.find((x) => x.id === comp.id);
        if (c) c.workArea = [a, b];
      });
    } else if (d.kind === 'marker') {
      const t = Math.max(0, Math.min(comp.duration, Math.round((d.t0 + (x - d.startX) / pxPerSec) * comp.fps) / comp.fps));
      doc.preview((p) => {
        const m = p.compositions.find((x) => x.id === comp.id)?.markers.find((mm) => mm.id === d.id);
        if (m) m.time = t;
      });
    }
  };
  const onRulerUp = () => {
    const d = drag.current;
    drag.current = null;
    if (d?.kind === 'workarea' || d?.kind === 'marker') doc.commit();
  };
  const onRulerContext = (e: React.MouseEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const [x] = localXY(e, e.currentTarget);
    const marker = comp.markers.find((m) => Math.abs(timeToX(scale, m.time) - x) < 6);
    const t = Math.round(xToTime(scale, x) * comp.fps) / comp.fps;
    openMenu(e.clientX, e.clientY, [
      ...(marker
        ? [
            { label: `Rename marker…`, run: () => void ui.prompt('Marker', 'Label', marker.label).then((l) => l != null && A.updateMarker(marker.id, { label: l })) },
            { label: 'Delete marker', run: () => A.deleteMarker(marker.id) },
            SEP,
          ]
        : []),
      { label: 'Add marker here', run: () => A.addMarker(t) },
      { label: 'Work area start here', run: () => A.setWorkArea(t, comp.workArea[1]) },
      { label: 'Work area end here', run: () => A.setWorkArea(comp.workArea[0], t) },
      cmd('comp.workAreaReset'),
    ]);
  };

  /* ------------------------------------------------------------ track events */

  const onTrackDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    const [x, y] = localXY(e, e.currentTarget);
    const row = rowAt(y);
    e.currentTarget.setPointerCapture(e.pointerId);
    const key = keyAt(row, x);
    if (key) {
      let keys = selection.keys;
      if (e.shiftKey || e.metaKey || e.ctrlKey) {
        keys = keys.includes(key) ? keys.filter((k) => k !== key) : [...keys, key];
        editor.select({ keys });
        return;
      }
      if (!keys.includes(key)) {
        keys = [key];
        editor.select({ keys, props: [`${row!.layer.id}|${(row as Extract<Row, { kind: 'prop' }>).path}`] });
      }
      if (!selLayers.has(row!.layer.id)) editor.selectLayers([row!.layer.id], 'add');
      if (e.detail === 2) {
        const k = rowKeyTimes(row!.layer, (row as Extract<Row, { kind: 'prop' }>).prop).find((kk) => key.endsWith(kk.id));
        if (k) editor.setTime(k.t);
        return;
      }
      doc.begin(keys.length > 1 ? 'Move keyframes' : 'Move keyframe');
      drag.current = { kind: 'keys', startX: x, keys, lastDelta: 0, edges: keyEdges(keys, key), targets: snapTargets({ keys: new Set(keys) }) };
      return;
    }
    if (row?.kind === 'layer') {
      const L = row.layer;
      const x0 = timeToX(scale, L.inPoint);
      const x1 = timeToX(scale, L.outPoint);
      if (x >= x0 - 5 && x <= x1 + 5) {
        if (e.shiftKey || e.metaKey || e.ctrlKey) {
          editor.selectLayers([L.id], 'toggle');
          return;
        }
        const inside = e.detail === 2 ? compositionIn(doc.project, L) : undefined;
        if (inside) {
          editor.openComp(inside.id, { trail: true });
          return;
        }
        if (!selLayers.has(L.id)) editor.selectLayers([L.id]);
        editor.wholeLayers();
        if (L.locked) return;
        const mode = Math.abs(x - x0) < 6 ? 'in' : Math.abs(x - x1) < 6 ? 'out' : 'move';
        const ids = mode === 'move' && selLayers.has(L.id) ? selection.layers.filter((id) => !comp.layers.find((l) => l.id === id)?.locked) : [L.id];
        doc.begin(mode === 'move' ? 'Move layer in time' : 'Trim layer');
        drag.current = { kind: 'layer', mode, startX: x, ids, lastDelta: 0, edges: mode === 'move' ? [L.inPoint, L.outPoint] : [mode === 'in' ? L.inPoint : L.outPoint], targets: snapTargets({ layers: new Set(ids) }) };
        return;
      }
      editor.selectLayers([L.id], e.shiftKey ? 'toggle' : 'replace');
      if (!e.shiftKey) editor.wholeLayers();
      return;
    }
    if (row?.kind === 'group' && !row.open) {
      // select all keys of the group at this time
      const keys: string[] = [];
      for (const en of row.entries) for (const k of rowKeyTimes(row.layer, en.prop)) if (Math.abs(timeToX(scale, k.t) - x) < 6) keys.push(A.keyId(row.layer.id, en.path, k.id));
      if (keys.length) {
        const all = e.shiftKey ? [...new Set([...selection.keys, ...keys])] : keys;
        editor.select({ keys: all });
        doc.begin('Move keyframes');
        drag.current = { kind: 'keys', startX: x, keys: all, lastDelta: 0, edges: keyEdges(all), targets: snapTargets({ keys: new Set(all) }) };
        return;
      }
    }
    // empty space: marquee (keys) or clear
    if (!e.shiftKey) editor.select({ keys: [] });
    drag.current = { kind: 'marquee', x0: x, y0: y, x1: x, y1: y, additive: e.shiftKey };
  };

  const onTrackMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const d = drag.current;
    const [x, y] = localXY(e, e.currentTarget);
    if (!d) {
      const row = rowAt(y);
      let cursor = 'default';
      if (keyAt(row, x)) cursor = 'pointer';
      else if (row?.kind === 'layer') {
        const x0 = timeToX(scale, row.layer.inPoint);
        const x1 = timeToX(scale, row.layer.outPoint);
        if (Math.abs(x - x0) < 6 || Math.abs(x - x1) < 6) cursor = 'ew-resize';
        else if (x > x0 && x < x1) cursor = 'grab';
      }
      e.currentTarget.style.cursor = cursor;
      return;
    }
    if (d.kind === 'keys' || d.kind === 'layer') {
      const delta = snapDelta(d.edges, (x - d.startX) / pxPerSec, d.targets);
      if (Math.abs(delta - d.lastDelta) < 1e-9) return;
      d.lastDelta = delta;
      if (d.kind === 'keys') A.moveKeys(d.keys, delta, true);
      else A.timingPreview(d.ids, d.mode, delta);
    } else if (d.kind === 'marquee') {
      d.x1 = x;
      d.y1 = y;
      setMarquee({ x0: d.x0, y0: d.y0, x1: x, y1: y });
    }
  };

  const onTrackUp = () => {
    const d = drag.current;
    drag.current = null;
    setSnapX(null);
    if (!d) return;
    if (d.kind === 'keys' || d.kind === 'layer') {
      doc.commit();
      if (d.kind === 'keys' && d.lastDelta) {
        // keyframe ids survive moves; keep them selected
        editor.select({ keys: d.keys });
      }
    } else if (d.kind === 'marquee') {
      setMarquee(null);
      const [xa, xb] = [Math.min(d.x0, d.x1), Math.max(d.x0, d.x1)];
      const [ya, yb] = [Math.min(d.y0, d.y1), Math.max(d.y0, d.y1)];
      if (xb - xa < 3 && yb - ya < 3) {
        const row = rowAt(d.y0);
        if (row) editor.selectLayers([row.layer.id]);
        else editor.selectLayers([]);
        return;
      }
      const keys: string[] = [];
      rows.forEach((row, i) => {
        const top = i * ROW_H - scrollY;
        if (top + ROW_H < ya || top > yb || row.kind !== 'prop') return;
        for (const k of rowKeyTimes(row.layer, row.prop)) {
          const kx = timeToX(scale, k.t);
          if (kx >= xa && kx <= xb) keys.push(A.keyId(row.layer.id, row.path, k.id));
        }
      });
      editor.select({ keys: d.additive ? [...new Set([...selection.keys, ...keys])] : keys });
    }
  };

  const onTrackContext = (e: React.MouseEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const [x, y] = localXY(e, e.currentTarget);
    const row = rowAt(y);
    const key = keyAt(row, x);
    if (key) {
      const keys = selection.keys.includes(key) ? selection.keys : [key];
      if (!selection.keys.includes(key)) editor.select({ keys });
      openMenu(e.clientX, e.clientY, keyMenu(keys));
      return;
    }
    if (row) {
      if (!selLayers.has(row.layer.id)) editor.selectLayers([row.layer.id]);
      editor.wholeLayers();
      openMenu(e.clientX, e.clientY, layerMenu(comp, row.layer));
    }
  };

  const onWheel = (e: React.WheelEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) {
      const host = trackHost.current!;
      const [x] = localXY(e, host);
      const tAt = xToTime(scale, x);
      const next = Math.max(4, Math.min(6000, pxPerSec * Math.exp(-e.deltaY * 0.002)));
      editor.timeline({ pxPerSec: next, scrollX: Math.max(0, tAt * next + PAD - x) });
      return;
    }
    if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
      const dx = e.shiftKey ? e.deltaY : e.deltaX;
      editor.timeline({ pxPerSec, scrollX: Math.max(0, Math.min(maxScrollX, scrollX + dx)) });
      return;
    }
    editor.timeline({ scrollY: Math.max(0, Math.min(maxScrollY, scrollY + e.deltaY)) });
  };

  const onDragOver = (e: React.DragEvent) => {
    if (dragKind(e)) take(e);
  };

  const onDrop = async (e: React.DragEvent) => {
    if (!dragKind(e)) return;
    take(e);
    const host = trackHost.current!;
    const [x, y] = localXY(e, host);
    // next to the tracks: at the playhead
    const t = e.currentTarget === host ? Math.max(0, Math.round(xToTime(scale, x) * comp.fps) / comp.fps) : editor.time();
    const row = rowAt(y);
    const index = row ? comp.layers.findIndex((l) => l.id === row.layer.id) : 0;
    const { items, effect, files } = dropped(e);
    if (effect) {
      if (row) A.addEffect(effect, [row.layer.id]);
      return;
    }
    const ids = items.length ? items : files.length ? await importFiles(files) : [];
    if (ids.length) A.placeItems(ids, { time: t, index: Math.max(0, index) });
  };

  /* ------------------------------------------------------------ left column events */

  const startReorder = (e: React.PointerEvent, layer: Layer) => {
    if (e.button !== 0) return;
    const ids = selLayers.has(layer.id) ? selection.layers : [layer.id];
    drag.current = { kind: 'reorder', ids, startX: e.clientX, startY: e.clientY, drop: null };
    const host = e.currentTarget.closest('.tl-left') as HTMLElement;
    const depth = rows.find((r) => r.kind === 'layer' && r.layer.id === layer.id)?.depth ?? 0;
    const move = (ev: PointerEvent) => {
      const d = drag.current;
      if (!d || d.kind !== 'reorder') return;
      if (Math.abs(ev.clientY - d.startY) < 5 && Math.abs(ev.clientX - d.startX) < 12 && !d.drop) return;
      const y = ev.clientY - host.getBoundingClientRect().top + scrollY;
      // the level follows how far the pointer went sideways
      d.drop = layerDropAt(comp, rows, ids, y, depth + Math.round((ev.clientX - d.startX) / 24), !filter);
      setDrop(d.drop);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      const d = drag.current;
      drag.current = null;
      setDrop(null);
      if (d?.kind === 'reorder' && d.drop) A.moveLayers(d.ids, d.drop.index, d.drop.groupId);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const first = Math.max(0, Math.floor(scrollY / ROW_H));
  const last = Math.min(rows.length, Math.ceil((scrollY + bodyH) / ROW_H) + 1);
  const visible = rows.slice(first, last);

  return (
    <div className="panel" data-panel="timeline">
      <div ref={root} className="timeline" style={{ ['--tl-left' as string]: `${leftW}px` }}>
        <div className="tl-left-head">
          <div className="search" style={{ maxWidth: 130 }}>
            <Search />
            <input className="input" placeholder="Filter" title="Only layers with this in their name" value={filter} onChange={(e) => setFilter(e.target.value)} onKeyDown={(e) => e.stopPropagation()} style={{ height: 22 }} />
          </div>
          <button className={`icon-btn${tl.animatedOnly ? ' on' : ''}`} title="Show only animated properties (U)" onClick={() => run('view.animatedOnly')}>
            <AnimIcon />
          </button>
          <button className={`icon-btn${tl.hideShy ? ' on' : ''}`} title="Hide shy layers" onClick={() => editor.timeline({ hideShy: !tl.hideShy })}>
            <Ghost />
          </button>
          <button className={`icon-btn${tl.snapping ? ' on' : ''}`} title="Snapping" onClick={() => editor.timeline({ snapping: !tl.snapping })}>
            <Magnet />
          </button>
          <button className={`icon-btn${tl.graph ? ' on' : ''}`} title="Graph editor (Shift+F3)" onClick={() => editor.timeline({ graph: !tl.graph })} data-testid="graph-toggle">
            <LineChart />
          </button>
          <span className="grow" />
          <input
            type="range"
            min={0}
            max={1000}
            title="Timeline zoom"
            value={Math.round((Math.log(pxPerSec / fitPx) / Math.log(200)) * 1000)}
            onChange={(e) => {
              const k = Math.pow(200, Number(e.target.value) / 1000);
              const next = fitPx * k;
              const center = xToTime(scale, trackW / 2);
              editor.timeline({ pxPerSec: Number(e.target.value) <= 0 ? null : next, scrollX: Math.max(0, center * next + PAD - trackW / 2) });
            }}
            style={{ width: 70 }}
          />
          <button
            className="icon-btn"
            title="New layer"
            onClick={(e) => openMenu(e.clientX, e.clientY, newLayerMenu())}
          >
            <Plus />
          </button>
        </div>
        <div style={{ position: 'relative', borderBottom: '1px solid var(--line)' }}>
          <canvas
            ref={rulerCanvas}
            style={{ width: '100%', height: RULER_H, display: 'block', cursor: 'col-resize' }}
            onPointerDown={onRulerDown}
            onPointerMove={onRulerMove}
            onPointerUp={onRulerUp}
            onPointerCancel={onRulerUp}
            onContextMenu={onRulerContext}
            data-testid="ruler"
          />
        </div>
        <div className="tl-left" onWheel={onWheel} onDragOver={onDragOver} onDrop={onDrop}>
          {visible.map((row, i) => (
            <LeftRow key={row.key} row={row} top={(first + i) * ROW_H - scrollY} comp={comp} selected={selLayers.has(row.layer.id)} renaming={renaming === row.key} setRenaming={setRenaming} onReorderStart={startReorder} />
          ))}
          {drop ? <div className={`tl-drop${drop.into ? ' into' : ''}`} style={{ top: drop.y - scrollY, left: drop.depth * 12, height: drop.into ? ROW_H : 2 }} /> : null}
          {!rows.length ? <div className="tl-empty">{filter ? 'No matching layers' : 'Empty composition — add layers from Layer ▸ New, the Project panel, or a scene script.'}</div> : null}
          <div
            style={{ position: 'absolute', right: -3, top: 0, bottom: 0, width: 6, cursor: 'col-resize', zIndex: 4 }}
            onPointerDown={(e) => {
              const start = e.clientX;
              const w0 = leftW;
              const move = (ev: PointerEvent) => setLeftW(Math.max(240, Math.min(700, w0 + ev.clientX - start)));
              const up = () => {
                window.removeEventListener('pointermove', move);
                window.removeEventListener('pointerup', up);
              };
              window.addEventListener('pointermove', move);
              window.addEventListener('pointerup', up);
            }}
          />
        </div>
        <div className="tl-right" ref={trackHost} onWheel={onWheel} onDragOver={onDragOver} onDrop={onDrop}>
          {tl.graph ? (
            <GraphEditor comp={comp} rows={rows} scale={scale} width={trackW} height={bodyH} time={time} />
          ) : (
            <canvas
              ref={trackCanvas}
              className="tl-canvas"
              style={{ width: trackW, height: bodyH }}
              onPointerDown={onTrackDown}
              onPointerMove={onTrackMove}
              onPointerUp={onTrackUp}
              onPointerCancel={onTrackUp}
              onContextMenu={onTrackContext}
              data-testid="tracks"
            />
          )}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ left rows */

function LeftRow({ row, top, comp, selected, renaming, setRenaming, onReorderStart }: { row: Row; top: number; comp: Composition; selected: boolean; renaming: boolean; setRenaming: (k: string | null) => void; onReorderStart: (e: React.PointerEvent, l: Layer) => void }) {
  const L = row.layer;
  const indent = row.depth * 12;
  if (row.kind === 'layer') {
    const Icon = LAYER_ICONS[L.type];
    const expanded = L.type === 'group' ? !(useEditor.getState().timeline.expanded[L.id] === false || (useEditor.getState().timeline.expanded[L.id] === undefined && L.collapsed)) : !!useEditor.getState().timeline.expanded[L.id];
    return (
      <div
        className={`tl-row layer${selected ? ' selected' : ''}`}
        style={{ top, paddingLeft: indent }}
        data-layer={L.id}
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest('button,select,input')) return;
          if (e.shiftKey || e.metaKey || e.ctrlKey) editor.selectLayers([L.id], 'toggle');
          else {
            if (!selected) editor.selectLayers([L.id]);
            editor.wholeLayers();
          }
          onReorderStart(e, L);
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          if (!selected) editor.selectLayers([L.id]);
          editor.wholeLayers();
          openMenu(e.clientX, e.clientY, layerMenu(comp, L));
        }}
      >
        <span className="lbl" style={{ background: L.label ?? '#8d96a8' }} />
        <button className={`twirl${expanded ? ' open' : ''}`} onClick={() => editor.toggleExpanded(L.id, !expanded)} title={L.type === 'group' ? 'Show/hide group members' : 'Show properties'}>
          <ChevronRight />
        </button>
        {L.type === 'audio' ? (
          <button className="icon-btn sm" title={L.muted ? 'Unmute' : 'Mute'} onClick={() => A.toggleLayers([L.id])}>
            {L.muted ? <VolumeX style={{ opacity: 0.5 }} /> : <Volume2 />}
          </button>
        ) : (
          <button className="icon-btn sm" title="Visible" onClick={() => A.toggleLayers([L.id])}>
            {L.visible ? <Eye /> : <EyeOff style={{ opacity: 0.5 }} />}
          </button>
        )}
        <button className={`icon-btn sm${L.solo ? ' on' : ''}`} title="Solo" onClick={() => A.setLayerFields([L.id], { solo: !L.solo }, 'Toggle solo')} style={{ fontSize: 10, fontWeight: 700 }}>
          S
        </button>
        <button className={`icon-btn sm${L.locked ? ' on' : ''}`} title="Lock" onClick={() => A.setLayerFields([L.id], { locked: !L.locked }, 'Toggle lock')}>
          {L.locked ? <Lock /> : <Unlock style={{ opacity: 0.35 }} />}
        </button>
        <span className="idx">{row.index + 1}</span>
        <Icon className="type-icon" />
        <span className="name" onDoubleClick={() => setRenaming(row.key)} title={L.script ? `${L.name} — generated by a scene script` : L.name}>
          {renaming ? (
            <input
              className="input"
              autoFocus
              defaultValue={L.name}
              onBlur={(e) => {
                setRenaming(null);
                A.renameLayer(L.id, e.target.value);
              }}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                if (e.key === 'Escape') setRenaming(null);
              }}
            />
          ) : (
            <>
              {L.name}
              {L.script ? <span className="badge script" style={{ marginLeft: 5 }}>code</span> : null}
              {L.matte ? <span className="badge" style={{ marginLeft: 4 }}>matte</span> : null}
              {L.muted && L.type !== 'audio' ? <span className="badge" style={{ marginLeft: 4 }}>muted</span> : null}
            </>
          )}
        </span>
        {L.type === 'group' ? <OwnPropsButton id={L.id} /> : null}
        <ParentSelect comp={comp} layer={L} ids={[L.id]} className="mini" />
      </div>
    );
  }
  if (row.kind === 'group') {
    const gk = row.key;
    const effectId = row.group.startsWith('Effect: ') ? row.entries[0]?.path.split('.')[1] : null;
    const effect = effectId ? L.effects.find((e) => e.id === effectId) : null;
    return (
      <div className="tl-row prop" style={{ top, paddingLeft: indent + 8 }}>
        <button className={`twirl${row.open ? ' open' : ''}`} onClick={() => useEditor.setState((s) => ({ timeline: { ...s.timeline, groups: { ...s.timeline.groups, [gk]: !row.open } } }))}>
          <ChevronRight />
        </button>
        <span className="name" style={{ color: 'var(--text)', fontWeight: 500 }}>
          {row.group}
        </span>
        {effect ? (
          <button className={`icon-btn sm${effect.enabled ? ' on' : ''}`} title="Effect on/off" onClick={() => A.updateEffect(L.id, effect.id, (fx) => (fx.enabled = !fx.enabled), 'Toggle effect')} style={{ fontSize: 10, fontWeight: 700 }}>
            fx
          </button>
        ) : null}
      </div>
    );
  }
  return <PropRowLeft row={row} top={top} indent={indent} />;
}

/** Show the position, scale, effects… of a group itself, above its members. */
function OwnPropsButton({ id }: { id: string }) {
  const key = ownProps(id);
  const on = useEditor((s) => !!s.timeline.groups[key]);
  return (
    <button className={`icon-btn sm${on ? ' on' : ''}`} title="Show the group's own properties" data-testid="group-props" onClick={() => useEditor.setState((s) => ({ timeline: { ...s.timeline, groups: { ...s.timeline.groups, [key]: !on } } }))}>
      <SlidersHorizontal style={{ opacity: on ? 1 : 0.5 }} />
    </button>
  );
}

function PropRowLeft({ row, top, indent }: { row: Extract<Row, { kind: 'prop' }>; top: number; indent: number }) {
  const time = useEditor((s) => (s.compId ? (s.times[s.compId] ?? 0) : 0));
  const selectedProps = useEditor((s) => s.selection.props);
  const L = row.layer;
  const animated = isAnimated(row.prop);
  const expr = hasExpression(row.prop);
  useUI((s) => (expr ? s.exprTick : 0));
  const value = displayValue(L, row.path, row.prop, time, row.d.type);
  const pk = `${L.id}|${row.path}`;
  const sel = selectedProps.includes(pk);
  const compact = row.d.type === 'text' ? { ...row.d, type: 'string' as const } : row.d;
  return (
    <div
      className="tl-row prop"
      data-prop={row.path}
      style={{ top, paddingLeft: indent + 6, background: sel ? '#101b26' : undefined }}
      onPointerDown={(e) => {
        if ((e.target as HTMLElement).closest('button,select,input,.num,textarea')) return;
        const props = e.shiftKey ? (sel ? selectedProps.filter((p) => p !== pk) : [...selectedProps, pk]) : [pk];
        // select all keyframes of the property (AE: click on property name)
        const keys = (row.prop.keyframes ?? []).map((k) => A.keyId(L.id, row.path, k.id));
        editor.select({ props, keys: e.shiftKey ? [...new Set([...useEditor.getState().selection.keys, ...keys])] : keys });
        if (!useEditor.getState().selection.layers.includes(L.id)) editor.selectLayers([L.id], 'add');
      }}
      onContextMenu={(e) => {
        if ((e.target as Element).closest('input, textarea')) return;
        e.preventDefault();
        openMenu(e.clientX, e.clientY, propMenu(editor.comp()!, L, row.path));
      }}
    >
      {isAnimatableDescriptor(row.d) ? (
        <button className={`stopwatch${animated ? ' on' : ''}`} title="Animate" onClick={() => A.toggleStopwatch(L.id, row.path)}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <circle cx="12" cy="14" r="8" />
            <path d="M12 10v4l2 2M10 2h4" />
          </svg>
        </button>
      ) : (
        <span style={{ width: 16 }} />
      )}
      <span className="name" style={{ maxWidth: 120 }} title={row.d.label}>
        {row.d.label}
      </span>
      <span className="row" style={{ gap: 2, minWidth: 0, flex: 1, justifyContent: 'flex-end', overflow: 'hidden' }}>
        <ValueEditor d={compact} value={value} layer={L} onEdit={propEditHandler([L.id], row.path, `Change ${row.d.label}`)} />
      </span>
      {expr ? (
        <span className="expr-toggle on" title={`Expression: ${row.prop.expression}`} onClick={() => run('window.inspector')}>
          ƒ
        </span>
      ) : null}
    </div>
  );
}

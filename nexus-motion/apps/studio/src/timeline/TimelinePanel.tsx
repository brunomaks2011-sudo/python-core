/**
 * Timeline: layer stack with switches and parenting, expandable properties with inline
 * value editing, keyframe dope sheet (select, drag, marquee, easing menu, copy/paste),
 * layer bars (move, trim), work area, markers, snapping, zoom, audio waveforms and a
 * graph editor for animation curves.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, Eye, EyeOff, Lock, Unlock, Search, Plus, Magnet, LineChart, Ghost, Sparkles as AnimIcon } from 'lucide-react';
import {
  BLEND_MODES,
  BEZIER_PRESETS,
  LABEL_COLORS,
  SPRING_PRESETS,
  blendModeLabel,
  findComposition,
  hasExpression,
  isAnimated,
  isAnimatableDescriptor,
  layerKeyframeTimes,
  listEasingNames,
  type Composition,
  type Layer,
  type MatteMode,
} from '@nexus/core';
import * as A from '../state/actions';
import { doc, useDoc } from '../state/doc';
import { editor, useEditor, viewMetrics } from '../state/editor';
import { ui } from '../state/ui';
import { engineHost } from '../services/engineHost';
import { run } from '../services/commands';
import { importFiles } from '../services/assets';
import { openMenu, cmd, SEP, type MenuItem } from '../components/Menu';
import { LAYER_ICONS } from '../components/icons';
import { ValueEditor, displayValue, propEditHandler } from '../components/PropEditor';
import { buildRows, ROW_H, rowKeyTimes, timeToX, xToTime, type Row, type TimeScale } from './model';
import { drawRuler, drawTracks } from './draw';
import { GraphEditor } from './GraphEditor';

const PAD = 12;
const RULER_H = 28;

export function TimelinePanel() {
  const project = useDoc((s) => s.project);
  const compId = useEditor((s) => s.compId);
  const comp = findComposition(project, compId);
  if (!comp) return <div className="panel"><div className="empty">No composition open.</div></div>;
  return <Timeline comp={comp} />;
}

type TrackDrag =
  | { kind: 'scrub' }
  | { kind: 'keys'; startX: number; keys: string[]; lastDelta: number }
  | { kind: 'layer'; mode: 'move' | 'in' | 'out'; startX: number; ids: string[]; lastDelta: number }
  | { kind: 'marquee'; x0: number; y0: number; x1: number; y1: number; additive: boolean }
  | { kind: 'workarea'; mode: 'start' | 'end' | 'move'; startX: number; wa: [number, number] }
  | { kind: 'marker'; id: string; startX: number; t0: number }
  | { kind: 'reorder'; ids: string[]; startY: number; target: number | null };

function Timeline({ comp }: { comp: Composition }) {
  const tl = useEditor((s) => s.timeline);
  const selection = useEditor((s) => s.selection);
  const time = useEditor((s) => s.times[comp.id] ?? 0);
  const [filter, setFilter] = useState('');
  const [animatedOnly, setAnimatedOnly] = useState(false);
  const [leftW, setLeftW] = useState(340);
  const trackHost = useRef<HTMLDivElement>(null);
  const trackCanvas = useRef<HTMLCanvasElement>(null);
  const rulerCanvas = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState<[number, number]>([600, 200]);
  const drag = useRef<TrackDrag | null>(null);
  const [marquee, setMarquee] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [snapX, setSnapX] = useState<number | null>(null);
  const [reorderLine, setReorderLine] = useState<number | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [, setPeaksTick] = useState(0);

  const rows = useMemo(
    () => buildRows(comp, { expanded: tl.expanded, groups: tl.groups, hideShy: tl.hideShy, animatedOnly, filter }),
    [comp, tl.expanded, tl.groups, tl.hideShy, animatedOnly, filter],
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

  const snapTimes = () => {
    const ts: number[] = [editor.time(), 0, comp.duration, comp.workArea[0], comp.workArea[1], ...comp.markers.map((m) => m.time)];
    for (const l of comp.layers) ts.push(l.inPoint, l.outPoint, ...layerKeyframeTimes(l));
    return ts;
  };
  const snap = (t: number, exclude: Set<number> = new Set()): number => {
    if (!tl.snapping) {
      setSnapX(null);
      return Math.round(t * comp.fps) / comp.fps;
    }
    const thr = 6 / pxPerSec;
    let best = t;
    let bestD = thr;
    for (const s of snapTimes()) {
      if (exclude.has(s)) continue;
      const d = Math.abs(s - t);
      if (d < bestD) {
        bestD = d;
        best = s;
      }
    }
    setSnapX(best !== t ? timeToX(scale, best) : null);
    return best !== t ? best : Math.round(t * comp.fps) / comp.fps;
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
    for (const s of [0, comp.workArea[0], comp.workArea[1], ...comp.markers.map((m) => m.time), ...comp.layers.flatMap((l) => (selLayers.has(l.id) ? [l.inPoint, ...layerKeyframeTimes(l)] : []))]) {
      if (Math.abs(s - t) < thr) return Math.round(s * comp.fps) / comp.fps;
    }
    return Math.round(t * comp.fps) / comp.fps;
  };

  /* ------------------------------------------------------------ ruler events */

  const onRulerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    const [x, y] = localXY(e, e.currentTarget);
    e.currentTarget.setPointerCapture(e.pointerId);
    const marker = comp.markers.find((m) => Math.abs(timeToX(scale, m.time) - x) < 6 && y > RULER_H - 14);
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
      drag.current = { kind: 'keys', startX: x, keys, lastDelta: 0 };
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
        if (e.detail === 2 && L.type === 'precomp' && L.source?.compositionId) {
          editor.openComp(L.source.compositionId, { trail: true });
          return;
        }
        if (!selLayers.has(L.id)) editor.selectLayers([L.id]);
        if (L.locked) return;
        const mode = Math.abs(x - x0) < 6 ? 'in' : Math.abs(x - x1) < 6 ? 'out' : 'move';
        const ids = mode === 'move' && selLayers.has(L.id) ? selection.layers.filter((id) => !comp.layers.find((l) => l.id === id)?.locked) : [L.id];
        doc.begin(mode === 'move' ? 'Move layer in time' : 'Trim layer');
        drag.current = { kind: 'layer', mode, startX: x, ids, lastDelta: 0 };
        return;
      }
      editor.selectLayers([L.id], e.shiftKey ? 'toggle' : 'replace');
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
        drag.current = { kind: 'keys', startX: x, keys: all, lastDelta: 0 };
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
    if (d.kind === 'keys') {
      const raw = (x - d.startX) / pxPerSec;
      // snap the first selected key's new time
      const first = firstKeyTime(comp, d.keys);
      const target = first != null ? snap(first + raw, new Set([first])) : raw;
      const delta = first != null ? target - first : Math.round(raw * comp.fps) / comp.fps;
      if (Math.abs(delta - d.lastDelta) < 1e-9) return;
      d.lastDelta = delta;
      A.moveKeys(d.keys, delta, true);
    } else if (d.kind === 'layer') {
      const raw = (x - d.startX) / pxPerSec;
      const L = comp.layers.find((l) => l.id === d.ids[0]);
      if (!L) return;
      const edge = d.mode === 'out' ? L.outPoint : L.inPoint;
      const target = snap(edge + raw, new Set([edge, ...(d.mode === 'move' ? [L.outPoint] : [])]));
      const delta = target - edge;
      if (Math.abs(delta - d.lastDelta) < 1e-9) return;
      d.lastDelta = delta;
      A.timingPreview(d.ids, d.mode, delta);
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
      e.preventDefault();
      return;
    }
    if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
      const dx = e.shiftKey ? e.deltaY : e.deltaX;
      editor.timeline({ pxPerSec, scrollX: Math.max(0, Math.min(maxScrollX, scrollX + dx)) });
      return;
    }
    editor.timeline({ scrollY: Math.max(0, Math.min(maxScrollY, scrollY + e.deltaY)) });
  };

  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    const host = trackHost.current!;
    const [x, y] = localXY(e, host);
    const t = Math.max(0, Math.round(xToTime(scale, x) * comp.fps) / comp.fps);
    const row = rowAt(y);
    const index = row ? comp.layers.findIndex((l) => l.id === row.layer.id) : 0;
    const assetId = e.dataTransfer.getData('application/x-nexus-asset');
    const compRef = e.dataTransfer.getData('application/x-nexus-comp');
    const effectType = e.dataTransfer.getData('application/x-nexus-effect');
    if (effectType) {
      if (row) A.addEffect(effectType, [row.layer.id]);
      return;
    }
    if (compRef) {
      A.addPrecompLayer(compRef, { index: Math.max(0, index) });
      return;
    }
    const ids = assetId ? [assetId] : e.dataTransfer.files.length ? await importFiles([...e.dataTransfer.files]) : [];
    for (const id of ids) A.addAssetLayer(id, { time: t, index: Math.max(0, index) });
  };

  /* ------------------------------------------------------------ left column events */

  const startReorder = (e: React.PointerEvent, layer: Layer) => {
    if (e.button !== 0) return;
    const ids = selLayers.has(layer.id) ? selection.layers : [layer.id];
    drag.current = { kind: 'reorder', ids, startY: e.clientY, target: null };
    const host = e.currentTarget.closest('.tl-left') as HTMLElement;
    const move = (ev: PointerEvent) => {
      const d = drag.current;
      if (!d || d.kind !== 'reorder') return;
      if (Math.abs(ev.clientY - d.startY) < 5 && d.target == null) return;
      const r = host.getBoundingClientRect();
      const y = ev.clientY - r.top + scrollY;
      // only layer rows are drop targets
      let target = comp.layers.length;
      let lineY = rows.length * ROW_H;
      for (let i = 0; i < rows.length; i++) {
        const rw = rows[i];
        if (rw.kind !== 'layer') continue;
        if (y < i * ROW_H + ROW_H / 2) {
          target = rw.index;
          lineY = i * ROW_H;
          break;
        }
      }
      d.target = target;
      setReorderLine(lineY - scrollY);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      const d = drag.current;
      drag.current = null;
      setReorderLine(null);
      if (d?.kind === 'reorder' && d.target != null) A.moveLayers(d.ids, d.target);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const first = Math.max(0, Math.floor(scrollY / ROW_H));
  const last = Math.min(rows.length, Math.ceil((scrollY + bodyH) / ROW_H) + 1);
  const visible = rows.slice(first, last);

  return (
    <div className="panel" data-panel="timeline">
      <div className="timeline" style={{ ['--tl-left' as string]: `${leftW}px` }}>
        <div className="tl-left-head">
          <div className="search" style={{ maxWidth: 130 }}>
            <Search />
            <input className="input" placeholder="Filter layers" value={filter} onChange={(e) => setFilter(e.target.value)} onKeyDown={(e) => e.stopPropagation()} style={{ height: 22 }} />
          </div>
          <button className={`icon-btn${animatedOnly ? ' on' : ''}`} title="Reveal animated properties (U)" onClick={() => setAnimatedOnly(!animatedOnly)}>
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
            onClick={(e) =>
              openMenu(e.clientX, e.clientY, [
                cmd('layer.new.text'),
                cmd('layer.new.solid'),
                cmd('layer.new.shape.Rectangle'),
                cmd('layer.new.shape.Ellipse'),
                cmd('layer.new.shape.Star'),
                cmd('layer.new.null'),
                cmd('layer.new.adjustment'),
                cmd('layer.new.camera'),
                cmd('layer.new.particles'),
                cmd('layer.new.shader'),
                cmd('layer.new.scene3d'),
                cmd('layer.new.group'),
              ])
            }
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
        <div className="tl-left" onWheel={onWheel}>
          {visible.map((row, i) => (
            <LeftRow key={row.key} row={row} top={(first + i) * ROW_H - scrollY} comp={comp} selected={selLayers.has(row.layer.id)} renaming={renaming === row.key} setRenaming={setRenaming} onReorderStart={startReorder} />
          ))}
          {reorderLine != null ? <div style={{ position: 'absolute', left: 0, right: 0, top: reorderLine - 1, height: 2, background: 'var(--accent)', zIndex: 5 }} /> : null}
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
        <div className="tl-right" ref={trackHost} onWheel={onWheel} onDragOver={(e) => e.preventDefault()} onDrop={onDrop}>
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

function firstKeyTime(comp: Composition, keys: string[]): number | null {
  let best: number | null = null;
  for (const k of keys) {
    const { layerId, path, kfId } = A.parseKeyId(k);
    const l = comp.layers.find((x) => x.id === layerId);
    if (!l) continue;
    const prop = rowsProp(l, path);
    const kf = prop?.keyframes?.find((x) => x.id === kfId);
    if (!kf) continue;
    const t = l.startTime + kf.time * (l.stretch || 1);
    if (best == null || t < best) best = t;
  }
  return best;
}

function rowsProp(l: Layer, path: string) {
  const parts = path.split('.');
  if (parts[0] === 'transform') return l.transform[parts[1]];
  if (parts[0] === 'props') return l.props[parts[1]];
  if (parts[0] === 'effects') return l.effects.find((e) => e.id === parts[1])?.params[parts[2]];
  if (parts[0] === 'masks') {
    const m = l.masks.find((x) => x.id === parts[1]);
    return m ? (m as unknown as Record<string, import('@nexus/core').AnimProp>)[parts[2]] : undefined;
  }
  if (parts[0] === 'objects') return l.objects?.find((o) => o.id === parts[1])?.props[parts[2]];
  if (parts[0] === 'timeRemap') return l.timeRemap ?? undefined;
  return undefined;
}

/* ------------------------------------------------------------------ menus */

export function keyMenu(keys: string[]): MenuItem[] {
  const named = listEasingNames().filter((n) => n !== 'linear' && n !== 'hold' && !BEZIER_PRESETS[n] && !SPRING_PRESETS[n]);
  return [
    { title: `${keys.length} keyframe${keys.length > 1 ? 's' : ''}` },
    cmd('key.easyEase'),
    cmd('key.easyEaseIn'),
    cmd('key.easyEaseOut'),
    { label: 'Linear', run: () => A.setKeysEasing(keys, { type: 'linear' }) },
    { label: 'Hold', run: () => A.setKeysEasing(keys, { type: 'hold' }) },
    { label: 'Bezier presets', submenu: Object.keys(BEZIER_PRESETS).map((n) => ({ label: n, run: () => A.setKeysEasing(keys, n) })) },
    { label: 'Easing curves', submenu: named.map((n) => ({ label: n, run: () => A.setKeysEasing(keys, n) })) },
    { label: 'Springs', submenu: Object.keys(SPRING_PRESETS).map((n) => ({ label: n, run: () => A.setKeysEasing(keys, n) })) },
    { label: 'Steps (8)', run: () => A.setKeysEasing(keys, 'steps(8)') },
    SEP,
    { label: 'Copy', shortcut: 'Mod+C', run: () => ui.status(`Copied ${A.copyKeys(keys)} keyframes`) },
    { label: 'Delete', shortcut: 'Delete', run: () => A.deleteKeys(keys) },
  ];
}

export function layerMenu(comp: Composition, layer: Layer): MenuItem[] {
  const ids = useEditor.getState().selection.layers.includes(layer.id) ? useEditor.getState().selection.layers : [layer.id];
  const others = comp.layers.filter((l) => l.id !== layer.id);
  const idx = comp.layers.findIndex((l) => l.id === layer.id);
  const above = comp.layers[idx - 1];
  const scriptName = layer.script ? doc.project.scripts.find((s) => s.id === layer.script!.scriptId)?.name : null;
  return [
    { title: layer.name },
    { label: 'Rename…', run: () => void ui.prompt('Rename layer', 'Name', layer.name).then((n) => n && A.renameLayer(layer.id, n)) },
    cmd('edit.duplicate'),
    cmd('edit.delete'),
    SEP,
    {
      label: 'Blending Mode',
      submenu: BLEND_MODES.map((m) => ({ label: blendModeLabel(m), checked: layer.blendMode === m, run: () => A.setLayerFields(ids, { blendMode: m }) })),
    },
    {
      label: 'Track Matte',
      submenu: [
        { label: 'None', checked: !layer.matte, run: () => A.setMatte(layer.id, null) },
        ...(above
          ? (['alpha', 'alphaInverted', 'luma', 'lumaInverted'] as MatteMode[]).map((m) => ({
              label: `${m.replace('Inverted', ' Inverted').replace(/^./, (c) => c.toUpperCase())} Matte "${above.name}"`,
              checked: layer.matte?.layerId === above.id && layer.matte.mode === m,
              run: () => A.setMatteFromAbove(layer.id, m),
            }))
          : [{ label: 'Needs a layer above', disabled: true }]),
      ],
    },
    {
      label: 'Parent',
      submenu: [{ label: 'None', checked: !layer.parentId, run: () => A.setParent(ids, null) }, ...others.map((o) => ({ label: o.name, checked: layer.parentId === o.id, run: () => A.setParent(ids, o.id) }))],
    },
    { label: 'Label Color', submenu: LABEL_COLORS.map((c) => ({ label: c, checked: layer.label === c, run: () => A.setLayerFields(ids, { label: c }) })) },
    SEP,
    cmd('layer.precompose'),
    cmd('layer.group'),
    ...(layer.type === 'group' ? [cmd('layer.ungroup')] : []),
    cmd('layer.split'),
    { label: layer.timeRemap?.enabled ? 'Disable Time Remapping' : 'Enable Time Remapping', run: () => A.toggleTimeRemap(layer.id) },
    { label: layer.separatePosition ? 'Combine Position Dimensions' : 'Separate Position Dimensions', run: () => A.toggleSeparatePosition(layer.id) },
    { label: layer.motionBlur ? 'Disable Motion Blur' : 'Enable Motion Blur', run: () => A.setLayerFields(ids, { motionBlur: !layer.motionBlur }) },
    { label: layer.shy ? 'Unmark Shy' : 'Mark Shy', run: () => A.setLayerFields(ids, { shy: !layer.shy }) },
    SEP,
    { label: 'Add Mask', submenu: [{ label: 'Rectangle', run: () => void A.addMask(layer.id, 'rect') }, { label: 'Ellipse', run: () => void A.addMask(layer.id, 'ellipse') }, { label: 'Star', run: () => void A.addMask(layer.id, 'star') }] },
    ...(layer.type === 'precomp' && layer.source?.compositionId ? [{ label: 'Open Composition', run: () => editor.openComp(layer.source!.compositionId!, { trail: true }) }] : []),
    ...(layer.script
      ? [
          SEP,
          { title: `Generated by ${scriptName ?? 'script'}` },
          { label: 'Show Script', run: () => editor.openTab(layer.script!.scriptId) },
          { label: 'Reset Visual Edits', run: () => resetOverrides(layer.id) },
          { label: 'Detach from Script', run: () => A.detachFromScript(ids) },
        ]
      : []),
  ];
}

function resetOverrides(layerId: string) {
  doc.apply('Reset visual edits', (p) => {
    const l = p.compositions.flatMap((c) => c.layers).find((x) => x.id === layerId);
    if (l?.script) l.script.overrides = [];
  });
  const scriptId = doc.project.compositions.flatMap((c) => c.layers).find((x) => x.id === layerId)?.script?.scriptId;
  if (scriptId) void import('../services/scripts').then(({ scripts }) => scripts.runScene(scriptId));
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
          else if (!selected) editor.selectLayers([L.id]);
          onReorderStart(e, L);
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          if (!selected) editor.selectLayers([L.id]);
          openMenu(e.clientX, e.clientY, layerMenu(comp, L));
        }}
      >
        <span className="lbl" style={{ background: L.label ?? '#8d96a8' }} />
        <button className={`twirl${expanded ? ' open' : ''}`} onClick={() => editor.toggleExpanded(L.id, !expanded)} title={L.type === 'group' ? 'Show/hide group members' : 'Show properties'}>
          <ChevronRight />
        </button>
        <button className="icon-btn sm" title="Visible" onClick={() => A.setLayerFields([L.id], { visible: !L.visible }, 'Toggle visibility')}>
          {L.visible ? <Eye /> : <EyeOff style={{ opacity: 0.5 }} />}
        </button>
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
            </>
          )}
        </span>
        <select
          className="mini"
          value={L.parentId ?? ''}
          title="Parent"
          onChange={(e) => A.setParent([L.id], e.target.value || null)}
          onKeyDown={(e) => e.stopPropagation()}
        >
          <option value="">None</option>
          {comp.layers
            .filter((o) => o.id !== L.id)
            .map((o) => (
              <option key={o.id} value={o.id}>
                {comp.layers.indexOf(o) + 1}. {o.name}
              </option>
            ))}
        </select>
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

function PropRowLeft({ row, top, indent }: { row: Extract<Row, { kind: 'prop' }>; top: number; indent: number }) {
  const time = useEditor((s) => (s.compId ? (s.times[s.compId] ?? 0) : 0));
  const selectedProps = useEditor((s) => s.selection.props);
  const L = row.layer;
  const animated = isAnimated(row.prop);
  const expr = hasExpression(row.prop);
  const value = displayValue(L, row.path, row.prop, time, row.d.type);
  const pk = `${L.id}|${row.path}`;
  const sel = selectedProps.includes(pk);
  const compact = row.d.type === 'text' ? { ...row.d, type: 'string' as const } : row.d;
  return (
    <div
      className="tl-row prop"
      style={{ top, paddingLeft: indent + 6, background: sel ? '#101b26' : undefined }}
      onPointerDown={(e) => {
        if ((e.target as HTMLElement).closest('button,select,input,.num,textarea')) return;
        const props = e.shiftKey ? (sel ? selectedProps.filter((p) => p !== pk) : [...selectedProps, pk]) : [pk];
        // select all keyframes of the property (AE: click on property name)
        const keys = (row.prop.keyframes ?? []).map((k) => A.keyId(L.id, row.path, k.id));
        editor.select({ props, keys: e.shiftKey ? [...new Set([...useEditor.getState().selection.keys, ...keys])] : keys });
        if (!useEditor.getState().selection.layers.includes(L.id)) editor.selectLayers([L.id], 'add');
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

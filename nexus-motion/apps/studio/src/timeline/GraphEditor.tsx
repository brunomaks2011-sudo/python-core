/**
 * Graph editor: value curves of the selected animated properties (one curve per
 * dimension), keyframe dragging in time and value, bezier easing handles, marquee
 * selection, auto-fit or free value zoom, and a normalized view for comparing curves.
 */
import { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import {
  dimensionsOf,
  easingLabel,
  easingToBezier,
  evaluateProp,
  findLayer,
  getPropDescriptor,
  getPropType,
  isAnimated,
  listLayerProps,
  valueToNumbers,
  type AnimProp,
  type Composition,
  type Easing,
  type Layer,
  type PropValue,
  type ValueType,
} from '@nexus/core';
import * as A from '../state/actions';
import { doc } from '../state/doc';
import { editor, useEditor } from '../state/editor';
import { useUI } from '../state/ui';
import { openMenu } from '../components/Menu';
import { C } from './draw';
import { rulerStep, timeToX, xToTime, type Row, type TimeScale } from './model';
import { keyMenu } from './menus';

const PAD_T = 30;
const PAD_B = 14;
const DIM_COLORS = ['#ff5c6c', '#3ddc97', '#4f8bff', '#c3c9d6'];
const CURVE_COLORS = ['#00e5ff', '#ffb020', '#ff6bd6', '#3ddc97', '#7c4dff', '#ff6b4a'];
const VALUE_EDITABLE = new Set<ValueType>(['number', 'angle', 'percent', 'vec2', 'vec3']);

interface Curve {
  id: string;
  layer: Layer;
  path: string;
  prop: AnimProp;
  type: ValueType;
  label: string;
  dims: number;
  colors: string[];
  editable: boolean;
  /** Per-dimension min/max over the keyframed span (normalized view). */
  range: Range[];
}

interface KeyHit {
  x: number;
  y: number;
  curve: number;
  dim: number;
  kf: number;
  key: string;
}

interface HandleHit {
  x: number;
  y: number;
  curve: number;
  dim: number;
  seg: number;
  which: 'out' | 'in';
  key: string;
}

type Drag =
  | { kind: 'keys'; x0: number; y0: number; dim: number; curve: number; base: Array<{ key: string; curve: number; time: number; nums: number[]; stretch: number }>; axis: 'x' | 'y' | null; moved: boolean }
  | { kind: 'handle'; h: HandleHit; base: Easing }
  | { kind: 'marquee'; x0: number; y0: number; x1: number; y1: number; additive: boolean }
  | { kind: 'pan'; y0: number; view: [number, number] };

const layerT = (l: Layer, compT: number) => (compT - l.startTime) / (l.stretch || 1);
const compT = (l: Layer, layerTime: number) => l.startTime + layerTime * (l.stretch || 1);

function bezierOf(e: Easing | undefined): { x1: number; y1: number; x2: number; y2: number } | null {
  const b = easingToBezier(e);
  return b && { x1: b[0], y1: b[1], x2: b[2], y2: b[3] };
}

type Range = [number, number];

/** Curves whose value spans differ this much are unreadable on one shared axis. */
const NORMALIZE_RATIO = 20;

function numbersToValue(type: ValueType, nums: number[], like: PropValue): PropValue {
  if (type === 'number' || type === 'angle' || type === 'percent') return nums[0];
  if (type === 'vec2' || type === 'vec3') return nums.slice(0, (like as number[]).length) as PropValue;
  return like;
}

export function GraphEditor({ comp, rows, scale, width, height, time }: { comp: Composition; rows: Row[]; scale: TimeScale; width: number; height: number; time: number }) {
  const selection = useEditor((s) => s.selection);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [view, setView] = useState<[number, number] | null>(null);
  /** null = decide from the curves; the toolbar button overrides it. */
  const [normalizeMode, setNormalizeMode] = useState<boolean | null>(null);
  const [marquee, setMarquee] = useState<[number, number, number, number] | null>(null);
  const drag = useRef<Drag | null>(null);
  /**
   * Scale held still during a drag. Without it the auto-fit range follows the value being
   * dragged and feeds back into the drag, so the key runs away from the pointer.
   */
  const frozen = useRef<{ view: Range; ranges: Map<string, Range[]> } | null>(null);
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  useUI((s) => s.canvasTick);
  const hits = useRef<{ keys: KeyHit[]; handles: HandleHit[] }>({ keys: [], handles: [] });

  /* ---------------------------------------------------------- which curves */
  const curves = useMemo<Curve[]>(() => {
    const out: Curve[] = [];
    const add = (layer: Layer, path: string, prop: AnimProp) => {
      const type = getPropType(layer, path);
      const dims = dimensionsOf(type);
      if (!isAnimated(prop) || dims === 0 || type === 'boolean') return;
      if (out.some((c) => c.id === `${layer.id}|${path}`)) return;
      const d = getPropDescriptor(layer, path);
      const n = out.length;
      const kfs = prop.keyframes!;
      const range: Array<[number, number]> = [];
      const t0 = kfs[0].time;
      const t1 = kfs[kfs.length - 1].time;
      for (let s = 0; s <= 64; s++) {
        const v = valueToNumbers(type, evaluateProp(prop, t0 + ((t1 - t0) * s) / 64, type));
        v.forEach((x, k) => {
          const r = (range[k] ??= [x, x]);
          r[0] = Math.min(r[0], x);
          r[1] = Math.max(r[1], x);
        });
      }
      out.push({
        id: `${layer.id}|${path}`,
        layer,
        path,
        prop,
        type,
        label: `${layer.name} › ${d?.label ?? path}`,
        dims: type === 'color' ? 4 : dims,
        colors: dims === 1 ? [CURVE_COLORS[n % CURVE_COLORS.length]] : type === 'color' ? ['#ff5c6c', '#3ddc97', '#4f8bff', '#c3c9d6'] : DIM_COLORS,
        editable: VALUE_EDITABLE.has(type),
        range,
      });
    };
    for (const pk of selection.props) {
      const i = pk.indexOf('|');
      const layer = findLayer(comp, pk.slice(0, i));
      const path = pk.slice(i + 1);
      const prop = layer && listLayerProps(layer).find((e) => e.path === path)?.prop;
      if (layer && prop) add(layer, path, prop);
    }
    if (!out.length) {
      for (const id of selection.layers) {
        const layer = findLayer(comp, id);
        if (layer) for (const e of listLayerProps(layer)) add(layer, e.path, e.prop);
      }
    }
    if (!out.length) for (const r of rows) if (r.kind === 'prop') add(r.layer, r.path, r.prop);
    return out.slice(0, 12);
  }, [comp, selection.props, selection.layers, rows]);

  const autoNormalize = useMemo(() => {
    if (curves.length < 2) return false;
    const spans = curves.map((c) => Math.max(...c.range.map(([a, b]) => b - a))).filter((v) => v > 1e-9);
    return spans.length > 1 && Math.max(...spans) / Math.min(...spans) > NORMALIZE_RATIO;
  }, [curves]);
  const normalizedNow = normalizeMode ?? autoNormalize;
  const lastNormalized = useRef(normalizedNow);
  if (!frozen.current) lastNormalized.current = normalizedNow;
  const normalized = lastNormalized.current;

  const selKeys = useMemo(() => new Set(selection.keys), [selection.keys]);
  const plotH = Math.max(10, height - PAD_T - PAD_B);

  /* ---------------------------------------------------------- value range */
  const sampleStep = 2;
  const samples = useMemo(() => {
    return curves.map((c) => {
      const perDim: number[][] = Array.from({ length: c.dims }, () => []);
      for (let x = 0; x <= width + sampleStep; x += sampleStep) {
        const v = valueToNumbers(c.type, evaluateProp(c.prop, layerT(c.layer, xToTime(scale, x)), c.type));
        for (let d = 0; d < c.dims; d++) perDim[d].push(v[d] ?? 0);
      }
      return perDim;
    });
  }, [curves, width, scale.pxPerSec, scale.scrollX]); // eslint-disable-line react-hooks/exhaustive-deps

  const rangeOf = (c: Curve, d: number): Range => {
    const [a, b] = frozen.current?.ranges.get(c.id)?.[d] ?? c.range[d] ?? [0, 1];
    if (b - a > 1e-9) return [a, b];
    const m = Math.max(1, Math.abs(a)) / 2; // a flat curve sits mid-height with room to drag
    return [a - m, a + m];
  };
  const norm = (c: Curve, d: number, v: number) => {
    if (!normalized) return v;
    const [a, b] = rangeOf(c, d);
    return (v - a) / (b - a);
  };
  const denorm = (c: Curve, d: number, n: number) => {
    if (!normalized) return n;
    const [a, b] = rangeOf(c, d);
    return a + n * (b - a);
  };

  const autoRange = useMemo<Range>(() => {
    if (normalized) return [-0.1, 1.1];
    let lo = Infinity;
    let hi = -Infinity;
    samples.forEach((perDim) =>
      perDim.forEach((arr) =>
        arr.forEach((v) => {
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }),
      ),
    );
    if (!Number.isFinite(lo)) return [0, 1];
    if (hi - lo < 1e-6) return [lo - 1, hi + 1];
    const pad = (hi - lo) * 0.12;
    return [lo - pad, hi + pad];
  }, [samples, normalized]);
  const [v0, v1] = frozen.current?.view ?? view ?? autoRange;
  const valToY = (v: number) => PAD_T + plotH - ((v - v0) / (v1 - v0)) * plotH;
  const yToVal = (y: number) => v0 + ((PAD_T + plotH - y) / plotH) * (v1 - v0);

  useEffect(() => setView(null), [curves.length, normalized]);

  const freeze = () => {
    frozen.current = { view: [v0, v1], ranges: new Map(curves.map((c) => [c.id, c.range])) };
  };

  /* ---------------------------------------------------------- draw */
  useEffect(() => {
    const cv = canvas.current;
    if (!cv) return;
    const dpr = window.devicePixelRatio || 1;
    cv.width = Math.round(width * dpr);
    cv.height = Math.round(height * dpr);
    const ctx = cv.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = C.bg;
    ctx.fillRect(0, 0, width, height);

    // outside comp / work area shading
    const xEnd = timeToX(scale, comp.duration);
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    if (xEnd < width) ctx.fillRect(xEnd, 0, width - xEnd, height);
    const x0 = timeToX(scale, 0);
    if (x0 > 0) ctx.fillRect(0, 0, x0, height);
    const wa0 = timeToX(scale, comp.workArea[0]);
    const wa1 = timeToX(scale, comp.workArea[1]);
    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    ctx.fillRect(Math.max(x0, 0), 0, Math.max(0, wa0 - Math.max(x0, 0)), height);
    ctx.fillRect(wa1, 0, Math.max(0, Math.min(xEnd, width) - wa1), height);

    // grid: time
    const step = rulerStep(scale.pxPerSec, comp.fps);
    ctx.strokeStyle = C.line;
    ctx.lineWidth = 1;
    ctx.beginPath();
    const tStart = Math.max(0, Math.floor(xToTime(scale, 0) / step.major) * step.major);
    for (let t = tStart; t <= xToTime(scale, width); t += step.major) {
      const x = Math.round(timeToX(scale, t)) + 0.5;
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
    }
    ctx.stroke();

    // grid: value
    const span = v1 - v0;
    const raw = span / Math.max(2, plotH / 40);
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const vstep = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
    ctx.font = '10px "JetBrains Mono", monospace';
    ctx.textBaseline = 'middle';
    for (let v = Math.ceil(v0 / vstep) * vstep; v <= v1; v += vstep) {
      const y = Math.round(valToY(v)) + 0.5;
      ctx.strokeStyle = Math.abs(v) < vstep / 2 ? 'rgba(141,150,168,0.35)' : C.line;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
      ctx.fillStyle = C.faint;
      const label = normalized ? `${Math.round(v * 100)}%` : Math.abs(vstep) < 1 ? v.toFixed(Math.min(4, Math.ceil(-Math.log10(vstep)))) : String(Math.round(v * 100) / 100);
      ctx.fillText(label, 4, y - 6);
    }

    // curves
    const keys: KeyHit[] = [];
    const handles: HandleHit[] = [];
    curves.forEach((c, ci) => {
      const perDim = samples[ci];
      if (!perDim) return;
      for (let d = 0; d < c.dims; d++) {
        ctx.strokeStyle = c.colors[d % c.colors.length];
        ctx.globalAlpha = c.type === 'color' && d === 3 ? 0.5 : 1;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        perDim[d].forEach((v, i) => {
          const x = i * sampleStep;
          const y = valToY(norm(c, d, v));
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
      const kfs = c.prop.keyframes ?? [];
      const nums = kfs.map((k) => valueToNumbers(c.type, k.value));
      // handles for segments touching a selected key
      kfs.forEach((k, i) => {
        if (i >= kfs.length - 1) return;
        const k2 = kfs[i + 1];
        const idA = A.keyId(c.layer.id, c.path, k.id);
        const idB = A.keyId(c.layer.id, c.path, k2.id);
        if (!selKeys.has(idA) && !selKeys.has(idB)) return;
        const bz = bezierOf(k.easing);
        if (!bz) return;
        const ta = compT(c.layer, k.time);
        const tb = compT(c.layer, k2.time);
        for (let d = 0; d < c.dims; d++) {
          const va = norm(c, d, nums[i][d] ?? 0);
          const vb = norm(c, d, nums[i + 1][d] ?? 0);
          const dv = vb - va;
          const pa: [number, number] = [timeToX(scale, ta), valToY(va)];
          const pb: [number, number] = [timeToX(scale, tb), valToY(vb)];
          const h1: [number, number] = [timeToX(scale, ta + bz.x1 * (tb - ta)), valToY(va + bz.y1 * dv)];
          const h2: [number, number] = [timeToX(scale, ta + bz.x2 * (tb - ta)), valToY(va + bz.y2 * dv)];
          ctx.strokeStyle = 'rgba(255,255,255,0.45)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(pa[0], pa[1]);
          ctx.lineTo(h1[0], h1[1]);
          ctx.moveTo(pb[0], pb[1]);
          ctx.lineTo(h2[0], h2[1]);
          ctx.stroke();
          for (const [h, which] of [
            [h1, 'out'],
            [h2, 'in'],
          ] as const) {
            ctx.fillStyle = '#fff';
            ctx.beginPath();
            ctx.arc(h[0], h[1], 3.5, 0, Math.PI * 2);
            ctx.fill();
            handles.push({ x: h[0], y: h[1], curve: ci, dim: d, seg: i, which, key: idA });
          }
        }
      });
      // keyframe points
      kfs.forEach((k, i) => {
        const id = A.keyId(c.layer.id, c.path, k.id);
        const x = timeToX(scale, compT(c.layer, k.time));
        if (x < -10 || x > width + 10) return;
        for (let d = 0; d < c.dims; d++) {
          const y = valToY(norm(c, d, nums[i][d] ?? 0));
          const sel = selKeys.has(id);
          ctx.fillStyle = sel ? C.keySel : '#0d0f14';
          ctx.strokeStyle = sel ? '#fff' : c.colors[d % c.colors.length];
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.rect(x - 3.5, y - 3.5, 7, 7);
          ctx.fill();
          ctx.stroke();
          keys.push({ x, y, curve: ci, dim: d, kf: i, key: id });
        }
      });
    });
    hits.current = { keys, handles };

    // marquee
    if (marquee) {
      const [a, b, cc, dd] = marquee;
      ctx.fillStyle = 'rgba(0,229,255,0.08)';
      ctx.strokeStyle = 'rgba(0,229,255,0.7)';
      ctx.fillRect(Math.min(a, cc), Math.min(b, dd), Math.abs(cc - a), Math.abs(dd - b));
      ctx.strokeRect(Math.min(a, cc) + 0.5, Math.min(b, dd) + 0.5, Math.abs(cc - a), Math.abs(dd - b));
    }

    // playhead
    const px = Math.round(timeToX(scale, time)) + 0.5;
    ctx.strokeStyle = C.playhead;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(px, 0);
    ctx.lineTo(px, height);
    ctx.stroke();

    if (!curves.length) {
      ctx.fillStyle = C.dim;
      ctx.font = '12px "Inter Variable", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Select an animated property (or a layer with keyframes) to edit its curves.', width / 2, height / 2);
      ctx.textAlign = 'left';
    }
  });

  /* ---------------------------------------------------------- interaction */
  const local = (e: { clientX: number; clientY: number }) => {
    const r = canvas.current!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top] as const;
  };
  const nearest = <T extends { x: number; y: number }>(list: T[], x: number, y: number, r = 7): T | null => {
    let best: T | null = null;
    let bd = r * r;
    for (const h of list) {
      const d = (h.x - x) ** 2 + (h.y - y) ** 2;
      if (d <= bd) {
        bd = d;
        best = h;
      }
    }
    return best;
  };

  const onDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const [x, y] = local(e);
    if (e.button === 1) {
      e.currentTarget.setPointerCapture(e.pointerId);
      drag.current = { kind: 'pan', y0: y, view: [v0, v1] };
      return;
    }
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const h = nearest(hits.current.handles, x, y, 6);
    if (h) {
      const c = curves[h.curve];
      const kf = c.prop.keyframes![h.seg];
      doc.begin('Edit easing');
      freeze();
      drag.current = { kind: 'handle', h, base: kf.easing ?? { type: 'linear' } };
      return;
    }
    const k = nearest(hits.current.keys, x, y, 7);
    if (k) {
      let keys = selection.keys;
      if (e.shiftKey || e.metaKey || e.ctrlKey) {
        keys = keys.includes(k.key) ? keys.filter((q) => q !== k.key) : [...keys, k.key];
        editor.select({ keys });
        return;
      }
      if (!keys.includes(k.key)) {
        keys = [k.key];
        editor.select({ keys });
      }
      const base = keys
        .map((key) => {
          const { layerId, path, kfId } = A.parseKeyId(key);
          const ci = curves.findIndex((c) => c.layer.id === layerId && c.path === path);
          if (ci < 0) return null;
          const c = curves[ci];
          const kf = c.prop.keyframes?.find((q) => q.id === kfId);
          if (!kf) return null;
          return { key, curve: ci, time: kf.time, nums: valueToNumbers(c.type, kf.value), stretch: c.layer.stretch || 1 };
        })
        .filter((b): b is NonNullable<typeof b> => !!b);
      doc.begin(base.length > 1 ? 'Edit keyframes' : 'Edit keyframe');
      freeze();
      drag.current = { kind: 'keys', x0: x, y0: y, dim: k.dim, curve: k.curve, base, axis: null, moved: false };
      return;
    }
    if (e.detail === 2) {
      addKeyOnCurve(x, y);
      return;
    }
    if (!e.shiftKey) editor.select({ keys: [] });
    drag.current = { kind: 'marquee', x0: x, y0: y, x1: x, y1: y, additive: e.shiftKey };
  };

  const addKeyOnCurve = (x: number, y: number) => {
    const t = Math.max(0, Math.round(xToTime(scale, x) * comp.fps) / comp.fps);
    let best: { c: Curve; dist: number } | null = null;
    curves.forEach((c, ci) => {
      const i = Math.round(x / sampleStep);
      for (let d = 0; d < c.dims; d++) {
        const v = samples[ci]?.[d]?.[i];
        if (v == null) continue;
        const dist = Math.abs(valToY(norm(c, d, v)) - y);
        if (dist < 8 && (!best || dist < best.dist)) best = { c, dist };
      }
    });
    const hit = best as { c: Curve; dist: number } | null;
    if (!hit) return;
    const value = evaluateProp(hit.c.prop, layerT(hit.c.layer, t), hit.c.type);
    A.setProp([hit.c.layer.id], hit.c.path, value, { compTime: t, forceKey: true, label: 'Add keyframe' });
  };

  const onMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const d = drag.current;
    const [x, y] = local(e);
    if (!d) {
      const over = nearest(hits.current.handles, x, y, 6) || nearest(hits.current.keys, x, y, 7);
      e.currentTarget.style.cursor = over ? 'pointer' : 'default';
      return;
    }
    if (d.kind === 'pan') {
      const dv = ((y - d.y0) / plotH) * (d.view[1] - d.view[0]);
      setView([d.view[0] + dv, d.view[1] + dv]);
      return;
    }
    if (d.kind === 'marquee') {
      d.x1 = x;
      d.y1 = y;
      setMarquee([d.x0, d.y0, x, y]);
      return;
    }
    if (d.kind === 'handle') {
      const c = curves[d.h.curve];
      const kfs = c.prop.keyframes!;
      const a = kfs[d.h.seg];
      const b = kfs[d.h.seg + 1];
      if (!a || !b) return;
      const ta = compT(c.layer, a.time);
      const tb = compT(c.layer, b.time);
      const na = valueToNumbers(c.type, a.value)[d.h.dim] ?? 0;
      const nb = valueToNumbers(c.type, b.value)[d.h.dim] ?? 0;
      const va = norm(c, d.h.dim, na);
      const vb = norm(c, d.h.dim, nb);
      const bz = bezierOf(d.base) ?? { x1: 1 / 3, y1: 1 / 3, x2: 2 / 3, y2: 2 / 3 };
      const u = Math.max(0, Math.min(1, (xToTime(scale, x) - ta) / Math.max(1e-6, tb - ta)));
      const dv = vb - va;
      const w = Math.abs(dv) > 1e-9 ? (yToVal(y) - va) / dv : d.h.which === 'out' ? bz.y1 : bz.y2;
      const r = (n: number) => Math.round(n * 1000) / 1000;
      const next: Easing =
        d.h.which === 'out'
          ? { type: 'bezier', x1: r(u), y1: r(e.shiftKey ? 0 : w), x2: bz.x2, y2: bz.y2 }
          : { type: 'bezier', x1: bz.x1, y1: bz.y1, x2: r(u), y2: r(e.shiftKey ? 1 : w) };
      A.previewKeyEasing(d.h.key, next);
      return;
    }
    // keys
    const dxPx = x - d.x0;
    const dyPx = y - d.y0;
    if (!d.moved && Math.hypot(dxPx, dyPx) < 3) return;
    d.moved = true;
    if (e.shiftKey && !d.axis) d.axis = Math.abs(dxPx) > Math.abs(dyPx) ? 'x' : 'y';
    if (!e.shiftKey) d.axis = null;
    const dt = d.axis === 'y' ? 0 : Math.round((dxPx / scale.pxPerSec) * comp.fps) / comp.fps;
    const dvView = d.axis === 'x' ? 0 : -(dyPx / plotH) * (v1 - v0);
    const edits = d.base.map((b) => {
      const c = curves[b.curve];
      const edit: { key: string; time?: number; value?: PropValue } = { key: b.key };
      if (dt) edit.time = b.time + dt / b.stretch;
      if (dvView && c.editable && d.dim < b.nums.length) {
        const nums = b.nums.slice();
        const cur = norm(c, d.dim, nums[d.dim]);
        nums[d.dim] = denorm(c, d.dim, cur + dvView);
        const kf = c.prop.keyframes!.find((q) => b.key.endsWith(q.id))!;
        edit.value = numbersToValue(c.type, nums, kf.value);
      }
      return edit;
    });
    A.previewKeyEdits(edits);
  };

  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    if (frozen.current) {
      frozen.current = null;
      rerender();
    }
    if (!d) return;
    if (d.kind === 'keys') {
      if (d.moved) doc.commit();
      else doc.cancel();
    } else if (d.kind === 'handle') doc.commit();
    else if (d.kind === 'marquee') {
      setMarquee(null);
      const [xa, xb] = [Math.min(d.x0, d.x1), Math.max(d.x0, d.x1)];
      const [ya, yb] = [Math.min(d.y0, d.y1), Math.max(d.y0, d.y1)];
      if (xb - xa < 3 && yb - ya < 3) return;
      const inside = hits.current.keys.filter((k) => k.x >= xa && k.x <= xb && k.y >= ya && k.y <= yb).map((k) => k.key);
      editor.select({ keys: [...new Set(d.additive ? [...selection.keys, ...inside] : inside)] });
    }
  };

  const onContext = (e: React.MouseEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const [x, y] = local(e);
    const k = nearest(hits.current.keys, x, y, 7);
    const keys = k ? (selection.keys.includes(k.key) ? selection.keys : [k.key]) : selection.keys;
    if (k && !selection.keys.includes(k.key)) editor.select({ keys });
    if (keys.length) openMenu(e.clientX, e.clientY, keyMenu(keys));
  };

  const onWheel = (e: React.WheelEvent) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey) return; // time zoom / horizontal scroll handled by the timeline
    e.stopPropagation();
    const [, y] = local(e);
    if (e.altKey) {
      const at = yToVal(y);
      const k = Math.exp(e.deltaY * 0.0015);
      setView([at + (v0 - at) * k, at + (v1 - at) * k]);
    } else {
      const dv = (e.deltaY / plotH) * (v1 - v0) * 0.5;
      setView([v0 - dv, v1 - dv]);
    }
  };

  // easing summary of the selection
  const selEasing = useMemo(() => {
    const labels = new Set<string>();
    for (const k of selection.keys) {
      const { layerId, path, kfId } = A.parseKeyId(k);
      const c = curves.find((q) => q.layer.id === layerId && q.path === path);
      const kf = c?.prop.keyframes?.find((q) => q.id === kfId);
      if (kf) labels.add(easingLabel(kf.easing));
    }
    return labels.size === 1 ? [...labels][0] : labels.size > 1 ? 'Mixed' : '';
  }, [selection.keys, curves]);

  const keys = selection.keys;
  return (
    <div style={{ position: 'relative', width, height }} onWheel={onWheel}>
      <canvas
        ref={canvas}
        className="tl-canvas"
        style={{ width, height }}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onContextMenu={onContext}
        data-testid="graph-editor"
      />
      <div className="row" style={{ position: 'absolute', top: 4, left: 4, right: 4, gap: 4, pointerEvents: 'none', flexWrap: 'nowrap', overflow: 'hidden' }}>
        <div className="row" style={{ gap: 6, pointerEvents: 'auto', overflow: 'hidden', flex: 1, minWidth: 0 }}>
          {curves.map((c) => (
            <span key={c.id} className="chip" title={c.label} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, whiteSpace: 'nowrap', maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {c.colors.slice(0, c.dims).map((col, i) => (
                <span key={i} style={{ width: 7, height: 7, borderRadius: 2, background: col, display: 'inline-block' }} />
              ))}
              {c.label}
            </span>
          ))}
        </div>
        <div className="row" style={{ gap: 2, pointerEvents: 'auto', flexShrink: 0 }}>
          {selEasing ? <span className="faint" style={{ fontSize: 11, marginRight: 6 }}>{selEasing}</span> : null}
          <button className="btn small ghost" disabled={!keys.length} onClick={() => A.setKeysEasing(keys, { type: 'linear' })} title="Linear">
            Linear
          </button>
          <button className="btn small ghost" disabled={!keys.length} onClick={() => A.easyEaseKeys(keys)} title="Easy ease (F9)">
            Ease
          </button>
          <button className="btn small ghost" disabled={!keys.length} onClick={() => A.easyEaseKeys(keys, 'in')} title="Easy ease in">
            In
          </button>
          <button className="btn small ghost" disabled={!keys.length} onClick={() => A.easyEaseKeys(keys, 'out')} title="Easy ease out">
            Out
          </button>
          <button className="btn small ghost" disabled={!keys.length} onClick={() => A.setKeysEasing(keys, { type: 'hold' })} title="Hold">
            Hold
          </button>
          <span style={{ width: 8 }} />
          <button className={`btn small ghost${normalized ? ' on' : ''}`} onClick={() => setNormalizeMode(!normalized)} title="Scale every curve to 0–100% of its own range, to compare properties with different units">
            Normalize
          </button>
          <button className="btn small ghost" onClick={() => setView(null)} title="Fit curves vertically">
            Fit
          </button>
        </div>
      </div>
    </div>
  );
}

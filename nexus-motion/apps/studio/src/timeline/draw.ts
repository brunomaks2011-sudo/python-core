/** Canvas rendering of the timeline ruler and tracks. */
import { hasExpression, heardAtSpeed, isContinuous, layerKeyframeTimes, secondAt, soundPlace, type Composition, type Layer, type ValueType } from '@nexus/core';
import type { WaveformPeaks } from '@nexus/engine';
import { ROW_H, rowKeyTimes, rulerStep, timeToX, type Row, type TimeScale } from './model';

export const C = {
  bg: '#0d0f14',
  rowAlt: '#0f1117',
  propBg: '#0a0c10',
  line: 'rgba(35,40,53,0.6)',
  text: '#d9dee8',
  dim: '#8d96a8',
  faint: '#5b6375',
  accent: '#00e5ff',
  key: '#ffc94a',
  keySel: '#00e5ff',
  expr: '#ff6bd6',
  playhead: '#ff4f6a',
  workArea: 'rgba(0,229,255,0.35)',
};

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

/** Texts, switches and choices change at their keyframe, whatever its easing. */
const keyShape = (type: ValueType, easing: string | undefined) => (isContinuous(type) ? easing : 'hold');

export function drawKey(ctx: CanvasRenderingContext2D, x: number, y: number, easing: string | undefined, selected: boolean, size = 5) {
  ctx.fillStyle = selected ? C.keySel : C.key;
  ctx.strokeStyle = selected ? '#ffffff' : 'rgba(0,0,0,0.6)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  if (easing === 'hold' || easing === 'steps') {
    ctx.rect(x - size + 1, y - size + 1, size * 2 - 2, size * 2 - 2);
  } else if (easing === 'bezier') {
    // hourglass = eased
    ctx.moveTo(x - size, y - size);
    ctx.lineTo(x + size, y - size);
    ctx.lineTo(x, y);
    ctx.lineTo(x + size, y + size);
    ctx.lineTo(x - size, y + size);
    ctx.lineTo(x, y);
    ctx.closePath();
  } else if (easing && easing !== 'linear') {
    ctx.arc(x, y, size - 0.5, 0, Math.PI * 2);
  } else {
    ctx.moveTo(x, y - size - 1);
    ctx.lineTo(x + size + 1, y);
    ctx.lineTo(x, y + size + 1);
    ctx.lineTo(x - size - 1, y);
    ctx.closePath();
  }
  ctx.fill();
  ctx.stroke();
}

export interface TrackDrawInput {
  width: number;
  height: number;
  rows: Row[];
  scrollY: number;
  scale: TimeScale;
  comp: Composition;
  time: number;
  selectedLayers: Set<string>;
  selectedKeys: Set<string>;
  peaks: (layer: Layer) => WaveformPeaks | null;
  /** Times of the beats to mark on a layer. */
  beats: (layer: Layer) => readonly number[];
  marquee?: { x0: number; y0: number; x1: number; y1: number } | null;
  snapX?: number | null;
}

export function drawTracks(ctx: CanvasRenderingContext2D, d: TrackDrawInput): void {
  const { width, height, rows, scrollY, scale, comp } = d;
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, width, height);
  const xs = timeToX(scale, 0);
  const xe = timeToX(scale, comp.duration);
  // outside composition duration
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  if (xe < width) ctx.fillRect(Math.max(0, xe), 0, width - xe, height);
  if (xs > 0) ctx.fillRect(0, 0, xs, height);
  // work area
  const wa0 = timeToX(scale, comp.workArea[0]);
  const wa1 = timeToX(scale, comp.workArea[1]);
  ctx.fillStyle = 'rgba(0,0,0,0.22)';
  if (wa0 > xs) ctx.fillRect(xs, 0, wa0 - xs, height);
  if (wa1 < xe) ctx.fillRect(wa1, 0, xe - wa1, height);

  // grid lines
  const step = rulerStep(scale.pxPerSec, comp.fps);
  ctx.strokeStyle = 'rgba(255,255,255,0.03)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  const tStart = Math.max(0, Math.floor((scale.scrollX - scale.pad) / scale.pxPerSec / step.major) * step.major);
  for (let t = tStart; t <= comp.duration + 1e-9; t += step.major) {
    const x = Math.round(timeToX(scale, t)) + 0.5;
    if (x > width) break;
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
  }
  ctx.stroke();

  const first = Math.max(0, Math.floor(scrollY / ROW_H));
  const last = Math.min(rows.length, Math.ceil((scrollY + height) / ROW_H) + 1);
  ctx.font = '11px Inter Variable, Inter, sans-serif';
  ctx.textBaseline = 'middle';
  for (let i = first; i < last; i++) {
    const row = rows[i];
    const y = i * ROW_H - scrollY;
    const cy = y + ROW_H / 2;
    const L = row.layer;
    const x0 = timeToX(scale, L.inPoint);
    const x1 = timeToX(scale, L.outPoint);
    if (row.kind === 'layer') {
      if (d.selectedLayers.has(L.id)) {
        ctx.fillStyle = 'rgba(0,229,255,0.06)';
        ctx.fillRect(0, y, width, ROW_H);
      }
      const color = L.label ?? '#8d96a8';
      ctx.globalAlpha = (L.type === 'audio' ? !L.muted : L.visible) ? 1 : 0.45;
      roundRect(ctx, x0, y + 3, Math.max(2, x1 - x0), ROW_H - 6, 4);
      ctx.fillStyle = hexA(color, d.selectedLayers.has(L.id) ? 0.5 : 0.3);
      ctx.fill();
      ctx.strokeStyle = hexA(color, d.selectedLayers.has(L.id) ? 1 : 0.7);
      ctx.lineWidth = 1;
      ctx.stroke();
      // waveform
      const pk = L.type === 'audio' || L.type === 'video' ? d.peaks(L) : null;
      if (pk && !L.muted && x1 - x0 > 8) drawWave(ctx, pk, L, scale, x0, x1, y + 4, ROW_H - 8, width);
      ctx.fillStyle = 'rgba(255,255,255,0.6)';
      for (const t of d.beats(L)) {
        const x = Math.round(timeToX(scale, t));
        if (x < Math.max(0, x0 + 1) || x > Math.min(width, x1 - 2)) continue;
        ctx.fillRect(x, y + 4, 1, 4);
        ctx.fillRect(x, y + ROW_H - 8, 1, 4);
      }
      // name
      if (x1 - x0 > 40) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(Math.max(0, x0 + 6), y, Math.max(0, Math.min(width, x1 - 6) - Math.max(0, x0 + 6)), ROW_H);
        ctx.clip();
        ctx.fillStyle = 'rgba(255,255,255,0.78)';
        ctx.fillText((L.script ? '⟨⟩ ' : '') + L.name + (L.stretch !== 1 ? `  ${Math.round(L.stretch * 100)}%` : ''), Math.max(4, x0 + 7), cy + 0.5);
        ctx.restore();
      }
      // trim handles
      if (d.selectedLayers.has(L.id)) {
        ctx.fillStyle = hexA(color, 0.95);
        ctx.fillRect(x0, y + 3, 3, ROW_H - 6);
        ctx.fillRect(x1 - 3, y + 3, 3, ROW_H - 6);
      }
      // keyframe summary (collapsed)
      const times = layerKeyframeTimes(L);
      if (times.length) {
        ctx.fillStyle = 'rgba(255,201,74,0.85)';
        for (const t of times) {
          const x = timeToX(scale, t);
          if (x < -4 || x > width + 4) continue;
          ctx.fillRect(Math.round(x) - 1, y + ROW_H - 6, 2, 3);
        }
      }
      ctx.globalAlpha = 1;
    } else if (row.kind === 'group') {
      ctx.fillStyle = C.rowAlt;
      ctx.fillRect(0, y, width, ROW_H);
      if (!row.open) {
        const seen = new Set<number>();
        for (const e of row.entries) {
          for (const k of rowKeyTimes(L, e.prop)) {
            const x = Math.round(timeToX(scale, k.t));
            if (seen.has(x) || x < -6 || x > width + 6) continue;
            seen.add(x);
            ctx.globalAlpha = 0.7;
            drawKey(ctx, x, cy, keyShape(e.descriptor.type, k.easing), false, 3.5);
            ctx.globalAlpha = 1;
          }
        }
      }
    } else {
      ctx.fillStyle = C.propBg;
      ctx.fillRect(0, y, width, ROW_H);
      if (hasExpression(row.prop)) {
        ctx.fillStyle = 'rgba(255,107,214,0.14)';
        ctx.fillRect(x0, y + 8, x1 - x0, ROW_H - 16);
      }
      const keys = rowKeyTimes(L, row.prop);
      if (keys.length > 1) {
        ctx.strokeStyle = 'rgba(255,201,74,0.25)';
        ctx.beginPath();
        ctx.moveTo(timeToX(scale, keys[0].t), cy + 0.5);
        ctx.lineTo(timeToX(scale, keys[keys.length - 1].t), cy + 0.5);
        ctx.stroke();
      }
      for (const k of keys) {
        const x = timeToX(scale, k.t);
        if (x < -8 || x > width + 8) continue;
        drawKey(ctx, Math.round(x) + 0.5, cy, keyShape(row.d.type, k.easing), d.selectedKeys.has(`${L.id}|${row.path}|${k.id}`));
      }
    }
    ctx.fillStyle = C.line;
    ctx.fillRect(0, y + ROW_H - 1, width, 1);
  }

  // markers
  for (const m of comp.markers) {
    const x = Math.round(timeToX(scale, m.time)) + 0.5;
    if (x < 0 || x > width) continue;
    ctx.strokeStyle = hexA(m.color ?? '#ffb020', 0.4);
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  if (d.snapX != null) {
    ctx.strokeStyle = 'rgba(255,255,255,0.6)';
    ctx.beginPath();
    ctx.moveTo(Math.round(d.snapX) + 0.5, 0);
    ctx.lineTo(Math.round(d.snapX) + 0.5, height);
    ctx.stroke();
  }
  if (d.marquee) {
    const { x0, y0, x1, y1 } = d.marquee;
    ctx.fillStyle = 'rgba(0,229,255,0.08)';
    ctx.strokeStyle = C.accent;
    ctx.setLineDash([4, 3]);
    ctx.fillRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
    ctx.strokeRect(Math.min(x0, x1) + 0.5, Math.min(y0, y1) + 0.5, Math.abs(x1 - x0), Math.abs(y1 - y0));
    ctx.setLineDash([]);
  }
  // playhead
  const px = Math.round(timeToX(scale, d.time)) + 0.5;
  ctx.strokeStyle = C.playhead;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(px, 0);
  ctx.lineTo(px, height);
  ctx.stroke();
}

function drawWave(ctx: CanvasRenderingContext2D, pk: WaveformPeaks, L: Layer, scale: TimeScale, x0: number, x1: number, y: number, h: number, width: number) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(x0, y, x1 - x0, h);
  ctx.clip();
  ctx.fillStyle = 'rgba(255,255,255,0.28)';
  const mid = y + h / 2;
  const from = Math.max(0, Math.floor(x0));
  const to = Math.min(width, Math.ceil(x1));
  const place = soundPlace(L);
  const all = pk.max.length;
  const second = (x: number) => secondAt(place, (x + scale.scrollX - scale.pad) / scale.pxPerSec);
  let here = second(from);
  for (let x = from; x < to; x++) {
    const start = here;
    here = second(x + 1);
    const loud = place.at ? heardAtSpeed((here - start) * scale.pxPerSec) : 1;
    if (!loud) continue;
    const [first, last] = [Math.floor(Math.min(start, here) * pk.rate), Math.ceil(Math.max(start, here) * pk.rate)];
    const step = Math.max(1, Math.floor((last - first) / 32));
    let top = -1;
    for (let i = first; i < Math.max(last, first + 1); i += step) {
      const k = place.loop ? ((i % all) + all) % all : i;
      if (k >= 0 && k < all) top = Math.max(top, -pk.min[k], pk.max[k]);
    }
    if (top < 0) continue;
    const bh = Math.max(1, top * loud * h * 0.95);
    ctx.fillRect(x, mid - bh / 2, 1, bh);
  }
  ctx.restore();
}

export function drawRuler(ctx: CanvasRenderingContext2D, width: number, height: number, scale: TimeScale, comp: Composition, time: number): void {
  ctx.fillStyle = '#0f1117';
  ctx.fillRect(0, 0, width, height);
  const step = rulerStep(scale.pxPerSec, comp.fps);
  ctx.font = '10px JetBrains Mono, monospace';
  ctx.textBaseline = 'top';
  ctx.strokeStyle = 'rgba(255,255,255,0.18)';
  ctx.fillStyle = C.dim;
  ctx.lineWidth = 1;
  // minor ticks
  ctx.beginPath();
  const t0 = Math.max(0, Math.floor((scale.scrollX - scale.pad) / scale.pxPerSec / step.minor) * step.minor);
  for (let t = t0; t <= comp.duration + 1e-9; t += step.minor) {
    const x = Math.round(timeToX(scale, t)) + 0.5;
    if (x > width) break;
    ctx.moveTo(x, height - 4);
    ctx.lineTo(x, height);
  }
  ctx.stroke();
  ctx.beginPath();
  ctx.strokeStyle = 'rgba(255,255,255,0.25)';
  const tm0 = Math.max(0, Math.floor((scale.scrollX - scale.pad) / scale.pxPerSec / step.major) * step.major);
  for (let t = tm0; t <= comp.duration + 1e-9; t += step.major) {
    const x = Math.round(timeToX(scale, t)) + 0.5;
    if (x > width) break;
    ctx.moveTo(x, 10);
    ctx.lineTo(x, height);
    const label = step.frames ? `${Math.round(t * comp.fps)}f` : formatRulerTime(t);
    ctx.fillText(label, x + 3, 9);
  }
  ctx.stroke();
  // work area bar
  const wa0 = timeToX(scale, comp.workArea[0]);
  const wa1 = timeToX(scale, comp.workArea[1]);
  ctx.fillStyle = C.workArea;
  ctx.fillRect(wa0, 1, wa1 - wa0, 6);
  ctx.fillStyle = C.accent;
  ctx.fillRect(wa0, 1, 3, 6);
  ctx.fillRect(wa1 - 3, 1, 3, 6);
  // markers
  for (const m of comp.markers) {
    const x = Math.round(timeToX(scale, m.time));
    if (x < -10 || x > width + 10) continue;
    ctx.fillStyle = m.color ?? '#ffb020';
    ctx.beginPath();
    ctx.moveTo(x - 4, height - 12);
    ctx.lineTo(x + 4, height - 12);
    ctx.lineTo(x + 4, height - 6);
    ctx.lineTo(x, height - 2);
    ctx.lineTo(x - 4, height - 6);
    ctx.closePath();
    ctx.fill();
    if (m.label) {
      ctx.fillStyle = '#ffd890';
      ctx.fillText(m.label, x + 7, height - 12);
    }
  }
  // playhead head
  const px = Math.round(timeToX(scale, time)) + 0.5;
  ctx.fillStyle = C.playhead;
  ctx.beginPath();
  ctx.moveTo(px - 6, 8);
  ctx.lineTo(px + 6, 8);
  ctx.lineTo(px + 6, height - 8);
  ctx.lineTo(px, height);
  ctx.lineTo(px - 6, height - 8);
  ctx.closePath();
  ctx.fill();
  ctx.fillRect(px - 0.5, 0, 1, height);
}

function formatRulerTime(t: number): string {
  if (t < 60) return `${Number(t.toFixed(2))}s`;
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${String(Math.floor(s)).padStart(2, '0')}`;
}

export function hexA(color: string, a: number): string {
  const m = /^#?([0-9a-f]{6})/i.exec(color);
  if (!m) return color;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

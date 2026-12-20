import { FillGradient, Graphics, Matrix } from 'pixi.js';
import {
  dashPolyline, degToRad, ellipsePath, flattenPath, isPathValue, parseColor, polygonPath, rectPath, starPath, trimPolyline,
  type PathValue, type PropValue, type Vec2,
} from '@nexus/core';
import type { ContentFrame, LayerContent, Rect } from './types';

const num = (v: PropValue | undefined, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const vec = (v: PropValue | undefined, d: Vec2): Vec2 => (Array.isArray(v) && typeof v[0] === 'number' ? [Number(v[0]), Number(v[1])] : d);

export function shapePath(p: Record<string, PropValue>): PathValue {
  const kind = String(p.shape ?? 'rectangle');
  const size = vec(p.size, [240, 240]);
  switch (kind) {
    case 'ellipse':
      return ellipsePath(size[0], size[1]);
    case 'polygon':
      return polygonPath(Math.max(3, Math.round(num(p.points, 5))), num(p.outerRadius, 120), num(p.roundness, 0));
    case 'star':
      return starPath(Math.max(2, Math.round(num(p.points, 5))), num(p.outerRadius, 120), num(p.innerRadius, 55), num(p.roundness, 0));
    case 'path':
      return isPathValue(p.path) ? p.path : rectPath(size[0], size[1]);
    default:
      return rectPath(size[0], size[1], Math.max(0, num(p.cornerRadius, 0)));
  }
}

function drawBezier(g: Graphics, path: PathValue) {
  const v = path.vertices;
  if (!v.length) return;
  g.moveTo(v[0].p[0], v[0].p[1]);
  const n = path.closed ? v.length : v.length - 1;
  for (let k = 0; k < n; k++) {
    const a = v[k];
    const b = v[(k + 1) % v.length];
    if (!a.o[0] && !a.o[1] && !b.i[0] && !b.i[1]) g.lineTo(b.p[0], b.p[1]);
    else g.bezierCurveTo(a.p[0] + a.o[0], a.p[1] + a.o[1], b.p[0] + b.i[0], b.p[1] + b.i[1], b.p[0], b.p[1]);
  }
  if (path.closed) g.closePath();
}

const colorNum = (c: string) => {
  const rgba = parseColor(c);
  return { color: (Math.round(rgba[0] * 255) << 16) | (Math.round(rgba[1] * 255) << 8) | Math.round(rgba[2] * 255), alpha: rgba[3] };
};

export class ShapeContent implements LayerContent {
  readonly view = new Graphics();
  private key = '';
  private gradient: FillGradient | null = null;
  private gradientKey = '';
  private localBounds: Rect = { x: 0, y: 0, width: 0, height: 0 };

  update(frame: ContentFrame): void {
    const p = frame.props;
    const key = JSON.stringify(p, (k, v) => (k === 'path' && v && typeof v === 'object' ? JSON.stringify(v) : v)) + `|${Math.round(frame.worldScale * frame.viewScale * 8)}`;
    if (key === this.key) return;
    this.key = key;
    this.rebuild(p, frame.worldScale * frame.viewScale);
  }

  private fillStyle(p: Record<string, PropValue>, alphaMul: number) {
    const fillType = String(p.fillType ?? 'solid');
    const fill = colorNum(String(p.fill ?? '#00E5FF'));
    const opacity = num(p.fillOpacity, 1) * alphaMul;
    if (fillType === 'solid') return { color: fill.color, alpha: fill.alpha * opacity };
    const s = vec(p.gradientStart, [-120, 0]);
    const e = vec(p.gradientEnd, [120, 0]);
    const c2 = String(p.fill2 ?? '#7C4DFF');
    const gk = `${fillType}|${p.fill}|${c2}|${s}|${e}`;
    if (gk !== this.gradientKey) {
      this.gradient?.destroy();
      const stops = [
        { offset: 0, color: String(p.fill ?? '#00E5FF') },
        { offset: 1, color: c2 },
      ];
      this.gradient =
        fillType === 'radial'
          ? new FillGradient({ type: 'radial', center: { x: s[0], y: s[1] }, innerRadius: 0, outerCenter: { x: s[0], y: s[1] }, outerRadius: Math.max(1, Math.hypot(e[0] - s[0], e[1] - s[1])), colorStops: stops, textureSpace: 'global' })
          : new FillGradient({ type: 'linear', start: { x: s[0], y: s[1] }, end: { x: e[0], y: e[1] }, colorStops: stops, textureSpace: 'global' });
      this.gradientKey = gk;
    }
    return { fill: this.gradient!, alpha: opacity };
  }

  private rebuild(p: Record<string, PropValue>, screenScale: number) {
    const g = this.view;
    g.clear();
    const path = shapePath(p);
    const fillOn = p.fillEnabled !== false;
    const strokeOn = p.strokeEnabled === true && num(p.strokeWidth, 6) > 0;
    const trimStart = num(p.trimStart, 0);
    const trimEnd = num(p.trimEnd, 1);
    const trimOffset = num(p.trimOffset, 0);
    const trimmed = Math.abs(trimEnd - trimStart) < 1 - 1e-6 || trimStart > 1e-6;
    const dash = Math.max(0, num(p.dash, 0));
    const gap = Math.max(0, num(p.gap, 0));
    const dashed = strokeOn && dash > 0 && gap > 0;
    const sc = colorNum(String(p.stroke ?? '#FFFFFF'));
    const strokeWidth = num(p.strokeWidth, 6);
    const strokeStyle = (alphaMul: number) => ({
      width: strokeWidth,
      color: sc.color,
      alpha: sc.alpha * num(p.strokeOpacity, 1) * alphaMul,
      join: String(p.lineJoin ?? 'round') as 'miter' | 'round' | 'bevel',
      cap: String(p.lineCap ?? 'round') as 'butt' | 'round' | 'square',
    });

    // polyline representation only when needed (trim/dash)
    let pieces: Vec2[][] | null = null;
    if (trimmed || dashed) {
      const tol = Math.max(0.15, 0.6 / Math.max(0.05, screenScale));
      const pts = flattenPath(path, tol);
      pieces = trimmed ? trimPolyline(pts, path.closed, Math.min(trimStart, trimEnd), Math.max(trimStart, trimEnd), trimOffset) : [path.closed && pts.length ? [...pts, pts[0]] : pts];
    }
    const count = Math.max(1, Math.min(500, Math.round(num(p.repeatCount, 1))));
    const off = vec(p.repeatOffset, [0, 0]);
    const rot = degToRad(num(p.repeatRotation, 0));
    const scl = vec(p.repeatScale, [1, 1]);
    const endOpacity = num(p.repeatEndOpacity, 1);
    const step = new Matrix().scale(scl[0], scl[1]).rotate(rot).translate(off[0], off[1]);
    const matrices: Matrix[] = [];
    let m = new Matrix();
    for (let i = 0; i < count; i++) {
      matrices.push(m.clone());
      m = step.clone().append(m);
    }
    // AE repeater composites copies below the original
    for (let i = count - 1; i >= 0; i--) {
      const alphaMul = count > 1 ? 1 + (endOpacity - 1) * (i / (count - 1)) : 1;
      g.setTransform(matrices[i]);
      if (!pieces) {
        drawBezier(g, path);
        if (fillOn && path.closed) g.fill(this.fillStyle(p, alphaMul));
        if (strokeOn) g.stroke(strokeStyle(alphaMul));
        continue;
      }
      if (fillOn) {
        for (const piece of pieces) {
          if (piece.length < 3) continue;
          g.poly(piece.flatMap((q) => [q[0], q[1]]), true);
          g.fill(this.fillStyle(p, alphaMul));
        }
      }
      if (strokeOn) {
        const lines = dashed ? pieces.flatMap((piece) => dashPolyline(piece, dash, gap, num(p.dashOffset, 0))) : pieces;
        for (const line of lines) {
          if (line.length < 2) continue;
          g.poly(line.flatMap((q) => [q[0], q[1]]), false);
          g.stroke(strokeStyle(alphaMul));
        }
      }
    }
    g.resetTransform();
    const b = g.getLocalBounds();
    this.localBounds = { x: b.x, y: b.y, width: b.width, height: b.height };
  }

  bounds(): Rect {
    return this.localBounds;
  }

  destroy(): void {
    this.gradient?.destroy();
    this.view.destroy();
  }
}

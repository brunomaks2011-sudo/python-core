import { Graphics, Matrix, type FillInput } from 'pixi.js';
import {
  dashPolyline, degToRad, ellipsePath, flattenPath, gradientSpan, isPathValue, MAX_GRADIENT_COLORS, parseColor, pathBounds, polygonPath, rectPath, starPath, trimPolyline,
  type PathValue, type PropValue, type Vec2,
} from '@nexus/core';
import { ShapeGradient } from './gradient';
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

/** What there is memory for in the lines of all copies of a shape together. */
const MAX_DASHES = 30_000;
const MAX_CORNERS = 3e6;
/** Corners of the polygon that Pixi makes for a round end or a round turn of a line. */
const roundCorners = (width: number) => 2 * (15 * Math.sqrt(width / 2) + 1);

const colorNum = (c: string) => {
  const rgba = parseColor(c);
  return { color: (Math.round(rgba[0] * 255) << 16) | (Math.round(rgba[1] * 255) << 8) | Math.round(rgba[2] * 255), alpha: rgba[3] };
};

export class ShapeContent implements LayerContent {
  readonly view = new Graphics();
  flat = false;
  private key = '';
  private last: ContentFrame['props'] | null = null;
  private lastScale = 0;
  private gradient: ShapeGradient | null = null;
  private localBounds: Rect = { x: 0, y: 0, width: 0, height: 0 };

  update(frame: ContentFrame): void {
    const p = frame.props;
    const scale = Math.round(frame.worldScale * frame.viewScale * 8);
    if (p === this.last && scale === this.lastScale) return;
    this.last = p;
    this.lastScale = scale;
    const key = `${JSON.stringify(p)}|${scale}`;
    if (key === this.key) return;
    this.key = key;
    this.rebuild(p, frame.worldScale * frame.viewScale);
  }

  /** The fill of every copy of the shape, given where the copy is and how much of it is seen. */
  private filling(p: Record<string, PropValue>, path: PathValue): (copy: Matrix, alphaMul: number) => FillInput {
    const opacity = num(p.fillOpacity, 1);
    if (p.fillType !== 'linear' && p.fillType !== 'radial') {
      const { color, alpha } = colorNum(String(p.fill ?? '#00E5FF'));
      return (_, alphaMul) => ({ color, alpha: alpha * opacity * alphaMul });
    }
    const kind = p.fillType;
    if (this.gradient?.kind !== kind) {
      this.gradient?.destroy();
      this.gradient = new ShapeGradient(kind);
    }
    const count = Math.max(2, Math.min(MAX_GRADIENT_COLORS, Math.round(num(p.gradientCount, 2))));
    const [from, to] =
      p.gradientFit === false
        ? [vec(p.gradientStart, [-120, 0]), vec(p.gradientEnd, [120, 0])]
        : gradientSpan(kind, pathBounds(path), num(p.gradientAngle, 0), p.shape === 'ellipse');
    const colors = ['fill', 'fill2', 'fill3', 'fill4', 'fill5'].slice(0, count).map((k) => String(p[k] ?? '#FFFFFF'));
    this.gradient.look({ colors, offset: num(p.gradientOffset, 0), from, to });
    const gradient = this.gradient;
    return (copy, alphaMul) => ({ fill: gradient.on(copy), alpha: opacity * alphaMul });
  }

  private rebuild(p: Record<string, PropValue>, screenScale: number) {
    const g = this.view;
    g.clear();
    const path = shapePath(p);
    const fillOn = p.fillEnabled !== false;
    const fillStyle = this.filling(p, path);
    const strokeOn = p.strokeEnabled === true && num(p.strokeWidth, 6) > 0;
    const trimStart = num(p.trimStart, 0);
    const trimEnd = num(p.trimEnd, 1);
    const trimOffset = num(p.trimOffset, 0);
    const trimmed = Math.abs(trimEnd - trimStart) < 1 - 1e-6 || trimStart > 1e-6;
    const dash = Math.max(0, num(p.dash, 0));
    const gap = Math.max(0, num(p.gap, 0));
    const sc = colorNum(String(p.stroke ?? '#FFFFFF'));
    const strokeWidth = num(p.strokeWidth, 6);
    const cap = String(p.lineCap ?? 'round') as 'butt' | 'round' | 'square';
    const count = Math.max(1, Math.min(500, Math.round(num(p.repeatCount, 1))));
    const corners = roundCorners(strokeWidth) * count;
    const join = corners * 2 * path.vertices.length > 2 * MAX_CORNERS ? 'bevel' : (String(p.lineJoin ?? 'round') as 'miter' | 'round' | 'bevel');
    const strokeStyle = (alphaMul: number) => ({ width: strokeWidth, color: sc.color, alpha: sc.alpha * num(p.strokeOpacity, 1) * alphaMul, join, cap });
    // the ends of wide lines close small gaps
    const dashed = strokeOn && dash > 0 && gap > 0 && (cap === 'butt' || gap * gap > strokeWidth);

    // polyline representation only when needed (trim/dash)
    let pieces: Vec2[][] | null = null;
    if (trimmed || dashed) {
      const tol = Math.max(0.15, 0.6 / Math.max(0.05, screenScale));
      const pts = flattenPath(path, tol);
      pieces = trimmed ? trimPolyline(pts, path.closed, Math.min(trimStart, trimEnd), Math.max(trimStart, trimEnd), trimOffset) : [path.closed && pts.length ? [...pts, pts[0]] : pts];
    }
    this.flat = !strokeOn && count === 1 && (pieces?.length ?? 1) === 1;
    const off = vec(p.repeatOffset, [0, 0]);
    const rot = degToRad(num(p.repeatRotation, 0));
    const scl = vec(p.repeatScale, [1, 1]);
    const endOpacity = num(p.repeatEndOpacity, 1);
    let lines = strokeOn && pieces ? pieces : [];
    if (dashed) {
      const most = Math.min(MAX_DASHES / count, MAX_CORNERS / 2 / corners) / lines.length;
      lines = lines.flatMap((piece) => dashPolyline(piece, dash, gap, num(p.dashOffset, 0), Math.max(1, most)));
    }
    lines = lines.filter((line) => line.length > 1);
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
      const fill = fillStyle(matrices[i], alphaMul);
      g.setTransform(matrices[i]);
      if (!pieces) {
        drawBezier(g, path);
        if (fillOn && path.closed) g.fill(fill);
        if (strokeOn) g.stroke(strokeStyle(alphaMul));
        continue;
      }
      if (fillOn) {
        for (const piece of pieces) {
          if (piece.length < 3) continue;
          g.poly(piece.flatMap((q) => [q[0], q[1]]), true);
          g.fill(fill);
        }
      }
      if (lines.length) {
        for (const line of lines) g.poly(line.flatMap((q) => [q[0], q[1]]), false);
        g.stroke(strokeStyle(alphaMul));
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

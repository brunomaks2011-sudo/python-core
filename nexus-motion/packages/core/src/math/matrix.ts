import type { Vec2 } from './vec';

/**
 * 2D affine matrix laid out like PixiJS / Canvas2D:
 *
 *   | a  c  tx |
 *   | b  d  ty |
 *   | 0  0  1  |
 */
export interface Mat2D {
  a: number;
  b: number;
  c: number;
  d: number;
  tx: number;
  ty: number;
}

export const identity = (): Mat2D => ({ a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 });

export function multiply(m: Mat2D, n: Mat2D): Mat2D {
  // m * n (apply n first, then m)
  return {
    a: m.a * n.a + m.c * n.b,
    b: m.b * n.a + m.d * n.b,
    c: m.a * n.c + m.c * n.d,
    d: m.b * n.c + m.d * n.d,
    tx: m.a * n.tx + m.c * n.ty + m.tx,
    ty: m.b * n.tx + m.d * n.ty + m.ty,
  };
}

export function invert(m: Mat2D): Mat2D {
  const det = m.a * m.d - m.b * m.c;
  if (Math.abs(det) < 1e-12) return identity();
  const id = 1 / det;
  return {
    a: m.d * id,
    b: -m.b * id,
    c: -m.c * id,
    d: m.a * id,
    tx: (m.c * m.ty - m.d * m.tx) * id,
    ty: (m.b * m.tx - m.a * m.ty) * id,
  };
}

export const translate = (x: number, y: number): Mat2D => ({ a: 1, b: 0, c: 0, d: 1, tx: x, ty: y });
export const scaling = (sx: number, sy: number): Mat2D => ({ a: sx, b: 0, c: 0, d: sy, tx: 0, ty: 0 });
export function rotation(rad: number): Mat2D {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return { a: c, b: s, c: -s, d: c, tx: 0, ty: 0 };
}
/** Horizontal shear by `rad`. */
export const shearX = (rad: number): Mat2D => ({ a: 1, b: 0, c: Math.tan(rad), d: 1, tx: 0, ty: 0 });

export function apply(m: Mat2D, p: Vec2): Vec2 {
  return [m.a * p[0] + m.c * p[1] + m.tx, m.b * p[0] + m.d * p[1] + m.ty];
}
export function applyVector(m: Mat2D, v: Vec2): Vec2 {
  return [m.a * v[0] + m.c * v[1], m.b * v[0] + m.d * v[1]];
}

/** Average linear scale factor of the matrix (useful to scale pixel-based effect params). */
export function scaleFactor(m: Mat2D): number {
  return Math.sqrt(Math.abs(m.a * m.d - m.b * m.c));
}

/** Scale along the axis the matrix enlarges most: how much detail its content needs. */
export function maxScale(m: Mat2D): number {
  const s = m.a * m.a + m.b * m.b + m.c * m.c + m.d * m.d;
  const det = m.a * m.d - m.b * m.c;
  return Math.sqrt((s + Math.sqrt(Math.max(0, s * s - 4 * det * det))) / 2);
}

export function decompose(m: Mat2D): { x: number; y: number; scaleX: number; scaleY: number; rotation: number; skew: number } {
  const scaleX = Math.hypot(m.a, m.b);
  const rotation = Math.atan2(m.b, m.a);
  const det = m.a * m.d - m.b * m.c;
  const scaleY = scaleX > 1e-12 ? det / scaleX : 0;
  const skew = scaleX > 1e-12 ? Math.atan2(m.a * m.c + m.b * m.d, det) : 0;
  return { x: m.tx, y: m.ty, scaleX, scaleY, rotation, skew };
}

export function equals(m: Mat2D, n: Mat2D, eps = 1e-9): boolean {
  return (
    Math.abs(m.a - n.a) < eps &&
    Math.abs(m.b - n.b) < eps &&
    Math.abs(m.c - n.c) < eps &&
    Math.abs(m.d - n.d) < eps &&
    Math.abs(m.tx - n.tx) < eps &&
    Math.abs(m.ty - n.ty) < eps
  );
}

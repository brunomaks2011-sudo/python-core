/** Outlines of bodies: convex, around their center of mass. */
import type { Vec2 } from '../math/vec';

/** What a body looks like to others: a circle, or a convex polygon around its center of mass. */
export type BodyShape = { radius: number } | { points: Vec2[] };

const cross = (o: Vec2, a: Vec2, b: Vec2) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

/** The convex hull of points, without points on its edges. Fewer than three points when they are all on one line. */
export function convexHull(points: readonly Vec2[]): Vec2[] {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (list: Vec2[]) => {
    const out: Vec2[] = [];
    for (const p of list) {
      while (out.length > 1 && cross(out[out.length - 2], out[out.length - 1], p) <= 1e-9) out.pop();
      out.push(p);
    }
    out.pop();
    return out;
  };
  return [...half(sorted), ...half(sorted.reverse())];
}

/** Leave out the corners that matter least until there are not too many, and those that nobody sees. */
export function fewerCorners(hull: Vec2[], most = 32, least = 0.05): Vec2[] {
  const out = [...hull];
  while (out.length > 3) {
    let [at, small] = [-1, Infinity];
    for (let k = 0; k < out.length; k++) {
      const [a, p, b] = [out[(k + out.length - 1) % out.length], out[k], out[(k + 1) % out.length]];
      const off = cross(a, p, b) / (Math.hypot(b[0] - a[0], b[1] - a[1]) || 1e-9);
      if (off < small) [at, small] = [k, off];
    }
    if (small > least && out.length <= most) break;
    out.splice(at, 1);
  }
  return out;
}

/** The hull, larger by a distance on all sides: what a stroke adds. */
export function growHull(hull: Vec2[], by: number): Vec2[] {
  if (!by) return hull;
  const n = hull.length;
  const normals = hull.map((p, k) => {
    const q = hull[(k + 1) % n];
    const length = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
    return [(q[1] - p[1]) / length, -(q[0] - p[0]) / length];
  });
  return hull.map((p, k) => {
    const [a, b] = [normals[(k + n - 1) % n], normals[k]];
    // pointed corners would reach too far
    const w = by / Math.max(0.5, 1 + a[0] * b[0] + a[1] * b[1]);
    return [p[0] + (a[0] + b[0]) * w, p[1] + (a[1] + b[1]) * w];
  });
}

/** Area and center of mass of a polygon. */
export function centerOf(points: readonly Vec2[]): { area: number; center: Vec2 } {
  let [area, x, y] = [0, 0, 0];
  const o = points[0];
  for (let k = 1; k < points.length - 1; k++) {
    const a = cross(o, points[k], points[k + 1]) / 2;
    area += a;
    x += (a * (o[0] + points[k][0] + points[k + 1][0])) / 3;
    y += (a * (o[1] + points[k][1] + points[k + 1][1])) / 3;
  }
  return area > 1e-9 ? { area, center: [x / area, y / area] } : { area: 0, center: [...o] };
}

/** How hard a shape of a mass is to turn around its center. */
export function inertiaOf(shape: BodyShape, mass: number): number {
  if ('radius' in shape) return (mass * shape.radius ** 2) / 2;
  let [area, sum] = [0, 0];
  shape.points.forEach((p, k) => {
    const q = shape.points[(k + 1) % shape.points.length];
    const a = p[0] * q[1] - p[1] * q[0];
    area += a / 2;
    sum += (a * (p[0] ** 2 + p[0] * q[0] + q[0] ** 2 + p[1] ** 2 + p[1] * q[1] + q[1] ** 2)) / 12;
  });
  return (mass * sum) / area;
}

export const areaOf = (shape: BodyShape): number => ('radius' in shape ? Math.PI * shape.radius ** 2 : centerOf(shape.points).area);

/** How far a shape reaches from its center. */
export const reachOf = (shape: BodyShape): number => ('radius' in shape ? shape.radius : Math.max(...shape.points.map((p) => Math.hypot(p[0], p[1]))));

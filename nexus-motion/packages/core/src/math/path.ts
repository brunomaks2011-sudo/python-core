/**
 * Bezier path model shared by shape layers, masks and motion paths.
 *
 * A path is a list of vertices; each vertex has a point `p` and in/out tangent
 * handles `i` / `o` stored *relative* to `p` (After Effects / Lottie convention).
 * All geometry operations here are pure and DOM-free so they run in workers and tests.
 */
import { cubicPoint, buildArcLengthTableN, arcFractionToT } from './bezier';
import type { Vec2 } from './vec';

export interface PathVertex {
  p: Vec2;
  i: Vec2;
  o: Vec2;
}

export interface PathValue {
  closed: boolean;
  vertices: PathVertex[];
}

export const KAPPA = 0.5522847498307936; // circle approximation constant

export const emptyPath = (): PathValue => ({ closed: false, vertices: [] });

export function vertex(x: number, y: number, ix = 0, iy = 0, ox = 0, oy = 0): PathVertex {
  return { p: [x, y], i: [ix, iy], o: [ox, oy] };
}

export function clonePath(path: PathValue): PathValue {
  return {
    closed: path.closed,
    vertices: path.vertices.map((v) => ({ p: [v.p[0], v.p[1]], i: [v.i[0], v.i[1]], o: [v.o[0], v.o[1]] })),
  };
}

export function isPathValue(v: unknown): v is PathValue {
  return !!v && typeof v === 'object' && Array.isArray((v as PathValue).vertices) && typeof (v as PathValue).closed === 'boolean';
}

/* ------------------------------------------------------------------ primitives */

export function rectPath(w: number, h: number, radius = 0, cx = 0, cy = 0): PathValue {
  const x0 = cx - w / 2;
  const y0 = cy - h / 2;
  const x1 = cx + w / 2;
  const y1 = cy + h / 2;
  const r = Math.max(0, Math.min(radius, Math.abs(w) / 2, Math.abs(h) / 2));
  if (r <= 0.0001) {
    return { closed: true, vertices: [vertex(x0, y0), vertex(x1, y0), vertex(x1, y1), vertex(x0, y1)] };
  }
  const k = r * KAPPA;
  return {
    closed: true,
    vertices: [
      vertex(x0 + r, y0, -k, 0, 0, 0),
      vertex(x1 - r, y0, 0, 0, k, 0),
      vertex(x1, y0 + r, 0, -k, 0, 0),
      vertex(x1, y1 - r, 0, 0, 0, k),
      vertex(x1 - r, y1, k, 0, 0, 0),
      vertex(x0 + r, y1, 0, 0, -k, 0),
      vertex(x0, y1 - r, 0, k, 0, 0),
      vertex(x0, y0 + r, 0, 0, 0, -k),
    ],
  };
}

export function ellipsePath(w: number, h: number, cx = 0, cy = 0): PathValue {
  const rx = w / 2;
  const ry = h / 2;
  const kx = rx * KAPPA;
  const ky = ry * KAPPA;
  return {
    closed: true,
    vertices: [
      vertex(cx, cy - ry, -kx, 0, kx, 0),
      vertex(cx + rx, cy, 0, -ky, 0, ky),
      vertex(cx, cy + ry, kx, 0, -kx, 0),
      vertex(cx - rx, cy, 0, ky, 0, -ky),
    ],
  };
}

export function polygonPath(sides: number, radius: number, roundness = 0, cx = 0, cy = 0): PathValue {
  const n = Math.max(3, Math.round(sides));
  const verts: PathVertex[] = [];
  const seg = (Math.PI * 2) / n;
  const tangentLen = ((4 / 3) * Math.tan(seg / 4) * radius * roundness);
  for (let k = 0; k < n; k++) {
    const a = -Math.PI / 2 + k * seg;
    const x = cx + Math.cos(a) * radius;
    const y = cy + Math.sin(a) * radius;
    const tx = -Math.sin(a) * tangentLen;
    const ty = Math.cos(a) * tangentLen;
    verts.push(vertex(x, y, -tx, -ty, tx, ty));
  }
  return { closed: true, vertices: verts };
}

export function starPath(points: number, outer: number, inner: number, roundness = 0, cx = 0, cy = 0): PathValue {
  const n = Math.max(2, Math.round(points));
  const verts: PathVertex[] = [];
  const step = Math.PI / n;
  for (let k = 0; k < n * 2; k++) {
    const r = k % 2 === 0 ? outer : inner;
    const a = -Math.PI / 2 + k * step;
    const x = cx + Math.cos(a) * r;
    const y = cy + Math.sin(a) * r;
    const tl = ((4 / 3) * Math.tan(step / 4) * r * roundness);
    const tx = -Math.sin(a) * tl;
    const ty = Math.cos(a) * tl;
    verts.push(vertex(x, y, -tx, -ty, tx, ty));
  }
  return { closed: true, vertices: verts };
}

export function linePath(from: Vec2, to: Vec2): PathValue {
  return { closed: false, vertices: [vertex(from[0], from[1]), vertex(to[0], to[1])] };
}

/* ------------------------------------------------------------------ segments & sampling */

export interface Segment {
  p0: Vec2;
  p1: Vec2;
  p2: Vec2;
  p3: Vec2;
}

export function pathSegments(path: PathValue): Segment[] {
  const v = path.vertices;
  const segs: Segment[] = [];
  const count = path.closed ? v.length : v.length - 1;
  for (let k = 0; k < count; k++) {
    const a = v[k];
    const b = v[(k + 1) % v.length];
    segs.push({
      p0: a.p,
      p1: [a.p[0] + a.o[0], a.p[1] + a.o[1]],
      p2: [b.p[0] + b.i[0], b.p[1] + b.i[1]],
      p3: b.p,
    });
  }
  return segs;
}

const isStraight = (s: Segment) =>
  s.p1[0] === s.p0[0] && s.p1[1] === s.p0[1] && s.p2[0] === s.p3[0] && s.p2[1] === s.p3[1];

/**
 * Flatten a path to a polyline. Straight segments produce a single point; curves are
 * subdivided based on their approximate length (`tolerance` = max pixels per step).
 */
export function flattenPath(path: PathValue, tolerance = 4): Vec2[] {
  const segs = pathSegments(path);
  if (path.vertices.length === 0) return [];
  const pts: Vec2[] = [[path.vertices[0].p[0], path.vertices[0].p[1]]];
  for (const s of segs) {
    if (isStraight(s)) {
      pts.push([s.p3[0], s.p3[1]]);
      continue;
    }
    const approx =
      Math.hypot(s.p1[0] - s.p0[0], s.p1[1] - s.p0[1]) +
      Math.hypot(s.p2[0] - s.p1[0], s.p2[1] - s.p1[1]) +
      Math.hypot(s.p3[0] - s.p2[0], s.p3[1] - s.p2[1]);
    const steps = Math.max(4, Math.min(200, Math.ceil(approx / tolerance)));
    for (let k = 1; k <= steps; k++) pts.push(cubicPoint(s.p0, s.p1, s.p2, s.p3, k / steps));
  }
  return pts;
}

export function polylineLength(pts: Vec2[], closed = false): number {
  let total = 0;
  for (let k = 1; k < pts.length; k++) total += Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]);
  if (closed && pts.length > 1) {
    const a = pts[pts.length - 1];
    const b = pts[0];
    total += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  return total;
}

export function pathLength(path: PathValue): number {
  return polylineLength(flattenPath(path, 2), path.closed);
}

/** Point & tangent angle at a distance fraction along the path (constant speed). */
export function pointAtFraction(path: PathValue, fraction: number): { point: Vec2; angle: number } {
  const pts = flattenPath(path, 1.5);
  if (path.closed && pts.length > 1) pts.push([pts[0][0], pts[0][1]]);
  if (pts.length === 0) return { point: [0, 0], angle: 0 };
  if (pts.length === 1) return { point: pts[0], angle: 0 };
  const total = polylineLength(pts);
  let target = Math.min(1, Math.max(0, fraction)) * total;
  for (let k = 1; k < pts.length; k++) {
    const a = pts[k - 1];
    const b = pts[k];
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (target <= d || k === pts.length - 1) {
      const f = d > 1e-9 ? Math.min(1, target / d) : 0;
      return { point: [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f], angle: Math.atan2(b[1] - a[1], b[0] - a[0]) };
    }
    target -= d;
  }
  return { point: pts[pts.length - 1], angle: 0 };
}

/**
 * Trim a polyline to the [start, end] fraction window with a cyclic offset (0..1), like
 * After Effects "Trim Paths". Returns one or two open polylines.
 */
export function trimPolyline(pts: Vec2[], closed: boolean, start: number, end: number, offset = 0): Vec2[][] {
  if (pts.length < 2) return [];
  const loop = closed ? [...pts, pts[0]] : pts;
  const cum: number[] = [0];
  for (let k = 1; k < loop.length; k++) cum.push(cum[k - 1] + Math.hypot(loop[k][0] - loop[k - 1][0], loop[k][1] - loop[k - 1][1]));
  const total = cum[cum.length - 1];
  if (total <= 1e-9) return [];
  let s = Math.min(start, end);
  let e = Math.max(start, end);
  if (e - s >= 0.99999) {
    if (!offset || !closed) return [loop.slice()];
  }
  if (e - s <= 1e-6) return [];
  s += offset;
  e += offset;
  const ranges: Array<[number, number]> = [];
  const norm = (x: number) => x - Math.floor(x);
  const span = e - s;
  const ns = norm(s);
  if (ns + span <= 1 + 1e-9) ranges.push([ns, Math.min(1, ns + span)]);
  else {
    ranges.push([ns, 1]);
    ranges.push([0, ns + span - 1]);
  }
  const sliceAt = (a: number, b: number): Vec2[] => {
    const da = a * total;
    const db = b * total;
    const out: Vec2[] = [];
    const interp = (d: number): Vec2 => {
      let k = 1;
      while (k < cum.length - 1 && cum[k] < d) k++;
      const segLen = cum[k] - cum[k - 1];
      const f = segLen > 1e-9 ? (d - cum[k - 1]) / segLen : 0;
      return [loop[k - 1][0] + (loop[k][0] - loop[k - 1][0]) * f, loop[k - 1][1] + (loop[k][1] - loop[k - 1][1]) * f];
    };
    out.push(interp(da));
    for (let k = 0; k < loop.length; k++) if (cum[k] > da && cum[k] < db) out.push(loop[k]);
    out.push(interp(db));
    return out;
  };
  // If the wrapped trim forms a continuous run across the closing point, merge.
  if (ranges.length === 2 && closed) {
    const a = sliceAt(ranges[0][0], ranges[0][1]);
    const b = sliceAt(ranges[1][0], ranges[1][1]);
    return [[...a, ...b.slice(1)]];
  }
  return ranges.map(([a, b]) => sliceAt(a, b));
}

/** More dashes than this take long to draw and look like a solid line anyway. */
export const MAX_DASHES = 10_000;

/**
 * Split a polyline into dashes (dash/gap lengths in pixels, offset shifts the pattern).
 * A pattern that would need more than `most` dashes gets coarser.
 */
export function dashPolyline(pts: Vec2[], dash: number, gap: number, offset = 0, most = MAX_DASHES): Vec2[][] {
  if (dash <= 0 || gap <= 0 || pts.length < 2) return [pts];
  const coarser = Math.max(1, polylineLength(pts) / (dash + gap) / most);
  dash *= coarser;
  gap *= coarser;
  const period = dash + gap;
  const out: Vec2[][] = [];
  let cur: Vec2[] = [];
  const phase = ((offset % period) + period) % period;
  let drawing = phase < dash;
  let remaining = drawing ? dash - phase : period - phase;
  if (drawing) cur.push(pts[0]);
  for (let k = 1; k < pts.length; k++) {
    let a = pts[k - 1];
    const b = pts[k];
    let segLen = Math.hypot(b[0] - a[0], b[1] - a[1]);
    while (segLen > 1e-9) {
      if (remaining > segLen) {
        remaining -= segLen;
        if (drawing) cur.push(b);
        segLen = 0;
      } else {
        const f = remaining / segLen;
        const m: Vec2 = [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
        if (drawing) {
          cur.push(m);
          if (cur.length > 1) out.push(cur);
          cur = [];
        } else {
          cur = [m];
        }
        drawing = !drawing;
        segLen -= remaining;
        a = m;
        remaining = drawing ? dash : gap;
      }
    }
  }
  if (drawing && cur.length > 1) out.push(cur);
  return out;
}

/* ------------------------------------------------------------------ morphing */

function splitSegment(s: Segment, t: number): [Segment, Segment] {
  const lerp = (a: Vec2, b: Vec2): Vec2 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  const p01 = lerp(s.p0, s.p1);
  const p12 = lerp(s.p1, s.p2);
  const p23 = lerp(s.p2, s.p3);
  const p012 = lerp(p01, p12);
  const p123 = lerp(p12, p23);
  const mid = lerp(p012, p123);
  return [
    { p0: s.p0, p1: p01, p2: p012, p3: mid },
    { p0: mid, p1: p123, p2: p23, p3: s.p3 },
  ];
}

function segmentsToPath(segs: Segment[], closed: boolean): PathValue {
  const verts: PathVertex[] = [];
  if (segs.length === 0) return { closed, vertices: [] };
  for (let k = 0; k < segs.length; k++) {
    const s = segs[k];
    const prev = k > 0 ? segs[k - 1] : closed ? segs[segs.length - 1] : null;
    verts.push({
      p: [s.p0[0], s.p0[1]],
      i: prev ? [prev.p2[0] - s.p0[0], prev.p2[1] - s.p0[1]] : [0, 0],
      o: [s.p1[0] - s.p0[0], s.p1[1] - s.p0[1]],
    });
  }
  if (!closed) {
    const last = segs[segs.length - 1];
    verts.push({ p: [last.p3[0], last.p3[1]], i: [last.p2[0] - last.p3[0], last.p2[1] - last.p3[1]], o: [0, 0] });
  }
  return { closed, vertices: verts };
}

/** Increase the vertex count of a path (without changing its shape) by splitting the longest segments. */
export function resamplePath(path: PathValue, vertexCount: number): PathValue {
  if (path.vertices.length >= vertexCount || path.vertices.length < 2) return clonePath(path);
  let segs = pathSegments(path);
  const target = path.closed ? vertexCount : vertexCount - 1;
  while (segs.length < target) {
    let best = 0;
    let bestLen = -1;
    segs.forEach((s, k) => {
      const l = Math.hypot(s.p3[0] - s.p0[0], s.p3[1] - s.p0[1]) + 0.5 * (Math.hypot(s.p1[0] - s.p0[0], s.p1[1] - s.p0[1]) + Math.hypot(s.p3[0] - s.p2[0], s.p3[1] - s.p2[1]));
      if (l > bestLen) {
        bestLen = l;
        best = k;
      }
    });
    const [a, b] = splitSegment(segs[best], 0.5);
    segs = [...segs.slice(0, best), a, b, ...segs.slice(best + 1)];
  }
  return segmentsToPath(segs, path.closed);
}

/** Rotate the vertex order of a closed path so its first vertex is closest to `anchor` (improves morph quality). */
function alignStart(path: PathValue, anchor: Vec2): PathValue {
  if (!path.closed || path.vertices.length < 2) return path;
  let best = 0;
  let bestD = Infinity;
  path.vertices.forEach((v, k) => {
    const d = (v.p[0] - anchor[0]) ** 2 + (v.p[1] - anchor[1]) ** 2;
    if (d < bestD) {
      bestD = d;
      best = k;
    }
  });
  if (best === 0) return path;
  return { closed: true, vertices: [...path.vertices.slice(best), ...path.vertices.slice(0, best)] };
}

/** Interpolate (morph) two paths. Vertex counts are matched automatically. */
export function lerpPath(a: PathValue, b: PathValue, t: number): PathValue {
  if (t <= 0) return clonePath(a);
  if (t >= 1) return clonePath(b);
  let pa = a;
  let pb = b;
  const n = Math.max(pa.vertices.length, pb.vertices.length);
  if (pa.vertices.length !== n) pa = resamplePath(pa, n);
  if (pb.vertices.length !== n) pb = resamplePath(pb, n);
  if (pa.closed && pb.closed && pa.vertices.length) pb = alignStart(pb, pa.vertices[0].p);
  const L = (x: number, y: number) => x + (y - x) * t;
  const verts: PathVertex[] = [];
  for (let k = 0; k < n; k++) {
    const va = pa.vertices[k];
    const vb = pb.vertices[k] ?? va;
    if (!va) break;
    verts.push({
      p: [L(va.p[0], vb.p[0]), L(va.p[1], vb.p[1])],
      i: [L(va.i[0], vb.i[0]), L(va.i[1], vb.i[1])],
      o: [L(va.o[0], vb.o[0]), L(va.o[1], vb.o[1])],
    });
  }
  return { closed: t < 0.5 ? a.closed : b.closed, vertices: verts };
}

/* ------------------------------------------------------------------ bounds & transforms */

export function pathBounds(path: PathValue): { x: number; y: number; width: number; height: number } {
  const pts = flattenPath(path, 3);
  if (pts.length === 0) return { x: 0, y: 0, width: 0, height: 0 };
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    if (p[0] < minX) minX = p[0];
    if (p[1] < minY) minY = p[1];
    if (p[0] > maxX) maxX = p[0];
    if (p[1] > maxY) maxY = p[1];
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

export function transformPath(path: PathValue, fn: (p: Vec2) => Vec2, vecFn?: (v: Vec2) => Vec2): PathValue {
  const vf = vecFn ?? ((v: Vec2) => v);
  return {
    closed: path.closed,
    vertices: path.vertices.map((v) => ({ p: fn(v.p), i: vf(v.i), o: vf(v.o) })),
  };
}

export function translatePath(path: PathValue, dx: number, dy: number): PathValue {
  return transformPath(path, (p) => [p[0] + dx, p[1] + dy]);
}

export function scalePath(path: PathValue, sx: number, sy = sx): PathValue {
  return transformPath(path, (p) => [p[0] * sx, p[1] * sy], (v) => [v[0] * sx, v[1] * sy]);
}

/** Even-odd point-in-polygon test on a flattened path. */
export function pointInPath(path: PathValue, pt: Vec2): boolean {
  const poly = flattenPath(path, 4);
  let inside = false;
  for (let k = 0, j = poly.length - 1; k < poly.length; j = k++) {
    const xi = poly[k][0];
    const yi = poly[k][1];
    const xj = poly[j][0];
    const yj = poly[j][1];
    if (yi > pt[1] !== yj > pt[1] && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi + 1e-12) + xi) inside = !inside;
  }
  return inside;
}

/* ------------------------------------------------------------------ SVG path data */

/** Parse SVG path data (M L H V C S Q T A Z, absolute & relative). Only the first subpath is kept per result entry. */
export function parseSvgPath(d: string): PathValue[] {
  const tokens = d.match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g) ?? [];
  const paths: PathValue[] = [];
  let cur: PathValue | null = null;
  let x = 0;
  let y = 0;
  let sx = 0;
  let sy = 0;
  let lastCtrl: Vec2 | null = null;
  let lastQuad: Vec2 | null = null;
  let k = 0;
  let cmd = '';
  const num = () => parseFloat(tokens[k++]);
  const hasNum = () => k < tokens.length && !/^[a-zA-Z]$/.test(tokens[k]);
  const start = (px: number, py: number) => {
    cur = { closed: false, vertices: [vertex(px, py)] };
    paths.push(cur);
  };
  const lineTo = (px: number, py: number) => {
    if (!cur) start(x, y);
    cur!.vertices.push(vertex(px, py));
  };
  const curveTo = (c1: Vec2, c2: Vec2, px: number, py: number) => {
    if (!cur) start(x, y);
    const last = cur!.vertices[cur!.vertices.length - 1];
    last.o = [c1[0] - last.p[0], c1[1] - last.p[1]];
    cur!.vertices.push({ p: [px, py], i: [c2[0] - px, c2[1] - py], o: [0, 0] });
  };
  while (k < tokens.length) {
    if (/^[a-zA-Z]$/.test(tokens[k])) cmd = tokens[k++];
    const rel = cmd === cmd.toLowerCase();
    const C = cmd.toUpperCase();
    if (C === 'Z') {
      if (cur) {
        const c: PathValue = cur;
        const first = c.vertices[0];
        const last = c.vertices[c.vertices.length - 1];
        if (c.vertices.length > 1 && Math.abs(first.p[0] - last.p[0]) < 1e-6 && Math.abs(first.p[1] - last.p[1]) < 1e-6) {
          first.i = last.i;
          c.vertices.pop();
        }
        c.closed = true;
      }
      x = sx;
      y = sy;
      cur = null;
      lastCtrl = lastQuad = null;
      continue;
    }
    if (!hasNum()) {
      k++;
      continue;
    }
    switch (C) {
      case 'M': {
        x = (rel ? x : 0) + num();
        y = (rel ? y : 0) + num();
        sx = x;
        sy = y;
        start(x, y);
        cmd = rel ? 'l' : 'L';
        lastCtrl = lastQuad = null;
        break;
      }
      case 'L':
        x = (rel ? x : 0) + num();
        y = (rel ? y : 0) + num();
        lineTo(x, y);
        lastCtrl = lastQuad = null;
        break;
      case 'H':
        x = (rel ? x : 0) + num();
        lineTo(x, y);
        lastCtrl = lastQuad = null;
        break;
      case 'V':
        y = (rel ? y : 0) + num();
        lineTo(x, y);
        lastCtrl = lastQuad = null;
        break;
      case 'C': {
        const c1: Vec2 = [(rel ? x : 0) + num(), (rel ? y : 0) + num()];
        const c2: Vec2 = [(rel ? x : 0) + num(), (rel ? y : 0) + num()];
        const px = (rel ? x : 0) + num();
        const py = (rel ? y : 0) + num();
        curveTo(c1, c2, px, py);
        x = px;
        y = py;
        lastCtrl = c2;
        lastQuad = null;
        break;
      }
      case 'S': {
        const c1: Vec2 = lastCtrl ? [2 * x - lastCtrl[0], 2 * y - lastCtrl[1]] : [x, y];
        const c2: Vec2 = [(rel ? x : 0) + num(), (rel ? y : 0) + num()];
        const px = (rel ? x : 0) + num();
        const py = (rel ? y : 0) + num();
        curveTo(c1, c2, px, py);
        x = px;
        y = py;
        lastCtrl = c2;
        lastQuad = null;
        break;
      }
      case 'Q':
      case 'T': {
        const q: Vec2 =
          C === 'Q' ? [(rel ? x : 0) + num(), (rel ? y : 0) + num()] : lastQuad ? [2 * x - lastQuad[0], 2 * y - lastQuad[1]] : [x, y];
        const px = (rel ? x : 0) + num();
        const py = (rel ? y : 0) + num();
        const c1: Vec2 = [x + (2 / 3) * (q[0] - x), y + (2 / 3) * (q[1] - y)];
        const c2: Vec2 = [px + (2 / 3) * (q[0] - px), py + (2 / 3) * (q[1] - py)];
        curveTo(c1, c2, px, py);
        x = px;
        y = py;
        lastQuad = q;
        lastCtrl = null;
        break;
      }
      case 'A': {
        const rx = Math.abs(num());
        const ry = Math.abs(num());
        const phi = (num() * Math.PI) / 180;
        const large = num() !== 0;
        const sweep = num() !== 0;
        const px = (rel ? x : 0) + num();
        const py = (rel ? y : 0) + num();
        for (const [c1, c2, e] of arcToCubics(x, y, rx, ry, phi, large, sweep, px, py)) curveTo(c1, c2, e[0], e[1]);
        x = px;
        y = py;
        lastCtrl = lastQuad = null;
        break;
      }
      default:
        k++;
    }
  }
  return paths.filter((p) => p.vertices.length > 0);
}

function arcToCubics(x1: number, y1: number, rx: number, ry: number, phi: number, large: boolean, sweep: boolean, x2: number, y2: number): Array<[Vec2, Vec2, Vec2]> {
  if (rx === 0 || ry === 0) return [[[x1, y1], [x2, y2], [x2, y2]]];
  const cos = Math.cos(phi);
  const sin = Math.sin(phi);
  const dx = (x1 - x2) / 2;
  const dy = (y1 - y2) / 2;
  const x1p = cos * dx + sin * dy;
  const y1p = -sin * dx + cos * dy;
  const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lambda > 1) {
    rx *= Math.sqrt(lambda);
    ry *= Math.sqrt(lambda);
  }
  const sign = large === sweep ? -1 : 1;
  const num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
  const den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
  const coef = sign * Math.sqrt(Math.max(0, num / den));
  const cxp = (coef * rx * y1p) / ry;
  const cyp = (-coef * ry * x1p) / rx;
  const cx = cos * cxp - sin * cyp + (x1 + x2) / 2;
  const cy = sin * cxp + cos * cyp + (y1 + y2) / 2;
  const ang = (ux: number, uy: number, vx: number, vy: number) => {
    const a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
    return a;
  };
  let theta = ang(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let delta = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
  if (!sweep && delta > 0) delta -= Math.PI * 2;
  if (sweep && delta < 0) delta += Math.PI * 2;
  const segs = Math.ceil(Math.abs(delta) / (Math.PI / 2));
  const d = delta / segs;
  const t = (4 / 3) * Math.tan(d / 4);
  const out: Array<[Vec2, Vec2, Vec2]> = [];
  for (let k = 0; k < segs; k++) {
    const a1 = theta;
    const a2 = theta + d;
    const p = (a: number): Vec2 => [cx + rx * Math.cos(a) * cos - ry * Math.sin(a) * sin, cy + rx * Math.cos(a) * sin + ry * Math.sin(a) * cos];
    const dp = (a: number): Vec2 => [-rx * Math.sin(a) * cos - ry * Math.cos(a) * sin, -rx * Math.sin(a) * sin + ry * Math.cos(a) * cos];
    const s = p(a1);
    const e = p(a2);
    const ds = dp(a1);
    const de = dp(a2);
    out.push([[s[0] + t * ds[0], s[1] + t * ds[1]], [e[0] - t * de[0], e[1] - t * de[1]], e]);
    theta = a2;
  }
  return out;
}

export function pathToSvg(path: PathValue): string {
  const v = path.vertices;
  if (!v.length) return '';
  const f = (n: number) => Math.round(n * 100) / 100;
  let d = `M${f(v[0].p[0])} ${f(v[0].p[1])}`;
  for (const s of pathSegments(path)) {
    d += ` C${f(s.p1[0])} ${f(s.p1[1])} ${f(s.p2[0])} ${f(s.p2[1])} ${f(s.p3[0])} ${f(s.p3[1])}`;
  }
  if (path.closed) d += ' Z';
  return d;
}

/** Spatial interpolation helper for motion paths: point on segment by eased fraction of arc length. */
export function spatialSegmentPoint(p0: number[], out: number[], inn: number[], p3: number[], fraction: number): number[] {
  const p1 = p0.map((v, k) => v + (out[k] ?? 0));
  const p2 = p3.map((v, k) => v + (inn[k] ?? 0));
  const table = buildArcLengthTableN(p0, p1, p2, p3, 32);
  const t = arcFractionToT(table, fraction);
  const mt = 1 - t;
  return p0.map((_, k) => mt * mt * mt * p0[k] + 3 * mt * mt * t * p1[k] + 3 * mt * t * t * p2[k] + t * t * t * p3[k]);
}

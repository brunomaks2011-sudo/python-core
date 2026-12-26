/**
 * Bezier path model shared by shape layers, masks and motion paths.
 *
 * A path is a list of vertices; each vertex has a point `p` and in/out tangent
 * handles `i` / `o` stored *relative* to `p` (After Effects / Lottie convention).
 * All geometry operations here are pure and DOM-free so they run in workers and tests.
 */
import { arcFractionToT, buildArcLengthTableN, cubicDerivative, cubicPoint, cubicPointN, type ArcLengthTable } from './bezier';
import { apply, applyVector, type Mat2D } from './matrix';
import { len2, norm2, sub2, type Vec2 } from './vec';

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

/** A path that was measured, to find places by the way there. */
export interface PathMeasure {
  readonly closed: boolean;
  readonly length: number;
  /** How far along the path its vertices are, from 0 to the length. */
  readonly stops: readonly number[];
  /** The place this far along the path and the direction there, in radians. Closed paths go round again, open ones go straight on. */
  at(way: number): { point: Vec2; angle: number };
  /** The curve between two places on the same segment, backwards when `to` comes first. */
  between(from: number, to: number): Segment;
}

/** A straight segment with handles that do not change its speed. */
const even = (s: Segment): Segment => {
  const at = (t: number): Vec2 => [s.p0[0] + (s.p3[0] - s.p0[0]) * t, s.p0[1] + (s.p3[1] - s.p0[1]) * t];
  return { p0: s.p0, p1: at(1 / 3), p2: at(2 / 3), p3: s.p3 };
};

/** The direction of a curve, also where its handles have no length. */
function directionOn(s: Segment, t: number): Vec2 {
  const d = cubicDerivative(s.p0, s.p1, s.p2, s.p3, t);
  if (len2(d) > 1e-6) return norm2(d);
  return norm2(sub2(cubicPoint(s.p0, s.p1, s.p2, s.p3, Math.min(1, t + 1e-3)), cubicPoint(s.p0, s.p1, s.p2, s.p3, Math.max(0, t - 1e-3))));
}

export function measurePath(path: PathValue): PathMeasure {
  const segs: Segment[] = [];
  const tables: ArcLengthTable[] = [];
  const stops = [0];
  for (const seg of pathSegments(path)) {
    const s = isStraight(seg) ? even(seg) : seg;
    const table = buildArcLengthTableN(s.p0, s.p1, s.p2, s.p3);
    if (table.total <= 1e-9) continue;
    segs.push(s);
    tables.push(table);
    stops.push(stops[stops.length - 1] + table.total);
  }
  const { closed } = path;
  const length = stops[stops.length - 1];
  /** The segment at a way, and the way to its beginning. */
  const segment = (way: number): [number, number] => {
    const round = closed ? Math.floor(way / length) * length : 0;
    let k = segs.length - 1;
    while (k > 0 && stops[k] > way - round) k--;
    return [k, round + stops[k]];
  };
  const parameter = (k: number, way: number) => arcFractionToT(tables[k], way / tables[k].total);
  return {
    closed,
    length,
    stops,
    at(way) {
      if (!segs.length) return { point: path.vertices[0] ? [...path.vertices[0].p] : [0, 0], angle: 0 };
      const [k, begin] = segment(way);
      const s = segs[k];
      const t = parameter(k, way - begin);
      const point = cubicPoint(s.p0, s.p1, s.p2, s.p3, t);
      const d = directionOn(s, t);
      const past = way < 0 && !closed ? way : way > length && !closed ? way - length : 0;
      return { point: [point[0] + d[0] * past, point[1] + d[1] * past], angle: Math.atan2(d[1], d[0]) };
    },
    between(from, to) {
      const [k, begin] = segment((from + to) / 2);
      const s = segs[k];
      const [a, b] = [parameter(k, from - begin), parameter(k, to - begin)];
      const [p0, p3] = [cubicPoint(s.p0, s.p1, s.p2, s.p3, a), cubicPoint(s.p0, s.p1, s.p2, s.p3, b)];
      const [d0, d3] = [cubicDerivative(s.p0, s.p1, s.p2, s.p3, a), cubicDerivative(s.p0, s.p1, s.p2, s.p3, b)];
      const w = (b - a) / 3;
      return { p0, p1: [p0[0] + d0[0] * w, p0[1] + d0[1] * w], p2: [p3[0] - d3[0] * w, p3[1] - d3[1] * w], p3 };
    },
  };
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

/**
 * Split a polyline into dashes (dash/gap lengths in pixels, offset shifts the pattern).
 * A pattern that would need more than `most` dashes gets coarser.
 */
export function dashPolyline(pts: Vec2[], dash: number, gap: number, offset = 0, most = Infinity): Vec2[][] {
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
  if (isStraight(s)) {
    const mid = lerp(s.p0, s.p3);
    return [
      { p0: s.p0, p1: s.p0, p2: mid, p3: mid },
      { p0: mid, p1: mid, p2: s.p3, p3: s.p3 },
    ];
  }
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

/** The path in another space. */
export function projectPath(path: PathValue, m: Mat2D): PathValue {
  return transformPath(path, (p) => apply(m, p), (v) => applyVector(m, v));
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

interface Curve {
  p1: number[];
  p2: number[];
  table: ArcLengthTable;
  /** What it was made of. */
  of: number[][];
}

const curves = new WeakMap<number[], Curve>();
const same = (a: number[], b: number[]) => a === b || (a.length === b.length && a.every((v, i) => v === b[i]));

/** The curve between two keyframes. It is measured once, because it is asked for on every frame. */
function curveBetween(p0: number[], out: number[], inn: number[], p3: number[]): Curve {
  const known = curves.get(p0);
  if (known && same(known.of[0], p0) && same(known.of[1], out) && same(known.of[2], inn) && same(known.of[3], p3)) return known;
  const p1 = p0.map((v, k) => v + (out[k] ?? 0));
  const p2 = p3.map((v, k) => v + (inn[k] ?? 0));
  const curve = { p1, p2, table: buildArcLengthTableN(p0, p1, p2, p3), of: [p0, out, inn, p3].map((v) => [...v]) };
  curves.set(p0, curve);
  return curve;
}

/** Unit vector along the curve between two keyframes, at a fraction of its length. */
export function spatialDirection(p0: number[], out: number[], inn: number[], p3: number[], fraction: number): number[] {
  const { p1, p2, table } = curveBetween(p0, out, inn, p3);
  const t = arcFractionToT(table, fraction);
  const unit = (d: number[]) => {
    const l = Math.hypot(...d);
    return l > 1e-9 ? d.map((v) => v / l) : null;
  };
  const mt = 1 - t;
  const [a, b] = [cubicPointN(p0, p1, p2, p3, Math.max(0, t - 1e-3)), cubicPointN(p0, p1, p2, p3, Math.min(1, t + 1e-3))];
  return unit(p0.map((_, k) => mt * mt * (p1[k] - p0[k]) + 2 * mt * t * (p2[k] - p1[k]) + t * t * (p3[k] - p2[k]))) ?? unit(b.map((v, k) => v - a[k])) ?? p0.map(() => 0);
}

/** Spatial interpolation helper for motion paths: point on segment by eased fraction of arc length. Easings that overshoot go straight on. */
export function spatialSegmentPoint(p0: number[], out: number[], inn: number[], p3: number[], fraction: number): number[] {
  const { p1, p2, table } = curveBetween(p0, out, inn, p3);
  const point = cubicPointN(p0, p1, p2, p3, arcFractionToT(table, fraction));
  const past = fraction < 0 ? fraction : fraction > 1 ? fraction - 1 : 0;
  if (!past) return point;
  const d = spatialDirection(p0, out, inn, p3, fraction);
  return point.map((v, k) => v + d[k] * past * table.total);
}

/** Handles that divide the curve between two keyframes at a fraction of its length, without changing it. */
export function splitSpatial(p0: number[], out: number[], inn: number[], p3: number[], fraction: number): { before: Handles; after: Handles } {
  const { p1, p2, table } = curveBetween(p0, out, inn, p3);
  const t = arcFractionToT(table, Math.min(1, Math.max(0, fraction)));
  const mix = (a: number[], b: number[]) => a.map((v, k) => v + (b[k] - v) * t);
  const minus = (a: number[], b: number[]) => a.map((v, k) => v - b[k]);
  const [a, b, c] = [mix(p0, p1), mix(p1, p2), mix(p2, p3)];
  const [d, e] = [mix(a, b), mix(b, c)];
  const mid = mix(d, e);
  return { before: { o: minus(a, p0), i: minus(d, mid) }, after: { o: minus(e, mid), i: minus(c, p3) } };
}

/* ------------------------------------------------------------------ round curves */

export interface Handles {
  i: number[];
  o: number[];
}

/**
 * Handles that lead a curve through points in arcs, like a pencil would. The direction in a
 * point is that of the circle through it and its two neighbors; points on a circle give the
 * circle. Works in any number of dimensions.
 */
export function roundHandles(points: readonly (readonly number[])[], closed: boolean): Handles[] {
  const n = points.length;
  const none = () => (points[0] ?? []).map(() => 0);
  const minus = (a: readonly number[], b: readonly number[]) => a.map((v, k) => v - b[k]);
  const dot = (a: number[], b: number[]) => a.reduce((sum, v, k) => sum + v * b[k], 0);
  const legs = points.map((p, k) => {
    const way = closed || k < n - 1 ? minus(points[(k + 1) % n], p) : none();
    const length = Math.hypot(...way);
    return { length, u: length > 1e-9 ? way.map((v) => v / length) : none() };
  });
  const directions = points.map((_, k) => {
    const before = closed ? legs[(k + n - 1) % n] : (legs[k - 1] ?? { length: 0, u: none() });
    const after = legs[k];
    const d = before.u.map((v, j) => v * after.length + after.u[j] * before.length);
    const l = Math.hypot(...d);
    return l > 1e-9 ? d.map((v) => v / l) : null;
  });
  // the ends of an open curve bend like the rest of their arc
  const mirrored = (d: number[] | null, u: number[]) => (d ? u.map((v, k) => 2 * dot(d, u) * v - d[k]) : u);
  if (!closed && n > 1) {
    directions[0] = mirrored(directions[1], legs[0].u);
    directions[n - 1] = mirrored(n > 2 ? directions[n - 2] : null, legs[n - 2].u);
  }
  const handle = (d: number[] | null, leg: { length: number; u: number[] }, sign: number) => {
    if (!d || !leg.length) return none();
    const k = (2 * leg.length) / (3 * (1 + Math.max(0, dot(d, leg.u))));
    return d.map((v) => sign * v * k);
  };
  return points.map((_, k) => ({
    i: closed || k > 0 ? handle(directions[k], legs[(k + n - 1) % n], -1) : none(),
    o: closed || k < n - 1 ? handle(directions[k], legs[k], 1) : none(),
  }));
}

/** A round curve through points. */
export function curvePath(points: readonly Vec2[], closed = false): PathValue {
  const handles = roundHandles(points, closed);
  return { closed, vertices: points.map((p, k) => ({ p: [p[0], p[1]], i: handles[k].i as Vec2, o: handles[k].o as Vec2 })) };
}

const isCorner = (v: PathVertex) => !v.i[0] && !v.i[1] && !v.o[0] && !v.o[1];

/** Make a corner of a path round, or a round place a corner. */
export function toggleCorner(path: PathValue, index: number): PathValue {
  const out = clonePath(path);
  const v = out.vertices[index];
  if (!v) return out;
  const handles = isCorner(v) ? roundHandles(path.vertices.map((x) => x.p), path.closed)[index] : { i: [0, 0], o: [0, 0] };
  v.i = handles.i as Vec2;
  v.o = handles.o as Vec2;
  return out;
}

const EVEN = 0.02;

/** Whether the handles of a vertex lie in one line, so that the curve has no corner there. */
export function isSmooth(v: PathVertex): boolean {
  const [a, b] = [len2(v.i), len2(v.o)];
  return a > 1e-6 && b > 1e-6 && v.i[0] * v.o[0] + v.i[1] * v.o[1] < 0 && Math.abs(v.i[0] * v.o[1] - v.i[1] * v.o[0]) <= EVEN * a * b;
}

/**
 * Move a vertex or one of its handles. When the handles lie in one line they stay in one,
 * unless `free` breaks them. A vertex that is moved with `free` stays: new handles are
 * pulled out of it. `snap` moves along one axis, and turns handles in steps of 45°.
 */
export function dragVertex(path: PathValue, index: number, part: 'p' | 'i' | 'o', delta: Vec2, { free = false, snap = false } = {}): PathValue {
  const out = clonePath(path);
  const v = out.vertices[index];
  if (!v) return out;
  const straight = (d: Vec2): Vec2 => {
    if (!snap) return d;
    const [step, l] = [Math.PI / 4, len2(d)];
    const a = Math.round(Math.atan2(d[1], d[0]) / step) * step;
    return [Math.cos(a) * l, Math.sin(a) * l];
  };
  if (part === 'p') {
    if (free) {
      v.o = straight(delta);
      v.i = [-v.o[0], -v.o[1]];
    } else {
      const [x, y] = snap ? (Math.abs(delta[0]) > Math.abs(delta[1]) ? [delta[0], 0] : [0, delta[1]]) : delta;
      v.p = [v.p[0] + x, v.p[1] + y];
    }
    return out;
  }
  const smooth = isSmooth(v);
  const other = part === 'i' ? 'o' : 'i';
  v[part] = straight([v[part][0] + delta[0], v[part][1] + delta[1]]);
  const l = len2(v[part]);
  if (smooth && !free && l > 1e-6) {
    const k = -len2(v[other]) / l;
    v[other] = [v[part][0] * k, v[part][1] * k];
  }
  return out;
}

/** Add a vertex on a segment, at a parameter from 0 to 1. The path keeps its shape. */
export function insertVertex(path: PathValue, segment: number, t: number): PathValue {
  const segs = pathSegments(path);
  const s = segs[segment];
  if (!s) return clonePath(path);
  return segmentsToPath([...segs.slice(0, segment), ...splitSegment(s, t), ...segs.slice(segment + 1)], path.closed);
}

/** Take a vertex out of a path. The rest keeps its handles; at least two vertices stay. */
export function removeVertex(path: PathValue, index: number): PathValue {
  const out = clonePath(path);
  if (out.vertices.length > 2) out.vertices.splice(index, 1);
  return out;
}

/** A path with numbers that are short to write. */
export function tidyPath(path: PathValue, decimals = 3): PathValue {
  const k = 10 ** decimals;
  const short = (v: Vec2): Vec2 => [Math.round(v[0] * k) / k + 0, Math.round(v[1] * k) / k + 0];
  return { closed: path.closed, vertices: path.vertices.map((v) => ({ p: short(v.p), i: short(v.i), o: short(v.o) })) };
}

/** The place on a path that is closest to a point: the segment, the parameter on it, and how far away it is. */
export function nearestOnPath(path: PathValue, point: Vec2): { segment: number; t: number; distance: number } | null {
  let best: { segment: number; t: number; distance: number } | null = null;
  pathSegments(path).forEach((seg, segment) => {
    const s = isStraight(seg) ? even(seg) : seg;
    const away = (t: number) => {
      const p = cubicPoint(s.p0, s.p1, s.p2, s.p3, t);
      return Math.hypot(p[0] - point[0], p[1] - point[1]);
    };
    let [t, distance] = [0, Infinity];
    for (let i = 0; i <= 40; i++) if (away(i / 40) < distance) [t, distance] = [i / 40, away(i / 40)];
    for (let step = 1 / 80; step > 1e-4; step /= 2) for (const x of [t - step, t + step]) if (x >= 0 && x <= 1 && away(x) < distance) [t, distance] = [x, away(x)];
    if (!best || distance < best.distance) best = { segment, t, distance };
  });
  return best;
}

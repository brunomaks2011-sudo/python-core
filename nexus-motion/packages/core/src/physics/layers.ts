/** Layers as bodies, and the keyframes that make them move like those. */
import * as Mat from '../math/matrix';
import { boxAround, boxCorners, layerOutline, shapeCopies, type Surroundings } from '../animation/bounds';
import type { CompositionEvaluator } from '../animation/evaluator';
import { fitKeyframes, trimKeyframes } from '../animation/fit';
import { flattenPath } from '../math/path';
import { degToRad, radToDeg, rotate2, type Vec2 } from '../math/vec';
import type { Keyframe, Layer } from '../model/types';
import { shapePath } from '../registry/shapes';
import { centerOf, convexHull, fewerCorners, growHull, reachOf, type BodyShape } from './shape';
import type { Piece, Place, Track } from './world';

export interface LayerBody {
  shape: BodyShape;
  /** The center of mass in the coordinates of the composition when it was made. */
  center: Vec2;
  /** The time of the composition for which it was made. */
  made: number;
  /** One of the short pieces of a line. */
  piece?: Omit<Piece, 'of'>;
}

export interface BodyForm {
  /** By itself a layer is as its outline, without dents. */
  shape?: 'circle' | 'box';
  /** In pixels of the composition: the diameter, or width and height. */
  size?: number | Vec2;
}

/** Where the anchor of a layer is in the composition. */
function anchorOf(ev: CompositionEvaluator, layer: Layer, time: number): Vec2 {
  const parent = ev.transformParent(layer);
  const { position } = ev.transform(layer, time);
  return parent ? Mat.apply(ev.worldMatrix(parent, time), position) : position;
}

/** How far a layer is turned on screen in radians, also while it has no size, and which way what is in it turns. */
function turnOf(ev: CompositionEvaluator, layer: Layer | undefined, time: number): { angle: number; way: number } {
  const chain: Layer[] = [];
  for (let l = layer; l && !chain.includes(l); l = ev.transformParent(l)) chain.unshift(l);
  let [angle, way] = [0, 1];
  for (const l of chain) {
    const { rotation, heading, scale } = ev.transform(l, time);
    angle += way * degToRad(rotation + heading);
    if (scale[0] * scale[1] < 0) way = -way;
  }
  return { angle, way };
}

/** The moment between two others at which a layer is largest: one that pops up is solid from the beginning. */
function largest(ev: CompositionEvaluator, layer: Layer, from: number, to: number, around: Surroundings): number {
  const times = Array.from({ length: 17 }, (_, k) => from + ((to - from) * k) / 16);
  const area = (m: Mat.Mat2D) => Math.abs(m.a * m.d - m.b * m.c);
  const first = area(ev.worldMatrix(layer, from));
  const steady = layer.type !== 'group' && !Object.values(layer.props).some((p) => p.keyframes?.length) && times.every((t) => Math.abs(area(ev.worldMatrix(layer, t)) - first) <= 1e-4 * first);
  if (steady) return from;
  let [best, most] = [from, 0];
  for (const t of times) {
    const hull = convexHull(layerOutline(ev, layer, t, around));
    const size = hull.length > 2 ? centerOf(hull).area : 0;
    if (size > most * 1.001) [best, most] = [t, size];
  }
  return best;
}

/** The radius of a layer that is a circle and not stretched to one side. */
function roundness(ev: CompositionEvaluator, layer: Layer, time: number): number | null {
  if (layer.type !== 'shape') return null;
  const p = ev.props(layer, time);
  const size = p.size as Vec2 | undefined;
  if (p.shape !== 'ellipse' || !Array.isArray(size) || Math.abs(size[0] - size[1]) > 1e-3 || Number(p.repeatCount ?? 1) >= 1.5) return null;
  const { a, b, c, d } = ev.worldMatrix(layer, time);
  const [across, down] = [Math.hypot(a, b), Math.hypot(c, d)];
  if (Math.abs(across - down) > 1e-3 * across || Math.abs(a * c + b * d) > 1e-3 * across * down) return null;
  return (size[0] / 2 + (p.strokeEnabled === true ? Number(p.strokeWidth ?? 6) / 2 : 0)) * across;
}

/**
 * The body of a layer from one time to another, or null when there is nothing to see of it
 * and no size was given. It has one size: the largest that the layer has in this time.
 */
export function layerBody(ev: CompositionEvaluator, layer: Layer, made: number, until: number, around: Surroundings, form: BodyForm = {}): LayerBody | null {
  const at = largest(ev, layer, made, Math.max(made, until), around);
  const turn = turnOf(ev, layer, at).angle;
  const anchor = anchorOf(ev, layer, at);
  // seen from the anchor, without the turn
  const outline = layerOutline(ev, layer, at, around).map((p) => rotate2([p[0] - anchor[0], p[1] - anchor[1]], -turn));
  const box = boxAround(outline);
  const middle: Vec2 = box ? [box.x + box.width / 2, box.y + box.height / 2] : [0, 0];
  const own = roundness(ev, layer, at);
  const { shape = own === null ? undefined : 'circle', size } = form;

  const placed = (center: Vec2, body: BodyShape): LayerBody => {
    const [now, there] = [turnOf(ev, layer, made).angle, anchorOf(ev, layer, made)];
    const [x, y] = rotate2(center, now);
    return { center: [there[0] + x, there[1] + y], made, shape: 'radius' in body ? body : { points: body.points.map((p) => rotate2([p[0] - center[0], p[1] - center[1]], now)) } };
  };
  if (shape === 'circle') {
    // the corners of a picture of a ball do not count
    const radius = size !== undefined ? (Array.isArray(size) ? Math.max(...size) : size) / 2 : (own ?? (box ? Math.max(box.width, box.height) / 2 : 0));
    return radius > 0 ? placed(middle, { radius }) : null;
  }
  const [w, h] = size !== undefined ? (Array.isArray(size) ? size : [size, size]) : box ? [box.width, box.height] : [0, 0];
  if (shape === 'box' || size !== undefined) return w > 0 && h > 0 ? placed(middle, { points: boxCorners({ x: middle[0] - w / 2, y: middle[1] - h / 2, width: w, height: h }) }) : null;
  const hull = convexHull(outline);
  if (hull.length < 3) return null;
  return placed(centerOf(hull).center, { points: fewerCorners(hull) });
}

/** Without the points that are closer than the tolerance to the line between others. */
function simplify(points: Vec2[], tolerance: number): Vec2[] {
  const keep = new Set([0, points.length - 1]);
  const split = (from: number, to: number): void => {
    const [a, b] = [points[from], points[to]];
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const length = Math.hypot(dx, dy);
    let [far, at] = [tolerance, -1];
    for (let k = from + 1; k < to; k++) {
      const [px, py] = [points[k][0] - a[0], points[k][1] - a[1]];
      const off = length > 1e-9 ? Math.abs(px * dy - py * dx) / length : Math.hypot(px, py);
      if (off > far) [far, at] = [off, k];
    }
    if (at < 0) return;
    keep.add(at);
    split(from, at);
    split(at, to);
  };
  split(0, points.length - 1);
  return points.filter((_, k) => keep.has(k));
}

/** Pieces of a line that is thinner or thicker on its sides, in composition coordinates. */
function piecesOf(line: Vec2[], closed: boolean, left: number, right: number, made: number): LayerBody[] {
  const count = closed ? line.length : line.length - 1;
  const way = (k: number): Vec2 | null => {
    if (!closed && (k < 0 || k >= count)) return null;
    const [a, b] = [line[(k + line.length) % line.length], line[(k + 1 + line.length) % line.length]];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
  };
  // a corner of more than 20 degrees is one that can be hit, like a free end
  const bend = (a: Vec2 | null, b: Vec2 | null) => (a && b && a[0] * b[0] + a[1] * b[1] > 0.94 ? Math.abs(a[0] * b[1] - a[1] * b[0]) : 1);
  return Array.from({ length: count }, (_, k): LayerBody => {
    const [a, b, along] = [line[k], line[(k + 1) % line.length], way(k)!];
    const [nx, ny] = [along[1], -along[0]];
    const hull = convexHull([
      [a[0] + nx * left, a[1] + ny * left],
      [b[0] + nx * left, b[1] + ny * left],
      [b[0] - nx * right, b[1] - ny * right],
      [a[0] - nx * right, a[1] - ny * right],
    ]);
    const { center } = centerOf(hull);
    return { shape: { points: hull.map((p): Vec2 => [p[0] - center[0], p[1] - center[1]]) }, center, made, piece: { along, before: bend(way(k - 1), along), after: bend(along, way(k + 1)) } };
  });
}

const MOST_PIECES = 600;

/**
 * What stands in the way of others. It can have dents: things roll along a line that is
 * drawn, and stay inside a ring that is not filled.
 */
export function layerObstacle(ev: CompositionEvaluator, layer: Layer, made: number, until: number, around: Surroundings, form: BodyForm = {}): LayerBody[] {
  const whole = () => {
    const body = layerBody(ev, layer, made, until, around, form);
    return body ? [body] : [];
  };
  if (layer.type !== 'shape' || form.shape || form.size !== undefined) return whole();
  const p = ev.props(layer, made);
  const path = shapePath(p);
  const m = ev.worldMatrix(layer, made);
  const scale = Mat.maxScale(m);
  if (!(scale > 1e-6)) return whole();
  const stroke = p.strokeEnabled === true ? (Number(p.strokeWidth ?? 6) / 2) * scale : 0;
  const filled = p.fillEnabled !== false && path.vertices.length > 2;
  const copies = shapeCopies(p);
  if (filled && copies.length === 1 && roundness(ev, layer, made) !== null) return whole();

  return copies.flatMap((copy): LayerBody[] => {
    const all = flattenPath(path, 3 / scale).map((q) => Mat.apply(m, Mat.apply(copy, q)));
    const points = all.filter((q, k) => !k || Math.hypot(q[0] - all[k - 1][0], q[1] - all[k - 1][1]) > 1e-3);
    const closed = points.length > 2 && (path.closed || filled || Math.hypot(points[0][0] - points[points.length - 1][0], points[0][1] - points[points.length - 1][1]) < 1e-3);
    if (closed && Math.hypot(points[0][0] - points[points.length - 1][0], points[0][1] - points[points.length - 1][1]) < 1e-3) points.pop();
    if (points.length < 2) return [];
    const hull = convexHull(points);
    const area = points.reduce((sum, q, k) => sum + (q[0] * points[(k + 1) % points.length][1] - q[1] * points[(k + 1) % points.length][0]) / 2, 0);
    if (filled && hull.length > 2 && centerOf(hull).area - Math.abs(area) < 0.001 * Math.abs(area) + 1) {
      const { center } = centerOf(hull);
      return [{ shape: { points: fewerCorners(growHull(hull, stroke), 200, 0.01).map((q): Vec2 => [q[0] - center[0], q[1] - center[1]]) }, center, made }];
    }
    let line = simplify(points, 0.01);
    for (let tolerance = 0.02; line.length > MOST_PIECES / copies.length + 4; tolerance *= 2) line = simplify(points, tolerance);
    if (!filled) return piecesOf(line, closed, Math.max(1, stroke), Math.max(1, stroke), made);
    // of something solid the outside counts
    return piecesOf(area < 0 ? line.reverse() : line, true, stroke, 8, made);
  });
}

/** Whether a layer, or something that it follows, moves by itself between two times. */
export function movesBetween(ev: CompositionEvaluator, layer: Layer, from: number, to: number): boolean {
  const first = ev.worldMatrix(layer, from);
  for (let k = 1; k <= 48; k++) if (!Mat.equals(first, ev.worldMatrix(layer, from + ((to - from) * k) / 48), 1e-4)) return true;
  return false;
}

/** The way that its own keyframes take a body, by times of the composition. */
export function layerCourse(ev: CompositionEvaluator, layer: Layer, body: LayerBody): (time: number) => Place {
  const from = turnOf(ev, layer, body.made).angle;
  const anchor = anchorOf(ev, layer, body.made);
  const off: Vec2 = [body.center[0] - anchor[0], body.center[1] - anchor[1]];
  return (time) => {
    const angle = turnOf(ev, layer, time).angle - from;
    const [[x, y], [dx, dy]] = [anchorOf(ev, layer, time), rotate2(off, angle)];
    return { position: [x + dx, y + dy], angle };
  };
}

export interface LayerFrames {
  x: Keyframe<number>[];
  y: Keyframe<number>[];
  rotation: Keyframe<number>[];
}

/** How far keyframes may be from what was calculated, in pixels. */
const TOLERANCE = 0.25;

/** While a body rests nothing is recorded. The same with all moments up to an end, for what rests inside of something that moves. */
function withRests(track: Track, end: number): Track {
  const out: Track = { times: [], x: [], y: [], angle: [], breaks: [] };
  const breaks = new Set(track.breaks);
  track.times.forEach((time, k) => {
    if (breaks.has(k)) out.breaks.push(out.times.length);
    const last = k === track.times.length - 1;
    const rest = (last ? Math.max(time, end) : track.times[k + 1]) - time;
    const steps = rest > 0.02 ? Math.ceil(rest * 120) : 1;
    for (let n = 0; n < steps + (last && rest ? 1 : 0); n++) {
      out.times.push(time + (rest * n) / steps);
      for (const c of ['x', 'y', 'angle'] as const) out[c].push(track[c][k]);
    }
  });
  return out;
}

/**
 * Keyframes that make a layer move like its body did, in the time of the layer and the
 * space of its parent. `ev` knows the layers as they were when the body was made, `now` how
 * the parent moves. The world began at the time `start` of the composition and ended at `end`.
 */
export function layerFrames(ev: CompositionEvaluator, now: CompositionEvaluator, layer: Layer, body: LayerBody, recorded: Track, start: number, end: number): LayerFrames {
  const parent = now.transformParent(layer);
  const steady = !parent || !movesBetween(now, parent, start, end);
  const track = steady ? recorded : withRests(recorded, end - start);
  const from = turnOf(ev, layer, body.made).angle;
  const anchor = anchorOf(ev, layer, body.made);
  const off: Vec2 = [anchor[0] - body.center[0], anchor[1] - body.center[1]];
  let into = Mat.identity();
  let turned = { angle: 0, way: 1 };
  const [times, xs, ys, angles]: number[][] = [[], [], [], []];
  track.times.forEach((t, k) => {
    const time = start + t;
    if (parent && (!k || !steady)) {
      const m = now.worldMatrix(parent, time);
      // while a parent has no size nothing in it can be seen, wherever it is
      if (Math.abs(m.a * m.d - m.b * m.c) > 1e-9 || !k) into = Mat.invert(m);
      turned = turnOf(now, parent, time);
    }
    const [ox, oy] = rotate2(off, track.angle[k]);
    const [x, y] = Mat.apply(into, [track.x[k] + ox, track.y[k] + oy]);
    times.push(ev.localTime(layer, time));
    xs.push(x);
    ys.push(y);
    angles.push(radToDeg(turned.way * (from + track.angle[k] - turned.angle)));
  });
  const scale = Mat.maxScale(into) || 1;
  // at the rim of the body as far off as in its middle
  const turn = Math.min(1, radToDeg(TOLERANCE / Math.max(1, reachOf(body.shape))));
  const frames = (values: number[], tolerance: number) => trimKeyframes(fitKeyframes(times, values, { tolerance, breaks: track.breaks }), tolerance);
  return { x: frames(xs, TOLERANCE * scale), y: frames(ys, TOLERANCE * scale), rotation: frames(angles, turn) };
}

/** Keyframes for the rotation of a layer that turns into the direction of its movement, for when it no longer does so by itself. */
export function headingFrames(ev: CompositionEvaluator, layer: Layer, from: number, to: number): Keyframe<number>[] {
  const count = Math.max(1, Math.min(20_000, Math.round((to - from) * Math.max(60, ev.comp.fps))));
  const [times, values, breaks]: number[][] = [[], [], []];
  for (let k = 0; k <= count; k++) {
    const time = from + ((to - from) * k) / count;
    const { rotation, heading } = ev.transform(layer, time);
    const last = values[k - 1] ?? rotation + heading;
    const value = rotation + heading + 360 * Math.round((last - rotation - heading) / 360);
    if (Math.abs(value - last) > 10) breaks.push(k - 1, k);
    times.push(ev.localTime(layer, time));
    values.push(value);
  }
  return trimKeyframes(fitKeyframes(times, values, { tolerance: 0.25, breaks }), 0.25);
}

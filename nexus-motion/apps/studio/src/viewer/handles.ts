/**
 * Handles of 3D objects. Each arrow, square and ring changes one number of a property: the
 * others keep their values, and a ring can be turned more than once.
 */
import { Mat, Space, radToDeg, roundTo as round, type Mat2D, type Vec2, type Vec3 } from '@nexus/core';
import type { ObjectPlace, SceneView, Sight } from '@nexus/engine';

type Axis = 0 | 1 | 2;
export type Handle = { move: 'position' | 'rotation' | 'scale'; axis: Axis } | { move: 'free' } | { move: 'target' };

/** Distances from the middle of the object, in pixels of the screen. */
export const ARROW = 76;
export const SQUARE = 48;
export const RING = 94;

export interface HandleDrag {
  label: string;
  prop: 'position' | 'rotation' | 'scale' | 'target';
  /** The value of the property when the pointer is at a point of the layer. Null where nothing can be said. */
  at(point: Vec2, shift: boolean): Vec3 | null;
}

export const middle = (place: ObjectPlace): Vec3 => Space.column(place.matrix, 3);

/** Size of a pixel of the screen at the object, in units of the scene. */
export const pixelAt = (view: SceneView, place: ObjectPlace, layer: Mat2D, zoom: number): number => view.pixel(middle(place)) / (Mat.scaleFactor(layer) * zoom || 1);

const unit = (i: Axis): Vec3 => [i === 0 ? 1 : 0, i === 1 ? 1 : 0, i === 2 ? 1 : 0];

/** What the arrow (or square) shows: the way on which the number moves (or stretches) the object. */
export function axisOf(place: ObjectPlace, kind: 'position' | 'scale', i: Axis): Vec3 {
  return Space.normalize(kind === 'position' ? Space.vector(place.parent, unit(i)) : Space.column(place.matrix, i));
}

/** How far along the line through `p` a line of sight passes it, measured in `a`. */
function along(p: Vec3, a: Vec3, s: Sight): number | null {
  const w = Space.sub(s.from, p);
  const [aa, as] = [Space.dot(a, a), Space.dot(a, s.along)];
  const d = aa - as * as;
  // looking down the line
  if (d <= 1e-4 * aa) return null;
  return (Space.dot(a, w) - as * Space.dot(s.along, w)) / d;
}

/** Where a line of sight meets the plane through `p` that `n` stands on. */
function onPlane(p: Vec3, n: Vec3, s: Sight): Vec3 | null {
  const k = Space.dot(n, s.along);
  if (Math.abs(k) < 1e-6) return null;
  const t = Space.dot(n, Space.sub(p, s.from)) / k;
  return t > 0 ? Space.add(s.from, Space.scale(s.along, t)) : null;
}

const tidy = (v: Vec3): Vec3 => [round(v[0], 1000), round(v[1], 1000), round(v[2], 1000)];

/**
 * Start to pull at a handle. `values` are those of the object now, `start` is where the
 * pointer is and `px` comes from `pixelAt`. Free moves keep the distance to the viewer;
 * `grabbed` is the point of the scene that was taken.
 */
export function pull(handle: Handle, view: SceneView, place: ObjectPlace, values: Record<string, unknown>, start: Vec2, px: number, grabbed?: Vec3): HandleDrag | null {
  const value = (key: string, d: Vec3): Vec3 => (Array.isArray(values[key]) && values[key].length === 3 ? (values[key] as Vec3) : d);
  const at = middle(place);
  const first = view.sight(start);

  if (handle.move === 'free' || handle.move === 'target') {
    const target = handle.move === 'target';
    const p = grabbed ?? (target ? place.target : at);
    const from = p && onPlane(p, view.back, first);
    if (!p || !from) return null;
    const before = value(target ? 'target' : 'position', [0, 0, 0]);
    return {
      label: target ? 'Aim light' : 'Move 3D object',
      prop: target ? 'target' : 'position',
      at([x, y], shift) {
        const level = Math.abs(x - start[0]) > Math.abs(y - start[1]);
        const now = onPlane(p, view.back, view.sight(!shift ? [x, y] : level ? [x, start[1]] : [start[0], y]));
        if (!now) return null;
        const way = Space.sub(now, from);
        return tidy(Space.add(before, target ? way : Space.unvector(place.parent, way)));
      },
    };
  }

  const i = handle.axis;
  if (handle.move === 'position') {
    const before = value('position', [0, 0, 0]);
    // as long as one unit of the number
    const a = Space.vector(place.parent, unit(i));
    const from = along(at, a, first);
    if (from === null) return null;
    return {
      label: 'Move 3D object',
      prop: 'position',
      at(point) {
        const now = along(at, a, view.sight(point));
        if (now === null) return null;
        const v: Vec3 = [...before];
        v[i] = round(before[i] + now - from, 1000);
        return v;
      },
    };
  }

  if (handle.move === 'scale') {
    const before = value('scale', [1, 1, 1]);
    const a = axisOf(place, 'scale', i);
    const from = along(at, a, first);
    if (from === null) return null;
    return {
      label: 'Scale 3D object',
      prop: 'scale',
      at(point, shift) {
        const now = along(at, a, view.sight(point));
        if (now === null) return null;
        const k = Math.max(0.01, 1 + (now - from) / (SQUARE * px));
        return tidy(before.map((n, j) => (shift || j === i ? n * k : n)) as Vec3);
      },
    };
  }

  const before = value('rotation', [0, 0, 0]);
  const n = place.turns[i];
  const mirrored = Space.determinant(place.parent) < 0 ? -1 : 1;
  const turned = (rad: number, shift: boolean): Vec3 => {
    const v: Vec3 = [...before];
    const deg = before[i] + radToDeg(rad) * mirrored;
    v[i] = shift ? Math.round(deg / 15) * 15 : round(deg, 10);
    return v;
  };
  const eye = Space.normalize(Space.sub(view.at, at));
  const result = { label: 'Rotate 3D object', prop: 'rotation' as const };
  const from = onPlane(at, n, first);
  if (from && Math.abs(Space.dot(n, eye)) > 0.2) {
    let last = Space.sub(from, at);
    let sum = 0;
    return {
      ...result,
      at(point, shift) {
        const hit = onPlane(at, n, view.sight(point));
        if (hit) {
          const now = Space.sub(hit, at);
          sum += Math.atan2(Space.dot(n, Space.cross(last, now)), Space.dot(last, now));
          last = now;
        }
        return turned(sum, shift);
      },
    };
  }
  // seen from the side a ring is a line: what counts is the way along it
  const front = Space.normalize(Space.sub(eye, Space.scale(n, Space.dot(eye, n))));
  const ahead = Space.scale(Space.cross(n, front), px);
  const [a, b] = [view.project(at), view.project(Space.add(at, ahead))];
  if (!a || !b) return null;
  const way: Vec2 = [b[0] - a[0], b[1] - a[1]];
  const size2 = way[0] ** 2 + way[1] ** 2;
  if (!size2) return null;
  return { ...result, at: ([x, y], shift) => turned(((x - start[0]) * way[0] + (y - start[1]) * way[1]) / size2 / RING, shift) };
}

/** Move the camera and what it looks at, so that the point under the pointer stays under it. */
export function panned(view: SceneView, position: Vec3, target: Vec3, start: Vec2): (point: Vec2) => [Vec3, Vec3] | null {
  const from = onPlane(target, view.back, view.sight(start));
  return (point) => {
    const now = onPlane(target, view.back, view.sight(point));
    if (!from || !now) return null;
    const way = Space.sub(from, now);
    return [tidy(Space.add(position, way)), tidy(Space.add(target, way))];
  };
}

/** The outlines of shape layers. */
import { ellipsePath, isPathValue, polygonPath, rectPath, starPath } from '../math/path';
import type { Vec2 } from '../math/vec';
import type { PathValue, PropValue } from '../model/types';

const num = (v: PropValue | undefined, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const vec = (v: PropValue | undefined, d: Vec2): Vec2 => (Array.isArray(v) && typeof v[0] === 'number' ? [Number(v[0]), Number(v[1])] : d);

/** The outline of a shape layer with these values of its properties, around the middle of the layer. */
export function shapePath(p: Readonly<Record<string, PropValue>>): PathValue {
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

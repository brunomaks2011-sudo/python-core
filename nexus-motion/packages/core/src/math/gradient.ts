/** Gradients of a few evenly spread colours. */
import { mixColors, type RGBA } from './color';
import { degToRad, type Vec2 } from './vec';

export const MAX_GRADIENT_COLORS = 5;

export type GradientKind = 'linear' | 'radial';

/**
 * Where a gradient that fits a shape begins and ends: a linear one runs from rim to rim through
 * the middle of the shape, a radial one from the middle to the rim.
 */
export function gradientSpan(kind: GradientKind, box: { x: number; y: number; width: number; height: number }, degrees = 0, round = false): [Vec2, Vec2] {
  const [rx, ry] = [box.width / 2, box.height / 2];
  const [cx, cy] = [box.x + rx, box.y + ry];
  if (kind === 'radial') return [[cx, cy], [cx + Math.max(rx, ry), cy]];
  const a = degToRad(degrees);
  const [dx, dy] = [Math.cos(a), Math.sin(a)];
  const half = round ? Math.hypot(rx * dx, ry * dy) : Math.abs(rx * dx) + Math.abs(ry * dy);
  return [[cx - dx * half, cy - dy * half], [cx + dx * half, cy + dy * half]];
}

/**
 * The colour of a gradient at `t` (0..1). `offset` moves the colours along; what leaves at one end
 * comes back mirrored at the other, so 2 is a full round.
 */
export function gradientColor(colors: readonly RGBA[], t: number, offset = 0): RGBA {
  const n = colors.length - 1;
  if (n < 1) return colors[0] ?? [0, 0, 0, 0];
  const u = Math.max(0, Math.min(1, t)) - offset;
  const at = (1 - Math.abs(1 - (u - Math.floor(u / 2) * 2))) * n;
  const i = Math.min(n - 1, Math.floor(at));
  return mixColors(colors[i], colors[i + 1], at - i);
}

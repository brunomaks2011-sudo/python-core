/** Where bodies touch, or will within the next moment. */

/** The outline of a body where it is now. */
export interface Outline {
  x: number;
  y: number;
  /** 0 for polygons. */
  radius: number;
  /** Corners, and the directions that the edges from them to the next ones face. */
  px: Float64Array;
  py: Float64Array;
  nx: Float64Array;
  ny: Float64Array;
}

export interface Touch {
  x: number;
  y: number;
  /** The distance between both, negative where they overlap. */
  gap: number;
  /** The same corner or edge as a moment ago has the same number. */
  id: number;
}

export interface Manifold {
  /** From the first body to the second. */
  nx: number;
  ny: number;
  touches: Touch[];
}

/** The edge of a polygon that is farthest from another one, and how far. */
function farthestEdge(a: Outline, b: Outline): [edge: number, gap: number] {
  let [best, most] = [0, -Infinity];
  for (let i = 0; i < a.px.length; i++) {
    const [nx, ny] = [a.nx[i], a.ny[i]];
    const d = nx * a.px[i] + ny * a.py[i];
    let least = Infinity;
    for (let j = 0; j < b.px.length; j++) {
      const s = nx * b.px[j] + ny * b.py[j];
      if (s < least) least = s;
    }
    if (least - d > most) [best, most] = [i, least - d];
  }
  return [best, most];
}

function polygons(a: Outline, b: Outline, reach: number): Manifold | null {
  const [edgeA, gapA] = farthestEdge(a, b);
  if (gapA > reach) return null;
  const [edgeB, gapB] = farthestEdge(b, a);
  if (gapB > reach) return null;
  // the edge that both meet at; a little preference keeps it the same from moment to moment
  const swap = gapB > gapA + 0.1;
  const [one, other, edge] = swap ? [b, a, edgeB] : [a, b, edgeA];
  const [nx, ny] = [one.nx[edge], one.ny[edge]];
  // the edge of the other one that faces it
  let [facing, least] = [0, Infinity];
  for (let j = 0; j < other.px.length; j++) {
    const s = other.nx[j] * nx + other.ny[j] * ny;
    if (s < least) [facing, least] = [j, s];
  }
  const next = (edge + 1) % one.px.length;
  const [tx, ty] = [-ny, nx];
  const from = tx * one.px[edge] + ty * one.py[edge];
  const to = tx * one.px[next] + ty * one.py[next];
  const ends = [facing, (facing + 1) % other.px.length].map((j) => ({ x: other.px[j], y: other.py[j], along: tx * other.px[j] + ty * other.py[j], j }));
  const [lo, hi] = ends[0].along < ends[1].along ? ends : [ends[1], ends[0]];
  if (hi.along < from || lo.along > to) return null;
  // the part of it that is in front of the first edge
  const cut = (at: number) => {
    const u = hi.along - lo.along > 1e-9 ? (at - lo.along) / (hi.along - lo.along) : 0;
    return { x: lo.x + (hi.x - lo.x) * u, y: lo.y + (hi.y - lo.y) * u };
  };
  const d = nx * one.px[edge] + ny * one.py[edge];
  const touches: Touch[] = [];
  const add = (p: { x: number; y: number }, corner: number) => {
    const gap = nx * p.x + ny * p.y - d;
    if (gap <= reach) touches.push({ x: p.x - (nx * gap) / 2, y: p.y - (ny * gap) / 2, gap, id: ((swap ? 1 : 0) << 20) | (edge << 10) | corner });
  };
  add(lo.along < from ? cut(from) : lo, lo.j * 4 + (lo.along < from ? 1 : 0));
  if (hi.along - lo.along > 1e-6) add(hi.along > to ? cut(to) : hi, hi.j * 4 + (hi.along > to ? 2 : 0));
  return touches.length ? { nx: swap ? -nx : nx, ny: swap ? -ny : ny, touches } : null;
}

function polygonAndCircle(a: Outline, b: Outline, reach: number): Manifold | null {
  let [edge, most] = [0, -Infinity];
  for (let i = 0; i < a.px.length; i++) {
    const s = a.nx[i] * (b.x - a.px[i]) + a.ny[i] * (b.y - a.py[i]);
    if (s > most) [edge, most] = [i, s];
  }
  if (most > b.radius + reach) return null;
  const next = (edge + 1) % a.px.length;
  let [nx, ny, distance] = [a.nx[edge], a.ny[edge], most];
  const along = -ny * (b.x - a.px[edge]) + nx * (b.y - a.py[edge]);
  const length = Math.hypot(a.px[next] - a.px[edge], a.py[next] - a.py[edge]);
  const corner = along < 0 ? edge : along > length ? next : -1;
  if (corner >= 0 && most > 1e-9) {
    const [dx, dy] = [b.x - a.px[corner], b.y - a.py[corner]];
    distance = Math.hypot(dx, dy);
    if (distance > b.radius + reach) return null;
    [nx, ny] = [dx / distance, dy / distance];
  }
  const gap = distance - b.radius;
  const at = b.radius + gap / 2;
  return { nx, ny, touches: [{ x: b.x - nx * at, y: b.y - ny * at, gap, id: 0 }] };
}

/** Where two bodies touch or are closer than `reach`. */
export function collide(a: Outline, b: Outline, reach: number): Manifold | null {
  if (a.radius && b.radius) {
    const [dx, dy] = [b.x - a.x, b.y - a.y];
    const distance = Math.hypot(dx, dy);
    const gap = distance - a.radius - b.radius;
    if (gap > reach) return null;
    // one right on the other: any direction will do
    const [nx, ny] = distance > 1e-9 ? [dx / distance, dy / distance] : [0, -1];
    const at = a.radius + gap / 2;
    return { nx, ny, touches: [{ x: a.x + nx * at, y: a.y + ny * at, gap, id: 0 }] };
  }
  if (b.radius) return polygonAndCircle(a, b, reach);
  if (a.radius) {
    const m = polygonAndCircle(b, a, reach);
    return m && { nx: -m.nx, ny: -m.ny, touches: m.touches };
  }
  return polygons(a, b, reach);
}

/** Where a body touches a wall that lets nothing through against the direction it faces. */
export function collideWall(wall: { nx: number; ny: number; at: number }, b: Outline, reach: number): Manifold | null {
  const { nx, ny, at } = wall;
  if (b.radius) {
    const gap = nx * b.x + ny * b.y - at - b.radius;
    const d = b.radius + gap / 2;
    return gap > reach ? null : { nx, ny, touches: [{ x: b.x - nx * d, y: b.y - ny * d, gap, id: 0 }] };
  }
  const n = b.px.length;
  const gap = (k: number) => nx * b.px[k] + ny * b.py[k] - at;
  let first = 0;
  for (let k = 1; k < n; k++) if (gap(k) < gap(first)) first = k;
  if (gap(first) > reach) return null;
  const [before, after] = [(first + n - 1) % n, (first + 1) % n];
  const second = gap(before) < gap(after) ? before : after;
  const touches: Touch[] = [];
  for (const k of [first, second]) if (gap(k) <= reach) touches.push({ x: b.px[k] - (nx * gap(k)) / 2, y: b.py[k] - (ny * gap(k)) / 2, gap: gap(k), id: k });
  return { nx, ny, touches };
}

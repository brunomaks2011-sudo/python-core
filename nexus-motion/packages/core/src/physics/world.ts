/**
 * Rigid bodies in two dimensions that fall, bounce, slide, roll and pile up.
 *
 * The whole movement is calculated at once, in small steps of the same length, so the same
 * input always gives the same result. Nothing here knows about layers: positions are in
 * pixels, y points down, times in seconds, angles in radians.
 *
 * In every step bodies that touch, or would within the step, push each other away until
 * none moves into another (sequential impulses, with those of the step before as a start).
 * Bounces take place at their exact moment within the step, so that a ball reaches the same
 * height again and touches the floor without going through it.
 */
import { rotate2, type Vec2 } from '../math/vec';
import { collide, collideWall, type Manifold, type Outline } from './contact';
import { areaOf, inertiaOf, reachOf, type BodyShape } from './shape';

export interface BodySpec {
  shape: BodyShape;
  /** Of the center of mass. */
  position: Vec2;
  velocity?: Vec2;
  /** Radians per second. */
  spin?: number;
  /** Compared with other bodies of its size. */
  mass?: number;
  /** How much of its speed is left after a collision, 0 to 1. */
  bounce?: number;
  friction?: number;
  /** Nothing can push it. */
  fixed?: boolean;
  /** When it is there at all, and when it is let go. Until then it stays where it is, and holds others like something fixed. */
  enters?: number;
  leaves?: number;
  released?: number;
  /** The way it goes by itself until it is let go, or for good when it is fixed. It goes on with the speed that it has then. */
  course?: (time: number) => Place;
  /** It is only one of the pieces of something longer. */
  piece?: Piece;
  /** Nothing touches it, but links can hold it. */
  ghost?: boolean;
}

export interface Place {
  position: Vec2;
  angle: number;
}

/**
 * A short piece of a line or an outline. Where the next piece goes on smoothly there is no
 * end that anything could hit, and what rolls from one to the other does not bounce.
 */
export interface Piece {
  /** Pieces with the same number belong together. */
  of: number;
  /** The direction from its beginning to its end, 1 long. */
  along: Vec2;
  /** The sine of the angle to the piece before it, and to the one after it. 1 when there is none. */
  before: number;
  after: number;
}

/** What nothing gets behind: all p with p · normal < at. */
export interface Wall {
  normal: Vec2;
  at: number;
}

/** Two bodies, or a body and a place, that stay together. */
export interface Link {
  a: number;
  /** Another body, or a place. */
  b: number | Vec2;
  /** The points that are linked, from the center of mass in the position at the start. */
  atA?: Vec2;
  atB?: Vec2;
  /** How far apart. Without it as far as at the start. */
  length?: number;
  /** Swings per second of a spring. Without it the link is stiff. */
  spring?: number;
  /** Closer together is allowed, like on a string. */
  slack?: boolean;
}

export interface BodyState {
  index: number;
  time: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  spin: number;
}

export interface WorldSpec {
  bodies: BodySpec[];
  walls?: Wall[];
  links?: Link[];
  /** Pixels per second per second. */
  gravity?: Vec2;
  /** The part of the speed that air takes away in a second, about. */
  drag?: number;
  duration: number;
  /** Another acceleration for each body, wherever it is. */
  force?: (body: BodyState) => Vec2 | null | undefined;
  /** Called now and then; may throw to stop. */
  alive?: () => void;
}

/** Where a body was, at some moments. */
export interface Track {
  times: number[];
  x: number[];
  y: number[];
  angle: number[];
  /** Places in the lists at which it changed its speed at once. */
  breaks: number[];
}

export interface Hit {
  time: number;
  x: number;
  y: number;
  /** How fast they came together, in pixels per second. */
  speed: number;
  body: number;
  /** The other body, or null for a wall. */
  other: number | null;
}

export interface Movement {
  tracks: Track[];
  hits: Hit[];
}

const STEP = 1 / 240;
const ITERATIONS = 6;
const LINK_ITERATIONS = 4;
/** Overlapping bodies are pushed apart no faster than this (px/s). */
const PUSH = 240;
/** How stiff contacts are, in swings per second, and how much they are damped. */
const CONTACT_HERTZ = 30;
const CONTACT_DAMPING = 10;
/** Seconds of rest after which bodies stop for good. */
const REST = 0.4;

interface Body extends Outline {
  index: number;
  spec: BodySpec;
  shape: BodyShape;
  angle: number;
  vx: number;
  vy: number;
  spin: number;
  /** One divided by mass and inertia; 0 for what nothing can push. */
  im: number;
  ii: number;
  bounce: number;
  friction: number;
  reach: number;
  /** Position at the beginning of the step, and the speed that it would have gone on with. */
  x0: number;
  y0: number;
  angle0: number;
  fx: number;
  fy: number;
  fspin: number;
  /** Turned since the beginning of the step. */
  cos: number;
  sin: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  present: boolean;
  free: boolean;
  asleep: boolean;
  still: number;
  /** The earliest strong hit of this step. */
  hitAt: number;
  track: Track;
}

interface Point {
  id: number;
  /** From the centers to the point. */
  ax: number;
  ay: number;
  bx: number;
  by: number;
  gap: number;
  massN: number;
  massT: number;
  pushN: number;
  pushT: number;
  /** How fast they came together before the step, without gravity. */
  before: number;
  /** What will hit is not slowed down before it is there. */
  on: boolean;
  /** The speed that is missing or allowed, and how much the point gives way. */
  bias: number;
  give: number;
}

interface Contact {
  key: number;
  a: Body;
  b: Body;
  nx: number;
  ny: number;
  friction: number;
  bounce: number;
  rolling: number;
  pushR: number;
  /** The body lay on the piece before this one already, so that it does not meet it now. */
  onward: boolean;
  points: Point[];
  /** How much a push at one of its two points moves the other one. 0 when they are treated one by one. */
  across: number;
}

interface Joint {
  a: Body;
  b: Body | null;
  /** The points in the bodies as they are at angle 0, or the place. */
  atA: Vec2;
  atB: Vec2;
  length: number;
  spring: number;
  slack: boolean;
  active: boolean;
  /** From the centers to the ends. */
  ax: number;
  ay: number;
  bx: number;
  by: number;
  /** One direction for a link with a length, two for a hinge. */
  rows: Row[];
}

interface Row {
  /** From the first body to the second. */
  nx: number;
  ny: number;
  gap: number;
  mass: number;
  push: number;
}

const NONE = new Float64Array(0);

/** What stands for the walls in contacts. */
const ground = { im: 0, ii: 0, x: 0, y: 0, x0: 0, y0: 0, vx: 0, vy: 0, spin: 0, cos: 1, sin: 0, index: -1, asleep: false, free: false } as Body;

function makeBody(spec: BodySpec, index: number): Body {
  const { shape } = spec;
  const [x, y] = spec.position;
  const round = 'radius' in shape;
  const corners = () => (round ? NONE : new Float64Array(shape.points.length));
  const mass = areaOf(shape) * Math.max(1e-6, spec.mass ?? 1);
  return {
    index, spec, shape, x, y, angle: 0,
    vx: 0, vy: 0, spin: 0, im: 1 / mass, ii: 1 / inertiaOf(shape, mass),
    bounce: Math.min(1, Math.max(0, spec.bounce ?? 0.4)), friction: Math.max(0, spec.friction ?? 0.4),
    radius: round ? shape.radius : 0, reach: reachOf(shape), px: corners(), py: corners(), nx: corners(), ny: corners(),
    x0: x, y0: y, angle0: 0, fx: 0, fy: 0, fspin: 0, cos: 1, sin: 0, minX: 0, maxX: 0, minY: 0, maxY: 0,
    present: false, free: false, asleep: false, still: 0, hitAt: Infinity,
    track: { times: [], x: [], y: [], angle: [], breaks: [] },
  };
}

/** Bring outline and bounds to where the body is. */
function place(b: Body): void {
  if (!b.radius) {
    const { points } = b.shape as { points: Vec2[] };
    const [c, s] = [Math.cos(b.angle), Math.sin(b.angle)];
    const n = points.length;
    for (let k = 0; k < n; k++) {
      const [x, y] = points[k];
      b.px[k] = b.x + c * x - s * y;
      b.py[k] = b.y + s * x + c * y;
    }
    b.minX = b.minY = Infinity;
    b.maxX = b.maxY = -Infinity;
    for (let k = 0; k < n; k++) {
      const next = k + 1 < n ? k + 1 : 0;
      const [dx, dy] = [b.px[next] - b.px[k], b.py[next] - b.py[k]];
      const length = Math.hypot(dx, dy) || 1;
      b.nx[k] = dy / length;
      b.ny[k] = -dx / length;
      if (b.px[k] < b.minX) b.minX = b.px[k];
      if (b.px[k] > b.maxX) b.maxX = b.px[k];
      if (b.py[k] < b.minY) b.minY = b.py[k];
      if (b.py[k] > b.maxY) b.maxY = b.py[k];
    }
  } else {
    b.minX = b.x - b.radius;
    b.maxX = b.x + b.radius;
    b.minY = b.y - b.radius;
    b.maxY = b.y + b.radius;
  }
}

const speedOf = (b: Body) => Math.hypot(b.vx, b.vy) + Math.abs(b.spin) * b.reach;

export function simulate(world: WorldSpec): Movement {
  const { walls = [], force, alive } = world;
  const [gx, gy] = world.gravity ?? [0, 2000];
  const pull = Math.hypot(gx, gy);
  const damping = Math.exp(-Math.max(0, world.drag ?? 0) * STEP);
  const steps = Math.max(1, Math.round(world.duration / STEP));
  const bodies = world.bodies.map(makeBody);
  /** Slower than this there is no bounce: it would be lower than half a pixel. */
  const slow = Math.max(1, Math.sqrt(pull));
  const hits: Hit[] = [];
  let contacts: Contact[] = [];
  let known = new Map<number, Contact>();

  const joints = (world.links ?? []).map((link): Joint => {
    const a = bodies[link.a];
    const b = typeof link.b === 'number' ? bodies[link.b] : null;
    const atA = link.atA ?? [0, 0];
    const atB = b ? link.atB ?? [0, 0] : (link.b as Vec2);
    const [p, q] = [[a.x + atA[0], a.y + atA[1]], b ? [b.x + atB[0], b.y + atB[1]] : atB];
    const length = Math.max(0, link.length ?? Math.hypot(q[0] - p[0], q[1] - p[1]));
    const row = (nx: number, ny: number): Row => ({ nx, ny, gap: 0, mass: 0, push: 0 });
    return { a, b, atA, atB, length, spring: Math.max(0, link.spring ?? 0), slack: !!link.slack, active: false, ax: 0, ay: 0, bx: 0, by: 0, rows: length < 0.5 ? [row(1, 0), row(0, 1)] : [row(0, 1)] };
  });
  const linked = new Set(joints.flatMap((j) => (j.b ? [pairKey(j.a.index, j.b.index)] : [])));
  /** Bodies of which one began inside of the other: they get out of each other without a push. */
  const inside = new Set<number>();

  function pairKey(a: number, b: number): number {
    return a < b ? a * 65536 + b : b * 65536 + a;
  }

  const wake = (b: Body, time: number) => {
    if (!b.asleep) return;
    b.asleep = false;
    b.still = 0;
    record(b, time, true);
  };

  const record = (b: Body, time: number, sharp = false) => {
    const { times, x, y, angle, breaks } = b.track;
    const last = times.length - 1;
    if (last >= 0 && time - times[last] < 1e-7) {
      if (sharp && breaks[breaks.length - 1] !== last) breaks.push(last);
      return;
    }
    if (sharp) breaks.push(times.length);
    times.push(time);
    x.push(b.x);
    y.push(b.y);
    angle.push(b.angle);
  };

  /** Bodies that come, go or are let go, and those that move by themselves. */
  const arrivals = (time: number) => {
    let changed = false;
    const [came, freed] = [new Set<Body>(), new Set<Body>()];
    for (const b of bodies) {
      const { enters = 0, leaves = Infinity, released = 0, fixed, course } = b.spec;
      const present = time >= enters - 1e-9 && time < leaves - 1e-9;
      if (present !== b.present) {
        b.present = present;
        changed = true;
        place(b);
        if (present) came.add(b);
      }
      if (!present || b.free) continue;
      const free = !fixed && time >= released - 1e-9;
      if (course) {
        const [from, to] = [course(free ? time - STEP : time), course(free ? time : time + STEP)];
        const here = free ? to : from;
        const turn = to.angle - from.angle;
        [b.x, b.y, b.angle] = [here.position[0], here.position[1], here.angle];
        b.vx = (to.position[0] - from.position[0]) / STEP;
        b.vy = (to.position[1] - from.position[1]) / STEP;
        b.spin = (turn - 2 * Math.PI * Math.round(turn / (2 * Math.PI))) / STEP;
        place(b);
      }
      if (!free) continue;
      b.free = changed = true;
      freed.add(b);
      record(b, time, true);
      const { velocity = [b.vx, b.vy], spin = b.spin } = b.spec;
      // half a step of gravity is taken off, so that it falls exactly from here
      b.vx = velocity[0] - (gx * STEP) / 2;
      b.vy = velocity[1] - (gy * STEP) / 2;
      b.spin = spin;
    }
    // what rested on them may fall now
    if (changed) for (const b of bodies) if (b.present && b.free) wake(b, time);

    // many layers may begin at the same place, one after the other
    for (const p of new Set([...came, ...freed])) {
      for (const q of live) {
        if (p === q || !q.present || p.spec.fixed || q.spec.fixed || !(p.free || q.free) || (freed.has(p) && freed.has(q))) continue;
        if (collide(p, q, 0)?.touches.some((t) => t.gap < -2)) inside.add(pairKey(p.index, q.index));
      }
    }
  };

  /** What can be pushed right now: bodies that came to rest hold others like the floor does, until something wakes them. */
  const loose = (b: Body) => b.free && !b.asleep;
  const driven = (b: Body) => !b.free && (b.vx !== 0 || b.vy !== 0 || b.spin !== 0);
  const moves = (b: Body) => loose(b) || driven(b);
  const wakes = (b: Body) => (loose(b) ? b.still === 0 : driven(b));

  function meet(a: Body, b: Body, m: Manifold, key: number, bounce: number, friction: number): void {
    const before = known.get(key);
    const { nx, ny } = m;
    const [aim, aii, bim, bii] = [loose(a) ? a.im : 0, loose(a) ? a.ii : 0, loose(b) ? b.im : 0, loose(b) ? b.ii : 0];
    const points = m.touches.map((t): Point => {
      const [ax, ay, bx, by] = [t.x - a.x, t.y - a.y, t.x - b.x, t.y - b.y];
      const [an, bn, at, bt] = [ax * ny - ay * nx, bx * ny - by * nx, ax * nx + ay * ny, bx * nx + by * ny];
      const old = before?.points.find((p) => p.id === t.id);
      const same = old && before!.nx * nx + before!.ny * ny > 0.9;
      const vx = b.vx - b.spin * by - a.vx + a.spin * ay;
      const vy = b.vy + b.spin * bx - a.vy - a.spin * ax;
      return {
        id: t.id, ax, ay, bx, by, gap: t.gap,
        massN: 1 / (aim + bim + aii * an * an + bii * bn * bn || 1),
        massT: 1 / (aim + bim + aii * at * at + bii * bt * bt || 1),
        pushN: same ? old.pushN : 0, pushT: same ? old.pushT : 0,
        before: vx * nx + vy * ny, on: true, bias: 0, give: 0,
      };
    });
    // round things come to rest at some time, also on a flat floor
    const round = a.radius && b.radius ? (a.radius * b.radius) / (a.radius + b.radius) : a.radius || b.radius;
    const on = pieces ? lies(a, b) : null;
    const onward = on !== null && !!lying.get(on)?.some(([x, y]) => x * nx + y * ny > 0.9);
    let across = 0;
    if (points.length > 1) {
      const [p, q] = points;
      const turn = (x: number, y: number) => x * ny - y * nx;
      across = aim + bim + aii * turn(p.ax, p.ay) * turn(q.ax, q.ay) + bii * turn(p.bx, p.by) * turn(q.bx, q.by);
      // nearly the same point twice
      if (across * across * p.massN * q.massN > 0.999) across = 0;
    }
    contacts.push({ key, a, b, nx, ny, friction, bounce, rolling: round * friction * 0.05, pushR: before?.pushR ?? 0, onward, points, across });
  }

  /** The end of a piece at which another one goes on is not there for anybody. */
  const atSeam = (b: Body, nx: number, ny: number): boolean => {
    const { piece } = b.spec;
    if (!piece) return false;
    const [x, y] = rotate2(piece.along, b.angle);
    const along = nx * x + ny * y;
    return along > piece.after + 0.02 || along < -piece.before - 0.02;
  };

  /** Where bodies lie on things that consist of pieces: the directions from there to them. */
  let lying = new Map<number, Vec2[]>();
  const pieces = bodies.some((b) => b.spec.piece);
  const lies = (a: Body, b: Body): number | null => {
    if (a === ground) return null;
    const piece = a.spec.piece ?? b.spec.piece;
    return piece ? (a.spec.piece ? b : a).index * 65536 + piece.of : null;
  };

  // what never moves is sorted from left to right once
  const [slim, broad]: Body[][] = [[], []];
  for (const b of bodies) {
    if (!b.spec.fixed || b.spec.course || b.spec.ghost) continue;
    place(b);
    (b.maxX - b.minX < 100 ? slim : broad).push(b);
  }
  slim.sort((a, b) => a.minX - b.minX);
  const resting = new Set([...slim, ...broad]);
  /** All others. */
  const live = bodies.filter((b) => !resting.has(b));
  const firstFrom = (x: number) => {
    let [low, high] = [0, slim.length];
    while (low < high) {
      const mid = (low + high) >> 1;
      if (slim[mid].minX < x) low = mid + 1;
      else high = mid;
    }
    return low;
  };

  function findContacts(time: number): void {
    if (pieces) {
      lying = new Map();
      for (const { a, b, nx, ny, points } of contacts) {
        const key = lies(a, b);
        if (key === null || !points.some((p) => p.pushN > 0)) continue;
        const list = lying.get(key);
        if (list) list.push([nx, ny]);
        else lying.set(key, [[nx, ny]]);
      }
    }
    contacts = [];
    for (const b of live) {
      if (!b.present || !loose(b)) continue;
      const reach = 1 + speedOf(b) * STEP;
      walls.forEach((w, k) => {
        const m = collideWall({ nx: w.normal[0], ny: w.normal[1], at: w.at }, b, reach);
        if (m) meet(ground, b, m, -1 - (b.index * 256 + k), b.bounce, b.friction);
      });
    }
    const margin = (b: Body) => 1 + speedOf(b) * STEP;
    const touch = (p: Body, q: Body, reach: number) => {
      if (p.minY - reach > q.maxY || q.minY - reach > p.maxY) return;
      const key = pairKey(p.index, q.index);
      if (linked.has(key)) return;
      const [a, b] = p.index < q.index ? [p, q] : [q, p];
      const m = collide(a, b, reach);
      if (!m || atSeam(a, m.nx, m.ny) || atSeam(b, -m.nx, -m.ny)) return;
      if (inside.has(key)) {
        const parting = (b.vx - a.vx) * m.nx + (b.vy - a.vy) * m.ny > 1;
        if (m.touches.some((t) => t.gap < 0) && (!a.free || !b.free || parting)) return;
        inside.delete(key);
      }
      if (wakes(a) || wakes(b)) for (const body of [a, b]) wake(body, time);
      meet(a, b, m, key, a.free && b.free ? (a.bounce + b.bounce) / 2 : a.free ? a.bounce : b.bounce, a.free && b.free ? Math.sqrt(a.friction * b.friction) : a.free ? a.friction : b.friction);
    };
    // sorted from left to right only neighbors can touch
    const sorted = live.filter((b) => b.present && !b.spec.ghost).map((b) => ({ b, m: margin(b) })).sort((p, q) => p.b.minX - p.m - (q.b.minX - q.m) || p.b.index - q.b.index);
    for (let i = 0; i < sorted.length; i++) {
      const { b: p, m: mp } = sorted[i];
      const active = moves(p);
      for (let j = i + 1; j < sorted.length; j++) {
        const { b: q, m: mq } = sorted[j];
        if (q.minX - mq > p.maxX + mp) break;
        if ((p.free || q.free) && (active || moves(q))) touch(p, q, mp + mq);
      }
      if (!active || !p.free) continue;
      const reach = mp + 1;
      for (const q of broad) if (q.present && q.minX - reach <= p.maxX && p.minX - reach <= q.maxX) touch(p, q, reach);
      for (let k = firstFrom(p.minX - reach - 100); k < slim.length && slim[k].minX - reach <= p.maxX; k++) if (slim[k].present && p.minX - reach <= slim[k].maxX) touch(p, slim[k], reach);
    }
    known = new Map(contacts.map((c) => [c.key, c]));
  }

  const push = (b: Body, x: number, y: number, rx: number, ry: number) => {
    if (!loose(b)) return;
    b.vx += x * b.im;
    b.vy += y * b.im;
    b.spin += (rx * y - ry * x) * b.ii;
  };

  // contacts give way a little, which keeps piles calm
  const soft = (hertz: number, ratio: number) => {
    const omega = 2 * Math.PI * hertz;
    const a1 = 2 * ratio + STEP * omega;
    const a2 = STEP * omega * a1;
    return { rate: omega / a1, mass: a2 / (1 + a2), impulse: 1 / (1 + a2) };
  };
  const firm = soft(CONTACT_HERTZ, CONTACT_DAMPING);

  /** The distance of a point now, with the movement of the step so far. */
  const gapNow = (c: Contact, p: Point) => {
    const { a, b } = c;
    const dx = b.x - b.x0 + b.cos * p.bx - b.sin * p.by - p.bx - (a.x - a.x0 + a.cos * p.ax - a.sin * p.ay - p.ax);
    const dy = b.y - b.y0 + b.sin * p.bx + b.cos * p.by - p.by - (a.y - a.y0 + a.sin * p.ax + a.cos * p.ay - p.ay);
    return p.gap + dx * c.nx + dy * c.ny;
  };

  /** Friction at a point, as much as what presses there allows. */
  function rub({ a, b, nx, ny, friction }: Contact, p: Point): void {
    const vt = (b.vx - b.spin * p.by - a.vx + a.spin * p.ay) * -ny + (b.vy + b.spin * p.bx - a.vy - a.spin * p.ax) * nx;
    const most = friction * p.pushN;
    const next = Math.min(most, Math.max(-most, p.pushT - p.massT * vt));
    const d = next - p.pushT;
    p.pushT = next;
    push(b, -ny * d, nx * d, p.bx, p.by);
    push(a, ny * d, -nx * d, p.ax, p.ay);
  }

  /** How fast two bodies come apart at a point. */
  const apart = ({ a, b, nx, ny }: Contact, p: Point) => (b.vx - b.spin * p.by - a.vx + a.spin * p.ay) * nx + (b.vy + b.spin * p.bx - a.vy - a.spin * p.ax) * ny;

  /** Change how hard two bodies push each other away at a point. */
  function press({ a, b, nx, ny }: Contact, p: Point, next: number): void {
    const d = next - p.pushN;
    p.pushN = next;
    push(b, nx * d, ny * d, p.bx, p.by);
    push(a, -nx * d, -ny * d, p.ax, p.ay);
  }

  /**
   * Both points of a contact at once, so that they come apart with -bias each, or more where nothing pushes.
   * One after the other they would leave a little spin behind, and what lands flat would tip over.
   */
  function pressBoth(c: Contact, biasP: number, biasQ: number, giveP = 0, giveQ = 0): void {
    const [p, q] = c.points;
    const { across } = c;
    const [kp, kq] = [1 / p.massN, 1 / q.massN];
    const needP = apart(c, p) + biasP - kp * p.pushN - across * q.pushN;
    const needQ = apart(c, q) + biasQ - kq * q.pushN - across * p.pushN;
    const [dp, dq] = [kp + giveP, kq + giveQ];
    const det = dp * dq - across * across;
    let [x, y] = [(across * needQ - dq * needP) / det, (across * needP - dp * needQ) / det];
    if (x < 0 || y < 0) {
      // only one of them pushes, or none
      [x, y] = [Math.max(0, -needP / dp), 0];
      if (across * x + needQ < 0) [x, y] = [0, Math.max(0, -needQ / dq)];
    }
    press(c, p, x);
    press(c, q, y);
  }

  /** One round through all contacts, forwards or backwards: in turns, no side is preferred. */
  function solve(moved: boolean, round: number): void {
    const back = round % 2 === 1;
    for (let i = 0; i < contacts.length; i++) {
      const c = contacts[back ? contacts.length - 1 - i : i];
      const { a, b, points } = c;
      let total = 0;
      for (const p of points) total += p.pushN;
      if (c.rolling) {
        const ii = (loose(a) ? a.ii : 0) + (loose(b) ? b.ii : 0);
        const most = c.rolling * total;
        const next = Math.min(most, Math.max(-most, c.pushR - (b.spin - a.spin) / (ii || 1)));
        const d = next - c.pushR;
        c.pushR = next;
        if (loose(a)) a.spin -= d * a.ii;
        if (loose(b)) b.spin += d * b.ii;
      }
      for (let k = 0; k < points.length; k++) {
        rub(c, points[back ? points.length - 1 - k : k]);
      }
      for (const p of points) {
        const gap = moved ? gapNow(c, p) : p.gap;
        p.on = !(moved && gap > 0 && !p.pushN && p.before < -slow);
        [p.bias, p.give] = gap > 0 ? [gap / STEP, 0] : moved ? [0, 0] : [Math.max(firm.rate * gap, -PUSH), firm.impulse / firm.mass / p.massN];
      }
      if (c.across && points[0].on && points[1].on) {
        pressBoth(c, points[0].bias, points[1].bias, points[0].give, points[1].give);
        continue;
      }
      for (let k = 0; k < points.length; k++) {
        const p = points[back ? points.length - 1 - k : k];
        if (p.on) press(c, p, Math.max(0, (p.pushN - p.massN * (apart(c, p) + p.bias)) / (1 + p.give * p.massN)));
      }
    }
  }

  /** Where the ends of a link are, and how much is wrong in the directions in which it holds. */
  function measure(j: Joint): void {
    const { a, b, atA, atB, rows } = j;
    const [ca, sa] = [Math.cos(a.angle), Math.sin(a.angle)];
    [j.ax, j.ay] = [ca * atA[0] - sa * atA[1], sa * atA[0] + ca * atA[1]];
    if (b) {
      const [cb, sb] = [Math.cos(b.angle), Math.sin(b.angle)];
      [j.bx, j.by] = [cb * atB[0] - sb * atB[1], sb * atB[0] + cb * atB[1]];
    }
    const [dx, dy] = [(b ? b.x + j.bx : atB[0]) - a.x - j.ax, (b ? b.y + j.by : atB[1]) - a.y - j.ay];
    if (rows.length > 1) [rows[0].gap, rows[1].gap] = [dx, dy];
    else {
      const distance = Math.hypot(dx, dy);
      [rows[0].nx, rows[0].ny] = distance > 1e-6 ? [dx / distance, dy / distance] : [0, 1];
      rows[0].gap = distance - j.length;
    }
    for (const r of rows) {
      const [an, bn] = [j.ax * r.ny - j.ay * r.nx, j.bx * r.ny - j.by * r.nx];
      const mass = (loose(a) ? a.im + a.ii * an * an : 0) + (b && loose(b) ? b.im + b.ii * bn * bn : 0);
      r.mass = mass ? 1 / mass : 0;
    }
  }

  const tug = (j: Joint, r: Row, d: number) => {
    push(j.a, -r.nx * d, -r.ny * d, j.ax, j.ay);
    if (j.b) push(j.b, r.nx * d, r.ny * d, j.bx, j.by);
  };

  function prepareJoints(time: number): void {
    for (const j of joints) {
      const { a, b } = j;
      j.active = a.present && (!b || b.present);
      if (!j.active) continue;
      if (b && (wakes(a) || wakes(b))) for (const body of [a, b]) wake(body, time);
      measure(j);
      for (const r of j.rows) tug(j, r, r.push);
    }
  }

  function solveJoints(moved: boolean): void {
    // a rope of many links takes a while to agree
    for (let k = 0; k < LINK_ITERATIONS; k++) {
      for (const j of joints) {
        if (!j.active) continue;
        const { a, b } = j;
        const { rate, mass, impulse } = j.spring ? soft(j.spring, 0.05) : { rate: 0, mass: 1, impulse: 0 };
        for (const r of j.rows) {
          // a string that hangs through lets them go apart until it is tight
          const slack = j.slack && r.gap < 0;
          if (moved && (j.spring || slack)) continue;
          const vn = ((b ? b.vx - b.spin * j.by : 0) - a.vx + a.spin * j.ay) * r.nx + ((b ? b.vy + b.spin * j.bx : 0) - a.vy - a.spin * j.ax) * r.ny;
          let next = r.push - r.mass * mass * (vn + (slack ? r.gap / STEP : rate * r.gap)) - impulse * r.push;
          if (j.slack) next = Math.min(0, next);
          tug(j, r, next - r.push);
          r.push = next;
        }
      }
    }
  }

  /** Stiff links swing in circles, steps go straight on: bring the ends back to where they belong. */
  function tighten(): void {
    for (let k = 0; k < LINK_ITERATIONS; k++) {
      for (const j of joints) {
        if (!j.active || j.spring) continue;
        measure(j);
        for (const r of j.rows) {
          if (j.slack && r.gap < 0) continue;
          const d = -r.mass * r.gap;
          for (const [body, sign, rx, ry] of [[j.a, -d, j.ax, j.ay], [j.b, d, j.bx, j.by]] as const) {
            if (!body || !loose(body)) continue;
            body.x += sign * r.nx * body.im;
            body.y += sign * r.ny * body.im;
            body.angle += sign * (rx * r.ny - ry * r.nx) * body.ii;
          }
        }
      }
    }
  }

  /** Bodies that lie on each other come to rest together. */
  function settle(time: number): void {
    const parent = bodies.map((_, i) => i);
    const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
    const held = new Set<number>();
    const join = (a: Body, b: Body | null) => {
      if (b && loose(b) && loose(a)) parent[find(a.index)] = find(b.index);
      else if (loose(a)) held.add(a.index);
      else if (b && loose(b)) held.add(b.index);
    };
    for (const c of contacts) if (c.points.some((p) => p.pushN > 0)) join(c.a, c.b);
    for (const j of joints) join(j.a, j.b);
    const awake = new Set<number>();
    const supported = new Set<number>();
    for (const i of held) supported.add(find(i));
    for (const b of bodies) if (loose(b) && b.present && b.still < REST) awake.add(find(b.index));
    // something that moves by itself may push at any time
    for (const c of contacts) for (const [one, other] of [[c.a, c.b], [c.b, c.a]]) if (loose(one) && driven(other)) awake.add(find(one.index));
    for (const b of bodies) {
      if (!loose(b) || !b.present) continue;
      const root = find(b.index);
      if (awake.has(root) || !supported.has(root)) continue;
      b.vx = b.vy = b.spin = 0;
      record(b, time, true);
      b.asleep = true;
    }
  }

  const calm = Math.max(0.5, slow / 5);
  for (let step = 0; step < steps; step++) {
    const time = step * STEP;
    if (alive && step % 32 === 0) alive();
    arrivals(time);
    findContacts(time);

    for (const b of live) {
      [b.x0, b.y0, b.angle0, b.hitAt] = [b.x, b.y, b.angle, Infinity];
      if (!b.present || !loose(b)) continue;
      const extra = force?.({ index: b.index, time, x: b.x, y: b.y, vx: b.vx, vy: b.vy, angle: b.angle, spin: b.spin });
      b.vx = (b.vx + (gx + (extra?.[0] || 0)) * STEP) * damping;
      b.vy = (b.vy + (gy + (extra?.[1] || 0)) * STEP) * damping;
      b.spin *= damping;
      [b.fx, b.fy, b.fspin] = [b.vx, b.vy, b.spin];
    }

    for (const c of contacts) {
      for (const p of c.points) {
        const [x, y] = [c.nx * p.pushN - c.ny * p.pushT, c.ny * p.pushN + c.nx * p.pushT];
        push(c.b, x, y, p.bx, p.by);
        push(c.a, -x, -y, p.ax, p.ay);
      }
      if (loose(c.a)) c.a.spin -= c.pushR * c.a.ii;
      if (loose(c.b)) c.b.spin += c.pushR * c.b.ii;
    }
    if (joints.length) prepareJoints(time);
    for (let k = 0; k < ITERATIONS; k++) {
      if (joints.length) solveJoints(false);
      solve(false, k);
    }

    for (const b of live) {
      if (!b.present || !moves(b)) continue;
      b.x += b.vx * STEP;
      b.y += b.vy * STEP;
      b.angle += b.spin * STEP;
    }
    if (joints.length) tighten();
    // something round touches with the same side however far it has turned
    for (const b of live) if (!b.radius) [b.cos, b.sin] = [Math.cos(b.angle - b.angle0), Math.sin(b.angle - b.angle0)];
    // what was one inside the other is pushed out, but does not keep the speed of that
    const inside = contacts.some((c) => c.points.some((p) => p.gap < -1));
    for (let k = 0; k < (inside ? 12 : 2); k++) {
      if (joints.length) solveJoints(true);
      solve(true, k);
    }

    const bounces: Contact[] = [];
    const thrown = new Map<Body, { vx: number; vy: number; spin: number; at: number }>();
    for (const c of contacts) {
      if (c.onward) continue;
      const { a, b, nx, ny } = c;
      const along = (loose(b) ? gx * nx + gy * ny : 0) - (loose(a) ? gx * nx + gy * ny : 0);
      const met = c.points.map((p) => {
        // when they meet within the step, and how fast then
        const speed = -(p.before + along * STEP / 2);
        const at = p.gap > 0 ? Math.min(STEP, p.gap / Math.max(1e-9, speed)) : 0;
        return { p, at, speed: speed - along * at };
      });
      const strongest = met.reduce<(typeof met)[number] | null>((most, m) => (m.p.pushN > 0 && m.speed >= (most?.speed ?? slow) ? m : most), null);
      if (!strongest) continue;
      const { p, speed, at } = strongest;
      if (c.bounce) {
        for (const m of met) {
          m.p.on = m.p.pushN > 0 && m.speed >= slow;
          m.p.bias = -(c.bounce * m.speed + along * (STEP / 2 - m.at));
        }
        bounces.push(c);
      }
      for (const body of [a, b]) {
        if (!loose(body)) continue;
        body.hitAt = Math.min(body.hitAt, at);
        const known = thrown.get(body);
        if (known) known.at = Math.min(known.at, at);
        else thrown.set(body, { vx: body.vx, vy: body.vy, spin: body.spin, at });
      }
      // the point lies halfway between them at the beginning of the step
      const [from, x, y] = b.free ? [b, p.bx + (nx * p.gap) / 2, p.by + (ny * p.gap) / 2] : [a, p.ax - (nx * p.gap) / 2, p.ay - (ny * p.gap) / 2];
      hits.push({ time: time + at, x: from.x0 + from.fx * at + x, y: from.y0 + from.fy * at + y, speed, body: a.free ? a.index : b.index, other: a.free ? b.index : a === ground ? null : a.index });
    }
    // what hits with several corners at once is thrown back by all of them together
    const several = bounces.length > 1 || bounces[0]?.points.length > 1;
    for (let k = 0; k < (several ? 12 : 1); k++) {
      for (let i = 0; i < bounces.length; i++) {
        const c = bounces[k % 2 ? bounces.length - 1 - i : i];
        for (const p of c.points) if (p.on) rub(c, p);
        if (c.across && c.points[0].on && c.points[1].on) pressBoth(c, c.points[0].bias, c.points[1].bias);
        else for (const p of c.points) if (p.on) press(c, p, Math.max(0, p.pushN - p.massN * (apart(c, p) + p.bias)));
      }
    }
    // and on with the rest of the step
    if (bounces.length) {
      for (const [body, { vx, vy, spin, at }] of thrown) {
        const rest = STEP - at;
        body.x += (body.vx - vx) * rest;
        body.y += (body.vy - vy) * rest;
        body.angle += (body.spin - spin) * rest;
      }
    }

    const end = time + STEP;
    for (const b of live) {
      if (!b.present || !loose(b)) continue;
      if (b.hitAt < Infinity) {
        // the moment itself lies between two steps
        const now = [b.x, b.y, b.angle];
        b.x = b.x0 + b.fx * b.hitAt;
        b.y = b.y0 + b.fy * b.hitAt;
        b.angle = b.angle0 + b.fspin * b.hitAt;
        record(b, time + b.hitAt, true);
        [b.x, b.y, b.angle] = now;
        if (STEP - b.hitAt > 1e-7) record(b, end);
      } else if (step % 2 || step === steps - 1) record(b, end);
      place(b);
      b.still = Math.hypot(b.vx, b.vy) + Math.abs(b.spin) * b.reach < calm ? b.still + STEP : 0;
    }
    if (step % 12 === 11) settle(end);
  }
  return { tracks: bodies.map((b) => b.track), hits };
}

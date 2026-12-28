/** physics(): layers that fall, bounce, roll and pile up, for scripts, macros and plugins. */
import {
  CompositionEvaluator,
  layerBody,
  layerCourse,
  layerFrames,
  layerObstacle,
  Mat,
  movesBetween,
  simulate,
  type BodyForm,
  type BodySpec,
  type BodyState,
  type Layer,
  type LayerBody,
  type Link,
  type Vec2,
  type Wall,
} from '@nexus/core';
import type { LayerHandle, SceneBuilder } from './sceneApi';
import { coerce, describe, instead, ScriptError } from './values';

type Options = Record<string, unknown>;

const WORLD = ['gravity', 'bounce', 'friction', 'drag', 'floor', 'sides', 'ceiling', 'force'];
const BODY = ['velocity', 'spin', 'mass', 'bounce', 'friction', 'fixed', 'shape', 'size', 'release'];
const LINK = ['length', 'spring', 'slack', 'from', 'to'];
const RUN = ['delay', 'at', 'duration'];

/** All worlds of a script together may take this long, so that there is a message before the script is stopped. */
const PATIENCE = 8000;

export interface Hit {
  time: number;
  x: number;
  y: number;
  speed: number;
  layer: LayerHandle;
  other: LayerHandle | null;
}

interface Member {
  handle: LayerHandle;
  options: Options;
}

const rad = (deg: number) => (deg * Math.PI) / 180;

export class World {
  private readonly members = new Map<Layer, Member>();
  private readonly links: Array<{ a: LayerHandle; b: LayerHandle | Vec2; options: Options }> = [];
  private readonly options: Options;

  /** @internal */
  constructor(
    private readonly b: SceneBuilder,
    options: unknown,
  ) {
    this.options = this.checked(options, WORLD, 'physics()');
    const { force } = this.options;
    if (force !== undefined && force !== null && typeof force !== 'function') throw new ScriptError('physics(): force must be a function that returns [x, y]');
  }

  /** Let layers take part, all with the same options or each with its own. */
  add(layers: unknown, options?: unknown): this {
    (Array.isArray(layers) ? layers : [layers]).forEach((v, i) => {
      const handle = this.layer(v, 'add');
      const own = typeof options === 'function' ? (options as (layer: LayerHandle, index: number) => unknown)(handle, i) : options;
      this.members.set(handle.layer, { handle, options: this.checked(own, BODY, 'add()') });
    });
    return this;
  }

  /** Keep two layers, or a layer and a place, together. */
  link(a: unknown, b: unknown, options?: unknown): this {
    const place = Array.isArray(b) ? (coerce('vec2', b, 'link()') as Vec2) : this.layer(b, 'link');
    this.links.push({ a: this.layer(a, 'link'), b: place, options: this.checked(options, LINK, 'link()') });
    return this;
  }

  /** Calculate the movement and give it to the layers as keyframes. */
  run(options?: unknown): Hit[] {
    const o = typeof options === 'number' ? { duration: options } : this.checked(options, RUN, 'run()');
    const { frame, duration: length } = this.b.room();
    const start = this.number(o.delay ?? o.at, 0, 'run(): delay');
    const duration = this.number(o.duration, length - start, 'run(): duration');
    if (!(duration > 0)) return [];
    const end = start + duration;
    // the simulation takes long, and with other sizes it would end differently
    this.b.ruler.settle();

    const ev = this.b.evaluator([...this.members.keys(), ...this.links.flatMap((l) => [l.a, l.b].flatMap((x) => (Array.isArray(x) ? [] : [x.layer])))]);
    const around = this.b.surroundings;
    const bodies: BodySpec[] = [];
    const whose: Array<LayerHandle | null> = [];
    const first = new Map<Layer, { index: number; body: LayerBody }>();
    const falling: Array<{ handle: LayerHandle; body: LayerBody; index: number; release: number }> = [];

    const course = (layer: Layer, body: LayerBody) => {
      const way = layerCourse(ev, layer, body);
      return (time: number) => way(Math.max(0, start + time));
    };
    const put = (handle: LayerHandle, body: LayerBody, spec: Omit<BodySpec, 'shape' | 'position'>): number => {
      const index = bodies.length;
      const { layer } = handle;
      bodies.push({ shape: body.shape, position: body.center, enters: body.made - start, leaves: layer.outPoint < end ? layer.outPoint - start : undefined, ...spec });
      whose.push(handle);
      if (!first.has(layer)) first.set(layer, { index, body });
      return index;
    };

    let part = 0;
    for (const [layer, { handle, options: m }] of this.members) {
      const [made, until] = [Math.max(start, layer.inPoint), Math.min(end, layer.outPoint)];
      if (!(until > made)) continue;
      const what = `add(): ${layer.name}`;
      const form = this.form(m, what);
      const own = { bounce: this.number(m.bounce ?? this.options.bounce, 0.4, `${what}: bounce`), friction: this.number(m.friction ?? this.options.friction, 0.4, `${what}: friction`) };
      if (m.fixed) {
        const solid = this.solids(ev, layer);
        let count = 0;
        for (const l of solid) {
          const moving = movesBetween(ev, l, made, until);
          part++;
          for (const body of layerObstacle(ev, l, made, until, around, solid.length === 1 ? form : {})) {
            put(handle, body, { ...own, fixed: true, ...(moving && { course: course(l, body) }), ...(body.piece && { piece: { ...body.piece, of: part } }) });
            count++;
          }
        }
        if (!count) this.nothingThere(ev, layer, made);
        continue;
      }
      const body = layerBody(ev, layer, made, until, around, form);
      if (!body) {
        this.nothingThere(ev, layer, made);
        continue;
      }
      const release = Math.max(made, this.number(m.release, made, `${what}: release`));
      // it goes on with the speed that its own keyframes gave it
      const moving = movesBetween(ev, layer, Math.max(0, made - 0.02), Math.max(release, made + 1e-6));
      const index = put(handle, body, {
        ...own,
        mass: this.number(m.mass, 1, `${what}: mass`),
        ...(m.velocity !== undefined && { velocity: coerce('vec2', m.velocity, `${what}: velocity`) as Vec2 }),
        ...(m.spin !== undefined && { spin: rad(this.number(m.spin, 0, `${what}: spin`)) }),
        released: release - start,
        ...(moving && { course: course(layer, body) }),
      });
      falling.push({ handle, body, index, release });
    }
    if (!falling.length) {
      if (!this.members.size) this.b.warn('physics(): add layers with add() before run()');
      return [];
    }

    const links = this.links.map(({ a, b, options: l }): Link => {
      const ends = [this.end(ev, a, first.get(a.layer), l.from, start), Array.isArray(b) ? { place: b } : this.end(ev, b, first.get(b.layer), l.to, start)];
      if (!ends.some((e) => e.index !== undefined && !bodies[e.index].fixed)) throw new ScriptError(`link(): add ${JSON.stringify(a.name)} first, so that one of the two can move`);
      for (const [k, e] of ends.entries()) {
        const handle = k ? (b as LayerHandle) : a;
        if (e.index !== undefined || Array.isArray(handle) || !movesBetween(ev, handle.layer, start, end)) continue;
        // a layer that takes no part but moves by itself takes the end along
        const body: LayerBody = { shape: { radius: 1 }, center: e.place, made: start };
        e.index = bodies.length;
        e.at = [0, 0];
        bodies.push({ shape: body.shape, position: body.center, fixed: true, ghost: true, course: course(handle.layer, body) });
        whose.push(null);
      }
      if (ends[0].index === undefined) ends.reverse();
      const [one, two] = ends;
      return {
        a: one.index!,
        atA: one.at,
        b: two.index ?? two.place,
        atB: two.at,
        length: l.length === undefined ? undefined : Math.max(0, this.number(l.length, 0, 'link(): length')),
        spring: l.spring === undefined ? undefined : this.number(l.spring, 0, 'link(): spring'),
        slack: !!l.slack,
      };
    });

    const force = this.options.force as ((body: Options) => unknown) | undefined;
    const began = performance.now();
    const movement = simulate({
      bodies,
      links,
      walls: this.walls(frame),
      gravity: this.gravity(),
      drag: this.number(this.options.drag, 0, 'physics(): drag'),
      duration,
      force: force && ((s) => this.pull(force, s, whose, start)),
      alive: () => {
        if (this.b.physicsTime + performance.now() - began > PATIENCE) throw new ScriptError(`physics(): this takes too long to calculate, with ${falling.length} layers for ${Math.round(duration * 10) / 10} seconds. Use fewer layers or a shorter duration`);
      },
    });
    this.b.physicsTime += performance.now() - began;

    // layers that others follow come first, because the others are placed within them
    const depth = (layer: Layer): number => {
      let n = 0;
      for (let l = ev.transformParent(layer); l && n < 64; l = ev.transformParent(l)) n++;
      return n;
    };
    const order = falling.map((f) => ({ ...f, depth: depth(f.handle.layer) })).sort((p, q) => p.depth - q.depth);
    let [now, level] = [ev, order[0].depth];
    for (const { handle, body, index, release, depth: d } of order) {
      if (d !== level) [now, level] = [this.b.evaluator([...this.members.keys()]), d];
      const until = Math.min(end, handle.layer.outPoint);
      this.b.reroute(handle, layerFrames(ev, now, handle.layer, body, movement.tracks[index], start, until), release, until);
    }

    return movement.hits.flatMap((h): Hit[] => {
      const layer = whose[h.body];
      if (!layer) return [];
      return [{ time: Math.round((start + h.time) * 1e4) / 1e4, x: Math.round(h.x * 100) / 100, y: Math.round(h.y * 100) / 100, speed: Math.round(h.speed * 10) / 10, layer, other: h.other === null ? null : whose[h.other] }];
    });
  }

  /* ------------------------------------------------------------ what was given */

  private checked(options: unknown, known: string[], what: string): Options {
    if (options === undefined || options === null) return {};
    if (typeof options !== 'object' || Array.isArray(options)) throw new ScriptError(`${what}: options must be an object, not ${describe(options)}`);
    for (const k of Object.keys(options)) if (!known.includes(k)) this.b.warn(`${what} has no option "${k}". ${instead(k, known, 'Options:')}`);
    return options as Options;
  }

  private number(v: unknown, d: number, what: string): number {
    return v === undefined || v === null ? d : (coerce('number', v, what) as number);
  }

  private layer(v: unknown, what: string): LayerHandle {
    const handle = this.b.resolveLayer(v, `physics().${what}`);
    if (!handle.isFrom(this.b)) throw new ScriptError(`physics(): "${handle.name}" is in another composition`);
    return handle;
  }

  private form(m: Options, what: string): BodyForm {
    if (m.shape !== undefined && m.shape !== 'circle' && m.shape !== 'box') throw new ScriptError(`${what}: shape must be "circle" or "box", not ${describe(m.shape)}`);
    const size = m.size === undefined ? undefined : (coerce('vec2', m.size, `${what}: size`) as Vec2);
    return { shape: m.shape, size: typeof m.size === 'number' ? m.size : size };
  }

  private gravity(): Vec2 {
    const g = this.options.gravity;
    if (g === undefined || g === true) return [0, 2000];
    if (g === false || g === null) return [0, 0];
    return Array.isArray(g) ? (coerce('vec2', g, 'physics(): gravity') as Vec2) : [0, this.number(g, 2000, 'physics(): gravity')];
  }

  /** The edges of the picture, or other lines, that nothing gets through. */
  private walls({ left, top, right, bottom }: { left: number; top: number; right: number; bottom: number }): Wall[] {
    const { floor = true, sides = false, ceiling = false } = this.options;
    const line = (v: unknown, edge: number, what: string) => (v === true ? edge : v === false || v === null ? null : this.number(v, edge, `physics(): ${what}`));
    const out: Wall[] = [];
    const [low, high] = [line(floor, bottom, 'floor'), line(ceiling, top, 'ceiling')];
    if (low !== null) out.push({ normal: [0, -1], at: -low });
    if (high !== null) out.push({ normal: [0, 1], at: high });
    if (sides !== false && sides !== null) {
      const [a, b] = sides === true ? [left, right] : (coerce('vec2', sides, 'physics(): sides') as Vec2);
      out.push({ normal: [1, 0], at: Math.min(a, b) }, { normal: [-1, 0], at: -Math.max(a, b) });
    }
    return out;
  }

  private pull(force: (body: Options) => unknown, s: BodyState, whose: Array<LayerHandle | null>, start: number): Vec2 | null {
    const f = force({ layer: whose[s.index], index: s.index, time: start + s.time, x: s.x, y: s.y, vx: s.vx, vy: s.vy, rotation: (s.angle * 180) / Math.PI, spin: (s.spin * 180) / Math.PI });
    return f === undefined || f === null ? null : (coerce('vec2', f, 'physics(): force') as Vec2);
  }

  /** Where a link holds a layer: at its anchor, or at another point in its own coordinates. */
  private end(ev: CompositionEvaluator, { layer }: LayerHandle, known: { index: number; body: LayerBody } | undefined, point: unknown, start: number): { place: Vec2; index?: number; at?: Vec2 } {
    const time = known?.body.made ?? start;
    const own = point === undefined ? (ev.transform(layer, time).anchor as Vec2) : (coerce('vec2', point, 'link()') as Vec2);
    const place = Mat.apply(ev.worldMatrix(layer, time), own);
    return known ? { place, index: known.index, at: [place[0] - known.body.center[0], place[1] - known.body.center[1]] } : { place };
  }

  private solids(ev: CompositionEvaluator, layer: Layer, depth = 0): Layer[] {
    if (layer.type !== 'group' || depth > 32) return [layer];
    return ev.comp.layers.filter((l) => l.groupId === layer.id && l.visible).flatMap((l) => this.solids(ev, l, depth + 1));
  }

  private nothingThere(ev: CompositionEvaluator, layer: Layer, time: number): void {
    // a text may be empty for now
    if (layer.type === 'text' && !String(ev.props(layer, time).text ?? '').trim()) return;
    this.b.warn(`physics(): "${layer.name}" has no size, so nothing can touch it. Give it one: add(layer, { size: 100 })`);
  }
}

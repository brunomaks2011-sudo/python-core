/**
 * The scene scripting API. A scene script describes layers in code:
 *
 *   const circle = scene.create("circle", { x: 200, y: 300, radius: 80, color: "#00FFFF" });
 *   animate(circle, { x: 900, rotation: 360, scale: 1.5, duration: 3, easing: "easeInOut" });
 *
 * The builder produces ordinary project layers (with keyframes, effects, masks,
 * expressions) tagged with a ScriptBinding, so everything a script creates can then be
 * edited in the timeline and inspector. This module is pure: it runs inside the sandbox
 * worker and in unit tests.
 */
import {
  adaptToTexture,
  BLEND_MODES,
  boxAround,
  canParent,
  canParentObject,
  CompositionEvaluator,
  createEffect,
  createLayer,
  createMask,
  createObject3D,
  curvePath,
  ellipsePath,
  evaluateProp,
  formatColor,
  getEffectDescriptor,
  getLayerType,
  gradientColor,
  getPropForEdit,
  getPropType,
  hasOwnTime,
  headingFrames,
  insertKeyframe,
  isBlendMode,
  isPathValue,
  layerOutline,
  layerPropDescriptors,
  Mat,
  measurePath,
  object3DDescriptors,
  OBJECT3D_KINDS,
  MAX_GRADIENT_COLORS,
  parseColor,
  parseEasing,
  parseSvgPath,
  pathKeyframes,
  projectPath,
  rectPath,
  remapTime,
  reparentLayers,
  replaceKeyframes,
  reverseLayers,
  roundTo,
  setGroupPivot,
  setKeyframe,
  setSeparatePosition,
  shapePath,
  TRANSFORM_PROPS,
  translatePath,
  uid,
  wouldCreateCycle,
  effectRegistry,
  type AnimProp,
  type Asset,
  type Composition,
  type GeneratorDescriptor,
  type Easing,
  type Effect,
  type Keyframe,
  type Layer,
  type LayerFrames,
  type LayerType,
  type Marker,
  type MatteMode,
  type Object3D,
  type Object3DKind,
  type PathValue,
  type Project,
  type PropValue,
  type ScriptControl,
  type Sound,
  type SourceKind,
  type Surroundings,
  type PropertyDescriptor,
  type ValueType,
  type Vec2,
} from '@nexus/core';
import { controlValues, describeControls, valueInForce } from '../controls';
import { createHelpers, pointsPath } from './helpers';
import { World } from './physics';
import type { Generator, PluginSet } from './plugins';
import { Ruler } from './ruler';
import { findSound, layerSound } from './sound';
import { chooseOption, coerce, describe, instead, LAYER_OPTIONS, plain, ScriptError } from './values';

export type LogLevel = 'log' | 'info' | 'warn' | 'error';

export interface SceneContext {
  project: Project;
  comp: Composition;
  scriptId: string;
  seed?: number;
  log: (level: LogLevel, args: unknown[]) => void;
  limits?: Partial<SceneLimits>;
  plugins?: PluginSet;
  /** Knows how large texts are. */
  ruler?: Ruler;
  /** What controls() declared before, with the values that were changed outside the code. */
  controls?: ScriptControl[];
}

export interface SceneLimits {
  maxLayers: number;
  maxKeyframes: number;
}

export interface CompPatch {
  background?: string;
  duration?: number;
  fps?: number;
  width?: number;
  height?: number;
  transparent?: boolean;
  markers?: Marker[];
}

export interface SceneOutput {
  /** Top-first, like Composition.layers. */
  layers: Layer[];
  comp: CompPatch;
  warnings: string[];
  /** What the script lets the user change without touching the code. */
  controls: ScriptControl[];
}

export const SHAPE_ALIASES: Record<string, string> = {
  rect: 'rectangle',
  rectangle: 'rectangle',
  square: 'rectangle',
  circle: 'ellipse',
  ellipse: 'ellipse',
  oval: 'ellipse',
  polygon: 'polygon',
  star: 'star',
  path: 'path',
  line: 'path',
  shape: '',
};

export const TYPE_ALIASES: Record<string, LayerType> = {
  text: 'text',
  solid: 'solid',
  image: 'image',
  video: 'video',
  audio: 'audio',
  null: 'null',
  nullObject: 'null',
  group: 'group',
  precomp: 'precomp',
  comp: 'precomp',
  composition: 'precomp',
  adjustment: 'adjustment',
  shader: 'shader',
  particles: 'particles',
  scene3d: 'scene3d',
  '3d': 'scene3d',
  camera: 'camera',
};

const ANIM_KEYS = new Set(['duration', 'delay', 'at', 'easing', 'ease', 'from', 'stagger', 'yoyo', 'repeat', 'hold', 'along', 'orient']);
const TRANSFORM_KEYS = new Set(TRANSFORM_PROPS.map((p) => p.key));
/** Other names for properties; which of them a layer has depends on its type (see find()). */
const SHORT_NAMES = ['z', 'anchorX', 'anchorY', 'scaleX', 'scaleY', 'color', 'strokeColor', 'radius', 'width', 'height', 'size', 'sides', 'timeRemap'];
/** What create() and set() also take, besides the properties. */
const OPTION_NAMES = [...LAYER_OPTIONS, 'gradient', 'stroke', 'points', 'd', 'svg', 'objects'];

interface Target {
  path: string;
  type: ValueType;
  /** The values an "enum" property may have. */
  options?: PropertyDescriptor['options'];
  /** Component index when an alias addresses one dimension of a vector. */
  component?: number;
  /** Convert a script value to the stored value (e.g. circle radius → size). */
  map?: (v: unknown) => unknown;
}

const isHandle = (v: unknown): v is LayerHandle => v instanceof LayerHandle;


/** A layer with separate X and Y has no position of its own: what is asked of it goes to both. */
export const isApart = (h: LayerHandle, prop: string): boolean => prop === 'position' && !!h.layer.separatePosition;

/** One property before the others, in whatever order they are written. */
const startingWith = (key: string, props: Record<string, unknown>) => Object.entries(props).sort(([a], [b]) => Number(b === key) - Number(a === key));
/** The code of a shader says which properties there are. */
const codeFirst = (params: Record<string, unknown>) => startingWith('code', params);
/** Objects adapt to their texture, unless they are given a color and a size. */
const textureFirst = (props: Record<string, unknown>) => startingWith('map', props);

/** What a script calls a file, a composition or a font: a name, an id, or what scene.asset() and scene.compositions() tell about it. */
const nameOf = (v: unknown): unknown => (v && typeof v === 'object' && 'id' in v ? v.id : v);

/** [time, value, easing?] */
type KeyFrame = [number, unknown, unknown?];

function keyFrames(frames: unknown): KeyFrame[] {
  if (!Array.isArray(frames) || !frames.every(Array.isArray)) throw new ScriptError('keys(property, frames): frames must be a list of [time, value, easing?]');
  return frames.map(([t, v, e]) => [Number(t), v, e]);
}

/** With x and y in the middle it can be given to scene.create() as it is. The edges are there to be read. */
export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/* ------------------------------------------------------------------------------ handles */
// Handles are sealed where they are created: assigning a property they do not have is an
// error with a line number (see diagnose()) instead of a silent no-op.

export class LayerHandle {
  /** @internal */
  constructor(
    private readonly b: SceneBuilder,
    /** @internal */ readonly layer: Layer,
  ) {}

  get id(): string {
    return this.layer.id;
  }
  get name(): string {
    return this.layer.name;
  }
  get type(): string {
    return this.layer.type === 'shape' ? String(this.layer.props.shape?.value ?? 'shape') : this.layer.type;
  }
  get start(): number {
    return this.layer.inPoint;
  }
  get end(): number {
    return this.layer.outPoint;
  }

  /* Shorthands for get() and set() */
  get x(): number {
    return this.get('x') as number;
  }
  set x(v: number) {
    this.set({ x: v });
  }
  get y(): number {
    return this.get('y') as number;
  }
  set y(v: number) {
    this.set({ y: v });
  }
  get z(): number {
    return this.get('z') as number;
  }
  set z(v: number) {
    this.set({ z: v });
  }
  get position(): [number, number] {
    return [this.x, this.y];
  }
  set position(v: [number, number]) {
    if (!Array.isArray(v)) throw new ScriptError('position must be [x, y]');
    this.set({ x: v[0], y: v[1] });
  }
  get anchor(): [number, number] {
    return this.get('anchor') as [number, number];
  }
  set anchor(v: [number, number]) {
    this.set({ anchor: v });
  }
  get rotation(): number {
    return this.get('rotation') as number;
  }
  set rotation(v: number) {
    this.set({ rotation: v });
  }
  get scale(): [number, number] {
    return this.get('scale') as [number, number];
  }
  set scale(v: number | [number, number]) {
    this.set({ scale: v });
  }
  get opacity(): number {
    return this.get('opacity') as number;
  }
  set opacity(v: number) {
    this.set({ opacity: v });
  }

  /** Set static values (replaces any animation of those properties). */
  set(props: Record<string, unknown>): this {
    this.b.applyProps(this, props, false);
    return this;
  }

  /** Current value of a property at a composition time (default: the layer's start). */
  get(prop: string, time = this.layer.inPoint): unknown {
    if (isApart(this, prop)) return [this.get('x', time), this.get('y', time)];
    const t = this.b.target(this, prop);
    if (t.path === 'timeRemap' && !this.layer.timeRemap?.enabled) return this.b.localTime(this.layer, time);
    const p = getPropForEdit(this.layer, t.path);
    if (!p) return undefined;
    const v = evaluateProp(p, this.b.localTime(this.layer, time), t.type);
    return t.component !== undefined && Array.isArray(v) ? v[t.component] : v;
  }

  /** The room it takes in the composition: its middle, width and height. */
  bounds(time = this.layer.inPoint): Bounds {
    return this.b.bounds(this, time);
  }

  /** @internal Whether it belongs to the composition of a builder. */
  isFrom(b: SceneBuilder): boolean {
    return this.b === b || this.b.comp.id === b.comp.id;
  }

  animate(opts: Record<string, unknown>): Tween {
    return this.b.animate(this, opts);
  }

  /** Add one keyframe at composition time `time`. */
  key(prop: string, time: number, value: unknown, easing?: unknown): this {
    this.b.keyframe(this, prop, time, value, easing);
    return this;
  }

  /** Add several keyframes: [[time, value, easing?], ...]. */
  keys(prop: string, frames: KeyFrame[]): this {
    for (const [t, v, e] of keyFrames(frames)) this.b.keyframe(this, prop, t, v, e);
    return this;
  }

  /** Attach a per-frame expression (After Effects style) to a property. */
  expression(prop: string, code: string): this {
    this.b.expression(this, prop, code);
    return this;
  }

  effect(type: string, params: Record<string, unknown> = {}): EffectHandle {
    return this.b.addEffect(this, type, params);
  }

  mask(spec: Record<string, unknown>): this {
    this.b.addMask(this, spec);
    return this;
  }

  /** Use another layer as this layer's track matte. */
  matte(source: LayerHandle | string, mode: MatteMode = 'alpha'): this {
    const src = this.b.resolveLayer(source, 'matte');
    if (!['alpha', 'alphaInverted', 'luma', 'lumaInverted'].includes(mode)) throw new ScriptError(`matte(): unknown mode "${mode}" (alpha, alphaInverted, luma, lumaInverted)`);
    this.layer.matte = { layerId: src.id, mode };
    return this;
  }

  /** Follow another layer from now on, staying in the same place. null lets go of it. */
  parent(target: LayerHandle | string | null): this {
    this.b.attach(this, target, this.layer.inPoint);
    return this;
  }

  /** The outline of a shape in composition coordinates. */
  outline(time: number = this.layer.inPoint): PathValue {
    return this.b.outlineOf(this, Number(time), 'outline()');
  }

  /** Add a 3D object to a 3D scene layer. */
  object(kind: string, props: Record<string, unknown> = {}): ObjectHandle {
    return this.b.addObject(this, kind, props);
  }

  /** Trim the layer in time (composition seconds). */
  trim(start: number, end: number): this {
    this.layer.inPoint = Number(start);
    this.layer.outPoint = Number(end);
    this.b.hasEnd(this.layer);
    return this;
  }

  /** Let it run backwards: all animation it has so far, and what it shows. */
  reverse(): this {
    this.b.reverse(this);
    return this;
  }

  toString(): string {
    return `[Layer ${this.layer.name}]`;
  }
}

export class EffectHandle {
  /** @internal */
  constructor(
    private readonly b: SceneBuilder,
    /** @internal */ readonly owner: LayerHandle,
    /** @internal */ readonly effect: Effect,
  ) {}
  get id(): string {
    return this.effect.id;
  }
  set(params: Record<string, unknown>): this {
    for (const [k, v] of codeFirst(params)) this.b.setStatic(this.owner, this.b.effectTarget(this, k), v);
    return this;
  }
  animate(opts: Record<string, unknown>): Tween {
    return this.b.animate(this, opts);
  }
  key(param: string, time: number, value: unknown, easing?: unknown): this {
    this.b.keyframeTarget(this.owner, this.b.effectTarget(this, param), time, value, easing);
    return this;
  }
  keys(param: string, frames: KeyFrame[]): this {
    for (const [t, v, e] of keyFrames(frames)) this.key(param, t, v, e);
    return this;
  }
  expression(param: string, code: string): this {
    this.b.expressionTarget(this.owner, this.b.effectTarget(this, param), code);
    return this;
  }
  enable(on = true): this {
    this.effect.enabled = !!on;
    return this;
  }
}

export class ObjectHandle {
  /** @internal */
  constructor(
    private readonly b: SceneBuilder,
    /** @internal */ readonly owner: LayerHandle,
    /** @internal */ readonly object: Object3D,
  ) {}
  get id(): string {
    return this.object.id;
  }
  set(props: Record<string, unknown>): this {
    const before = String(this.object.props.map?.value ?? '');
    for (const [k, v] of textureFirst(props)) {
      if (k === 'name') this.object.name = String(v);
      else if (k === 'visible') this.object.visible = !!v;
      else if (k === 'parent') this.object.parentId = v === null ? null : this.parentFrom(v).id;
      else this.b.setStatic(this.owner, this.b.objectTarget(this, k), v);
      if (k === 'map') adaptToTexture(this.b.ctx.project, this.object, before);
    }
    return this;
  }
  /** Another object of the same layer: a handle, a name or an id. */
  private parentFrom(v: unknown): Object3D {
    const objects = this.owner.layer.objects ?? [];
    const parent = v instanceof ObjectHandle ? objects.find((o) => o === v.object) : (objects.find((o) => o.id === v) ?? objects.find((o) => o.name === v));
    if (!parent) throw new ScriptError(`${this.object.name} cannot follow ${v instanceof ObjectHandle ? v.object.name : describe(v)}, because that is not an object of ${this.owner.layer.name}`);
    if (!canParentObject(objects, this.id, parent.id)) {
      throw new ScriptError(`${this.object.name} cannot follow ${parent.name}, because ${parent === this.object ? 'an object cannot follow itself' : `${parent.name} already follows ${this.object.name}`}`);
    }
    return parent;
  }
  animate(opts: Record<string, unknown>): Tween {
    return this.b.animate(this, opts);
  }
  key(prop: string, time: number, value: unknown, easing?: unknown): this {
    this.b.keyframeTarget(this.owner, this.b.objectTarget(this, prop), time, value, easing);
    return this;
  }
  keys(prop: string, frames: KeyFrame[]): this {
    for (const [t, v, e] of keyFrames(frames)) this.key(prop, t, v, e);
    return this;
  }
  expression(prop: string, code: string): this {
    this.b.expressionTarget(this.owner, this.b.objectTarget(this, prop), code);
    return this;
  }
}

export interface Tween {
  start: number;
  end: number;
}

type Animatable = LayerHandle | EffectHandle | ObjectHandle;

/* ------------------------------------------------------------------------------ builder */

export class SceneBuilder {
  readonly handles: LayerHandle[] = [];
  readonly warnings: string[] = [];
  private keys = new Map<string, number>();
  private typeCounters = new Map<string, number>();
  private patch: CompPatch = {};
  private markers: Marker[] = [];
  private keyframeCount = 0;
  /** Layers without an end of their own: they last as long as the composition. */
  private readonly untilEnd = new Set<Layer>();
  /** Time remapping that was only added for an expression, with the keyframes that give it the usual time. */
  private readonly usualTime = new Map<Layer, Keyframe[]>();
  private readonly limits: SceneLimits;
  /** The composition with the settings this script has made so far. */
  readonly comp: Composition;
  readonly controls: ScriptControl[] = [];
  /** The generator whose layers are being made; positions count from its middle. */
  private inside: { prefix: string; depth: number; counters: Map<string, number>; duration: number } | null = null;
  private readonly generated = new Map<Layer, GeneratorDescriptor>();
  /** @internal */
  readonly ruler: Ruler;
  /** @internal What the data of the composition does not tell. */
  readonly surroundings: Surroundings;
  /** @internal Milliseconds that physics() took so far. */
  physicsTime = 0;

  constructor(readonly ctx: SceneContext) {
    this.comp = { ...ctx.comp };
    this.limits = { maxLayers: 2000, maxKeyframes: 200_000, ...ctx.limits };
    this.ruler = ctx.ruler ?? new Ruler();
    this.surroundings = { project: ctx.project, text: this.ruler.text };
  }

  warn(msg: string): void {
    if (this.warnings.length < 200 && !this.warnings.includes(msg)) {
      this.warnings.push(msg);
      this.ctx.log('warn', [msg]);
    }
  }

  private lastUntilEnd(layer: Layer): void {
    layer.outPoint = Math.max(layer.inPoint + 1 / this.comp.fps, this.comp.duration);
  }

  /** @internal The layer has an end of its own from now on. */
  hasEnd(layer: Layer): void {
    this.untilEnd.delete(layer);
  }

  localTime(layer: Layer, t: number): number {
    return (t - layer.startTime) / (layer.stretch || 1);
  }

  /* ---------------------------------------------------------------- creation */

  create(kind: string, props: Record<string, unknown> = {}, pivot?: [number, number]): LayerHandle {
    if (typeof kind !== 'string') throw new ScriptError('scene.create(type, props): type must be a string such as "circle" or "text"');
    if (this.handles.length >= this.limits.maxLayers) throw new ScriptError(`Too many layers (limit ${this.limits.maxLayers})`);
    props = props && typeof props === 'object' ? props : {};
    let type: LayerType;
    let shape: string | null = null;
    if (Object.hasOwn(SHAPE_ALIASES, kind)) {
      type = 'shape';
      shape = SHAPE_ALIASES[kind] || null;
    } else if (Object.hasOwn(TYPE_ALIASES, kind)) type = TYPE_ALIASES[kind];
    else {
      const generator = this.ctx.plugins?.generator(kind);
      if (generator) return this.generate(generator, props);
      const [plugin, rest] = kind.split('/');
      if (rest) throw new ScriptError(`Unknown layer type "${kind}". Is the plugin "${plugin}" installed and switched on?`);
      const known = [...Object.keys(SHAPE_ALIASES), ...Object.keys(TYPE_ALIASES), ...(this.ctx.plugins?.generatorTypes ?? [])];
      throw new ScriptError(`Unknown layer type "${kind}". ${instead(kind, known, 'Use one of:')}`);
    }
    if (type === 'camera' && this.inside) throw new ScriptError('A generator cannot add a camera: it would change the whole composition');
    const counter = this.count(kind);
    const defaultName = `${kind[0].toUpperCase()}${kind.slice(1)} ${counter}`;
    const layer = createLayer(type, this.comp, { name: typeof props.name === 'string' ? props.name : defaultName });
    if (shape) layer.props.shape = { value: shape };
    if (kind === 'line') layer.props.fillEnabled = { value: false };
    if (kind === 'line') layer.props.strokeEnabled = { value: true };
    if (kind === 'square' && props.size === undefined && props.width === undefined) layer.props.size = { value: [200, 200] };
    const baseKey = (this.inside?.prefix ?? '') + (typeof props.key === 'string' && props.key ? props.key : layer.name);
    const n = (this.keys.get(baseKey) ?? 0) + 1;
    this.keys.set(baseKey, n);
    layer.script = { scriptId: this.ctx.scriptId, key: n === 1 ? baseKey : `${baseKey}#${n}`, overrides: [] };
    if (type === 'group' && pivot) setGroupPivot(layer, pivot);
    const h = Object.seal(new LayerHandle(this, layer));
    this.handles.push(h);
    this.applyProps(h, props, true);
    this.placeByDefault(h, props);
    return h;
  }

  private count(kind: string): number {
    const counters = this.inside?.counters ?? this.typeCounters;
    const n = (counters.get(kind) ?? 0) + 1;
    counters.set(kind, n);
    return n;
  }

  /** Let a plugin make layers and put them into a group, which takes the place of a single layer. */
  private generate(generator: Generator, props: Record<string, unknown>): LayerHandle {
    const { name: label, params } = generator.descriptor;
    const depth = (this.inside?.depth ?? 0) + 1;
    if (depth > 8) throw new ScriptError(`${label}: generators are nested too deeply`);
    const mine = new Set(params.map((d) => d.key));
    const own = Object.fromEntries(Object.entries(props).filter(([k]) => !mine.has(k)));
    const values = controlValues(params, props, label);
    // in the middle of the picture unless it says otherwise, like any layer
    const middle = own.position === undefined && own.parent === undefined && !this.inside ? { x: this.comp.width / 2, y: this.comp.height / 2 } : {};
    const first = this.handles.length;
    const group = this.create('group', { ...middle, name: `${label} ${this.count(generator.descriptor.type)}`, collapsed: true, ...own }, [0, 0]);
    this.generated.set(group.layer, generator.descriptor);
    const outer = this.inside;
    this.inside = { prefix: `${group.layer.script!.key}/`, depth, counters: new Map(), duration: (group.end - group.start) / group.layer.stretch };
    try {
      generator.create(this.localScene(group, first + 1), values, `${this.ctx.seed ?? this.ctx.scriptId}:${group.layer.script!.key}`);
    } finally {
      this.inside = outer;
    }
    const made = this.handles.splice(first + 1);
    this.handles.splice(first, 1, ...made, group);
    if (!made.length) this.warn(`${group.name} has no layers`);
    // its time 0 is where the group starts, and it plays at the group's speed
    const { inPoint, outPoint, stretch } = group.layer;
    const zero = own.startTime === undefined && own.offset === undefined ? inPoint : group.layer.startTime;
    const open = this.untilEnd.has(group.layer);
    for (const { layer } of made) {
      layer.groupId ??= group.id;
      layer.startTime = zero + layer.startTime * stretch;
      layer.inPoint = zero + layer.inPoint * stretch;
      layer.outPoint = this.untilEnd.has(layer) ? Math.max(outPoint, layer.inPoint + 1 / this.comp.fps) : zero + layer.outPoint * stretch;
      layer.stretch *= stretch;
      if (!open) this.untilEnd.delete(layer);
    }
    group.layer.startTime = 0;
    group.layer.stretch = 1;
    return group;
  }

  /** The `scene` of a generator: it makes layers around 0, 0 and leaves the composition alone. */
  private localScene(group: LayerHandle, first: number): Record<string, unknown> {
    const { comp } = this;
    const duration = (group.end - group.start) / group.layer.stretch;
    const refuse = (what: string) => () => {
      throw new ScriptError(`scene.${what}() is for scene scripts. A generator only makes layers`);
    };
    const mine = () => this.handles.slice(first);
    return Object.freeze({
      width: comp.width,
      height: comp.height,
      fps: comp.fps,
      duration,
      frameDuration: 1 / comp.fps,
      center: Object.freeze([0, 0]),
      name: comp.name,
      ...this.making(),
      camera: refuse('camera'),
      get layers() {
        return mine();
      },
      find: (name: string) => mine().find((h) => h.name === name) ?? null,
      ...Object.fromEntries(['background', 'setDuration', 'setFps', 'setSize', 'transparent', 'marker'].map((k) => [k, refuse(k)])),
    });
  }

  /** @internal The part of `scene` that makes layers and looks things up. */
  making() {
    const { project } = this.ctx;
    return {
      create: (type: string, props?: Record<string, unknown>) => this.create(type, props ?? {}),
      group: (name: string | Record<string, unknown>, children?: LayerHandle[], props?: Record<string, unknown>) => this.group(name, children ?? [], props ?? {}),
      camera: (props?: Record<string, unknown>) => this.create('camera', props ?? {}),
      asset: (name: string) => assetInfo(this.resolveAsset(name, ['image', 'video', 'audio', 'font', 'model', 'other'])),
      assets: () => project.assets.map(assetInfo),
      compositions: () => project.compositions.map((c) => Object.freeze({ id: c.id, name: c.name, width: c.width, height: c.height, duration: c.duration, fps: c.fps })),
    };
  }

  /** controls(): declare values that can be changed outside the code, and get them. */
  declareControls(spec: unknown): Readonly<Record<string, PropValue>> {
    const generator = typeof spec === 'string' ? this.ctx.plugins?.generator(spec) : undefined;
    if (typeof spec === 'string' && !generator) throw new ScriptError(`controls(): there is no generator "${spec}"`);
    const list = generator?.descriptor.params ?? describeControls(spec, 'controls()');
    for (const d of list) if (this.controls.some((c) => c.key === d.key)) throw new ScriptError(`controls(): "${d.key}" is declared twice`);
    const values: Record<string, PropValue> = {};
    for (const d of list) {
      const value = valueInForce(d, this.ctx.controls?.find((c) => c.key === d.key), !!generator);
      this.controls.push(value === undefined ? d : { ...d, value });
      values[d.key] = value ?? d.default;
    }
    return Object.freeze(values);
  }

  /** Where a new layer goes along the axes the script did not give. */
  private placeByDefault(h: LayerHandle, props: Record<string, unknown>): void {
    const { layer } = h;
    if (props.position !== undefined || layer.separatePosition) return;
    const parent = layer.parentId ? (this.handles.find((x) => x.id === layer.parentId)?.layer ?? this.comp.layers.find((l) => l.id === layer.parentId)) : undefined;
    // on its parent; a group whose anchor was chosen stays at rest there
    const inMiddle = (parent && parent.type !== 'group') || (this.inside && layer.type !== 'group' && layer.type !== 'camera');
    const at = inMiddle ? [0, 0] : layer.type === 'group' ? (layer.transform.anchor.value as number[]) : null;
    if (!at) return;
    const cur = layer.transform.position.value as number[];
    layer.transform.position = { value: [props.x === undefined ? at[0] : cur[0], props.y === undefined ? at[1] : cur[1]] };
  }

  /** The composition with the layers of this script, as they are now, and those that others made. */
  private withAll(...layers: Layer[]): Composition {
    return { ...this.comp, layers: [...new Set([...this.handles.map((x) => x.layer), ...this.comp.layers, ...layers])] };
  }

  /** @internal Values and places of layers as they are now. */
  evaluator(layers: Layer[]): CompositionEvaluator {
    return new CompositionEvaluator(this.ctx.project, this.withAll(...layers));
  }

  /** @internal The edges of the picture, and how long there is something in it. Generators have 0, 0 in the middle. */
  room(): { frame: { left: number; top: number; right: number; bottom: number }; duration: number } {
    const { width, height, duration } = this.comp;
    const [x, y] = this.inside ? [width / 2, height / 2] : [0, 0];
    return { frame: { left: -x, top: -y, right: width - x, bottom: height - y }, duration: this.inside?.duration ?? duration };
  }

  bounds(h: LayerHandle, time: unknown): Bounds {
    const t = coerce('number', time, 'bounds(time)') as number;
    const ev = this.evaluator([h.layer]);
    const parent = ev.transformParent(h.layer);
    const { position } = ev.transform(h.layer, t);
    const [ax, ay] = parent ? Mat.apply(ev.worldMatrix(parent, t), position) : position;
    // what shows nothing is a point where the layer is
    const box = boxAround(layerOutline(ev, h.layer, t, this.surroundings)) ?? { x: ax, y: ay, width: 0, height: 0 };
    const [x, y, width, height] = [box.x + box.width / 2, box.y + box.height / 2, box.width, box.height].map((v) => roundTo(v, 1000));
    const edges = { left: x - width / 2, top: y - height / 2, right: x + width / 2, bottom: y + height / 2 };
    return Object.freeze(Object.defineProperties({ x, y, width, height }, Object.fromEntries(Object.entries(edges).map(([k, value]) => [k, { value }])))) as Bounds;
  }

  /** Parent a layer that already has its place: the place stays, x and y become relative to the parent. */
  attach(h: LayerHandle, target: LayerHandle | string | null, time: number): void {
    const parent = target === null ? null : this.resolveLayer(target, 'parent');
    const comp = this.withAll(h.layer);
    if (parent && !canParent(comp, h.id, parent.id)) throw new ScriptError(`${h.name} cannot follow ${parent.name}, because ${parent.name === h.name ? 'a layer cannot follow itself' : `${parent.name} already follows ${h.name}`}`);
    reparentLayers(comp, h.layer, { parentId: parent?.id ?? null }, Math.max(0, time));
  }

  group(nameOrProps: string | Record<string, unknown>, children: LayerHandle[] = [], props: Record<string, unknown> = {}): LayerHandle {
    const p = typeof nameOrProps === 'string' ? { ...props, name: nameOrProps } : { ...nameOrProps };
    if (!Array.isArray(children)) throw new ScriptError('scene.group(name, children): children must be an array of layers');
    for (const c of children) if (!isHandle(c)) throw new ScriptError('scene.group(): children must be layers returned by scene.create()');
    // Members keep composition coordinates; the group sits, turns and scales around their middle.
    // Positions as created count, so that layers which fly in are measured where they end up.
    const free = children.filter((c) => !c.layer.parentId);
    const pts = (free.length ? free : children).map(({ layer: l }) => (l.separatePosition ? [Number(l.transform.positionX.value), Number(l.transform.positionY.value)] : (l.transform.position.value as number[])));
    const mid = (i: 0 | 1) => (Math.min(...pts.map((v) => v[i])) + Math.max(...pts.map((v) => v[i]))) / 2;
    const g = this.create('group', p, pts.length ? [mid(0), mid(1)] : undefined);
    for (const c of children) c.layer.groupId = g.id;
    return g;
  }

  /* ---------------------------------------------------------------- property targets */

  /** The property that a script calls `key`. Names in `also` mean something else where it was used. */
  target(h: LayerHandle, key: string, also: readonly string[] = []): Target {
    const found = this.find(h, key);
    if (found) return found;
    const layer = h.layer;
    if (key === 'timeRemap') throw new ScriptError(`"${layer.name}": nothing runs by itself in a ${layer.type} layer, so it has no timeRemap. Videos, sounds, compositions, particles, shaders and 3D scenes have it`);
    const generator = this.generated.get(layer);
    if (generator?.params.some((p) => p.key === key)) throw new ScriptError(`${generator.name}: "${key}" is given when it is made and cannot change after that. Set or animate x, y, scale, rotation and opacity instead`);
    const known = ['x', 'y', 'scale', 'rotation', 'opacity', 'anchor', ...layerPropDescriptors(layer).map((p) => p.key)];
    const others = [...SHORT_NAMES.filter((k) => this.find(h, k)), ...also];
    throw new ScriptError(`"${key}" is not a property of ${layer.type} layer "${layer.name}". ${instead(key, known, 'Known:', others)}`);
  }

  private find(h: LayerHandle, key: string): Target | null {
    const layer = h.layer;
    const shape = layer.type === 'shape' ? String(layer.props.shape?.value) : '';
    const sep = !!layer.separatePosition;
    switch (key) {
      case 'x':
        return sep ? { path: 'transform.positionX', type: 'number' } : { path: 'transform.position', type: 'vec2', component: 0 };
      case 'y':
        return sep ? { path: 'transform.positionY', type: 'number' } : { path: 'transform.position', type: 'vec2', component: 1 };
      case 'z':
        return { path: 'transform.depth', type: 'number' };
      case 'anchorX':
        return { path: 'transform.anchor', type: 'vec2', component: 0 };
      case 'anchorY':
        return { path: 'transform.anchor', type: 'vec2', component: 1 };
      case 'scaleX':
        return { path: 'transform.scale', type: 'vec2', component: 0 };
      case 'scaleY':
        return { path: 'transform.scale', type: 'vec2', component: 1 };
      case 'scale':
        return { path: 'transform.scale', type: 'vec2', map: (v) => (typeof v === 'number' ? [v, v] : v) };
      case 'color':
      case 'fill':
        if (layer.type === 'shape' || layer.type === 'text') return { path: 'props.fill', type: 'color' };
        if ('color' in layer.props) return { path: 'props.color', type: 'color' };
        if ('tint' in layer.props) return { path: 'props.tint', type: 'color' };
        break;
      case 'strokeColor':
        return { path: 'props.stroke', type: 'color' };
      case 'radius':
        if (shape === 'ellipse') return { path: 'props.size', type: 'vec2', map: (v) => (typeof v === 'number' ? [v * 2, v * 2] : v) };
        if (shape === 'rectangle') return { path: 'props.cornerRadius', type: 'number' };
        if (shape === 'polygon' || shape === 'star') return { path: 'props.outerRadius', type: 'number' };
        break;
      case 'width':
        if (this.vecSize(layer)) return { path: 'props.size', type: 'vec2', component: 0 };
        break;
      case 'height':
        if (this.vecSize(layer)) return { path: 'props.size', type: 'vec2', component: 1 };
        break;
      case 'size':
        if (this.vecSize(layer)) return { path: 'props.size', type: 'vec2', map: (v) => (typeof v === 'number' ? [v, v] : v) };
        break;
      case 'sides':
        return { path: 'props.points', type: 'number' };
      case 'timeRemap':
        return hasOwnTime(layer) ? { path: 'timeRemap', type: 'number' } : null;
    }
    if (key.startsWith('transform.') || key.startsWith('props.')) {
      return this.described(key, layerPropDescriptors(layer).find((p) => `props.${p.key}` === key), getPropType(layer, key));
    }
    if (TRANSFORM_KEYS.has(key)) {
      if (key === 'position' && sep) return { path: 'transform.position', type: 'vec2' };
      return { path: `transform.${key}`, type: TRANSFORM_PROPS.find((p) => p.key === key)!.type };
    }
    const d = layerPropDescriptors(layer).find((p) => p.key === key);
    return d ? this.described(`props.${key}`, d) : null;
  }

  /** The target for a property as it is described. Files, compositions and fonts can be given by name. */
  private described(path: string, d: PropertyDescriptor | undefined, type: ValueType = d?.type ?? 'number'): Target {
    const map = type === 'asset' ? (v: unknown) => this.pictureId(v, d?.assetKinds ?? ['image']) : type === 'font' ? (v: unknown) => this.fontId(v) : undefined;
    return { path, type, options: d?.options, ...(map && { map }) };
  }

  private vecSize(layer: Layer): boolean {
    return layerPropDescriptors(layer).some((d) => d.key === 'size' && d.type === 'vec2');
  }

  effectTarget(e: EffectHandle, param: string): Target {
    const d = getEffectDescriptor(e.effect.type);
    const pd = d?.params.find((p) => p.key === param) ?? (d?.dynamicParams?.(e.effect) ?? []).find((p) => p.key === param);
    if (!pd && !(param in e.effect.params)) throw new ScriptError(`Effect "${e.effect.type}" has no parameter "${param}". ${instead(param, (d?.params ?? []).map((p) => p.key), 'Parameters:')}`);
    return this.described(`effects.${e.effect.id}.${param}`, pd);
  }

  objectTarget(o: ObjectHandle, prop: string): Target {
    const props = object3DDescriptors(o.object.kind);
    const pd = props.find((p) => p.key === prop);
    if (!pd) throw new ScriptError(`3D ${o.object.kind} has no property "${prop}". ${instead(prop, props.map((p) => p.key), 'Properties:', ['parent', 'name', 'visible'])}`);
    return this.described(`objects.${o.object.id}.${prop}`, pd);
  }

  /** @internal */
  prop(layer: Layer, path: string): AnimProp {
    // switched off is as good as not there
    if (path === 'timeRemap' && !layer.timeRemap?.enabled) layer.timeRemap = null;
    const p = getPropForEdit(layer, path, () => ({ value: 0 }));
    if (!p) throw new ScriptError(`Cannot address property "${path}"`);
    return p;
  }

  /** Full stored value for a target (vector components merged into the current vector). */
  private fullValue(layer: Layer, t: Target, v: unknown, base: PropValue, what: string): PropValue {
    const mapped = t.map ? t.map(v) : v;
    if (t.component !== undefined) {
      const vec = Array.isArray(base) ? [...(base as number[])] : [0, 0];
      vec[t.component] = coerce('number', mapped, what) as number;
      return vec;
    }
    return t.options ? chooseOption(t.options, mapped, what) : coerce(t.type, mapped, what);
  }

  setStatic(h: LayerHandle, t: Target, v: unknown): void {
    const p = this.prop(h.layer, t.path);
    const base = t.component !== undefined ? evaluateProp(p, 0, t.type) : p.value;
    p.value = this.fullValue(h.layer, t, v, base, `${h.name}.${t.path}`);
    delete p.keyframes;
  }

  keyframeTarget(h: LayerHandle, t: Target, time: number, v: unknown, easing?: unknown): void {
    if (!Number.isFinite(time)) throw new ScriptError('Keyframe time must be a number (seconds)');
    if (++this.keyframeCount > this.limits.maxKeyframes) throw new ScriptError(`Too many keyframes (limit ${this.limits.maxKeyframes})`);
    const p = this.prop(h.layer, t.path);
    const lt = this.localTime(h.layer, time);
    const base = evaluateProp(p, lt, t.type);
    const value = this.fullValue(h.layer, t, v, base, `${h.name}.${t.path}`);
    setKeyframe(p, lt, value, easing === undefined ? undefined : parseEasing(easing));
  }

  keyframe(h: LayerHandle, prop: string, time: number, v: unknown, easing?: unknown): void {
    if (isApart(h, prop)) {
      const [x, y] = coerce('vec2', v, `${h.name}.position`) as number[];
      this.keyframe(h, 'x', time, x, easing);
      this.keyframe(h, 'y', time, y, easing);
      return;
    }
    if (prop === 'x' || prop === 'y') this.ensureSeparate(h);
    this.keyframeTarget(h, this.target(h, prop), time, v, easing);
  }

  expressionTarget(h: LayerHandle, t: Target, code: string): void {
    if (typeof code !== 'string') throw new ScriptError('expression(prop, code): code must be a string');
    if (t.component !== undefined) throw new ScriptError(`Expressions apply to whole properties; use "${t.path.split('.').pop()}" instead of a single dimension`);
    if (t.path === 'timeRemap' && !h.layer.timeRemap?.enabled) this.remapForExpression(h.layer);
    const p = this.prop(h.layer, t.path);
    p.expression = code;
    p.expressionEnabled = true;
  }

  /** `value` is the usual time in expressions of timeRemap. */
  private remapForExpression(layer: Layer): void {
    remapTime(this.ctx.project, layer);
    this.usualTime.set(layer, layer.timeRemap!.keyframes!);
  }

  /** @internal */
  reverse(h: LayerHandle): void {
    const changed = reverseLayers(this.ctx.project, this.withAll(h.layer), [h.id]);
    if (!changed.size) this.warn(`${h.name}: there is nothing to reverse, because nothing moves in it so far`);
    // these have an end of their own now
    for (const [layer, paths] of changed) if (paths.includes('layer.timing')) this.untilEnd.delete(layer);
  }

  expression(h: LayerHandle, prop: string, code: string): void {
    if (prop === 'x' || prop === 'y') this.ensureSeparate(h);
    else if (isApart(h, prop)) setSeparatePosition(h.layer, false);
    this.expressionTarget(h, this.target(h, prop), code);
  }

  private ensureSeparate(h: LayerHandle): void {
    if (!h.layer.separatePosition) setSeparatePosition(h.layer, true);
  }

  /* ---------------------------------------------------------------- props */

  /** What a layer has of its own goes before what every layer takes: the speed of particles is not that of the layer. */
  isOption(layer: Layer, key: string): boolean {
    return LAYER_OPTIONS.has(key) && !layerPropDescriptors(layer).some((d) => d.key === key);
  }

  applyProps(h: LayerHandle, props: Record<string, unknown>, creating: boolean): void {
    const layer = h.layer;
    const comp = this.comp;
    const shape = layer.type === 'shape' ? String(layer.props.shape?.value) : '';
    // the code of a shader comes first, because it says which properties there are
    if (props.code !== undefined) this.applyOwn(h, 'code', props.code);
    const options: Array<[string, unknown]> = [];
    const own: Array<[string, unknown]> = [];
    for (const [k, v] of Object.entries(props)) if (v !== undefined && k !== 'code') (this.isOption(layer, k) ? options : own).push([k, v]);
    // explicit timing first so durations measure from the right start
    const num = (v: unknown, what: string) => coerce('number', v, `${layer.name}.${what}`) as number;
    for (const [k, v] of options) {
      switch (k) {
        case 'start':
        case 'inPoint':
          layer.inPoint = num(v, k);
          break;
        case 'startTime':
        case 'offset':
          layer.startTime = num(v, k);
          break;
        case 'stretch':
          layer.stretch = Math.max(0.01, num(v, k));
          break;
        case 'speed':
          layer.stretch = 1 / Math.max(0.01, num(v, k));
          break;
      }
    }
    let timed = false;
    for (const [k, v] of options) {
      if (k === 'end' || k === 'outPoint') layer.outPoint = num(v, k);
      else if (k === 'duration') layer.outPoint = layer.inPoint + Math.max(0, num(v, k));
      else continue;
      timed = true;
    }
    if (timed) this.untilEnd.delete(layer);
    else if (creating) this.untilEnd.add(layer);
    if (this.untilEnd.has(layer)) this.lastUntilEnd(layer);
    // first, because x and y given along with it are relative to the parent
    if (!creating && props.parent !== undefined) h.parent(props.parent as LayerHandle | string | null);
    const hasX = props.x !== undefined;
    const hasY = props.y !== undefined;
    if ((hasX || hasY) && !layer.separatePosition) {
      const cur = (layer.transform.position.value as number[]) ?? [comp.width / 2, comp.height / 2];
      layer.transform.position = { value: [hasX ? num(props.x, 'x') : cur[0], hasY ? num(props.y, 'y') : cur[1]] };
    }

    for (const [k, v] of options) this.applyControl(h, k, v, timed, creating);
    for (const [k, v] of own) {
      if (k === 'x' || k === 'y') {
        if (layer.separatePosition) this.setStatic(h, this.target(h, k), v);
        continue;
      }
      if (isApart(h, k)) {
        (coerce('vec2', v, `${layer.name}.position`) as number[]).forEach((n, i) => this.setStatic(h, this.target(h, i ? 'y' : 'x'), n));
        continue;
      }
      switch (k) {
        case 'stroke':
          if (layer.type === 'shape' || layer.type === 'text') {
            if (v === false || v === null) {
              layer.props.strokeEnabled = { value: false };
              continue;
            }
            if (typeof v === 'object' && !Array.isArray(v)) {
              const s = v as Record<string, unknown>;
              layer.props.strokeEnabled = { value: true };
              if (s.color !== undefined) this.setStatic(h, { path: 'props.stroke', type: 'color' }, s.color);
              if (s.width !== undefined) this.setStatic(h, { path: 'props.strokeWidth', type: 'number' }, s.width);
              if (s.dash !== undefined) this.setStatic(h, { path: 'props.dash', type: 'number' }, s.dash);
              if (s.gap !== undefined) this.setStatic(h, { path: 'props.gap', type: 'number' }, s.gap);
              continue;
            }
            layer.props.strokeEnabled = { value: true };
            this.setStatic(h, { path: 'props.stroke', type: 'color' }, v);
            continue;
          }
          break;
        case 'strokeWidth':
          if (layer.type === 'shape' || layer.type === 'text') layer.props.strokeEnabled = { value: true };
          break;
        case 'fill':
        case 'color':
          if ((layer.type === 'shape' || layer.type === 'text') && (v === false || v === null || v === 'none')) {
            layer.props.fillEnabled = { value: false };
            continue;
          }
          break;
        case 'gradient':
          this.applyGradient(h, v);
          continue;
        case 'points':
          if (Array.isArray(v) && layer.type === 'shape') {
            layer.props.shape = { value: 'path' };
            layer.props.path = { value: pointsPath(v, props.closed !== false && shape !== 'path' ? true : props.closed === true) };
            continue;
          }
          break;
        case 'closed':
          continue;
        case 'timeRemap':
          if (v === null || v === false) {
            layer.timeRemap = null;
            continue;
          }
          break;
        case 'd':
        case 'svg':
          if (layer.type === 'shape') {
            const paths = parseSvgPath(String(v));
            if (!paths.length) throw new ScriptError(`${layer.name}: could not parse SVG path data`);
            layer.props.shape = { value: 'path' };
            layer.props.path = { value: paths[0] };
            if (paths.length > 1) this.warn(`${layer.name}: SVG path has ${paths.length} subpaths; only the first is used (create one shape per subpath)`);
            continue;
          }
          break;
        case 'path':
          if (layer.type === 'shape' && isPathValue(v)) {
            layer.props.shape = { value: 'path' };
            layer.props.path = { value: v };
            continue;
          }
          break;
        case 'objects':
          if (layer.type === 'scene3d' && Array.isArray(v)) {
            for (const o of v) {
              const spec = (o ?? {}) as Record<string, unknown>;
              const { kind, ...rest } = spec;
              h.object(String(kind ?? 'box'), rest);
            }
            continue;
          }
          break;
      }
      this.applyOwn(h, k, v);
    }
  }

  private applyOwn(h: LayerHandle, key: string, v: unknown): void {
    try {
      this.setStatic(h, this.target(h, key, OPTION_NAMES), v);
    } catch (e) {
      if (e instanceof ScriptError) this.warn(e.message);
      else throw e;
    }
  }

  private applyControl(h: LayerHandle, k: string, v: unknown, timed: boolean, creating: boolean): void {
    const layer = h.layer;
    switch (k) {
      case 'name':
        layer.name = String(v);
        break;
      case 'parent':
        if (creating) layer.parentId = v === null ? null : this.resolveLayer(v, 'parent').id;
        break;
      case 'group':
        layer.groupId = v === null ? null : this.resolveLayer(v, 'group').id;
        break;
      case 'blendMode':
      case 'blend':
        if (!isBlendMode(v)) throw new ScriptError(`Unknown blend mode ${describe(v)}. ${instead(String(v), BLEND_MODES, 'Use one of:')}`);
        layer.blendMode = v;
        break;
      case 'motionBlur':
        layer.motionBlur = !!v;
        break;
      case 'orient':
        layer.orient = !!v;
        break;
      case 'visible':
        layer.visible = !!v;
        break;
      case 'muted':
        layer.muted = !!v;
        break;
      case 'shy':
        layer.shy = !!v;
        break;
      case 'collapsed':
        layer.collapsed = !!v;
        break;
      case 'label':
        layer.label = String(v);
        break;
      case 'notes':
        layer.notes = String(v);
        break;
      case 'asset': {
        const kinds: SourceKind[] = layer.type === 'audio' ? ['audio', 'video'] : layer.type === 'video' ? ['video'] : layer.type === 'image' ? ['image'] : ['image', 'video', 'audio', 'model'];
        const a = this.resolveAsset(v, kinds);
        layer.source = { ...(layer.source ?? {}), assetId: a.id };
        // footage stops where the media ends unless the script set the timing itself
        if ((layer.type === 'video' || layer.type === 'audio') && a.duration && !timed) layer.outPoint = Math.min(layer.outPoint, layer.inPoint + a.duration * (layer.stretch || 1));
        break;
      }
      case 'composition':
      case 'comp': {
        if (layer.type !== 'precomp') {
          this.warn(`"${k}" only applies to precomp layers`);
          break;
        }
        layer.source = { compositionId: this.resolveComposition(v).id };
        break;
      }
      case 'matte': {
        const m = v as { layer?: unknown; mode?: MatteMode } | LayerHandle;
        if (isHandle(m)) h.matte(m);
        else if (m && typeof m === 'object') h.matte(this.resolveLayer(m.layer, 'matte'), m.mode ?? 'alpha');
        break;
      }
      case 'key':
      case 'start':
      case 'inPoint':
      case 'end':
      case 'outPoint':
      case 'duration':
      case 'startTime':
      case 'offset':
      case 'stretch':
      case 'speed':
        break;
    }
  }

  /** A shape is filled with the gradient, everything else gets it as an effect that covers its colors. */
  private applyGradient(h: LayerHandle, v: unknown): void {
    const { layer } = h;
    const onShape = layer.type === 'shape';
    if (!onShape && !getLayerType(layer.type)?.effects) {
      this.warn(`${layer.type} layers cannot have a gradient`);
      return;
    }
    const overlay = layer.effects.find((e) => e.type === 'gradientOverlay');
    if (v === false || v === null || v === 'none') {
      if (onShape) layer.props.fillType = { value: 'solid' };
      else if (overlay) layer.effects.splice(layer.effects.indexOf(overlay), 1);
      return;
    }
    const g = (Array.isArray(v) ? { colors: v } : typeof v === 'object' ? v : {}) as { type?: unknown; colors?: unknown; from?: unknown; to?: unknown; angle?: unknown; offset?: unknown; start?: unknown; end?: unknown };
    let colors = (Array.isArray(g.colors) ? g.colors : [g.from ?? '#00E5FF', g.to ?? '#7C4DFF']).map((c) => coerce('color', c, `${h.name}.gradient`) as string);
    if (!colors.length) colors = ['#00E5FF', '#7C4DFF'];
    if (colors.length === 1) colors = [colors[0], colors[0]];
    if (colors.length > MAX_GRADIENT_COLORS) {
      const all = colors.map((c) => parseColor(c));
      colors = Array.from({ length: MAX_GRADIENT_COLORS }, (_, i) => formatColor(gradientColor(all, i / (MAX_GRADIENT_COLORS - 1))));
      this.warn(`A gradient has up to ${MAX_GRADIENT_COLORS} colors; the ${all.length} of "${h.name}" were blended into that many`);
    }
    const radial = g.type === 'radial';
    if (!onShape) {
      const e = overlay ? Object.seal(new EffectHandle(this, h, overlay)) : this.addEffect(h, 'gradientOverlay', { name: 'Gradient' });
      e.set({ kind: radial ? 'radial' : 'linear', count: colors.length, ...Object.fromEntries(colors.map((c, i) => [`color${i + 1}`, c])), angle: g.angle ?? 0, offset: g.offset ?? 0 });
      if (g.start !== undefined || g.end !== undefined) this.warn(`${h.name}: start and end of a gradient work on shapes only. Use angle here.`);
      return;
    }
    const set = (key: string, type: ValueType, value: unknown) => this.setStatic(h, { path: `props.${key}`, type }, value);
    set('fillEnabled', 'boolean', true);
    layer.props.fillType = { value: radial ? 'radial' : 'linear' };
    set('gradientCount', 'number', colors.length);
    colors.forEach((c, i) => set(i ? `fill${i + 1}` : 'fill', 'color', c));
    set('gradientAngle', 'number', g.angle ?? 0);
    set('gradientOffset', 'number', g.offset ?? 0);
    const fit = g.start === undefined && g.end === undefined;
    set('gradientFit', 'boolean', fit);
    if (fit) return;
    // one end alone: a radial gradient begins in the middle, a linear one runs through it
    const at = (p: unknown) => coerce('vec2', p, `${h.name}.gradient`) as number[];
    const across = (p: number[]) => [-p[0], -p[1]];
    const start = g.start !== undefined ? at(g.start) : radial ? [0, 0] : across(at(g.end));
    const end = g.end !== undefined ? at(g.end) : radial ? [start[0] + 120, start[1]] : across(start);
    set('gradientStart', 'vec2', start);
    set('gradientEnd', 'vec2', end);
  }

  resolveLayer(v: unknown, what: string): LayerHandle {
    if (isHandle(v)) return v;
    if (typeof v === 'string') {
      const h = this.handles.find((x) => x.name === v || x.id === v);
      if (h) return h;
      // a layer that already exists in the composition (made by hand, not by this script)
      const existing = this.comp.layers.find((l) => (l.name === v || l.id === v) && l.script?.scriptId !== this.ctx.scriptId);
      if (existing) return Object.seal(new LayerHandle(this, existing));
    }
    throw new ScriptError(`${what}: ${describe(v)} is not a layer of this composition`);
  }

  /** A file of the project, preferably of one of these kinds. Its name may be without the ending. */
  private findAsset(v: unknown, kinds: readonly SourceKind[]): Asset | undefined {
    const { assets } = this.ctx.project;
    const name = nameOf(v);
    const wanted = assets.filter((x) => kinds.includes(x.kind));
    for (const list of [wanted, assets]) {
      const found = list.find((x) => x.id === name || x.name === name) ?? list.find((x) => x.name.replace(/\.[^.]+$/, '') === name);
      if (found) return found;
    }
    return undefined;
  }

  resolveAsset(v: unknown, kinds: readonly SourceKind[]): Asset {
    const { assets } = this.ctx.project;
    const a = this.findAsset(v, kinds);
    if (!a) throw new ScriptError(`Asset ${describe(v)} not found. Import it in the Project panel first. ${instead(String(v), assets.map((x) => x.name), 'Assets:')}`);
    if (!kinds.includes(a.kind)) throw new ScriptError(`Asset "${a.name}" is ${a.kind}; expected ${kinds.join(' or ')}`);
    return a;
  }

  /** A composition that can be shown in this one. */
  private resolveComposition(v: unknown): Composition {
    const { project } = this.ctx;
    const name = nameOf(v);
    const c = project.compositions.find((x) => x.id === name || x.name === name);
    if (!c) throw new ScriptError(`Composition ${describe(v)} not found. ${instead(String(v), project.compositions.map((x) => x.name), 'Compositions:')}`);
    if (c.id === this.comp.id) throw new ScriptError('A composition cannot contain itself');
    if (wouldCreateCycle(project, this.comp.id, c.id)) throw new ScriptError(`"${c.name}" cannot be in "${this.comp.name}", because "${this.comp.name}" is in "${c.name}"`);
    return c;
  }

  /** What a texture or a map shows: a file or a composition. Nothing with null. */
  private pictureId(v: unknown, kinds: readonly SourceKind[]): string {
    if (v === null || v === undefined || v === '' || v === false) return '';
    const name = nameOf(v);
    const a = this.findAsset(v, kinds);
    if (a && kinds.includes(a.kind)) return a.id;
    const nested = kinds.includes('composition') ? this.ctx.project.compositions : [];
    if (nested.some((c) => c.id === name || c.name === name)) return this.resolveComposition(v).id;
    if (a || !nested.length) return this.resolveAsset(v, kinds).id;
    const names = [...this.ctx.project.assets.filter((x) => kinds.includes(x.kind)), ...nested.filter((c) => c.id !== this.comp.id)].map((x) => x.name);
    throw new ScriptError(`There is no file or composition ${describe(v)}. Import files in the Project panel first. ${instead(String(name), names, 'There are:')}`);
  }

  /** An imported font by the name of its file. Every other name is that of a family. */
  private fontId(v: unknown): unknown {
    const a = this.findAsset(v, ['font']);
    return a?.kind === 'font' ? a.id : v;
  }

  /** audio(): the sound of a layer in seconds of the composition, or of a file. */
  audio(what: unknown): Sound {
    // the layers of this script as they are now, then those that others made
    const layers = () => [...this.handles.map((h) => h.layer), ...this.comp.layers.filter((l) => l.script?.scriptId !== this.ctx.scriptId)];
    const found = isHandle(what) ? layerSound(this.ctx.project, what.layer) : findSound(this.ctx.project, layers(), what);
    if (typeof found === 'string') throw new ScriptError(found);
    if (!found.file.sound) throw new ScriptError(`audio(): "${found.file.name}" could not be listened to. Is there sound in it?`);
    return found.sound;
  }

  /* ---------------------------------------------------------------- effects, masks, objects */

  addEffect(h: LayerHandle, type: string, params: Record<string, unknown>): EffectHandle {
    if (!getEffectDescriptor(type)) {
      const all = effectRegistry.all().map((d) => d.type);
      const [plugin, rest] = String(type).split('/');
      if (rest && !all.some((t) => t.startsWith(`${plugin}/`))) throw new ScriptError(`Unknown effect "${type}". Is the plugin "${plugin}" installed and switched on?`);
      throw new ScriptError(`Unknown effect "${type}". ${instead(String(type), all, 'Effects:')}`);
    }
    const desc = getLayerType(h.layer.type);
    if (desc && !desc.effects) throw new ScriptError(`${h.layer.type} layers cannot have effects`);
    const effect = createEffect(type);
    h.layer.effects.push(effect);
    const eh = Object.seal(new EffectHandle(this, h, effect));
    for (const [k, v] of codeFirst(params ?? {})) {
      if (k === 'name') effect.name = String(v);
      else if (k === 'enabled') effect.enabled = !!v;
      else {
        try {
          this.setStatic(h, this.effectTarget(eh, k), v);
        } catch (e) {
          if (e instanceof ScriptError) this.warn(e.message);
          else throw e;
        }
      }
    }
    return eh;
  }

  addMask(h: LayerHandle, spec: Record<string, unknown>): void {
    spec = spec ?? {};
    const desc = getLayerType(h.layer.type);
    if (desc && !desc.masks) throw new ScriptError(`${h.layer.type} layers cannot have masks`);
    let path: PathValue;
    // layer space: centered on the layer, composition coordinates for a group
    const mid = h.layer.type === 'group' ? (h.layer.transform.anchor.value as number[]) : [0, 0];
    const cx = Number(spec.x ?? mid[0]);
    const cy = Number(spec.y ?? mid[1]);
    if (isPathValue(spec.path)) path = spec.path;
    else if (Array.isArray(spec.rect)) path = rectPath(Number(spec.rect[0]), Number(spec.rect[1]), Number(spec.radius ?? 0), cx, cy);
    else if (Array.isArray(spec.ellipse)) path = ellipsePath(Number(spec.ellipse[0]), Number(spec.ellipse[1]), cx, cy);
    else if (typeof spec.circle === 'number') path = ellipsePath(spec.circle * 2, spec.circle * 2, cx, cy);
    else if (typeof spec.d === 'string') {
      const [outline] = parseSvgPath(spec.d);
      if (!outline) throw new ScriptError('mask(): could not parse the SVG path data in d');
      path = outline;
    } else if (Array.isArray(spec.points)) path = pointsPath(spec.points, true);
    else throw new ScriptError('mask(): give rect: [w, h], ellipse: [w, h], circle: r, points: [[x, y]...], d: "M..." or path');
    const drawn = !Array.isArray(spec.rect) && !Array.isArray(spec.ellipse) && typeof spec.circle !== 'number';
    if (drawn && (spec.x !== undefined || spec.y !== undefined)) path = translatePath(path, Number(spec.x ?? 0), Number(spec.y ?? 0));
    const mode = (spec.mode as string) ?? 'add';
    if (!['add', 'subtract', 'intersect', 'none'].includes(mode)) throw new ScriptError(`mask(): unknown mode "${mode}"`);
    h.layer.masks.push(createMask({ name: typeof spec.name === 'string' ? spec.name : `Mask ${h.layer.masks.length + 1}`, mode: mode as 'add', inverted: !!spec.inverted, path, feather: Number(spec.feather ?? 0) }));
    if (spec.opacity !== undefined) h.layer.masks[h.layer.masks.length - 1].opacity = { value: Number(spec.opacity) };
  }

  addObject(h: LayerHandle, kind: string, props: Record<string, unknown>): ObjectHandle {
    if (h.layer.type !== 'scene3d') throw new ScriptError('object() is only available on 3D scene layers (scene.create("scene3d"))');
    if (!OBJECT3D_KINDS.includes(kind as Object3DKind)) throw new ScriptError(`Unknown 3D object "${kind}". ${instead(String(kind), OBJECT3D_KINDS, 'Kinds:')}`);
    const obj = createObject3D(kind as Object3DKind);
    h.layer.objects = [...(h.layer.objects ?? []), obj];
    const oh = Object.seal(new ObjectHandle(this, h, obj));
    for (const [k, v] of textureFirst(props ?? {})) {
      try {
        oh.set({ [k]: v });
      } catch (e) {
        if (e instanceof ScriptError) this.warn(e.message);
        else throw e;
      }
    }
    return oh;
  }

  /* ---------------------------------------------------------------- animation */

  animate(target: Animatable | Animatable[], opts: Record<string, unknown>): Tween {
    if (Array.isArray(target)) {
      const stagger = Number(opts?.stagger ?? 0);
      let start = Infinity;
      let end = -Infinity;
      target.forEach((t, i) => {
        const r = this.animate(t, { ...opts, stagger: undefined, delay: Number(opts?.delay ?? opts?.at ?? 0) + i * stagger });
        start = Math.min(start, r.start);
        end = Math.max(end, r.end);
      });
      return { start: Number.isFinite(start) ? start : 0, end: Number.isFinite(end) ? end : 0 };
    }
    if (!(target instanceof LayerHandle || target instanceof EffectHandle || target instanceof ObjectHandle)) {
      throw new ScriptError('animate(target, props): target must be a layer, effect or 3D object, or an array of them');
    }
    if (!opts || typeof opts !== 'object') throw new ScriptError('animate(target, props): props must be an object');
    const duration = Math.max(0, Number(opts.duration ?? 1));
    const t0 = Number(opts.delay ?? opts.at ?? 0);
    const t1 = t0 + duration;
    if (!Number.isFinite(t0) || !Number.isFinite(duration)) throw new ScriptError('animate(): duration and delay must be numbers');
    const easing = parseEasing(opts.easing ?? opts.ease ?? 'easeInOut');
    const from = (opts.from && typeof opts.from === 'object' ? opts.from : {}) as Record<string, unknown>;
    const repeat = Math.max(0, Math.min(1000, Math.floor(Number(opts.repeat ?? 0))));
    const yoyo = !!opts.yoyo;
    const keysToAnimate = Object.keys(opts).filter((k) => !ANIM_KEYS.has(k));
    for (const k of Object.keys(from)) if (!keysToAnimate.includes(k)) keysToAnimate.push(k);
    const along = opts.along !== undefined && opts.along !== null;
    if (!keysToAnimate.length && !along) this.warn('animate(): nothing to animate — pass target values such as { x: 900, opacity: 1 }');

    const owner = target instanceof LayerHandle ? target : target.owner;
    if (opts.orient !== undefined || along) {
      if (!(target instanceof LayerHandle)) throw new ScriptError(`animate(): ${along ? 'along' : 'orient'} is for layers, not for ${target instanceof EffectHandle ? 'effects' : '3D objects'}`);
      if (opts.orient !== undefined) target.layer.orient = !!opts.orient;
    }
    // one-dimensional position animation uses separated X/Y tracks so x and y can be timed independently
    if (target instanceof LayerHandle) {
      const hasX = keysToAnimate.includes('x');
      const hasY = keysToAnimate.includes('y');
      if (hasX !== hasY && !target.layer.separatePosition) this.ensureSeparate(target);
    }
    let end = t1;
    if (along) {
      const both = keysToAnimate.find((k) => k === 'x' || k === 'y' || k === 'position');
      if (both) throw new ScriptError(`animate(): along moves the layer already. Leave out ${both}`);
      end = Math.max(end, this.follow(owner, opts.along, t0, t1, easing, repeat, yoyo));
    }
    for (const k of keysToAnimate) {
      const t = target instanceof LayerHandle ? this.target(target, k) : target instanceof EffectHandle ? this.effectTarget(target, k) : this.objectTarget(target, k);
      if (target instanceof LayerHandle && k === 'position' && target.layer.separatePosition) {
        // animate both separated tracks
        const toV = coerce('vec2', opts[k] ?? from[k], 'position') as number[];
        const fromV = from[k] !== undefined ? (coerce('vec2', from[k], 'position') as number[]) : undefined;
        end = Math.max(end, this.tween(owner, this.target(target, 'x'), fromV?.[0], opts[k] === undefined ? undefined : toV[0], t0, t1, easing, repeat, yoyo));
        end = Math.max(end, this.tween(owner, this.target(target, 'y'), fromV?.[1], opts[k] === undefined ? undefined : toV[1], t0, t1, easing, repeat, yoyo));
        continue;
      }
      end = Math.max(end, this.tween(owner, t, from[k], opts[k], t0, t1, easing, repeat, yoyo));
    }
    return { start: t0, end };
  }

  /** What `along` says, in the space in which the position of the layer is given. */
  private pathOf(h: LayerHandle, spec: unknown, time: number): { path: PathValue; from: number; to: number } {
    const plain = isPathValue(spec) || isHandle(spec) || Array.isArray(spec) || typeof spec !== 'object' || !spec;
    const o = (plain ? { path: spec } : spec) as { path?: unknown; points?: unknown; closed?: unknown; from?: unknown; to?: unknown; relative?: unknown };
    const fraction = (key: 'from' | 'to', d: number) => (o[key] === undefined ? d : (coerce('number', o[key], `along.${key}`) as number));
    const [from, to] = [fraction('from', 0), fraction('to', 1)];
    let path = this.outline(h, o.path ?? o.points, !!o.closed, time);
    if (!path.vertices.length) throw new ScriptError('along: the path has no points');
    if (o.relative) {
      const m = measurePath(path);
      const start = m.at(from * m.length).point;
      const here = evaluateProp(h.layer.transform.position, this.localTime(h.layer, time), 'vec2') as Vec2;
      path = translatePath(path, here[0] - start[0], here[1] - start[1]);
    }
    return { path, from, to };
  }

  private outline(h: LayerHandle, v: unknown, closed: boolean, time: number): PathValue {
    if (isPathValue(v)) return v;
    if (Array.isArray(v)) {
      const path = pointsPath(v, closed);
      return v.some((p) => p.length > 2) ? path : curvePath(path.vertices.map((x) => x.p), closed);
    }
    if (typeof v === 'string' && /^\s*m[\s,]*[-+.\d]/i.test(v)) return parseSvgPath(v)[0] ?? { closed: false, vertices: [] };
    if (!isHandle(v) && typeof v !== 'string') throw new ScriptError(`along: give a path, a list of points, SVG path data or a shape, not ${describe(v)}`);
    const shape = this.resolveLayer(v, 'along');
    if (shape.layer === h.layer) throw new ScriptError(`along: "${h.name}" cannot follow its own outline`);
    const ev = new CompositionEvaluator(null, this.withAll(h.layer));
    const parent = ev.transformParent(h.layer);
    const outline = this.outlineOf(shape, time, 'along');
    return parent ? projectPath(outline, Mat.invert(ev.worldMatrix(parent, time))) : outline;
  }

  /** The outline of a shape in composition coordinates. */
  outlineOf(h: LayerHandle, time: number, what: string): PathValue {
    const { layer } = h;
    if (layer.type !== 'shape') throw new ScriptError(`${what}: "${layer.name}" is no shape, so it has no outline`);
    const ev = new CompositionEvaluator(null, this.withAll(layer));
    return projectPath(shapePath(ev.props(layer, time)), ev.worldMatrix(layer, time));
  }

  /** Move a layer along a path. */
  private follow(h: LayerHandle, spec: unknown, t0: number, t1: number, easing: Easing, repeat: number, yoyo: boolean): number {
    const { layer } = h;
    setSeparatePosition(layer, false);
    const { path, from, to } = this.pathOf(h, spec, t0);
    const start = this.localTime(layer, t0);
    const span = this.localTime(layer, t1) - start;
    if (span < 1e-6) {
      const m = measurePath(path);
      return this.tween(h, this.target(h, 'position'), undefined, m.at(to * m.length).point, t0, t1, easing, 0, false);
    }
    const row: Keyframe[] = [];
    for (let i = 0; i <= repeat; i++) {
      const back = yoyo && i % 2 === 1;
      const last = row[row.length - 1];
      const run = pathKeyframes(path, easing, 0, span, back ? to : from, back ? from : to);
      this.keyframeCount += run.length;
      if (this.keyframeCount > this.limits.maxKeyframes) throw new ScriptError(`Too many keyframes (limit ${this.limits.maxKeyframes})`);
      const joined = !!last && Math.hypot(...(last.value as Vec2).map((v, k) => v - (run[0].value as Vec2)[k])) < 0.01;
      const begin = last ? last.time + (joined ? 0 : 1e-3) : start;
      for (const k of run) k.time += begin;
      if (joined) row[row.length - 1] = { ...run[0], id: last.id, ...(last.inTangent && { inTangent: last.inTangent }) };
      else {
        // the jump back to the beginning
        if (last) last.easing = { type: 'hold' };
        row.push(run[0]);
      }
      row.push(...run.slice(1));
    }
    const p = this.prop(layer, 'transform.position');
    this.keepPace(p, 'vec2', start, row[row.length - 1].time, row[0].value);
    replaceKeyframes(p, row);
    return t0 + (row[row.length - 1].time - start) * (layer.stretch || 1);
  }

  /**
   * @internal Let a layer go another way from one time to another, and turn. It does so in
   * separate X and Y. What it did before that and does after it stays.
   */
  reroute(h: LayerHandle, frames: LayerFrames, from: number, to: number): void {
    const { layer } = h;
    const [t0, t1] = [this.localTime(layer, from), this.localTime(layer, to)];
    let turning: Keyframe[] = [];
    if (layer.orient) {
      // from now on its direction is in keyframes
      const first = Math.min(...[layer.transform.position, layer.transform.positionX, layer.transform.positionY].flatMap((p) => p?.keyframes?.[0]?.time ?? []));
      const begin = Math.max(layer.inPoint, layer.startTime + first * (layer.stretch || 1));
      if (begin < from - 1e-6) turning = headingFrames(this.evaluator([layer]), layer, begin, from);
      layer.orient = false;
    }
    setSeparatePosition(layer, true);
    const rows: Array<[string, Keyframe[]]> = [['transform.positionX', frames.x], ['transform.positionY', frames.y], ['transform.rotation', frames.rotation]];
    for (const [path, row] of rows) {
      const p = this.prop(layer, path);
      const before = path === 'transform.rotation' && turning.length ? turning : (p.keyframes ?? []);
      const begin = row[0].value;
      if (before.length && before !== p.keyframes) p.keyframes = before;
      if (!before.length && row.length === 1) {
        p.value = begin;
        continue;
      }
      if (before.length && before[0].time < t0) insertKeyframe(p, t0, 'number');
      if (before.length && before[before.length - 1].time > t1) insertKeyframe(p, t1, 'number');
      const old = p.keyframes ?? [];
      const [early, late] = [old.filter((k) => k.time < t0 - 1e-6), old.filter((k) => k.time > t1 + 1e-6)];
      const next = [...early];
      if (early.length && row[0].time > t0 + 1e-6) next.push({ id: uid('kf'), time: t0, value: begin });
      next.push(...row);
      if (late.length) {
        const last = row[row.length - 1];
        const going = old.find((k) => Math.abs(k.time - t1) <= 1e-6)?.easing;
        if (last.time < t1 - 1e-6) next.push({ id: uid('kf'), time: t1, value: last.value, ...(going && { easing: going }) });
        else if (going) next[next.length - 1] = { ...last, easing: going };
        next.push(...late);
      }
      this.keyframeCount += next.length;
      if (this.keyframeCount > this.limits.maxKeyframes) throw new ScriptError(`Too many keyframes (limit ${this.limits.maxKeyframes})`);
      p.keyframes = next;
    }
  }

  /** Before a span gets new keyframes: what comes before and after it goes on as it did, and what begins elsewhere jumps there. */
  private keepPace(p: AnimProp, type: ValueType, from: number, to: number, begin: PropValue): void {
    const kfs = p.keyframes ?? [];
    if (!kfs.length) return;
    if (kfs[kfs.length - 1].time > to) insertKeyframe(p, to, type);
    if (kfs[0].time > from - 1e-3) return;
    const here = evaluateProp(p, from, type);
    if (Array.isArray(here) ? here.some((v, i) => Math.abs((v as number) - (begin as number[])[i]) > 0.01) : here !== begin) insertKeyframe(p, from - 1e-3, type).easing = { type: 'hold' };
    else insertKeyframe(p, from, type);
  }

  private tween(h: LayerHandle, t: Target, fromV: unknown, toV: unknown, t0: number, t1: number, easing: ReturnType<typeof parseEasing>, repeat: number, yoyo: boolean): number {
    const layer = h.layer;
    const usual = t.path === 'timeRemap' && !layer.timeRemap?.enabled;
    const p = this.prop(layer, t.path);
    const lt0 = this.localTime(layer, t0);
    const lt1 = this.localTime(layer, t1);
    if (usual) {
      // until then it runs as it would without this
      const first = Math.max(0, this.localTime(layer, layer.inPoint));
      p.value = Math.max(0, lt0);
      if (lt0 - first > 1e-6) p.keyframes = [first, lt0].map((time) => ({ id: uid('kf'), time, value: time }));
    }
    const what = `${layer.name}.${t.path}`;
    const startBase = evaluateProp(p, lt0, t.type);
    const a = fromV !== undefined ? this.fullValue(layer, t, fromV, startBase, what) : startBase;
    // vector components merge into the value the property has at each end, so animating
    // scaleX and scaleY in one call (or x and y) composes instead of overwriting
    const endBase = usual ? Math.max(0, lt1) : evaluateProp(p, lt1, t.type);
    const b = toV !== undefined ? this.fullValue(layer, t, toV, endBase, what) : endBase;
    if (lt1 - lt0 > 1e-6) this.keepPace(p, t.type, lt0, lt1, a);
    // before a jump it goes on moving until then
    else if (p.keyframes?.some((k) => k.time < lt0 - 1e-3) && p.keyframes.some((k) => k.time > lt0 - 1e-6)) insertKeyframe(p, lt0 - 1e-3, t.type);
    // a tween overrides keyframes inside its span
    if (p.keyframes?.length) p.keyframes = p.keyframes.filter((k) => k.time < lt0 - 1e-6 || k.time > lt1 + 1e-6);
    this.keyframeCount += 2 + repeat * 2;
    if (this.keyframeCount > this.limits.maxKeyframes) throw new ScriptError(`Too many keyframes (limit ${this.limits.maxKeyframes})`);
    if (lt1 - lt0 < 1e-6) {
      // zero duration: jump to the new value at t0, holding the previous value until then
      const prev = [...(p.keyframes ?? [])].reverse().find((k) => k.time < lt0 - 1e-6);
      if (prev) prev.easing = { type: 'hold' };
      else {
        const lin = this.localTime(layer, layer.inPoint);
        if (lt0 > lin + 1e-6) setKeyframe(p, lin, startBase, { type: 'hold' });
      }
      setKeyframe(p, lt0, b, { type: 'hold' });
      return t1;
    }
    setKeyframe(p, lt0, a, easing);
    setKeyframe(p, lt1, b);
    const span = lt1 - lt0;
    let cursor = lt1;
    let forward = false;
    for (let i = 0; i < repeat; i++) {
      if (yoyo) {
        const kf = (p.keyframes ?? []).find((k) => Math.abs(k.time - cursor) < 1e-6);
        if (kf) kf.easing = easing;
        setKeyframe(p, cursor + span, forward ? b : a);
        forward = !forward;
      } else {
        // jump back to the start value, then replay
        setKeyframe(p, cursor + 1e-3, a, easing);
        setKeyframe(p, cursor + 1e-3 + span, b);
        cursor += 1e-3;
      }
      cursor += span;
    }
    return t0 + (cursor - lt0) * (layer.stretch || 1);
  }

  /* ---------------------------------------------------------------- composition settings */

  setBackground(c: unknown): void {
    this.patch.background = this.comp.background = coerce('color', c, 'scene.background') as string;
  }
  setDuration(s: unknown): void {
    const d = coerce('number', s, 'scene.setDuration') as number;
    if (d <= 0 || d > 3600 * 3) throw new ScriptError('Duration must be between 0 and 3 hours');
    this.patch.duration = this.comp.duration = d;
    this.untilEnd.forEach((l) => this.lastUntilEnd(l));
  }
  setFps(f: unknown): void {
    const n = coerce('number', f, 'scene.setFps') as number;
    if (n < 1 || n > 240) throw new ScriptError('fps must be between 1 and 240');
    this.patch.fps = this.comp.fps = n;
  }
  setSize(w: unknown, h: unknown): void {
    const W = Math.round(coerce('number', w, 'scene.setSize') as number);
    const H = Math.round(coerce('number', h, 'scene.setSize') as number);
    if (W < 16 || H < 16 || W > 8192 || H > 8192) throw new ScriptError('Size must be between 16 and 8192 pixels');
    this.patch.width = this.comp.width = W;
    this.patch.height = this.comp.height = H;
  }
  setTransparent(on: unknown): void {
    this.patch.transparent = !!on;
  }
  addMarker(time: unknown, label: unknown = '', opts: { color?: string; duration?: number } = {}): void {
    this.markers.push({ id: `mk_${this.ctx.scriptId}_${this.markers.length}`, time: coerce('number', time, 'scene.marker') as number, label: String(label), color: opts.color, duration: opts.duration });
  }

  finish(): SceneOutput {
    // later-created layers draw on top
    const layers = this.handles.map((h) => h.layer).reverse();
    // references may point at generated layers or at layers the user made by hand
    const known = new Set([...layers.map((l) => l.id), ...this.comp.layers.filter((l) => l.script?.scriptId !== this.ctx.scriptId).map((l) => l.id)]);
    for (const l of layers) {
      if (l.groupId && !known.has(l.groupId)) l.groupId = null;
      if (l.parentId && !known.has(l.parentId)) l.parentId = null;
      if (l.matte && !known.has(l.matte.layerId)) l.matte = null;
    }
    // the ends of these may have changed since
    for (const [l, keyframes] of this.usualTime) {
      const { timeRemap } = l;
      if (timeRemap?.keyframes !== keyframes) continue;
      remapTime(this.ctx.project, l);
      l.timeRemap = { ...timeRemap, ...l.timeRemap };
    }
    const comp: CompPatch = { ...this.patch };
    if (this.markers.length) comp.markers = this.markers;
    return { layers, comp, warnings: this.warnings, controls: this.controls };
  }
}

const assetInfo = (a: Asset) => Object.freeze({ id: a.id, name: a.name, kind: a.kind, width: a.width, height: a.height, duration: a.duration });

/* ------------------------------------------------------------------------------ globals */

export interface SceneApi {
  scene: Record<string, unknown>;
  globals: Record<string, unknown>;
  builder: SceneBuilder;
}

/** animate(), timeline(), physics() and audio(), for scene scripts and macros alike. */
export function animationGlobals(b: SceneBuilder) {
  const animate = (target: Animatable | Animatable[], opts: Record<string, unknown>) => b.animate(target, opts);
  const timeline = (start = 0) => {
    let cursor = Number(start) || 0;
    const play = (target: Animatable | Animatable[], opts: Record<string, unknown>) => b.animate(target, { ...opts, delay: cursor + Number(opts?.delay ?? 0) });
    const tl = {
      get cursor() {
        return cursor;
      },
      /** Animate starting at the cursor, then move the cursor to the end. */
      to(target: Animatable | Animatable[], opts: Record<string, unknown>) {
        cursor = play(target, opts).end;
        return tl;
      },
      /** Animate starting at the cursor without moving it (parallel). */
      with(target: Animatable | Animatable[], opts: Record<string, unknown>) {
        play(target, opts);
        return tl;
      },
      at(t: number) {
        cursor = Number(t) || 0;
        return tl;
      },
      wait(s: number) {
        cursor += Number(s) || 0;
        return tl;
      },
    };
    return tl;
  };
  return { animate, timeline, audio: (what?: unknown) => b.audio(what), physics: (options?: unknown) => Object.seal(new World(b, options)) };
}

/** Build the objects visible to a scene script. */
export function createSceneApi(ctx: SceneContext): SceneApi {
  const b = new SceneBuilder(ctx);
  const comp = b.comp;
  const scene = Object.freeze({
    // these follow setSize(), setFps() and setDuration()
    get width() {
      return comp.width;
    },
    get height() {
      return comp.height;
    },
    get fps() {
      return comp.fps;
    },
    get duration() {
      return comp.duration;
    },
    get frameDuration() {
      return 1 / comp.fps;
    },
    get center() {
      return [comp.width / 2, comp.height / 2] as const;
    },
    name: comp.name,
    ...b.making(),
    background: (c: unknown) => b.setBackground(c),
    setDuration: (s: unknown) => b.setDuration(s),
    setFps: (f: unknown) => b.setFps(f),
    setSize: (w: unknown, h: unknown) => b.setSize(w, h),
    transparent: (on: unknown = true) => b.setTransparent(on),
    marker: (time: unknown, label?: unknown, opts?: { color?: string; duration?: number }) => b.addMarker(time, label, opts ?? {}),
    find: (name: string) => b.handles.find((h) => h.name === name) ?? null,
    get layers() {
      return [...b.handles];
    },
  });

  const animation = animationGlobals(b);
  ctx.plugins?.bind(animation);
  const globals: Record<string, unknown> = {
    scene,
    controls: (spec: unknown) => b.declareControls(spec),
    ...animation,
    ...createHelpers(ctx.seed ?? ctx.scriptId).helpers,
  };
  return { scene, globals, builder: b };
}

export { plain };

/**
 * TypeScript declarations for the code editor (Monaco). They give autocomplete, hover
 * docs and type errors for the scene, macro, expression and declarative APIs. Effect
 * types, layer properties and easing names are generated from the live registries, so
 * plugin effects show up automatically.
 */
import { BLEND_MODES, effectRegistry, fontRegistry, generatorRegistry, layerTypeRegistry, listEasingAliases, listEasingNames, OBJECT3D_KINDS, object3DDescriptors, TRANSFORM_PROPS, type PropertyDescriptor } from '@nexus/core';

const q = (s: string) => JSON.stringify(s);
const union = (xs: readonly string[]) => (xs.length ? xs.map(q).join(' | ') : 'string');

function tsType(d: PropertyDescriptor): string {
  switch (d.type) {
    case 'number':
    case 'angle':
    case 'percent':
      return 'number';
    case 'vec2':
      return 'Vec2Like';
    case 'vec3':
      return 'Vec3Like';
    case 'color':
      return 'ColorLike';
    case 'boolean':
      return 'boolean';
    case 'path':
      return 'PathValue';
    case 'enum': {
      const values = d.options?.map((o) => String(o.value)) ?? [];
      if (!values.length) return 'string';
      // suggested, not enforced: TypeScript widens { align: "left" } in a constant to string.
      // The runtime reports values that are no option. Numbers work too: fontWeight: 700
      return `${union(values)} | (string & {})${values.every((v) => /^\d+$/.test(v)) ? ' | number' : ''}`;
    }
    case 'font': {
      const names = fontRegistry.all().filter((f) => !d.outlineFont || f.outlines?.length).map((f) => f.name);
      return names.length ? `${union(names)} | (string & {})` : 'string';
    }
    case 'asset':
      return 'SourceRef | null';
    default:
      return 'string';
  }
}

function propDoc(d: PropertyDescriptor): string {
  const bits = [d.label];
  if (d.description) bits.push(`— ${d.description}`);
  if (d.unit) bits.push(`(${d.unit})`);
  if (d.display === 'percent') bits.push('(1 = 100%)');
  bits.push(`Default: ${JSON.stringify(d.default)}`);
  return `/** ${bits.join(' ').replace(/\*\//g, '*\\/')} */`;
}

function propsInterface(name: string, descs: PropertyDescriptor[], extra = ''): string {
  const seen = new Set<string>();
  const lines = descs
    .filter((d) => !d.hidden && !seen.has(d.key) && seen.add(d.key))
    .map((d) => `  ${propDoc(d)}\n  ${/^[a-zA-Z_$][\w$]*$/.test(d.key) ? d.key : q(d.key)}?: ${tsType(d)};`);
  return `interface ${name} {\n${lines.join('\n')}${extra}\n}`;
}

const COMMON = `
/** "all", or a part of the spectrum: bass (up to 180 Hz), mid (up to 2.8 kHz), treble, or a place in it from 0 (lowest) to 1 (highest). */
type SoundPart = "all" | "bass" | "mid" | "treble" | number;
interface SoundFacts {
  /** Of the file. */
  readonly name: string;
  /** Of the file, in seconds. */
  readonly duration: number;
  /** Beats per minute, 0 without a steady rhythm. */
  readonly tempo: number;
  /** Times of the beats. */
  readonly beats: readonly number[];
  /** Times when something starts to sound: a drum, a word, a click. */
  readonly hits: readonly number[];
}
/** What layers have in the property K. */
type ValueOf<K extends string> = K extends "x" | "y" | "rotation" | "opacity" ? number : K extends "position" | "scale" | "anchor" ? [number, number] : any;
/** [x, y], or one number for both. */
type Vec2Like = readonly [number, number] | readonly number[] | number | { x: number; y: number };
/** [x, y, z], or one number for all three. */
type Vec3Like = readonly [number, number, number] | readonly number[] | number;
/** "#RRGGBB", "#RRGGBBAA", a CSS color name, or [r, g, b(, a)] in 0..1 or 0..255. */
type ColorLike = string | readonly number[];
/** [x, y], or [x, y, inX, inY, outX, outY] with bezier handles relative to the point. */
type PointLike = readonly [number, number] | readonly number[];
interface PathVertex { p: [number, number]; i: [number, number]; o: [number, number] }
/** A bezier path: vertices with in/out tangents relative to the vertex. */
interface PathValue { closed: boolean; vertices: PathVertex[] }
`;

const CONSOLE = `
/** Writes to the Console panel. */
declare const console: Record<"log" | "info" | "warn" | "error" | "debug", (...values: unknown[]) => void>;
`;

function easingType(): string {
  return `/** Named easing, "cubic-bezier(a,b,c,d)", "steps(n)", "spring(stiffness, damping, mass)", [x1, y1, x2, y2] or a function of t (0..1). */
type EasingLike = ${union([...listEasingNames(), ...listEasingAliases()])} | \`cubic-bezier(\${string})\` | \`steps(\${string})\` | \`spring(\${string})\` | [number, number, number, number] | ((t: number) => number);`;
}

function effectTypes(): string {
  const effects = effectRegistry.all();
  const name = (type: string) => `EffectParams_${type.replace(/\W/g, '_')}`;
  const ifaces = effects.map((e) => propsInterface(name(e.type), e.params));
  const map = `interface EffectParamsMap {\n${effects.map((e) => `  /** ${e.name} (${e.category})${e.description ? ' — ' + e.description.replace(/\*\//g, '') : ''} */\n  ${q(e.type)}: ${name(e.type)};`).join('\n')}\n}`;
  return `${ifaces.join('\n')}\n${map}\ntype EffectType = keyof EffectParamsMap;`;
}

function layerTypes(): string {
  const transform = TRANSFORM_PROPS.filter((d) => !d.hidden);
  const types = layerTypeRegistry.all();
  const ifaces = types.map((t) => {
    const sized = t.props.some((d) => d.key === 'size' && d.type === 'vec2');
    return propsInterface(`LayerProps_${t.type}`, [...transform, ...t.props], sized ? '\n  width?: number;\n  height?: number;' : '');
  });
  return ifaces.join('\n');
}

/** What plugins let scene.create() make. */
function generatorTypes(): string {
  const all = generatorRegistry.all();
  const ifaces = all.map((g, i) => propsInterface(`GeneratorProps_${i}`, g.params));
  const lines = all.map((g, i) => `  /** ${g.name}${g.description ? ` — ${g.description.replace(/\*\//g, '')}` : ''} */\n  ${q(g.type)}: GeneratorProps_${i};`);
  return `${ifaces.join('\n')}\ninterface GeneratorPropsMap {\n${lines.join('\n')}\n}`;
}

function objectTypes(): string {
  const ifaces = OBJECT3D_KINDS.map((k) => propsInterface(`ObjectProps_${k}`, object3DDescriptors(k), '\n  name?: string;\n  visible?: boolean;\n  parent?: ObjectHandle | string | null;'));
  return `${ifaces.join('\n')}\ninterface ObjectPropsMap {\n${OBJECT3D_KINDS.map((k) => `  ${q(k)}: ObjectProps_${k};`).join('\n')}\n}\ntype Object3DKind = keyof ObjectPropsMap;`;
}

/**
 * How an editor should check scripts: TypeScript compiler options in the numeric form that
 * Monaco takes. Every script is a module, otherwise all open scripts would share one scope
 * and two of them could not both declare `const title`.
 */
export const SCRIPT_CHECK_OPTIONS = {
  target: 7, // ES2020
  module: 99, // ESNext
  moduleResolution: 2, // Node
  moduleDetection: 3, // force
  allowNonTsExtensions: true,
  allowJs: true,
  checkJs: true,
  strict: false,
  noImplicitAny: false,
  lib: ['es2022'],
};
/** Diagnostics that make no sense in the sandbox: top-level return and await, imports of project modules, parameters without a type. */
export const SCRIPT_CHECK_IGNORED = [1108, 1375, 1378, 2307, 7016, 2792, 1208, 7043, 7044, 7045, 7046, 7047, 7048, 7049, 7050];

const CONTROLS = `
/** A value that can be changed outside the code. Its type decides how: a slider, a switch, a color… */
interface ControlSpec {
  /** Value until it is changed. */
  value?: unknown;
  type?: "number" | "angle" | "percent" | "boolean" | "color" | "string" | "text" | "vec2" | "vec3" | "choice" | "font" | "asset" | (string & {});
  label?: string;
  description?: string;
  /** Heading that it is listed under. */
  group?: string;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  /** What there is to choose from: ["soft", "hard"] or { soft: "Soft light" }. */
  options?: ReadonlyArray<string | readonly [string, string] | { value: string; label?: string }> | Readonly<Record<string, string>>;
  /** What it can be, for "asset": image, video, audio, font, model, composition. */
  kinds?: readonly string[];
}
type ControlSpecs = Readonly<Record<string, number | boolean | string | readonly number[] | ControlSpec>>;
type Widen<T> = T extends number ? number : T extends boolean ? boolean : T extends string ? string : T extends readonly number[] ? number[] : any;
type ControlValue<S> = S extends readonly number[] ? number[] : S extends { value: infer V } ? Widen<V> : S extends { options: unknown } ? string : S extends object ? any : Widen<S>;
type ControlValues<S> = { readonly [K in keyof S]: ControlValue<S[K]> };
`;

/** Declarations that scene scripts, macros and plugins share. */
function scriptTypes(): string {
  return `${COMMON}${CONSOLE}${CONTROLS}
${easingType()}
${effectTypes()}
${layerTypes()}
${objectTypes()}
${generatorTypes()}
type BlendMode = ${union(BLEND_MODES)} | (string & {});

interface CommonCreateProps {
  /** Layer name (also the default merge key). */
  name?: string;
  /** Stable identity across script runs; defaults to the name. Edits made in the timeline are kept per key. */
  key?: string;
  /** X / Y position in composition pixels (origin top-left). */
  x?: number;
  y?: number;
  /** Depth used by camera layers for parallax. */
  z?: number;
  /** Uniform (number) or [x, y] scale; 1 = 100%. */
  scale?: Vec2Like;
  scaleX?: number;
  scaleY?: number;
  /** Degrees, clockwise. */
  rotation?: number;
  /** 0..1 */
  opacity?: number;
  /** Composition time (s) where the layer starts. */
  start?: number;
  /** Composition time (s) where the layer ends. */
  end?: number;
  /** Length of the layer (s), measured from start. */
  duration?: number;
  /** Composition time of the layer's time 0 (moves keyframes with the layer). */
  startTime?: number;
  /** Playback speed multiplier (2 = twice as fast). */
  speed?: number;
  /** Follow another layer. x and y are then relative to its center and default to 0, 0. */
  parent?: LayerHandle | string;
  /** Be a member of a group. x and y stay composition coordinates. */
  group?: LayerHandle | string;
  blendMode?: BlendMode;
  motionBlur?: boolean;
  /** Turn the way the layer moves. Its rotation is added to that: a picture that points up needs rotation: 90. */
  orient?: boolean;
  visible?: boolean;
  /** No sound from this layer, or from anything in it. */
  muted?: boolean;
  /** Color of the layer in the timeline. */
  label?: string;
  /** Left out of the timeline while shy layers are hidden. */
  shy?: boolean;
  /** Groups: show one row in the timeline, not the members. */
  collapsed?: boolean;
  notes?: string;
  matte?: LayerHandle | { layer: LayerHandle | string; mode?: MatteMode };
  /** Two to five colors that are evenly spread: a list of them, or settings. false takes the gradient away. */
  gradient?: readonly ColorLike[] | Gradient | false;
}
interface Gradient {
  type?: "linear" | "radial" | (string & {});
  colors?: readonly ColorLike[];
  /** Two colors, instead of the list. */
  from?: ColorLike;
  to?: ColorLike;
  /** Direction of a linear gradient in degrees: 0 runs to the right, 90 down. */
  angle?: number;
  /** Moves the colors along; 2 is a full round. To animate it: gradientOffset of a shape, or offset of effect("gradientOverlay"). */
  offset?: number;
  /** Shapes only: where it starts and ends, in pixels from the middle of the layer. Without them it fits the shape. */
  start?: Vec2Like;
  end?: Vec2Like;
}
interface WithTime {
  /**
   * The second of the content that is shown: 0 is where it starts. A number lets it stand still there, null takes that back.
   * Animate it to change how fast it runs: \`animate(clip, { timeRemap: 6, delay: 2, duration: 2, easing: "linear" })\`.
   */
  timeRemap?: number | null;
}
type MatteMode = "alpha" | "alphaInverted" | "luma" | "lumaInverted" | (string & {});

interface PaintProps {
  /** Fill color, or false for no fill. */
  color?: ColorLike | false;
  fill?: ColorLike | false;
  /** Stroke color, false, or { color, width, dash, gap }. */
  stroke?: ColorLike | false | { color?: ColorLike; width?: number; dash?: number; gap?: number };
  strokeWidth?: number;
}
interface ShapeProps extends PaintProps {
  /** Circle radius, rectangle corner radius, or polygon/star outer radius. */
  radius?: number;
  width?: number;
  height?: number;
  sides?: number;
  /** Polygon points [[x, y], ...] (layer space, centered on the layer) — or the number of star/polygon points. */
  points?: number | readonly PointLike[];
  closed?: boolean;
  /** SVG path data, e.g. "M0 0 L100 0 L50 80 Z". */
  d?: string;
}
/** What A offers, as B describes it where both do. */
type With<A, B> = Omit<A, keyof B> & B;
type ShapeCreateProps = With<LayerProps_shape, CommonCreateProps & ShapeProps>;

type Generated = { [K in keyof GeneratorPropsMap]: With<CommonCreateProps, GeneratorPropsMap[K]> };
interface CreatePropsMap extends Generated {
  circle: ShapeCreateProps;
  ellipse: ShapeCreateProps;
  oval: ShapeCreateProps;
  rect: ShapeCreateProps;
  rectangle: ShapeCreateProps;
  square: ShapeCreateProps;
  polygon: ShapeCreateProps;
  star: ShapeCreateProps;
  path: ShapeCreateProps;
  line: ShapeCreateProps;
  shape: ShapeCreateProps;
  text: With<LayerProps_text, CommonCreateProps & PaintProps>;
  solid: With<LayerProps_solid, CommonCreateProps>;
  image: With<LayerProps_image, CommonCreateProps & { /** The file, by its name */ asset?: SourceRef }>;
  video: With<LayerProps_video, CommonCreateProps & WithTime & { /** The file, by its name */ asset?: SourceRef }>;
  audio: With<LayerProps_audio, CommonCreateProps & WithTime & { /** The file, by its name */ asset?: SourceRef }>;
  null: With<LayerProps_null, CommonCreateProps>;
  nullObject: CreatePropsMap["null"];
  group: With<LayerProps_group, CommonCreateProps>;
  composition: With<LayerProps_precomp, CommonCreateProps & WithTime & { /** The composition, by its name */ composition?: SourceRef }>;
  comp: CreatePropsMap["composition"];
  precomp: CreatePropsMap["composition"];
  adjustment: With<LayerProps_adjustment, CommonCreateProps>;
  shader: CommonCreateProps & WithTime & LayerProps_shader & { [uniform: string]: unknown };
  particles: With<LayerProps_particles, CommonCreateProps & WithTime>;
  scene3d: With<LayerProps_scene3d, CommonCreateProps & WithTime & { objects?: ReadonlyArray<{ kind: Object3DKind | (string & {}) } & Record<string, unknown>> }>;
  "3d": CreatePropsMap["scene3d"];
  camera: With<LayerProps_camera, CommonCreateProps>;
}
type CreateType = keyof CreatePropsMap;

interface Tween {
  /** Composition time where the animation starts. */
  start: number;
  /** Composition time where it ends (including repeats). */
  end: number;
}

/** A curve through points, a path, SVG path data, or a shape whose outline is followed; or one of these with a part of it. */
type Along = readonly PointLike[] | PathValue | string | LayerHandle | {
  path?: readonly PointLike[] | PathValue | string | LayerHandle;
  points?: readonly PointLike[];
  /** Close the curve through the points. */
  closed?: boolean;
  /** Where on the path to begin and to end, 0 to 1. On a closed path 1.5 is one and a half rounds. */
  from?: number;
  to?: number;
  /** Move the path to where the layer is, so that it starts there. */
  relative?: boolean;
}

interface AnimateOptions {
  /** Layers: move along a path, at a steady speed or with the easing. In the coordinates of x and y. */
  along?: Along;
  /** Layers: turn the way the layer moves. Stays switched on. */
  orient?: boolean;
  /** Seconds (default 1). */
  duration?: number;
  /** Start time in composition seconds (default 0). Alias: at. */
  delay?: number;
  at?: number;
  /** Default "easeInOut". */
  easing?: EasingLike;
  /** Start values (otherwise the current value at the start time). */
  from?: Record<string, unknown>;
  /** Seconds between targets when animating an array of layers. */
  stagger?: number;
  repeat?: number;
  /** Alternate direction on repeats. */
  yoyo?: boolean;
  /** Videos, sounds, compositions, particles, shaders and 3D scenes: the second of their content that they get to. Before that they run as usual, after it they stand still. */
  timeRemap?: number;
  /** Target values: x, y, scale, rotation, opacity, color, any layer or effect property. */
  [prop: string]: unknown;
}

/** [time in seconds, value, easing to the next keyframe]. */
type KeyFrameLike = readonly [number, unknown, EasingLike?] | readonly unknown[];

/** The room that a layer takes in the composition: its middle, its size and its edges. */
interface Bounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

declare class LayerHandle {
  readonly id: string;
  readonly name: string;
  readonly type: string;
  readonly start: number;
  readonly end: number;
  /** Shorthands for get() and set(): \`circle.x += 40\`. */
  x: number;
  y: number;
  z: number;
  get position(): [number, number];
  set position(value: Vec2Like);
  /** The point the layer turns and scales around, from its center. */
  get anchor(): [number, number];
  set anchor(value: Vec2Like);
  rotation: number;
  opacity: number;
  get scale(): [number, number];
  set scale(value: Vec2Like);
  /** Set static values (replaces existing animation of these properties). */
  set(props: Record<string, unknown>): this;
  /** Value of a property at a composition time (default: the layer start). */
  get<K extends string>(prop: K, time?: number): ValueOf<K>;
  animate(options: AnimateOptions): Tween;
  /** Add a keyframe at composition time. */
  key(prop: string, time: number, value: unknown, easing?: EasingLike): this;
  /** Add keyframes: [[time, value, easing?], ...]. */
  keys(prop: string, frames: ReadonlyArray<KeyFrameLike>): this;
  /** Attach an expression (evaluated every frame), e.g. expression("rotation", "time * 90"). */
  expression(prop: string, code: string): this;
  effect<T extends EffectType>(type: T, params?: EffectParamsMap[T] & { name?: string; enabled?: boolean }): EffectHandle;
  /** Show only a part of the layer. x and y are relative to its center; on a group they are composition coordinates and default to the middle of its members. */
  mask(spec: { rect?: Vec2Like; ellipse?: Vec2Like; circle?: number; points?: readonly PointLike[]; d?: string; path?: PathValue; x?: number; y?: number; radius?: number; mode?: "add" | "subtract" | "intersect" | "none"; inverted?: boolean; feather?: number; opacity?: number; name?: string }): this;
  matte(source: LayerHandle | string, mode?: MatteMode): this;
  /** Follow another layer from now on without moving; null lets go. Its opacity is not inherited. */
  parent(target: LayerHandle | string | null): this;
  /** Add a 3D object (3D scene layers only). */
  object<K extends Object3DKind>(kind: K, props?: ObjectPropsMap[K]): ObjectHandle;
  trim(start: number, end: number): this;
  /** Let it run backwards: the animation it has so far and what it shows. A group takes its members along. */
  reverse(): this;
  /** The outline of a shape in composition coordinates, at a time (default: the layer start). */
  outline(time?: number): PathValue;
  /**
   * How much room the layer takes at a time (default: the layer start, in macros the playhead): the smallest box around what is seen of it.
   * Texts are measured with their fonts: \`scene.create("rect", { ...title.bounds(), color: "#222" })\`.
   */
  bounds(time?: number): Bounds;
}

declare class EffectHandle {
  readonly id: string;
  set(params: Record<string, unknown>): this;
  animate(options: AnimateOptions): Tween;
  key(param: string, time: number, value: unknown, easing?: EasingLike): this;
  keys(param: string, frames: ReadonlyArray<KeyFrameLike>): this;
  expression(param: string, code: string): this;
  enable(on?: boolean): this;
}

declare class ObjectHandle {
  readonly id: string;
  set(props: Record<string, unknown>): this;
  animate(options: AnimateOptions): Tween;
  key(prop: string, time: number, value: unknown, easing?: EasingLike): this;
  keys(prop: string, frames: ReadonlyArray<KeyFrameLike>): this;
  expression(prop: string, code: string): this;
}

/** A file or composition of the project: its name, its id, or what scene.asset() and scene.compositions() tell about it. */
type SourceRef = string | { readonly id: string };
interface AssetInfo { readonly id: string; readonly name: string; readonly kind: string; readonly width?: number; readonly height?: number; readonly duration?: number }

interface Scene {
  /** width, height, fps, duration and center follow setSize(), setFps() and setDuration(). */
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly duration: number;
  readonly frameDuration: number;
  readonly center: readonly [number, number];
  readonly name: string;
  /** Create a layer. Types: circle, rect, square, ellipse, polygon, star, path, line, text, solid, image, video, audio, null, group, precomp, adjustment, shader, particles, scene3d, camera. */
  create<T extends CreateType>(type: T, props?: CreatePropsMap[T]): LayerHandle;
  /**
   * Group layers: one transform, opacity, blend mode, mask and set of effects for all of them.
   * Members keep their composition coordinates. The group's x, y is the middle of its members, which it
   * turns and scales around; giving x or y moves everything there.
   */
  group(name: string | CreatePropsMap["group"], children?: LayerHandle[], props?: CreatePropsMap["group"]): LayerHandle;
  camera(props?: CreatePropsMap["camera"]): LayerHandle;
  background(color: ColorLike): void;
  setDuration(seconds: number): void;
  setFps(fps: number): void;
  setSize(width: number, height: number): void;
  transparent(on?: boolean): void;
  marker(time: number, label?: string, opts?: { color?: string; duration?: number }): void;
  find(name: string): LayerHandle | null;
  readonly layers: LayerHandle[];
  asset(name: string): AssetInfo;
  assets(): AssetInfo[];
  compositions(): Array<{ id: string; name: string; width: number; height: number; duration: number; fps: number }>;
}

/** Animate one or many layers/effects/objects. Returns the time span. */
declare function animate(target: LayerHandle | EffectHandle | ObjectHandle | Array<LayerHandle | EffectHandle | ObjectHandle>, options: AnimateOptions): Tween;
interface TimelineBuilder {
  readonly cursor: number;
  /** Animate at the cursor, then move the cursor to the end. */
  to(target: LayerHandle | EffectHandle | ObjectHandle | Array<LayerHandle | EffectHandle | ObjectHandle>, options: AnimateOptions): TimelineBuilder;
  /** Animate at the cursor without moving it. */
  with(target: LayerHandle | EffectHandle | ObjectHandle | Array<LayerHandle | EffectHandle | ObjectHandle>, options: AnimateOptions): TimelineBuilder;
  at(time: number): TimelineBuilder;
  wait(seconds: number): TimelineBuilder;
}
/** Sequence animations one after another. */
declare function timeline(start?: number): TimelineBuilder;
declare function stagger(index: number, step: number, base?: number): number;
/** A layer at a moment of the simulation. Speeds are in pixels, the spin in degrees per second. */
interface PhysicsBody { readonly layer: LayerHandle; readonly index: number; readonly time: number; readonly x: number; readonly y: number; readonly vx: number; readonly vy: number; readonly rotation: number; readonly spin: number }
interface PhysicsOptions {
  /** Pixels per second per second: downwards, or [x, y]. Default 2000; 0 for none. */
  gravity?: Vec2Like | false;
  /** How much of its speed is left after a collision, 0 to 1. Default 0.4. */
  bounce?: number;
  /** 0 for ice, 1 for rubber. Default 0.4. */
  friction?: number;
  /** The part of the speed that air takes away in a second. Default 0. */
  drag?: number;
  /** Something to land on: the lower edge of the picture (default), another height, or false. */
  floor?: boolean | number;
  /** Walls at the left and right edge, or at [left, right]. Default false. */
  sides?: boolean | readonly number[];
  /** The upper edge, or another height. Default false. */
  ceiling?: boolean | number;
  /** Another acceleration, [x, y] for each layer at each moment: wind, magnets, planets. */
  force?: (body: PhysicsBody) => readonly number[] | null | undefined | void;
}
interface PhysicsBodyOptions {
  /** Pixels per second at the start. Without it a layer goes on with the speed that its keyframes gave it. */
  velocity?: Vec2Like;
  /** Degrees per second at the start. */
  spin?: number;
  /** Compared with a layer of the same size. Default 1. */
  mass?: number;
  bounce?: number;
  friction?: number;
  /** Nothing moves it, but others land on it. Lines, rings and shapes with dents work with their outline. It may have keyframes of its own. */
  fixed?: boolean;
  /** Treat it as a circle or a box instead of taking its outline. */
  shape?: "circle" | "box";
  /** Diameter, or [width, height], when it should not be the size that is seen. */
  size?: Vec2Like;
  /** Composition time at which it is let go. Until then it follows its own keyframes. */
  release?: number;
}
interface PhysicsLinkOptions {
  /** How far apart. Default: as far as they are at the start. 0 for a hinge. */
  length?: number;
  /** Swings per second of a spring. Without it the link is stiff. */
  spring?: number;
  /** Closer together is allowed, like on a string. */
  slack?: boolean;
  /** Where it holds the first and the second layer, from their centers. Default: their anchors. */
  from?: Vec2Like;
  to?: Vec2Like;
}
/** A collision: when, where, how fast, and which layers. other is null for the edges. */
interface PhysicsHit { readonly time: number; readonly x: number; readonly y: number; readonly speed: number; readonly layer: LayerHandle; readonly other: LayerHandle | null }
interface Physics {
  /** Let layers take part, all with the same options or each with its own: \`add(balls, (ball, i) => ({ release: i * 0.1 }))\`. */
  add(layers: LayerHandle | string | ReadonlyArray<LayerHandle | string>, options?: PhysicsBodyOptions | ((layer: LayerHandle, index: number) => PhysicsBodyOptions | null | undefined | void)): Physics;
  /** Keep two layers, or a layer and a place, together: a rod, a string or a spring. They do not collide with each other. */
  link(layer: LayerHandle | string, to: LayerHandle | string | readonly number[], options?: PhysicsLinkOptions): Physics;
  /** Calculate the movement and give it to the layers as keyframes. For a number of seconds, or until the end. Returns the collisions, earliest first. */
  run(options?: number | { delay?: number; at?: number; duration?: number }): PhysicsHit[];
}
/**
 * Layers that fall, bounce, roll and pile up. The movement is calculated once and becomes keyframes:
 * \`physics({ bounce: 0.6 }).add(ground, { fixed: true }).add(balls).run()\`
 */
declare function physics(options?: PhysicsOptions): Physics;
interface Sound extends SoundFacts {
  /** How loud it is at a time, 0..1. With fall it takes that many seconds to go down again. */
  level(part: SoundPart, time: number, fall?: number): number;
  /** 1 on every beat, then down to 0 within fade seconds. */
  pulse(fade: number, time: number): number;
  /** Beats so far with the part of the next one: 0 before the first, 1 on it, 1.5 half way to the second. */
  beat(time: number): number;
}
/**
 * What is heard: give a layer, or the name of a layer or file. Without one it is the first layer with sound.
 * Times are those of the composition; for a file that no layer plays they count from its beginning.
 */
declare function audio(from?: LayerHandle | string): Sound;
/** Seeded random: random() 0..1, random(max), random(min, max). Same result on every run. */
declare function random(min?: number, max?: number): number;
declare function randomInt(min: number, max: number): number;
declare function pick<T>(items: T[]): T | undefined;
declare function seed(value: number | string): void;
/** Smooth noise in -1..1. */
declare function noise(x: number, y?: number, z?: number): number;
declare function lerp(a: number, b: number, t: number): number;
declare function clamp(v: number, min: number, max: number): number;
declare function map(v: number, inMin: number, inMax: number, outMin: number, outMax: number): number;
declare function range(end: number): number[];
declare function range(start: number, end: number, step?: number): number[];
/** Color from hue (degrees), saturation and lightness (0..1 or 0..100). */
declare function hsl(h: number, s: number, l: number, a?: number): string;
declare function rgb(r: number, g: number, b: number, a?: number): string;
declare function mixColor(a: string, b: string, t: number): string;
declare function path(points: readonly PointLike[], closed?: boolean): PathValue;
/** A smooth curve through points. */
declare function curve(points: readonly PointLike[], closed?: boolean): PathValue;
/** The place on a path at a fraction of its length, and the direction there: \`scene.create("circle", { ...pointOn(road, 0.5), radius: 8 })\`. */
declare function pointOn(path: PathValue | LayerHandle, fraction?: number): { x: number; y: number; rotation: number };
declare function svgPath(d: string): PathValue | null;
declare function polygon(sides: number, radius: number): PathValue;
declare function starShape(points: number, outerRadius: number, innerRadius: number): PathValue;
declare const easings: readonly string[];
declare function deg(radians: number): number;
declare function rad(degrees: number): number;
declare const PI: number;
declare const TAU: number;
/** Load a project script of kind "module" by name, or a plugin with "plugin:<id>". ES import syntax works too. */
declare function require(name: string): any;
declare const module: { exports: any };
declare const exports: any;
`;
}

/** Declarations for scene scripts. */
export function sceneTypings(): string {
  return `${scriptTypes()}
declare const scene: Scene;
/**
 * Values that can be changed in the inspector without touching the code:
 * const { count, color } = controls({ count: { value: 12, min: 1, max: 60 }, color: "#00E5FF" });
 * With the name of a plugin's generator, the values that it takes.
 */
declare function controls<K extends keyof GeneratorPropsMap>(generator: K): GeneratorPropsMap[K];
declare function controls<const S extends ControlSpecs>(spec: S): ControlValues<S>;
`;
}

const MACRO = `
declare class MacroLayer extends LayerHandle {
  name: string;
  readonly index: number;
  inPoint: number;
  outPoint: number;
  /** Changing startTime slides the layer, keyframes included. */
  startTime: number;
  visible: boolean;
  /** No sound from this layer, or from anything in it. */
  muted: boolean;
  locked: boolean;
  solo: boolean;
  shy: boolean;
  /** Groups: only one row in the timeline. */
  collapsed: boolean;
  blendMode: string;
  label: string;
  readonly parentLayer: MacroLayer | null;
  readonly groupLayer: MacroLayer | null;
  /** Layers in this group, top first. */
  readonly members: MacroLayer[];
  /** Move into a group, or out of any with null, staying in the same place on screen. */
  joinGroup(group: LayerHandle | string | null): this;
  /** Dissolve this group. Its transform passes to the members, which are returned. */
  ungroup(): MacroLayer[];
  /** Value at a composition time (default: playhead), before any expression. */
  get<K extends string>(prop: K, time?: number): ValueOf<K>;
  /** What is seen at these composition times, with expressions: layer.sample(["x", "opacity"], range(0, 2, 0.1)) */
  sample<K extends string>(props: readonly K[], times: readonly number[]): Array<{ time: number } & { [P in K]: ValueOf<P> }>;
  /** Set like the inspector: keyframes animated properties at \`time\` (default: playhead). */
  set(prop: string, value: unknown, time?: number): this;
  set(values: Record<string, unknown>, time?: number): this;
  clearKeys(prop: string, time?: number): this;
  /** Set an expression, or remove it with null. */
  expression(prop: string, code: string | null): this;
  readonly effects: Array<{ id: string; type: string; name: string; enabled: boolean }>;
  removeEffect(idOrName: string): this;
  duplicate(): MacroLayer;
  remove(): void;
  /** 1 = top. */
  moveTo(index: number): this;
  /** Detach from its scene script so re-runs leave it alone. */
  detach(): this;
}
declare class MacroComp {
  readonly id: string;
  name: string;
  readonly width: number;
  readonly height: number;
  fps: number;
  duration: number;
  background: string;
  /** Top-first. */
  readonly layers: MacroLayer[];
  layer(nameOrIndex: string | number): MacroLayer | null;
  /** Add a layer on top (same options as scene.create). */
  add<T extends CreateType>(type: T, props?: CreatePropsMap[T]): MacroLayer;
  /** Put layers into a new group. Nothing moves; the group turns and scales around their middle. */
  group(name: string, layers?: LayerHandle[]): MacroLayer;
  marker(time: number, label?: string, opts?: { color?: string; duration?: number }): void;
}
interface MacroProject {
  name: string;
  readonly compositions: MacroComp[];
  comp(nameOrId: string): MacroComp | null;
  readonly assets: AssetInfo[];
  createComposition(opts?: { name?: string; width?: number; height?: number; fps?: number; duration?: number; background?: string; transparent?: boolean }): MacroComp;
}
`;

/** Declarations for macros (scripts that edit the open project). */
export function macroTypings(): string {
  return `${scriptTypes()}${MACRO}
declare const project: MacroProject;
/** The active composition. */
declare const comp: MacroComp | null;
/** Selected layers in the active composition. */
declare const selection: MacroLayer[];
/** Playhead time in seconds. */
declare const time: number;
`;
}

/** Declarations for plugins. */
export function pluginTypings(): string {
  return `${scriptTypes()}${MACRO}
/** The scene of a generator: positions count from its middle, time from where it starts. */
type GeneratorScene = Omit<Scene, "background" | "setDuration" | "setFps" | "setSize" | "transparent" | "marker" | "camera">;

interface PluginEffect {
  name?: string;
  /** Heading in Effects & Presets: Blur, Color, Distort, Stylize, … or one of your own. */
  category?: string;
  description?: string;
  keywords?: readonly string[];
  /**
   * GLSL with \`vec4 effect(vec2 uv)\`: uv runs from 0 to 1 across the layer and turns with it. sampleTexture(uv)
   * reads the layer, uResolution is its size in its own pixels, nxPx(vec2) a distance in them as a step in uv,
   * uTime the time in seconds. Uniforms become parameters:
   * \`uniform float uAmount; // @param label="Amount" min=0 max=1 default=0.5\`
   * A sampler2D is a picture: an image, a video or a composition of the project. texture(uPicture, uv) reads it.
   */
  glsl?: string;
  /** Several shaders instead, each working on what the one before it made. */
  passes?: readonly string[];
  /** Room around the layer in its pixels, or the name of the parameter that gives it. What is drawn beyond is cut off. */
  padding?: number | string;
}
interface PluginGenerator<P> {
  name?: string;
  description?: string;
  params?: P;
  /** Make layers around 0, 0. They come in a group that is used like any layer. */
  create(scene: GeneratorScene, params: ControlValues<P>): void;
}
interface CommandContext<P> {
  readonly project: MacroProject;
  /** The active composition. */
  readonly comp: MacroComp;
  /** Selected layers. */
  readonly selection: MacroLayer[];
  /** Playhead time in seconds. */
  readonly time: number;
  readonly params: ControlValues<P>;
  /** The file that was chosen, for commands with \`file\`. */
  readonly file: { readonly name: string; readonly text: string; readonly bytes: Uint8Array } | null;
  /** Make a file. The user decides where it goes. Objects are written as JSON. */
  save(name: string, data: string | Uint8Array | object): void;
}
interface PluginCommand<P> {
  name?: string;
  description?: string;
  params?: P;
  needs?: "selection" | "composition";
  /** Ask for a file with one of these extensions. */
  file?: string | readonly string[];
  /** All changes are one step to undo. A text that is returned is shown to the user. */
  run(context: CommandContext<P>): unknown;
}
/** What a function for expressions finds in \`this\`. */
interface ExpressionScope {
  /** Composition time in seconds. */
  readonly time: number;
  readonly frame: number;
  readonly fps: number;
  /** The property's own value, before the expression. */
  readonly value: any;
  /** Place of the layer in the composition: 1 = top. */
  readonly index: number;
  readonly inPoint: number;
  readonly outPoint: number;
  readonly startTime: number;
  readonly thisLayer: any;
  readonly thisComp: any;
  /** Everything else that expressions have: wiggle(), ease(), noise()… */
  readonly [name: string]: any;
}
type EasingFunction = (t: number) => number;
type ParamsByName = Record<string, ControlSpecs>;
interface PluginDefinition<G extends ParamsByName, C extends ParamsByName, P extends ParamsByName> {
  /** Lower-case letters and digits separated by dots or hyphens, such as "studio.light-leaks". */
  id: string;
  name: string;
  version?: string;
  author?: string;
  description?: string;
  effects?: Record<string, PluginEffect | string>;
  /** Things to make with scene.create("<id>/<name>", { … }). */
  generators?: { [K in keyof G]: PluginGenerator<G[K]> };
  commands?: { [K in keyof C]: PluginCommand<C[K]> };
  /** Commands that are listed with the animation presets. */
  presets?: { [K in keyof P]: PluginCommand<P[K]> & { category?: string } };
  easings?: Record<string, EasingFunction | { name?: string; ease: EasingFunction }>;
  /** Functions that every expression can call. In them, \`this\` is what the expression sees: this.time, this.value, this.index… */
  expressions?: Record<string, (this: ExpressionScope, ...args: any[]) => unknown>;
}
declare function definePlugin<const G extends ParamsByName, const C extends ParamsByName, const P extends ParamsByName>(plugin: PluginDefinition<G, C, P>): PluginDefinition<G, C, P>;
`;
}

/** Declarations for property expressions, with the functions that plugins add. */
export function expressionTypings(functions: readonly string[] = []): string {
  return `${COMMON}
type Num = number | readonly number[];
interface Key { readonly time: number; readonly value: any; readonly index: number }
interface PropertyMethods {
  readonly value: any;
  valueAtTime(t: number): any;
  readonly velocity: number & number[];
  velocityAtTime(t: number): number & number[];
  readonly speed: number;
  speedAtTime(t: number): number;
  readonly numKeys: number;
  key(index: number): Key;
  nearestKey(t: number): Key;
  wiggle(freq: number, amp: number, octaves?: number, ampMult?: number, t?: number): any;
  temporalWiggle(freq: number, amp: number, octaves?: number, ampMult?: number, t?: number): any;
  smooth(width?: number, samples?: number, t?: number): any;
  loopOut(type?: "cycle" | "pingpong" | "offset" | "continue", numKeyframes?: number): any;
  loopIn(type?: "cycle" | "pingpong" | "offset" | "continue", numKeyframes?: number): any;
  loopOutDuration(type?: "cycle" | "pingpong" | "offset" | "continue", duration?: number): any;
  loopInDuration(type?: "cycle" | "pingpong" | "offset" | "continue", duration?: number): any;
  readonly name: string;
}
/** The value of a property (a number, [x, y], a color [r, g, b, a] or a text) with methods. */
type PropertyRef = PropertyMethods & number & number[];
interface TransformGroup {
  readonly anchorPoint: PropertyRef; readonly anchor: PropertyRef; readonly position: PropertyRef;
  readonly xPosition: PropertyRef; readonly yPosition: PropertyRef;
  /** Multiplier: [1, 1] = 100%. */
  readonly scale: PropertyRef;
  readonly rotation: PropertyRef;
  /** 0..1 */
  readonly opacity: PropertyRef;
  readonly skew: PropertyRef; readonly skewAxis: PropertyRef; readonly depth: PropertyRef; readonly zPosition: PropertyRef;
}
/** A path, in the space of its layer. Fractions go from 0, its beginning, to 1, its end. */
type PathRef = PathValue & PropertyMethods & {
  pointOnPath(fraction?: number, t?: number): [number, number];
  /** The direction there, 1 long. */
  tangentOnPath(fraction?: number, t?: number): [number, number];
  /** At a right angle to the path, 1 long. */
  normalOnPath(fraction?: number, t?: number): [number, number];
  isClosed(t?: number): boolean;
  points(t?: number): [number, number][];
  inTangents(t?: number): [number, number][];
  outTangents(t?: number): [number, number][];
};
type EffectRef = ((param: string | number) => PropertyRef) & { readonly name: string; readonly active: boolean; param(p: string | number): PropertyRef; [param: string]: any };
interface TextGroup { readonly sourceText: PropertyMethods & string }
interface LayerRef extends TransformGroup {
  readonly name: string;
  /** 1 = top layer. */
  readonly index: number;
  readonly inPoint: number; readonly outPoint: number; readonly startTime: number;
  readonly active: boolean; readonly enabled: boolean; readonly hasParent: boolean;
  readonly parent: LayerRef | null;
  readonly width: number; readonly height: number;
  readonly transform: TransformGroup;
  /** Content properties by key (fontSize, fill, size...). */
  readonly props: { readonly path: PathRef } & { readonly [key: string]: PropertyRef };
  prop(key: "path"): PathRef;
  prop(key: string): PropertyRef;
  readonly text: TextGroup;
  effect(nameOrIndex: string | number): EffectRef;
  mask(nameOrIndex: string | number): { readonly maskPath: PathRef; readonly maskFeather: PropertyRef; readonly maskOpacity: PropertyRef };
  object(nameOrIndex: string | number): Record<string, PropertyRef>;
  /** Layer space → composition space. */
  toComp(point: readonly number[], t?: number): [number, number];
  fromComp(point: readonly number[], t?: number): [number, number];
  sourceTime(t?: number): number;
  /** A place on the outline of a shape, from 0 to 1, in the composition. */
  pointAlong(fraction?: number, t?: number): [number, number];
  /** The direction of the outline there, in degrees. */
  angleAlong(fraction?: number, t?: number): number;
  readonly timeRemap: PropertyRef | undefined;
  /** What is heard in this layer. */
  readonly audio: SoundRef;
}
interface SoundRef extends SoundFacts {
  /** How loud it is now, 0..1. With fall it takes that many seconds to go down again. */
  level(part?: SoundPart, time?: number, fall?: number): number;
  /** 1 on every beat, then down to 0 within fade seconds (0.3). */
  pulse(fade?: number, time?: number): number;
  /** Beats so far with the part of the next one: 0 before the first, 1 on it, 1.5 half way to the second. */
  beat(time?: number): number;
}
interface CompRef {
  readonly name: string; readonly width: number; readonly height: number; readonly duration: number;
  readonly frameDuration: number; readonly fps: number; readonly numLayers: number; readonly bgColor: number[];
  layer(nameOrIndex: string | number): LayerRef;
  readonly marker: { readonly numKeys: number; key(indexOrLabel: number | string): { time: number; duration: number; comment: string; label: string; index: number }; nearestKey(t: number): { time: number; duration: number; comment: string; label: string; index: number } };
}
/** Composition time in seconds. */
declare const time: number;
declare const frame: number;
declare const fps: number;
/** The property's own value (before this expression) at the current time. */
declare const value: any;
declare const thisProperty: PropertyRef;
declare const thisLayer: LayerRef;
declare const thisComp: CompRef;
declare const index: number;
declare const inPoint: number;
declare const outPoint: number;
declare const startTime: number;
declare const velocity: number & number[];
declare const speed: number;
declare const numKeys: number;
declare const transform: TransformGroup;
declare const position: PropertyRef;
declare const anchorPoint: PropertyRef;
declare const scale: PropertyRef;
declare const rotation: PropertyRef;
declare const opacity: PropertyRef;
declare const text: TextGroup;
declare const parent: LayerRef | null;
declare const hasParent: boolean;
declare const name: string;
declare function comp(name: string): CompRef;
declare function layer(nameOrIndex: string | number): LayerRef;
/** What is heard of a layer or file, by name; without a name of the first layer with sound. */
declare function audio(name?: string): SoundRef;
declare function effect(nameOrIndex: string | number): EffectRef;
declare function mask(nameOrIndex: string | number): { readonly maskPath: PathRef; readonly maskFeather: PropertyRef; readonly maskOpacity: PropertyRef };
/** linear(t, tMin, tMax, value1, value2) or linear(t, value1, value2) with t in 0..1. */
declare function linear(t: number, tMin: number, tMax: number, value1: Num, value2: Num): any;
declare function linear(t: number, value1: Num, value2: Num): any;
declare function ease(t: number, tMin: number, tMax: number, value1: Num, value2: Num): any;
declare function ease(t: number, value1: Num, value2: Num): any;
declare function easeIn(t: number, tMin: number, tMax: number, value1: Num, value2: Num): any;
declare function easeIn(t: number, value1: Num, value2: Num): any;
declare function easeOut(t: number, tMin: number, tMax: number, value1: Num, value2: Num): any;
declare function easeOut(t: number, value1: Num, value2: Num): any;
declare function clamp(value: Num, min: Num, max: Num): any;
declare function lerp(a: Num, b: Num, t: number): any;
/** Deterministic per layer, property and frame. */
declare function random(): number;
declare function random(max: Num): any;
declare function random(min: Num, max: Num): any;
declare function gaussRandom(min?: Num, max?: Num): any;
declare function seedRandom(offset: number, timeless?: boolean): void;
/** Perlin noise in -1..1. */
declare function noise(v: Num): number;
declare function wiggle(freq: number, amp: number, octaves?: number, ampMult?: number, t?: number): any;
declare function temporalWiggle(freq: number, amp: number, octaves?: number, ampMult?: number, t?: number): any;
declare function smooth(width?: number, samples?: number, t?: number): any;
declare function loopOut(type?: "cycle" | "pingpong" | "offset" | "continue", numKeyframes?: number): any;
declare function loopIn(type?: "cycle" | "pingpong" | "offset" | "continue", numKeyframes?: number): any;
declare function loopOutDuration(type?: "cycle" | "pingpong" | "offset" | "continue", duration?: number): any;
declare function loopInDuration(type?: "cycle" | "pingpong" | "offset" | "continue", duration?: number): any;
declare function valueAtTime(t: number): any;
declare function velocityAtTime(t: number): number & number[];
declare function speedAtTime(t: number): number;
declare function key(index: number): Key;
declare function nearestKey(t: number): Key;
/** Re-run the expression at a lower frame rate (call it first). */
declare function posterizeTime(fps: number): void;
declare function add(a: Num, b: Num): any;
declare function sub(a: Num, b: Num): any;
declare function mul(a: Num, b: Num): any;
declare function div(a: Num, b: Num): any;
declare function length(a: readonly number[], b?: readonly number[]): number;
declare function normalize(v: readonly number[]): number[];
declare function dot(a: readonly number[], b: readonly number[]): number;
declare function cross(a: readonly number[], b: readonly number[]): number[];
/** Angle in degrees from one point to another (2D). */
declare function lookAt(from: readonly number[], to: readonly number[]): number;
declare function degreesToRadians(d: number): number;
declare function radiansToDegrees(r: number): number;
declare function timeToFrames(t?: number, fps?: number): number;
declare function framesToTime(frames: number, fps?: number): number;
declare function timeToTimecode(t?: number, base?: number): string;
/** A path of points and their handles, for shapes and masks. */
declare function createPath(points: readonly (readonly number[])[], inTangents?: readonly (readonly number[])[], outTangents?: readonly (readonly number[])[], closed?: boolean): PathValue;
/** A smooth path through points. */
declare function curve(points: readonly (readonly number[])[], closed?: boolean): PathValue;
/** [h, s, l, a] in 0..1 → [r, g, b, a] in 0..1 */
declare function hslToRgb(hsla: readonly number[]): number[];
declare function rgbToHsl(rgba: readonly number[]): number[];
declare function hexToRgb(hex: string): number[];
${functions.map((f) => `declare function ${f}(...args: any[]): any;`).join('\n')}
`;
}

/** Declarations for declarative composition code ("composition as code"). */
export function declarativeTypings(): string {
  return `${COMMON}${CONSOLE}
${easingType()}
type KeyEntry = [number, any, EasingLike?, { in?: number[]; out?: number[]; easing?: unknown }?];
interface AnimProp { value: any; keyframes?: any[]; expression?: string }
declare function composition(spec: { id?: string; name?: string; width?: number; height?: number; fps?: number; duration?: number; background?: string; transparent?: boolean; workArea?: [number, number]; motionBlur?: object; markers?: any[]; layers?: any[] }): any;
declare function layer(type: string, spec?: Record<string, unknown>): any;
declare function keys(...entries: KeyEntry[]): AnimProp;
declare function expr(code: string, base?: any, enabled?: boolean): AnimProp;
declare function effect(type: string, params?: Record<string, unknown>, opts?: { id?: string; name?: string; enabled?: boolean }): any;
declare function mask(spec: { id?: string; name?: string; mode?: "add" | "subtract" | "intersect" | "none"; inverted?: boolean; path: PathValue | AnimProp; feather?: unknown; opacity?: unknown }): any;
declare function marker(time: number, label?: string, opts?: { id?: string; color?: string; duration?: number }): any;
declare function object3d(kind: string, spec?: { id?: string; name?: string; visible?: boolean; parent?: string; props?: Record<string, unknown> }): any;
declare function path(vertices: number[][], closed?: boolean): PathValue;
`;
}

/**
 * TypeScript declarations for the code editor (Monaco). They give autocomplete, hover
 * docs and type errors for the scene, macro, expression and declarative APIs. Effect
 * types, layer properties and easing names are generated from the live registries, so
 * plugin effects show up automatically.
 */
import { BLEND_MODES, effectRegistry, fontRegistry, layerTypeRegistry, listEasingNames, OBJECT3D_KINDS, object3DDescriptors, TRANSFORM_PROPS, type PropertyDescriptor } from '@nexus/core';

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
      return '[number, number, number] | number';
    case 'color':
      return 'ColorLike';
    case 'boolean':
      return 'boolean';
    case 'path':
      return 'PathValue';
    case 'enum':
      return d.options?.length ? union(d.options.map((o) => o.value)) : 'string';
    case 'font': {
      const names = fontRegistry.all().filter((f) => !d.outlineFont || f.outlines?.length).map((f) => f.name);
      return names.length ? `${union(names)} | (string & {})` : 'string';
    }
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
type Vec2Like = [number, number] | number | { x: number; y: number };
/** "#RRGGBB", "#RRGGBBAA", a CSS color name, or [r, g, b(, a)] in 0..1 or 0..255. */
type ColorLike = string | [number, number, number] | [number, number, number, number];
interface PathVertex { p: [number, number]; i: [number, number]; o: [number, number] }
/** A bezier path: vertices with in/out tangents relative to the vertex. */
interface PathValue { closed: boolean; vertices: PathVertex[] }
`;

function easingType(): string {
  return `/** Named easing, "cubic-bezier(a,b,c,d)", "steps(n)", "spring(stiffness, damping, mass)", [x1, y1, x2, y2] or a function of t (0..1). */
type EasingLike = ${union(listEasingNames())} | \`cubic-bezier(\${string})\` | \`steps(\${string})\` | \`spring(\${string})\` | [number, number, number, number] | ((t: number) => number);`;
}

function effectTypes(): string {
  const effects = effectRegistry.all();
  const ifaces = effects.map((e) => propsInterface(`EffectParams_${e.type}`, e.params));
  const map = `interface EffectParamsMap {\n${effects.map((e) => `  /** ${e.name} (${e.category})${e.description ? ' — ' + e.description.replace(/\*\//g, '') : ''} */\n  ${q(e.type)}: EffectParams_${e.type};`).join('\n')}\n}`;
  return `${ifaces.join('\n')}\n${map}\ntype EffectType = keyof EffectParamsMap;`;
}

function layerTypes(): string {
  const transform = TRANSFORM_PROPS.filter((d) => !d.hidden);
  const types = layerTypeRegistry.all();
  const ifaces = types.map((t) => propsInterface(`LayerProps_${t.type}`, [...transform, ...t.props]));
  return ifaces.join('\n');
}

function objectTypes(): string {
  const ifaces = OBJECT3D_KINDS.map((k) => propsInterface(`ObjectProps_${k}`, object3DDescriptors(k), '\n  name?: string;\n  visible?: boolean;\n  /** Model asset (name or id) for kind "model". */\n  asset?: string;'));
  return `${ifaces.join('\n')}\ninterface ObjectPropsMap {\n${OBJECT3D_KINDS.map((k) => `  ${q(k)}: ObjectProps_${k};`).join('\n')}\n}\ntype Object3DKind = keyof ObjectPropsMap;`;
}

/** Declarations for scene scripts. */
export function sceneTypings(): string {
  return `${COMMON}
${easingType()}
${effectTypes()}
${layerTypes()}
${objectTypes()}
type BlendMode = ${union(BLEND_MODES)};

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
  scale?: number | [number, number];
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
  /** Follow another layer. x and y are then relative to its centre and default to 0, 0. */
  parent?: LayerHandle | string;
  /** Be a member of a group. x and y stay composition coordinates. */
  group?: LayerHandle | string;
  blendMode?: BlendMode;
  motionBlur?: boolean;
  visible?: boolean;
  label?: string;
  matte?: LayerHandle | { layer: LayerHandle | string; mode?: MatteMode };
}
type MatteMode = "alpha" | "alphaInverted" | "luma" | "lumaInverted";

interface ShapeExtras {
  /** Fill color, or false for no fill. */
  color?: ColorLike | false;
  fill?: ColorLike | false;
  /** Stroke color, false, or { color, width, dash, gap }. */
  stroke?: ColorLike | false | { color?: ColorLike; width?: number; dash?: number; gap?: number };
  strokeWidth?: number;
  /** Circle radius, rectangle corner radius, or polygon/star outer radius. */
  radius?: number;
  width?: number;
  height?: number;
  sides?: number;
  /** Polygon points [[x, y], ...] (layer space, centered on the layer) — or the number of star/polygon points. */
  points?: number | Array<[number, number] | [number, number, number, number, number, number]>;
  closed?: boolean;
  /** SVG path data, e.g. "M0 0 L100 0 L50 80 Z". */
  d?: string;
  gradient?: { type?: "linear" | "radial"; colors?: ColorLike[]; from?: ColorLike; to?: ColorLike; start?: [number, number]; end?: [number, number] };
}

interface CreatePropsMap {
  circle: CommonCreateProps & ShapeExtras & LayerProps_shape;
  ellipse: CommonCreateProps & ShapeExtras & LayerProps_shape;
  oval: CommonCreateProps & ShapeExtras & LayerProps_shape;
  rect: CommonCreateProps & ShapeExtras & LayerProps_shape;
  rectangle: CommonCreateProps & ShapeExtras & LayerProps_shape;
  square: CommonCreateProps & ShapeExtras & LayerProps_shape;
  polygon: CommonCreateProps & ShapeExtras & LayerProps_shape;
  star: CommonCreateProps & ShapeExtras & LayerProps_shape;
  path: CommonCreateProps & ShapeExtras & LayerProps_shape;
  line: CommonCreateProps & ShapeExtras & LayerProps_shape;
  shape: CommonCreateProps & ShapeExtras & LayerProps_shape;
  text: CommonCreateProps & LayerProps_text & { color?: ColorLike; stroke?: ColorLike | false | { color?: ColorLike; width?: number } };
  solid: CommonCreateProps & LayerProps_solid & { width?: number; height?: number };
  image: CommonCreateProps & LayerProps_image & { /** Asset name or id */ asset?: string };
  video: CommonCreateProps & LayerProps_video & { asset?: string };
  audio: CommonCreateProps & LayerProps_audio & { asset?: string };
  null: CommonCreateProps;
  group: CommonCreateProps;
  precomp: CommonCreateProps & { /** Composition name or id */ composition?: string };
  adjustment: CommonCreateProps;
  shader: CommonCreateProps & LayerProps_shader & { [uniform: string]: unknown };
  particles: CommonCreateProps & LayerProps_particles;
  scene3d: CommonCreateProps & LayerProps_scene3d & { objects?: Array<{ kind: Object3DKind } & Record<string, unknown>> };
  "3d": CommonCreateProps & LayerProps_scene3d;
  camera: CommonCreateProps & LayerProps_camera;
}
type CreateType = keyof CreatePropsMap;

interface Tween {
  /** Composition time where the animation starts. */
  start: number;
  /** Composition time where it ends (including repeats). */
  end: number;
}

interface AnimateOptions {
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
  /** Target values: x, y, scale, rotation, opacity, color, any layer or effect property. */
  [prop: string]: unknown;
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
  position: [number, number];
  /** The point the layer turns and scales around, from its centre. */
  anchor: [number, number];
  rotation: number;
  opacity: number;
  get scale(): [number, number];
  set scale(value: number | [number, number]);
  /** Set static values (replaces existing animation of these properties). */
  set(props: Record<string, unknown>): this;
  /** Value of a property at a composition time (default: the layer start). */
  get(prop: string, time?: number): unknown;
  animate(options: AnimateOptions): Tween;
  /** Add a keyframe at composition time. */
  key(prop: string, time: number, value: unknown, easing?: EasingLike): this;
  /** Add keyframes: [[time, value, easing?], ...]. */
  keys(prop: string, frames: Array<[number, unknown, EasingLike?]>): this;
  /** Attach an expression (evaluated every frame), e.g. expression("rotation", "time * 90"). */
  expression(prop: string, code: string): this;
  effect<T extends EffectType>(type: T, params?: EffectParamsMap[T] & { name?: string; enabled?: boolean }): EffectHandle;
  /** Show only a part of the layer. x and y are relative to its centre; on a group they are composition coordinates and default to the middle of its members. */
  mask(spec: { rect?: [number, number]; ellipse?: [number, number]; circle?: number; points?: Array<[number, number]>; d?: string; path?: PathValue; x?: number; y?: number; radius?: number; mode?: "add" | "subtract" | "intersect" | "none"; inverted?: boolean; feather?: number; opacity?: number; name?: string }): this;
  matte(source: LayerHandle | string, mode?: MatteMode): this;
  /** Follow another layer from now on without moving; null lets go. Its opacity is not inherited. */
  parent(target: LayerHandle | string | null): this;
  /** Add a 3D object (3D scene layers only). */
  object<K extends Object3DKind>(kind: K, props?: ObjectPropsMap[K]): ObjectHandle;
  trim(start: number, end: number): this;
}

declare class EffectHandle {
  readonly id: string;
  set(params: Record<string, unknown>): this;
  animate(options: AnimateOptions): Tween;
  key(param: string, time: number, value: unknown, easing?: EasingLike): this;
  keys(param: string, frames: Array<[number, unknown, EasingLike?]>): this;
  expression(param: string, code: string): this;
  enable(on?: boolean): this;
}

declare class ObjectHandle {
  readonly id: string;
  set(props: Record<string, unknown>): this;
  animate(options: AnimateOptions): Tween;
  key(prop: string, time: number, value: unknown, easing?: EasingLike): this;
  keys(prop: string, frames: Array<[number, unknown, EasingLike?]>): this;
  expression(prop: string, code: string): this;
}

interface AssetInfo { readonly id: string; readonly name: string; readonly kind: string; readonly width?: number; readonly height?: number; readonly duration?: number }

declare const scene: {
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
  group(name: string | CommonCreateProps, children?: LayerHandle[], props?: CommonCreateProps): LayerHandle;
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
};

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
declare function path(points: Array<[number, number] | [number, number, number, number, number, number]>, closed?: boolean): PathValue;
declare function svgPath(d: string): PathValue | null;
declare function polygon(sides: number, radius: number): PathValue;
declare function starShape(points: number, outerRadius: number, innerRadius: number): PathValue;
declare const easings: readonly string[];
declare function deg(radians: number): number;
declare function rad(degrees: number): number;
declare const PI: number;
declare const TAU: number;
/** Load a project script of kind "module" by name. ES import syntax works too. */
declare function require(name: string): any;
declare const module: { exports: any };
declare const exports: any;
`;
}

/** Declarations for macros (scripts that edit the open project). */
export function macroTypings(): string {
  return `${sceneTypings().replace(/declare const scene:[\s\S]*?\n};\n/, '').replace(/declare function animate[\s\S]*?declare function timeline\(start\?: number\): TimelineBuilder;\n/, '')}
declare class MacroLayer extends LayerHandle {
  name: string;
  readonly index: number;
  inPoint: number;
  outPoint: number;
  /** Changing startTime slides the layer, keyframes included. */
  startTime: number;
  visible: boolean;
  locked: boolean;
  solo: boolean;
  shy: boolean;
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
  /** Value at a composition time (default: playhead). */
  get(prop: string, time?: number): unknown;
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
declare const project: {
  name: string;
  readonly compositions: MacroComp[];
  comp(nameOrId: string): MacroComp | null;
  readonly assets: AssetInfo[];
  createComposition(opts?: { name?: string; width?: number; height?: number; fps?: number; duration?: number; background?: string }): MacroComp;
};
/** The active composition. */
declare const comp: MacroComp | null;
/** Selected layers in the active composition. */
declare const selection: MacroLayer[];
/** Playhead time in seconds. */
declare const time: number;
`;
}

/** Declarations for property expressions. */
export function expressionTypings(): string {
  return `${COMMON}
type Num = number | number[];
interface Key { readonly time: number; readonly value: any; readonly index: number }
/** A property value (number, array, color [r,g,b,a] or text) with property methods. */
interface PropertyRef {
  readonly value: any;
  valueAtTime(t: number): any;
  readonly velocity: Num;
  velocityAtTime(t: number): Num;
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
  [index: number]: number;
}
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
type EffectRef = ((param: string | number) => PropertyRef) & { readonly name: string; readonly active: boolean; param(p: string | number): PropertyRef; [param: string]: any };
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
  readonly props: Record<string, PropertyRef>;
  prop(key: string): PropertyRef;
  readonly text: { readonly sourceText: PropertyRef };
  effect(nameOrIndex: string | number): EffectRef;
  mask(nameOrIndex: string | number): { readonly maskPath: PropertyRef; readonly maskFeather: PropertyRef; readonly maskOpacity: PropertyRef };
  object(nameOrIndex: string | number): Record<string, PropertyRef>;
  /** Layer space → composition space. */
  toComp(point: number[], t?: number): [number, number];
  fromComp(point: number[], t?: number): [number, number];
  sourceTime(t?: number): number;
  readonly timeRemap: PropertyRef | undefined;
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
declare const velocity: Num;
declare const speed: number;
declare const numKeys: number;
declare const transform: TransformGroup;
declare const position: PropertyRef;
declare const anchorPoint: PropertyRef;
declare const scale: PropertyRef;
declare const rotation: PropertyRef;
declare const opacity: PropertyRef;
declare const parent: LayerRef | null;
declare const hasParent: boolean;
declare const name: string;
declare function comp(name: string): CompRef;
declare function layer(nameOrIndex: string | number): LayerRef;
declare function effect(nameOrIndex: string | number): EffectRef;
declare function mask(nameOrIndex: string | number): { readonly maskPath: PropertyRef; readonly maskFeather: PropertyRef; readonly maskOpacity: PropertyRef };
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
declare function noise(v: number | number[]): number;
declare function wiggle(freq: number, amp: number, octaves?: number, ampMult?: number, t?: number): any;
declare function temporalWiggle(freq: number, amp: number, octaves?: number, ampMult?: number, t?: number): any;
declare function smooth(width?: number, samples?: number, t?: number): any;
declare function loopOut(type?: "cycle" | "pingpong" | "offset" | "continue", numKeyframes?: number): any;
declare function loopIn(type?: "cycle" | "pingpong" | "offset" | "continue", numKeyframes?: number): any;
declare function loopOutDuration(type?: "cycle" | "pingpong" | "offset" | "continue", duration?: number): any;
declare function loopInDuration(type?: "cycle" | "pingpong" | "offset" | "continue", duration?: number): any;
declare function valueAtTime(t: number): any;
declare function velocityAtTime(t: number): Num;
declare function speedAtTime(t: number): number;
declare function key(index: number): Key;
declare function nearestKey(t: number): Key;
/** Re-run the expression at a lower frame rate (call it first). */
declare function posterizeTime(fps: number): void;
declare function add(a: Num, b: Num): any;
declare function sub(a: Num, b: Num): any;
declare function mul(a: Num, b: Num): any;
declare function div(a: Num, b: Num): any;
declare function length(a: number[], b?: number[]): number;
declare function normalize(v: number[]): number[];
declare function dot(a: number[], b: number[]): number;
declare function cross(a: number[], b: number[]): number[];
/** Angle in degrees from one point to another (2D). */
declare function lookAt(from: number[], to: number[]): number;
declare function degreesToRadians(d: number): number;
declare function radiansToDegrees(r: number): number;
declare function timeToFrames(t?: number, fps?: number): number;
declare function framesToTime(frames: number, fps?: number): number;
declare function timeToTimecode(t?: number, base?: number): string;
/** [h, s, l, a] in 0..1 → [r, g, b, a] in 0..1 */
declare function hslToRgb(hsla: number[]): number[];
declare function rgbToHsl(rgba: number[]): number[];
declare function hexToRgb(hex: string): number[];
`;
}

/** Declarations for declarative composition code ("composition as code"). */
export function declarativeTypings(): string {
  return `${COMMON}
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
declare function object3d(kind: string, spec?: { id?: string; name?: string; visible?: boolean; parent?: string; assetId?: string; props?: Record<string, unknown> }): any;
declare function path(vertices: number[][], closed?: boolean): PathValue;
`;
}

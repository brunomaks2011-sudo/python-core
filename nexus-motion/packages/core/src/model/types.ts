/**
 * NEXUS MOTION document model.
 *
 * The whole project is plain, JSON-serializable data. The UI edits it through
 * immutable updates (immer), the engine renders it, scripts generate it, and the AI
 * layer reads/writes it through the scripting API. Nothing here references the DOM.
 *
 * Coordinate conventions
 *  - Composition space: pixels, origin top-left, +Y down.
 *  - Layer space: content is centered on the layer origin (0,0). `transform.anchor`
 *    is relative to that origin, so the default anchor [0,0] is the visual center.
 *  - Rotation in degrees (clockwise on screen), scale as multipliers (1 = 100%),
 *    opacity 0..1.
 *  - Keyframe times are stored in *layer time* (seconds since layer.startTime,
 *    divided by layer.stretch), so moving a layer moves its keyframes with it.
 */
import type { PropertyDescriptor } from '../registry/descriptors';
import type { PathValue } from '../math/path';
import type { Vec2, Vec3 } from '../math/vec';

export type ID = string;
export type { Vec2, Vec3, PathValue };
export type ColorString = string;

export type PropValue = number | boolean | string | Vec2 | Vec3 | number[] | PathValue;

/** Value types understood by the property system (drives interpolation & UI widgets). */
export type ValueType =
  | 'number'
  | 'angle'
  | 'percent'
  | 'vec2'
  | 'vec3'
  | 'color'
  | 'boolean'
  | 'string'
  | 'text'
  | 'enum'
  | 'path'
  | 'asset'
  | 'layer'
  | 'font'
  | 'code';

/* ------------------------------------------------------------------ easing */

export type Easing =
  | { type: 'linear' }
  | { type: 'hold' }
  | { type: 'bezier'; x1: number; y1: number; x2: number; y2: number }
  | { type: 'named'; name: string }
  | { type: 'spring'; stiffness: number; damping: number; mass: number; velocity?: number }
  | { type: 'steps'; steps: number; jump?: 'start' | 'end' }
  | { type: 'sampled'; values: number[] }
  /** What runs between two moments (0 to 1) of another easing, stretched to a whole one. */
  | { type: 'part'; of: Easing; from: number; to: number };

/* ------------------------------------------------------------------ keyframes & properties */

export interface Keyframe<T extends PropValue = PropValue> {
  id: ID;
  /** Layer time in seconds. */
  time: number;
  value: T;
  /** Easing of the segment that *starts* at this keyframe. Defaults to linear. */
  easing?: Easing;
  /** Spatial tangents (vec2/vec3 only), relative to `value`, for curved motion paths. */
  inTangent?: number[];
  outTangent?: number[];
  /** Roving keyframe / UI flags. */
  selected?: never;
}

export interface AnimProp<T extends PropValue = PropValue> {
  /** Static value, used when there are no keyframes. */
  value: T;
  keyframes?: Keyframe<T>[];
  /** JavaScript expression evaluated per frame in the sandbox (After Effects style). */
  expression?: string;
  expressionEnabled?: boolean;
}

/* ------------------------------------------------------------------ effects, masks, mattes */

export interface Effect {
  id: ID;
  /** Effect type id from the effect registry, e.g. "blur", "glow", "customShader". */
  type: string;
  name?: string;
  enabled: boolean;
  params: Record<string, AnimProp>;
}

export type MaskMode = 'add' | 'subtract' | 'intersect' | 'none';

export interface Mask {
  id: ID;
  name: string;
  mode: MaskMode;
  inverted: boolean;
  path: AnimProp<PathValue>;
  feather: AnimProp<number>;
  opacity: AnimProp<number>;
}

export type MatteMode = 'alpha' | 'alphaInverted' | 'luma' | 'lumaInverted';

export interface TrackMatte {
  layerId: ID;
  mode: MatteMode;
}

export type BlendMode =
  | 'normal'
  | 'add'
  | 'multiply'
  | 'screen'
  | 'overlay'
  | 'darken'
  | 'lighten'
  | 'color-dodge'
  | 'color-burn'
  | 'hard-light'
  | 'soft-light'
  | 'difference'
  | 'exclusion'
  | 'hue'
  | 'saturation'
  | 'color'
  | 'luminosity'
  | 'subtract'
  | 'divide'
  | 'linear-burn'
  | 'linear-light'
  | 'vivid-light'
  | 'pin-light'
  | 'hard-mix';

/* ------------------------------------------------------------------ 3D scenes */

export type Object3DKind =
  | 'box'
  | 'sphere'
  | 'plane'
  | 'cylinder'
  | 'cone'
  | 'torus'
  | 'torusKnot'
  | 'icosahedron'
  | 'capsule'
  | 'text3d'
  | 'model'
  | 'particles3d'
  | 'group'
  | 'pointLight'
  | 'directionalLight'
  | 'spotLight';

export interface Object3D {
  id: ID;
  name: string;
  kind: Object3DKind;
  visible: boolean;
  parentId?: ID | null;
  props: Record<string, AnimProp>;
}

/* ------------------------------------------------------------------ layers */

export type LayerType =
  | 'shape'
  | 'text'
  | 'solid'
  | 'image'
  | 'video'
  | 'audio'
  | 'null'
  | 'group'
  | 'precomp'
  | 'adjustment'
  | 'shader'
  | 'particles'
  | 'scene3d'
  | 'camera';

export interface ScriptBinding {
  scriptId: ID;
  /** Stable key used to match regenerated layers across script runs. */
  key: string;
  /** Property paths edited visually; preserved when the script re-runs. */
  overrides: string[];
  /** The layer was put into another composition by hand (pre-composed): its script goes on with it there. */
  away?: boolean;
}

export interface Layer {
  id: ID;
  name: string;
  type: LayerType;
  /** Color label shown in the timeline. */
  label?: string;
  visible: boolean;
  solo: boolean;
  locked: boolean;
  shy?: boolean;
  muted?: boolean;
  /** Composition time (s) where the layer starts being visible. */
  inPoint: number;
  /** Composition time (s) where the layer stops being visible (exclusive). */
  outPoint: number;
  /** Composition time corresponding to layer time 0. */
  startTime: number;
  /** Time stretch factor (1 = normal speed, 2 = half speed). */
  stretch: number;
  parentId?: ID | null;
  /** Enclosing group layer (render container + timeline folder). */
  groupId?: ID | null;
  blendMode: BlendMode;
  motionBlur?: boolean;
  /** The layer turns the way it moves; its rotation is added to that. */
  orient?: boolean;
  /** Position separated into positionX/positionY tracks. */
  separatePosition?: boolean;
  transform: Record<string, AnimProp>;
  /** Type-specific content properties (see layer type registry). */
  props: Record<string, AnimProp>;
  effects: Effect[];
  masks: Mask[];
  matte?: TrackMatte | null;
  timeRemap?: (AnimProp<number> & { enabled: boolean }) | null;
  /** Footage / precomp source. */
  source?: { assetId?: ID | null; compositionId?: ID | null } | null;
  /** Objects inside a scene3d layer. */
  objects?: Object3D[];
  /** Present when the layer was generated by a scene script. */
  script?: ScriptBinding | null;
  /** UI state persisted with the project (expanded in the timeline). */
  collapsed?: boolean;
  notes?: string;
}

/* ------------------------------------------------------------------ compositions */

export interface Marker {
  id: ID;
  time: number;
  duration?: number;
  label: string;
  color?: string;
}

export interface MotionBlurSettings {
  enabled: boolean;
  /** Degrees, 180 = classic film shutter. */
  shutterAngle: number;
  shutterPhase: number;
  samples: number;
}

export interface Composition {
  id: ID;
  name: string;
  width: number;
  height: number;
  fps: number;
  /** Seconds. */
  duration: number;
  background: ColorString;
  /** Render with transparent background (background color shown only in the viewer). */
  transparent?: boolean;
  layers: Layer[];
  markers: Marker[];
  workArea: [number, number];
  motionBlur: MotionBlurSettings;
  folder?: ID | null;
  notes?: string;
}

/* ------------------------------------------------------------------ assets */

export type AssetKind = 'image' | 'video' | 'audio' | 'model' | 'font' | 'other';

export interface AssetAIInfo {
  provider: string;
  model: string;
  prompt: string;
  createdAt: string;
  jobId?: string;
}

export interface Asset {
  id: ID;
  name: string;
  kind: AssetKind;
  /**
   * Where the bytes live:
   *  - file:///abs/path   (desktop, referenced in place)
   *  - ./media/clip.mp4    (in saved projects: next to the project file)
   *  - idb://<id>          (web build, stored in IndexedDB)
   *  - data:...            (embedded in the project)
   */
  uri: string;
  mime?: string;
  bytes?: number;
  width?: number;
  height?: number;
  duration?: number;
  fps?: number;
  hasAudio?: boolean;
  /** Videos: the pictures can have transparent parts. */
  transparent?: boolean;
  folder?: ID | null;
  tags?: string[];
  createdAt: string;
  origin?: 'import' | 'ai' | 'generated';
  ai?: AssetAIInfo | null;
  /** Small data-URL preview for the project panel. */
  thumbnail?: string;
  /** For animation that follows the sound; found out when the file is imported. */
  sound?: SoundFacts;
}

/** What can be heard in a file. Read with readSound(). */
export interface SoundFacts {
  /** Beats per minute, 0 without a steady rhythm. */
  tempo: number;
  /** Times of the beats: seconds with spaces between them. */
  beats: string;
  /** Times when something starts to sound. */
  hits: string;
  /** Moments per second whose loudness is known. */
  rate: number;
  /** Base64. For every moment SOUND_VALUES bytes: everything, bass, middle, treble, then the bands. */
  levels: string;
}

/* ------------------------------------------------------------------ scripts */

export type ScriptKind = 'scene' | 'module' | 'macro' | 'plugin';

/** A value that a scene script offers for editing outside the code; see controls(). */
export interface ScriptControl extends Omit<PropertyDescriptor, 'showIf'> {
  /** Set when it was changed; the script gets this instead of the default. */
  value?: PropValue;
}

export interface Script {
  id: ID;
  name: string;
  language: 'javascript' | 'typescript';
  kind: ScriptKind;
  code: string;
  /** Composition a scene script generates layers into. */
  compositionId?: ID | null;
  folder?: ID | null;
  /** Re-run automatically on every edit (live coding). */
  live: boolean;
  createdAt: string;
  modifiedAt: string;
  origin?: 'user' | 'ai' | 'template';
  /** What controls() declared the last time the script ran. */
  controls?: ScriptControl[];
  /**
   * Keys of layers that the script makes but leaves out, because they were taken from it by hand:
   * deleted (null), or detached (the id of the layer that is there instead).
   */
  released?: Record<string, ID | null>;
}

/** A copy of an installed plugin that the project uses, so that it opens everywhere. */
export interface CarriedPlugin {
  name: string;
  version: string;
  language: Script['language'];
  code: string;
}

/* ------------------------------------------------------------------ AI & render settings stored with a project */

export type AITask = 'scene' | 'animation' | 'effect' | 'code' | 'image' | 'video' | 'audio';

export interface AIProjectConfig {
  /** Provider + model per task, e.g. { scene: { provider: 'anthropic', model: '...' } } */
  routing: Partial<Record<AITask, { provider: string; model: string }>>;
  /** Free-form style guide prepended to prompts (brand colors, tone...). */
  styleGuide?: string;
  history: AIHistoryEntry[];
}

export interface AIHistoryEntry {
  id: ID;
  task: AITask;
  provider: string;
  model: string;
  prompt: string;
  createdAt: string;
  status: 'ok' | 'error' | 'cancelled';
  scriptId?: ID;
  assetId?: ID;
  summary?: string;
  /** Generated code, so a result can be reopened after the conversation is gone. */
  code?: string;
}

export type ExportFormat = 'mp4' | 'webm' | 'mov' | 'gif' | 'png-sequence' | 'jpeg-sequence' | 'wav';

export interface RenderSettings {
  format: ExportFormat;
  width: number;
  height: number;
  fps: number;
  /** Comp-time range in seconds. */
  start: number;
  end: number;
  quality: 'draft' | 'standard' | 'high' | 'lossless';
  /** Keep alpha (webm/vp9, mov/prores 4444, png). */
  transparent: boolean;
  includeAudio: boolean;
  motionBlur: boolean;
  /** Video bitrate in bits/second; auto when omitted. */
  bitrate?: number;
  /** Video codec, such as "avc", "vp9" or "prores"; a fitting one when omitted. */
  codec?: string;
  /** Desktop: what writes the file. */
  encoder?: 'webcodecs' | 'ffmpeg';
  jpegQuality?: number;
  gifLoop?: boolean;
}

export interface RenderJobSpec {
  id: ID;
  compositionId: ID;
  name: string;
  settings: RenderSettings;
  /** Output file / folder path (desktop) or file name (web). */
  output: string;
  enabled: boolean;
}

/* ------------------------------------------------------------------ project */

export interface ProjectSettings {
  defaultWidth: number;
  defaultHeight: number;
  defaultFps: number;
  defaultDuration: number;
  /** Minutes between automatic saves; 0 switches them off. */
  autosaveMinutes: number;
}

/** Folder of the Project panel. Compositions, scripts and files name the one they are in. */
export interface Folder {
  id: ID;
  name: string;
  parentId?: ID | null;
}

export const PROJECT_FORMAT = 'nexus-motion';
export const PROJECT_VERSION = 1;

export interface Project {
  format: typeof PROJECT_FORMAT;
  version: number;
  id: ID;
  name: string;
  createdAt: string;
  modifiedAt: string;
  settings: ProjectSettings;
  assets: Asset[];
  compositions: Composition[];
  scripts: Script[];
  folders: Folder[];
  activeCompositionId: ID | null;
  ai: AIProjectConfig;
  renderQueue: RenderJobSpec[];
  /** Installed plugins that the project uses, by id. */
  plugins?: Record<string, CarriedPlugin>;
}

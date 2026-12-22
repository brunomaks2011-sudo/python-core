/**
 * Factories that create fully-populated, valid documents with sensible defaults.
 * Used by the UI (new layer/comp), scripts (scene.create) and the AI layer.
 */
import { cloneValue } from '../animation/interpolate';
import { getEffectDescriptor } from '../registry/effects';
import { getLayerType, TRANSFORM_PROPS } from '../registry/layerTypes';
import { object3DDescriptors, OBJECT3D_LABELS } from '../registry/objects3d';
import { isAnimatableDescriptor, type PropertyDescriptor } from '../registry/descriptors';
import { rectPath } from '../math/path';
import { nowIso, uid } from './ids';
import {
  PROJECT_FORMAT,
  PROJECT_VERSION,
  type AnimProp,
  type Asset,
  type Composition,
  type Effect,
  type Layer,
  type LayerType,
  type Mask,
  type Object3D,
  type Object3DKind,
  type Project,
  type PropValue,
  type RenderSettings,
  type Script,
} from './types';

export const LABEL_COLORS = ['#00E5FF', '#7C4DFF', '#FF4FA3', '#FFB020', '#3DDC97', '#4F8BFF', '#FF6B4A', '#B8C1CC', '#E8E25C', '#2FD3C6'];

export const anim = <T extends PropValue>(value: T): AnimProp<T> => ({ value: cloneValue(value) });

export function propsFromDescriptors(descs: PropertyDescriptor[], overrides: Record<string, PropValue> = {}): Record<string, AnimProp> {
  const out: Record<string, AnimProp> = {};
  for (const d of descs) {
    const v = overrides[d.key] !== undefined ? overrides[d.key] : d.default;
    out[d.key] = anim(v as PropValue);
  }
  return out;
}

export interface CompositionInit {
  name?: string;
  width?: number;
  height?: number;
  fps?: number;
  duration?: number;
  background?: string;
}

export function createComposition(init: CompositionInit = {}): Composition {
  const duration = init.duration ?? 10;
  return {
    id: uid('comp'),
    name: init.name ?? 'Composition',
    width: init.width ?? 1920,
    height: init.height ?? 1080,
    fps: init.fps ?? 30,
    duration,
    background: init.background ?? '#0B0D12',
    transparent: false,
    layers: [],
    markers: [],
    workArea: [0, duration],
    motionBlur: { enabled: true, shutterAngle: 180, shutterPhase: -90, samples: 12 },
    folder: null,
  };
}

/**
 * Transform values of a new layer that depend on the composition. Layers start in its
 * middle. A group also has its anchor there, so its members keep composition coordinates.
 */
export function transformDefaults(type: LayerType, comp: Pick<Composition, 'width' | 'height'>): Record<string, PropValue> {
  const position: PropValue = [comp.width / 2, comp.height / 2];
  return type === 'group' ? { position, anchor: position } : { position };
}

/** Content values of a new layer that depend on the composition: some layers fill it. */
export function propDefaults(type: LayerType, comp: Pick<Composition, 'width' | 'height'>): Record<string, PropValue> {
  return type === 'solid' || type === 'shader' || type === 'scene3d' ? { size: [comp.width, comp.height] } : {};
}

export function createTransform(type: LayerType, comp: Pick<Composition, 'width' | 'height'>, overrides: Record<string, PropValue> = {}): Record<string, AnimProp> {
  const t = propsFromDescriptors(TRANSFORM_PROPS, { ...transformDefaults(type, comp), ...overrides });
  // separated position tracks are only stored when needed
  delete t.positionX;
  delete t.positionY;
  return t;
}

export interface LayerInit {
  name?: string;
  props?: Record<string, PropValue>;
  transform?: Record<string, PropValue>;
  inPoint?: number;
  outPoint?: number;
  startTime?: number;
  source?: Layer['source'];
  label?: string;
}

const LAYER_NAMES: Partial<Record<LayerType, string>> = {
  shape: 'Shape', text: 'Text', solid: 'Solid', image: 'Image', video: 'Video', audio: 'Audio', null: 'Null', group: 'Group',
  precomp: 'Precomp', adjustment: 'Adjustment', shader: 'Shader', particles: 'Particles', scene3d: '3D Scene', camera: 'Camera',
};

export function createLayer(type: LayerType, comp: Pick<Composition, 'width' | 'height' | 'duration' | 'layers'>, init: LayerInit = {}): Layer {
  const desc = getLayerType(type);
  const props = desc ? propsFromDescriptors(desc.props, { ...propDefaults(type, comp), ...(init.props ?? {}) }) : {};
  // keep unknown (dynamic) props that callers pass explicitly, e.g. shader uniforms
  for (const [k, v] of Object.entries(init.props ?? {})) if (!props[k]) props[k] = anim(v);
  const layer: Layer = {
    id: uid('ly'),
    name: init.name ?? LAYER_NAMES[type] ?? 'Layer',
    type,
    label: init.label ?? LABEL_COLORS[(comp.layers?.length ?? 0) % LABEL_COLORS.length],
    visible: true,
    solo: false,
    locked: false,
    inPoint: init.inPoint ?? 0,
    outPoint: init.outPoint ?? comp.duration,
    startTime: init.startTime ?? 0,
    stretch: 1,
    parentId: null,
    groupId: null,
    blendMode: 'normal',
    motionBlur: false,
    transform: createTransform(type, comp, init.transform),
    props,
    effects: [],
    masks: [],
    matte: null,
    timeRemap: null,
    source: init.source ?? null,
    script: null,
  };
  if (type === 'scene3d') layer.objects = [];
  if (type === 'camera') {
    layer.label = '#B8C1CC';
  }
  return layer;
}

export function createEffect(type: string, params: Record<string, PropValue> = {}, name?: string): Effect {
  const d = getEffectDescriptor(type);
  const base = d ? propsFromDescriptors(d.params, params) : {};
  for (const [k, v] of Object.entries(params)) if (!base[k]) base[k] = anim(v);
  if (d?.dynamicParams) {
    const eff: Effect = { id: '', type, enabled: true, params: base };
    for (const p of d.dynamicParams(eff)) if (!base[p.key]) base[p.key] = anim(params[p.key] ?? p.default);
  }
  return { id: uid('fx'), type, name: name ?? d?.name ?? type, enabled: true, params: base };
}

export function createMask(init: Partial<Pick<Mask, 'name' | 'mode' | 'inverted'>> & { path?: Mask['path']['value']; feather?: number } = {}): Mask {
  return {
    id: uid('mask'),
    name: init.name ?? 'Mask',
    mode: init.mode ?? 'add',
    inverted: init.inverted ?? false,
    path: anim(init.path ?? rectPath(400, 300)),
    feather: anim(init.feather ?? 0),
    opacity: anim(1),
  };
}

export function createObject3D(kind: Object3DKind, props: Record<string, PropValue> = {}, name?: string): Object3D {
  return {
    id: uid('obj'),
    name: name ?? OBJECT3D_LABELS[kind] ?? kind,
    kind,
    visible: true,
    parentId: null,
    assetId: null,
    props: propsFromDescriptors(object3DDescriptors(kind), props),
  };
}

export function defaultRenderSettings(comp: Composition): RenderSettings {
  return {
    format: 'mp4',
    width: comp.width,
    height: comp.height,
    fps: comp.fps,
    start: comp.workArea[0],
    end: comp.workArea[1],
    quality: 'high',
    transparent: false,
    includeAudio: true,
    motionBlur: comp.motionBlur.enabled,
    jpegQuality: 0.92,
    gifLoop: true,
  };
}

export function createScript(init: Partial<Script> & { code: string }): Script {
  const now = nowIso();
  return {
    id: uid('scr'),
    name: init.name ?? 'Script',
    language: init.language ?? 'javascript',
    kind: init.kind ?? 'scene',
    code: init.code,
    compositionId: init.compositionId ?? null,
    live: init.live ?? true,
    createdAt: now,
    modifiedAt: now,
    origin: init.origin ?? 'user',
  };
}

export function createAsset(init: Partial<Asset> & Pick<Asset, 'name' | 'kind' | 'uri'>): Asset {
  return { id: uid('asset'), createdAt: nowIso(), origin: 'import', folder: null, tags: [], ...init };
}

export const DEFAULT_SCENE_SCRIPT = `// Scene script: runs in a sandbox and generates layers for this composition.
// Edit and watch the viewer update live. Ctrl+Enter re-runs. See Help ▸ Scripting API.

scene.background("#0B0D12");

const title = scene.create("text", {
  name: "Title",
  text: "NEXUS MOTION",
  x: 960, y: 540,
  fontSize: 120,
  fill: "#FFFFFF",
});
title.effect("glow", { color: "#00E5FF", outerStrength: 2 });

animate(title, { from: { opacity: 0, scale: 0.8, y: 600 }, opacity: 1, scale: 1, y: 540, duration: 1.2, easing: "easeOutBack" });

for (let i = 0; i < 12; i++) {
  const dot = scene.create("circle", {
    name: "Dot " + (i + 1),
    x: 960 + Math.cos(i / 12 * Math.PI * 2) * 360,
    y: 540 + Math.sin(i / 12 * Math.PI * 2) * 360,
    radius: 14,
    color: i % 2 ? "#7C4DFF" : "#00E5FF",
  });
  animate(dot, { from: { scale: 0 }, scale: 1, duration: 0.6, delay: 0.4 + i * 0.06, easing: "spring" });
  dot.expression("rotation", "time * 90");
}
`;

export function createProject(init: { name?: string; width?: number; height?: number; fps?: number; duration?: number; withExample?: boolean } = {}): Project {
  const comp = createComposition({ name: 'Main', width: init.width, height: init.height, fps: init.fps, duration: init.duration });
  const now = nowIso();
  const project: Project = {
    format: PROJECT_FORMAT,
    version: PROJECT_VERSION,
    id: uid('prj'),
    name: init.name ?? 'Untitled Project',
    createdAt: now,
    modifiedAt: now,
    settings: { defaultWidth: comp.width, defaultHeight: comp.height, defaultFps: comp.fps, defaultDuration: comp.duration, autosaveMinutes: 2 },
    assets: [],
    compositions: [comp],
    scripts: [],
    folders: [],
    activeCompositionId: comp.id,
    ai: { routing: {}, history: [] },
    renderQueue: [],
    plugins: {},
  };
  return project;
}

/** Default values for a property path on a layer (used by "reset"). */
export function descriptorDefault(d: PropertyDescriptor): PropValue {
  return cloneValue(d.default);
}

export { isAnimatableDescriptor };

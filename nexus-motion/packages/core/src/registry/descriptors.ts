/**
 * Descriptor-level registries. Descriptors describe *what* a layer type, effect or
 * 3D object exposes (properties, defaults, ranges, UI grouping). Implementations
 * (PixiJS filters, Three.js meshes) live in @nexus/engine and are registered
 * separately, so plugins can contribute both halves through the same SDK.
 */
import type { AssetKind, Effect, Layer, PropValue, ValueType } from '../model/types';

/** Something of the project that a property can show: a file, or a composition. */
export type SourceKind = AssetKind | 'composition';

export interface PropertyDescriptor {
  key: string;
  label: string;
  type: ValueType;
  default: PropValue;
  /** Hard limits: values beyond them count as the limit, wherever they come from (see withinLimits). */
  min?: number;
  max?: number;
  step?: number;
  /** Slider range hint when there is no hard limit. */
  softMin?: number;
  softMax?: number;
  unit?: string;
  /** Show value * 100 with a % sign (opacity, scale...). */
  display?: 'percent';
  options?: Array<{ value: string; label: string }>;
  /** Can have keyframes and an expression. By default everything can except code, files and fonts. */
  animatable?: boolean;
  group?: string;
  hidden?: boolean;
  /** Visible only when the predicate over current static values returns true. */
  showIf?: (values: Record<string, PropValue>) => boolean;
  description?: string;
  /** What can be chosen for an "asset" property. */
  assetKinds?: SourceKind[];
  /** Font property that needs outline files (3D text). */
  outlineFont?: boolean;
  multiline?: boolean;
  /** Not baked into GPU programs each frame; changing it rebuilds the effect (e.g. glow distance). */
  structural?: boolean;
}

export function isAnimatableDescriptor(d: PropertyDescriptor): boolean {
  if (d.animatable !== undefined) return d.animatable;
  return !['code', 'asset', 'font', 'layer'].includes(d.type);
}

/**
 * As far as a number can go without limits of its own. What is seen no longer changes beyond
 * that, but a line of a billion pixels would use up the memory of the computer.
 */
const FARTHEST = 1e9;
const FARTHEST_PIXEL = 1e6;

/**
 * A number, point or direction as its property allows it. Scripts, expressions and easings
 * that overshoot are free to calculate what they like; this is where it ends.
 */
export function withinLimits(v: PropValue, d: PropertyDescriptor): PropValue {
  const numeric = d.type === 'number' || d.type === 'angle' || d.type === 'percent';
  if (!numeric && d.type !== 'vec2' && d.type !== 'vec3') return v;
  const far = d.unit === 'px' || !numeric ? FARTHEST_PIXEL : FARTHEST;
  const min = d.min ?? -far;
  const max = d.max ?? far;
  if (numeric) return typeof v === 'number' && v >= min && v <= max ? v : limit(v, min, max, d.default as number);
  const list = Array.isArray(v) ? (v as number[]) : [];
  const count = d.type === 'vec2' ? 2 : 3;
  let ok = list.length >= count;
  for (let i = 0; ok && i < list.length; i++) ok = list[i] >= min && list[i] <= max;
  return ok ? v : (Array.from({ length: count }, (_, i) => limit(list[i], min, max, (d.default as number[])[i])) as PropValue);
}

const limit = (v: unknown, min: number, max: number, fallback: number): number => (typeof v === 'number' && !Number.isNaN(v) ? Math.min(max, Math.max(min, v)) : fallback);

export interface LayerTypeDescriptor {
  type: Layer['type'];
  label: string;
  /** lucide icon name used by the UI */
  icon: string;
  /** Label of new layers in the timeline. */
  color: string;
  description: string;
  /** Has visual output in the composition. */
  visual: boolean;
  /** Supports effects / masks. */
  effects: boolean;
  masks: boolean;
  props: PropertyDescriptor[];
  /** Extra props computed from current layer state (e.g. shader uniforms). */
  dynamicProps?: (layer: Layer) => PropertyDescriptor[];
}

export interface EffectDescriptor {
  type: string;
  name: string;
  category: string;
  description?: string;
  params: PropertyDescriptor[];
  dynamicParams?: (effect: Effect) => PropertyDescriptor[];
  /** Search keywords for the effects browser and the AI. */
  keywords?: string[];
  /** Id of the plugin that adds it. */
  plugin?: string;
}

/**
 * Something scene.create() can make from code: a plugin's generator. It builds ordinary
 * layers from its parameters and puts them into a group.
 */
export interface GeneratorDescriptor {
  /** "<plugin id>/<name>" */
  type: string;
  name: string;
  description?: string;
  plugin: string;
  params: PropertyDescriptor[];
}

export class Registry<T extends { [k: string]: unknown }> {
  private items = new Map<string, T>();
  private listeners = new Set<() => void>();
  constructor(private readonly keyOf: (item: T) => string) {}
  register(item: T): () => void {
    const key = this.keyOf(item);
    this.items.set(key, item);
    this.emit();
    return () => {
      // something newer may have taken its place
      if (this.items.get(key) !== item) return;
      this.items.delete(key);
      this.emit();
    };
  }
  get(key: string): T | undefined {
    return this.items.get(key);
  }
  has(key: string): boolean {
    return this.items.has(key);
  }
  all(): T[] {
    return [...this.items.values()];
  }
  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private emit() {
    for (const l of this.listeners) l();
  }
}

export const layerTypeRegistry = new Registry<LayerTypeDescriptor & { [k: string]: unknown }>((d) => d.type);
export const effectRegistry = new Registry<EffectDescriptor & { [k: string]: unknown }>((d) => d.type);
export const generatorRegistry = new Registry<GeneratorDescriptor & { [k: string]: unknown }>((d) => d.type);

/** Helpers to declare descriptors tersely. */
export const P = {
  num: (key: string, label: string, def: number, extra: Partial<PropertyDescriptor> = {}): PropertyDescriptor => ({ key, label, type: 'number', default: def, ...extra }),
  angle: (key: string, label: string, def: number, extra: Partial<PropertyDescriptor> = {}): PropertyDescriptor => ({ key, label, type: 'angle', default: def, unit: '°', step: 1, ...extra }),
  pct: (key: string, label: string, def: number, extra: Partial<PropertyDescriptor> = {}): PropertyDescriptor => ({ key, label, type: 'number', default: def, display: 'percent', min: 0, max: 1, step: 0.01, ...extra }),
  vec2: (key: string, label: string, def: [number, number], extra: Partial<PropertyDescriptor> = {}): PropertyDescriptor => ({ key, label, type: 'vec2', default: def, ...extra }),
  vec3: (key: string, label: string, def: [number, number, number], extra: Partial<PropertyDescriptor> = {}): PropertyDescriptor => ({ key, label, type: 'vec3', default: def, ...extra }),
  color: (key: string, label: string, def: string, extra: Partial<PropertyDescriptor> = {}): PropertyDescriptor => ({ key, label, type: 'color', default: def, ...extra }),
  bool: (key: string, label: string, def: boolean, extra: Partial<PropertyDescriptor> = {}): PropertyDescriptor => ({ key, label, type: 'boolean', default: def, ...extra }),
  str: (key: string, label: string, def: string, extra: Partial<PropertyDescriptor> = {}): PropertyDescriptor => ({ key, label, type: 'string', default: def, ...extra }),
  text: (key: string, label: string, def: string, extra: Partial<PropertyDescriptor> = {}): PropertyDescriptor => ({ key, label, type: 'text', default: def, multiline: true, ...extra }),
  enum: (key: string, label: string, def: string, options: Array<string | [string, string]>, extra: Partial<PropertyDescriptor> = {}): PropertyDescriptor => ({
    key,
    label,
    type: 'enum',
    default: def,
    options: options.map((o) => (Array.isArray(o) ? { value: o[0], label: o[1] } : { value: o, label: o.charAt(0).toUpperCase() + o.slice(1) })),
    ...extra,
  }),
  asset: (key: string, label: string, kinds: SourceKind[], extra: Partial<PropertyDescriptor> = {}): PropertyDescriptor => ({ key, label, type: 'asset', default: '', assetKinds: kinds, ...extra }),
  code: (key: string, label: string, def: string, extra: Partial<PropertyDescriptor> = {}): PropertyDescriptor => ({ key, label, type: 'code', default: def, animatable: false, ...extra }),
};

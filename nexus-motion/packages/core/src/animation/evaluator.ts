/**
 * CompositionEvaluator — evaluates every animatable value of a composition at a
 * given composition time: layer timing, time remapping, keyframes, expression
 * results (supplied by the sandboxed expression engine), transforms with
 * parenting, groups and the 2.5D camera.
 *
 * It is DOM-free and cheap to construct; the renderer builds one per frame.
 */
import * as M from '../math/matrix';
import type { Mat2D } from '../math/matrix';
import type { Vec2 } from '../math/vec';
import { degToRad } from '../math/vec';
import { evaluateProp, hasExpression, isAnimated, keyframeTimes } from './keyframes';
import { measuredHeading, pathHeading } from './motion';
import { getPropDescriptor, getPropType, findLayer } from '../model/query';
import { withinLimits, type PropertyDescriptor } from '../registry/descriptors';
import { layerPropDescriptors, TRANSFORM_PROPS } from '../registry/layerTypes';
import { effectParamDescriptors } from '../registry/effects';
import { object3DDescriptors } from '../registry/objects3d';
import type { AnimProp, Composition, Effect, Layer, Mask, Object3D, PathValue, Project, PropValue, ValueType } from '../model/types';

/**
 * Supplies expression results (baked by the expression worker). Return undefined when
 * unavailable. `aside`: asked in passing, for another time than the one that is shown.
 */
export type ExpressionResolver = (compId: string, layerId: string, path: string, compTime: number, aside?: boolean) => PropValue | undefined;

export interface EvaluatedTransform {
  anchor: Vec2;
  position: Vec2;
  scale: Vec2;
  rotation: number;
  /** Direction in which the layer moves, in degrees, when it turns that way. It comes on top of the rotation. */
  heading: number;
  opacity: number;
  skew: number;
  skewAxis: number;
  depth: number;
}

export interface EvaluatedEffect {
  id: string;
  type: string;
  enabled: boolean;
  params: Readonly<Record<string, PropValue>>;
}

export interface EvaluatedMask {
  id: string;
  mode: Mask['mode'];
  inverted: boolean;
  path: PathValue;
  feather: number;
  opacity: number;
}

export interface EvaluatedObject3D {
  id: string;
  kind: Object3D['kind'];
  name: string;
  visible: boolean;
  parentId: string | null;
  assetId: string | null;
  props: Readonly<Record<string, PropValue>>;
}

export interface CameraState {
  layerId: string;
  /** View center in comp space. */
  position: Vec2;
  zoom: number;
  rotation: number;
  perspective: number;
}

export interface EvaluatorOptions {
  expressions?: ExpressionResolver;
  /** Keeps what does not move from frame to frame. Only for projects that are never changed in place. */
  still?: StillValues;
}

/** Properties, divided into those that have the same value at every time, and the others. */
interface Division {
  still: Record<string, PropValue>;
  moving: { key: string; prop: AnimProp; descriptor?: PropertyDescriptor }[];
}

/** The division of the properties of each layer, effect and object. */
export type StillValues = WeakMap<Record<string, AnimProp>, Division>;

function divide(props: Record<string, AnimProp>, descriptors: PropertyDescriptor[]): Division {
  const table = byKey(descriptors);
  const division: Division = { still: {}, moving: [] };
  for (const [key, prop] of Object.entries(props)) {
    const descriptor = table.get(key);
    if (isAnimated(prop) || hasExpression(prop)) division.moving.push({ key, prop, descriptor });
    else division.still[key] = descriptor ? withinLimits(prop.value, descriptor) : prop.value;
  }
  Object.freeze(division.still);
  return division;
}

const tables = new WeakMap<PropertyDescriptor[], Map<string, PropertyDescriptor>>();

function byKey(descriptors: PropertyDescriptor[]): Map<string, PropertyDescriptor> {
  let table = tables.get(descriptors);
  if (!table) tables.set(descriptors, (table = new Map(descriptors.map((d) => [d.key, d]))));
  return table;
}

/** Matrix from a layer's own space to that of its parent. */
export function transformMatrix(tr: Pick<EvaluatedTransform, 'position' | 'rotation' | 'skew' | 'skewAxis' | 'scale' | 'anchor'> & { heading?: number }): Mat2D {
  let m = M.translate(tr.position[0], tr.position[1]);
  const turn = tr.rotation + (tr.heading ?? 0);
  if (turn) m = M.multiply(m, M.rotation(degToRad(turn)));
  if (tr.skew) {
    const axis = degToRad(tr.skewAxis);
    m = M.multiply(m, M.rotation(axis));
    m = M.multiply(m, M.shearX(degToRad(-tr.skew)));
    m = M.multiply(m, M.rotation(-axis));
  }
  m = M.multiply(m, M.scaling(tr.scale[0], tr.scale[1]));
  if (tr.anchor[0] || tr.anchor[1]) m = M.multiply(m, M.translate(-tr.anchor[0], -tr.anchor[1]));
  return m;
}

export class CompositionEvaluator {
  private worldCache = new Map<string, Mat2D>();
  private depthCache = new Map<string, number>();
  private cameraCache = new Map<number, CameraState | null>();
  private layerById: Map<string, Layer>;

  constructor(
    public readonly project: Project | null,
    public readonly comp: Composition,
    private readonly options: EvaluatorOptions = {},
  ) {
    this.layerById = new Map(comp.layers.map((l) => [l.id, l]));
  }

  layer(id: string | null | undefined): Layer | undefined {
    return id ? this.layerById.get(id) : undefined;
  }

  /* ---------------------------------------------------------------- timing */

  /** Layer-local time (keyframe time base). */
  localTime(layer: Layer, compTime: number): number {
    return (compTime - layer.startTime) / (layer.stretch || 1);
  }

  /** Source/content time after time remapping (video frame, precomp time, particle age...). */
  sourceTime(layer: Layer, compTime: number): number {
    const lt = this.localTime(layer, compTime);
    if (layer.timeRemap?.enabled) return Number(this.evalAnim(layer, 'timeRemap', layer.timeRemap, compTime, 'number'));
    return lt;
  }

  isActive(layer: Layer, compTime: number): boolean {
    return compTime >= layer.inPoint && compTime < layer.outPoint;
  }

  /* ---------------------------------------------------------------- values */

  private evalAnim(layer: Layer, path: string, prop: AnimProp, compTime: number, type: ValueType): PropValue {
    if (this.options.expressions && hasExpression(prop)) {
      const v = this.options.expressions(this.comp.id, layer.id, path, compTime);
      if (v !== undefined) return v;
    }
    return evaluateProp(prop, this.localTime(layer, compTime), type);
  }

  /** All values of a layer, an effect or a 3D object, within their limits. The same object as before when nothing moves. */
  private evalAll(layer: Layer, prefix: string, props: Record<string, AnimProp>, descriptors: PropertyDescriptor[], compTime: number, unused?: string[]): Readonly<Record<string, PropValue>> {
    let division = this.options.still?.get(props);
    if (!division) this.options.still?.set(props, (division = divide(props, descriptors)));
    const { still, moving } = (division ??= divide(props, descriptors));
    if (!moving.length) return still;
    const out = { ...still };
    for (const { key, prop, descriptor: d } of moving) {
      if (unused?.includes(key)) continue;
      const v = this.evalAnim(layer, `${prefix}.${key}`, prop, compTime, d?.type ?? 'number');
      out[key] = d ? withinLimits(v, d) : v;
    }
    return out;
  }

  /** Evaluate any property path of a layer. */
  value(layer: Layer, path: string, compTime: number, fallback?: PropValue): PropValue {
    const prop = getPropFast(layer, path);
    if (!prop) return fallback ?? 0;
    const d = getPropDescriptor(layer, path);
    const v = this.evalAnim(layer, path, prop, compTime, d?.type ?? getPropType(layer, path));
    return d ? withinLimits(v, d) : v;
  }

  transform(layer: Layer, compTime: number): EvaluatedTransform {
    const separate = layer.separatePosition && !!layer.transform.positionX && !!layer.transform.positionY;
    const t = this.evalAll(layer, 'transform', layer.transform, TRANSFORM_PROPS, compTime, separate ? ['position'] : ['positionX', 'positionY']);
    const num = (k: string, d: number) => (t[k] ?? d) as number;
    const vec = (k: string, d: Vec2) => (t[k] ?? d) as Vec2;
    let position: Vec2;
    if (separate) position = [num('positionX', 0), num('positionY', 0)];
    else position = vec('position', [this.comp.width / 2, this.comp.height / 2]);
    return {
      anchor: vec('anchor', [0, 0]),
      position,
      scale: vec('scale', [1, 1]),
      rotation: num('rotation', 0),
      heading: layer.orient ? this.heading(layer, compTime) : 0,
      opacity: num('opacity', 1),
      skew: num('skew', 0),
      skewAxis: num('skewAxis', 0),
      depth: num('depth', 0),
    };
  }

  /** The direction in which a layer moves, in the space of its parent. */
  private heading(layer: Layer, compTime: number): number {
    const { position, positionX, positionY } = layer.transform;
    const { expressions } = this.options;
    const separate = layer.separatePosition && positionX && positionY;
    const props = separate ? [positionX, positionY] : [position];
    if (!expressions || !props.some(hasExpression)) {
      const time = this.localTime(layer, compTime);
      if (!separate) return pathHeading(position?.keyframes ?? [], time) ?? 0;
      if (!props.some(isAnimated)) return 0;
      const place = (t: number): Vec2 => [evaluateProp(positionX, t, 'number') as number, evaluateProp(positionY, t, 'number') as number];
      const times = props.flatMap(keyframeTimes).sort((a, b) => a - b);
      return measuredHeading(place, time, 1 / 240, times) ?? 0;
    }
    const value = (path: string, prop: AnimProp, t: number) =>
      (hasExpression(prop) ? expressions(this.comp.id, layer.id, path, t, true) : undefined) ?? evaluateProp(prop, this.localTime(layer, t), separate ? 'number' : 'vec2');
    const place = (t: number): Vec2 =>
      separate ? [Number(value('transform.positionX', positionX, t)), Number(value('transform.positionY', positionY, t))] : (value('transform.position', position, t) as Vec2);
    // whole frames, because those are evaluated anyway; and when it rests, a look around in steps of a quarter of a second
    const times: number[] = [];
    for (let t = Math.max(Math.ceil(layer.inPoint * 4), Math.ceil(compTime * 4) - 80) / 4; t <= Math.min(layer.outPoint, compTime + 20); t += 0.25) times.push(t);
    return measuredHeading(place, compTime, 1 / (this.comp.fps || 30), times) ?? 0;
  }

  /** Content props evaluated (keyed by descriptor key). */
  props(layer: Layer, compTime: number): Readonly<Record<string, PropValue>> {
    return this.evalAll(layer, 'props', layer.props, layerPropDescriptors(layer), compTime);
  }

  effects(layer: Layer, compTime: number): EvaluatedEffect[] {
    return layer.effects.map((e: Effect) => ({ id: e.id, type: e.type, enabled: e.enabled, params: this.evalAll(layer, `effects.${e.id}`, e.params, effectParamDescriptors(e), compTime) }));
  }

  masks(layer: Layer, compTime: number): EvaluatedMask[] {
    return layer.masks.map((m) => ({
      id: m.id,
      mode: m.mode,
      inverted: m.inverted,
      path: this.evalAnim(layer, `masks.${m.id}.path`, m.path, compTime, 'path') as PathValue,
      feather: this.value(layer, `masks.${m.id}.feather`, compTime) as number,
      opacity: this.value(layer, `masks.${m.id}.opacity`, compTime) as number,
    }));
  }

  objects(layer: Layer, compTime: number): EvaluatedObject3D[] {
    return (layer.objects ?? []).map((o) => ({
      id: o.id,
      kind: o.kind,
      name: o.name,
      visible: o.visible,
      parentId: o.parentId ?? null,
      assetId: o.assetId ?? null,
      props: this.evalAll(layer, `objects.${o.id}`, o.props, object3DDescriptors(o.kind), compTime),
    }));
  }

  /* ---------------------------------------------------------------- matrices */

  localMatrix(layer: Layer, compTime: number, tr = this.transform(layer, compTime)): Mat2D {
    return transformMatrix(tr);
  }

  /** The layer a layer is transformed relative to: explicit parent, else its group. */
  transformParent(layer: Layer): Layer | undefined {
    if (layer.parentId) {
      const p = this.layer(layer.parentId);
      if (p) return p;
    }
    if (layer.groupId) return this.layer(layer.groupId);
    return undefined;
  }

  /** Composition-space matrix of a layer including parents and groups (without camera). */
  worldMatrix(layer: Layer, compTime: number, guard: Set<string> = new Set(), tr?: EvaluatedTransform): Mat2D {
    const key = `${layer.id}@${compTime}`;
    const hit = this.worldCache.get(key);
    if (hit) return hit;
    const local = this.localMatrix(layer, compTime, tr);
    let world = local;
    const parent = this.transformParent(layer);
    if (parent && !guard.has(parent.id)) {
      guard.add(layer.id);
      world = M.multiply(this.worldMatrix(parent, compTime, guard), local);
    }
    // whoever asks for very many moments does not ask for them again
    if (this.worldCache.size > 20_000) this.worldCache.clear();
    this.worldCache.set(key, world);
    return world;
  }

  /** Accumulated 2.5D depth along the parent chain. */
  worldDepth(layer: Layer, compTime: number, guard: Set<string> = new Set()): number {
    const key = `${layer.id}@${compTime}`;
    const hit = this.depthCache.get(key);
    if (hit !== undefined) return hit;
    let d = layer.transform.depth ? Number(this.evalAnim(layer, 'transform.depth', layer.transform.depth, compTime, 'number')) : 0;
    const parent = this.transformParent(layer);
    if (parent && !guard.has(parent.id)) {
      guard.add(layer.id);
      d += this.worldDepth(parent, compTime, guard);
    }
    this.depthCache.set(key, d);
    return d;
  }

  /** Topmost active camera layer at this time. */
  camera(compTime: number): CameraState | null {
    if (this.cameraCache.has(compTime)) return this.cameraCache.get(compTime)!;
    let state: CameraState | null = null;
    for (const l of this.comp.layers) {
      if (l.type !== 'camera' || !l.visible || !this.isActive(l, compTime)) continue;
      const w = this.worldMatrix(l, compTime);
      const p = this.props(l, compTime);
      const dec = M.decompose(w);
      state = {
        layerId: l.id,
        position: [w.tx, w.ty],
        zoom: Number(p.zoom ?? 1),
        rotation: (dec.rotation * 180) / Math.PI,
        perspective: Number(p.perspective ?? 0),
      };
      break;
    }
    this.cameraCache.set(compTime, state);
    return state;
  }

  /**
   * Camera view matrix for a given depth. Returns null when the depth is behind the camera.
   */
  viewMatrix(compTime: number, depth: number): Mat2D | null {
    const cam = this.camera(compTime);
    if (!cam) return null;
    let f = 1;
    if (cam.perspective > 0) {
      const denom = cam.perspective + depth;
      if (denom <= 1e-3) return M.scaling(0, 0);
      f = cam.perspective / denom;
    }
    let m = M.translate(this.comp.width / 2, this.comp.height / 2);
    m = M.multiply(m, M.rotation(degToRad(-cam.rotation)));
    m = M.multiply(m, M.scaling(cam.zoom * f, cam.zoom * f));
    m = M.multiply(m, M.translate(-cam.position[0], -cam.position[1]));
    return m;
  }

  /** Final composition-space matrix used for rendering (world + camera when applicable). `tr`: the transform, if it is known. */
  renderMatrix(layer: Layer, compTime: number, tr?: EvaluatedTransform): Mat2D {
    return this.seen(layer, compTime, this.worldMatrix(layer, compTime, undefined, tr));
  }

  /** The same for the space in which the position of a layer is given: that of its parent or group. */
  parentMatrix(layer: Layer, compTime: number): Mat2D {
    const parent = this.transformParent(layer);
    return this.seen(layer, compTime, parent ? this.worldMatrix(parent, compTime) : M.identity());
  }

  private seen(layer: Layer, compTime: number, world: Mat2D): Mat2D {
    if (layer.type === 'adjustment' || layer.type === 'camera') return world;
    const view = this.viewMatrix(compTime, this.worldDepth(layer, compTime));
    return view ? M.multiply(view, world) : world;
  }

  /** Layers that should render: visible, in range, solo-aware, not a matte source, enclosing groups rendered. */
  renderableLayers(compTime: number, matteSources: Set<string>): Layer[] {
    const anySolo = this.comp.layers.some((l) => l.solo);
    const ok = new Map<string, boolean>();
    const check = (l: Layer, guard: Set<string>): boolean => {
      const cached = ok.get(l.id);
      if (cached !== undefined) return cached;
      let r = !matteSources.has(l.id) && l.visible && this.isActive(l, compTime);
      if (r && anySolo && !l.solo && l.type !== 'adjustment' && l.type !== 'group' && l.type !== 'camera') {
        // members of a soloed group stay visible
        let g = l.groupId ? this.layer(l.groupId) : undefined;
        let soloed = false;
        const seen = new Set<string>();
        while (g && !seen.has(g.id)) {
          if (g.solo) soloed = true;
          seen.add(g.id);
          g = g.groupId ? this.layer(g.groupId) : undefined;
        }
        r = soloed;
      }
      if (r && l.groupId && !guard.has(l.groupId)) {
        const g = this.layer(l.groupId);
        guard.add(l.id);
        r = !!g && g.type === 'group' && check(g, guard);
      }
      ok.set(l.id, r);
      return r;
    };
    return this.comp.layers.filter((l) => check(l, new Set()));
  }
}

/* small fast-path property lookup (avoid parsing paths in hot loops) */
function getPropFast(layer: Layer, path: string): AnimProp | undefined {
  const dot = path.indexOf('.');
  if (dot < 0) return path === 'timeRemap' ? layer.timeRemap ?? undefined : undefined;
  const head = path.slice(0, dot);
  const rest = path.slice(dot + 1);
  if (head === 'transform') return layer.transform[rest];
  if (head === 'props') return layer.props[rest];
  const dot2 = rest.indexOf('.');
  if (dot2 < 0) return undefined;
  const owner = rest.slice(0, dot2);
  const key = rest.slice(dot2 + 1);
  if (head === 'effects') return layer.effects.find((e) => e.id === owner)?.params[key];
  if (head === 'masks') {
    const m = layer.masks.find((x) => x.id === owner);
    return m ? (m as unknown as Record<string, AnimProp>)[key] : undefined;
  }
  if (head === 'objects') return layer.objects?.find((o) => o.id === owner)?.props[key];
  return undefined;
}

export { getPropFast };

/** Convenience: evaluate a single property of a layer in a composition at comp time. */
export function evaluateLayerValue(comp: Composition, layerId: string, path: string, compTime: number): PropValue | undefined {
  const layer = findLayer(comp, layerId);
  if (!layer) return undefined;
  const ev = new CompositionEvaluator(null, comp);
  const d = getPropDescriptor(layer, path);
  return ev.value(layer, path, compTime, d?.default);
}

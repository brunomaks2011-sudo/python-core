/**
 * Builds the Pixi display tree of one composition at a given time.
 *
 * Per layer the tree is:  root (track matte) → outer (transform, StackFilter: effects,
 * opacity, blend) → masked (layer masks) → content view. Group members live inside their
 * group's content; adjustment layers wrap everything below them at their level.
 * Nodes persist between frames and are updated in place.
 */
import { Container, Filter, Graphics, Matrix, Rectangle, Sprite, type Renderer, type RenderTexture, type WebGLRenderer } from 'pixi.js';
import {
  CompositionEvaluator, findComposition, Mat, matteSourceIds, parseColor,
  type Composition, type ExpressionResolver, type Layer, type LayerType, type Mat2D, type Project, type Vec2,
} from '@nexus/core';
import type { EffectFrame, EffectImpl, EffectInstance } from '../effects/builtin';
import { SHADERS } from '../effects/shaders';
import { ShaderFilter } from '../gl/filters';
import { affordable, MAX_WHOLE, targetOfSize } from '../gl/target';
import { EmptyContent, GroupContent, ImageContent, SolidContent } from '../layers/basic';
import { ParticlesContent, PrecompContent, ShaderContent } from '../layers/generated';
import { Pictures, type NestedComp, type NestedCompFactory } from '../layers/pictures';
import { ShapeContent } from '../layers/shape';
import { TextContent } from '../layers/text';
import type { ContentFrame, EngineServices, LayerContent, Rect } from '../layers/types';
import { VideoContent } from '../layers/video';
import { Scene3DContent } from '../three/Scene3DContent';
import type { SceneTools } from '../three/SceneView';
import { MaskRaster } from './MaskRaster';
import { StackFilter } from './StackFilter';

export interface CompFrame {
  project: Project;
  time: number;
  /** Time of the composition that this one is nested in, at the very top. */
  rootTime?: number;
  viewScale: number;
  playing: boolean;
  motionBlur: boolean;
  transparent: boolean;
  expressions?: ExpressionResolver;
}

interface Ctx extends CompFrame {
  comp: Composition;
  ev: CompositionEvaluator;
  within: readonly string[];
}

const toPixi = (m: Mat2D) => new Matrix(m.a, m.b, m.c, m.d, m.tx, m.ty);
const NO_VISUAL = new Set<LayerType>(['null', 'audio', 'camera']);

export interface LayerGeometry {
  /** Composition-space corners of the content bounds (TL, TR, BR, BL). */
  quad: [Vec2, Vec2, Vec2, Vec2];
  /** Composition-space anchor point. */
  anchor: Vec2;
  matrix: Mat2D;
  bounds: Rect;
}

class LayerNode {
  readonly root = new Container();
  readonly outer = new Container();
  readonly masked = new Container();
  readonly content: LayerContent;
  private stack: StackFilter | null = null;
  private effects = new Map<string, { impl: EffectImpl; key: string; inst: EffectInstance }>();
  /** Maps of the effects. */
  private readonly pictures: Pictures;
  private maskRaster: MaskRaster | null = null;
  private matteRT: RenderTexture | null = null;
  private matteSprite: Sprite | null = null;
  private matteWrap = new Container();
  private matteFilterWrap = new Container();
  private matteFilter: ShaderFilter | null = null;
  private mbRT: RenderTexture | null = null;
  private mbGroup = new Container();
  private mbSprites: Sprite[] = [];
  private mbOn = false;
  /** Content that is not drawn while it cannot be seen: whether it is asleep now. */
  private asleep = true;
  geometry: LayerGeometry | null = null;
  /** Adjustment layers: wrapper around the layers below. */
  readonly below = new Container();
  private adjMaskRT: RenderTexture | null = null;
  private adjMaskHolder = new Container();

  constructor(
    readonly type: LayerType,
    private readonly services: EngineServices,
    nested: NestedCompFactory,
  ) {
    this.content = createContent(type, nested);
    this.pictures = new Pictures(nested);
    this.root.addChild(this.outer);
    this.outer.addChild(this.masked);
    this.masked.addChild(this.content.view);
    this.matteFilterWrap.addChild(this.matteWrap);
  }

  private frameFor(layer: Layer, ctx: Ctx, world: Mat2D): ContentFrame {
    return {
      services: this.services,
      project: ctx.project,
      comp: ctx.comp,
      layer,
      evaluator: ctx.ev,
      expressions: ctx.expressions,
      props: ctx.ev.props(layer, ctx.time),
      compTime: ctx.time,
      localTime: ctx.ev.localTime(layer, ctx.time),
      sourceTime: ctx.ev.sourceTime(layer, ctx.time),
      viewScale: ctx.viewScale,
      worldScale: Math.max(0.01, Mat.maxScale(world)),
      playing: ctx.playing,
      rootTime: ctx.rootTime ?? ctx.time,
      within: ctx.within,
      motionBlur: ctx.motionBlur,
    };
  }

  private effectFrame(ctx: Ctx, world: Mat2D, bounds: Rect, frame: ContentFrame): EffectFrame {
    const ps = ctx.viewScale * Math.max(0.01, Mat.scaleFactor(world));
    return {
      time: ctx.time,
      fps: ctx.comp.fps,
      pixelScale: ps,
      width: Math.max(1, bounds.width),
      height: Math.max(1, bounds.height),
      picture: (id) => this.pictures.source(id, frame.localTime, frame),
    };
  }

  private updateEffects(layer: Layer, ctx: Ctx, ef: EffectFrame): { filters: Filter[]; whole: boolean } {
    const filters: Filter[] = [];
    let whole = false;
    const seen = new Set<string>();
    for (const e of ctx.ev.effects(layer, ctx.time)) {
      seen.add(e.id);
      const diagKey = `effect:${layer.id}:${e.id}`;
      if (!e.enabled) continue;
      const impl = this.services.effects[e.type];
      if (!impl) {
        const plugin = e.type.includes('/') ? e.type.slice(0, e.type.lastIndexOf('/')) : null;
        this.services.diagnose(diagKey, plugin ? `The plugin "${plugin}" is not installed, so its effect "${e.type.slice(plugin.length + 1)}" is not shown` : `Unknown effect "${e.type}"`);
        continue;
      }
      const key = impl.key?.(e.params, ef) ?? '';
      let entry = this.effects.get(e.id);
      if (!entry || entry.impl !== impl || entry.key !== key) {
        entry?.inst.destroy?.();
        entry?.inst.filters.forEach((f) => f.destroy());
        try {
          entry = { impl, key, inst: impl.create(e.params, ef) };
        } catch (err) {
          this.services.diagnose(diagKey, `Effect failed: ${String((err as Error)?.message ?? err)}`);
          this.effects.delete(e.id);
          continue;
        }
        this.effects.set(e.id, entry);
      }
      try {
        entry.inst.update(e.params, ef);
        this.services.diagnose(diagKey, entry.inst.error ?? null);
        filters.push(...entry.inst.filters);
        whole ||= !!entry.inst.whole;
      } catch (err) {
        this.services.diagnose(diagKey, `Effect failed: ${String((err as Error)?.message ?? err)}`);
      }
    }
    for (const [id, entry] of this.effects) {
      if (!seen.has(id)) {
        entry.inst.destroy?.();
        entry.inst.filters.forEach((f) => f.destroy());
        this.effects.delete(id);
        this.services.diagnose(`effect:${layer.id}:${id}`, null);
      }
    }
    this.pictures.sweep();
    return { filters, whole };
  }

  /** `fixed`: nothing moves the layer after it is drawn, as the effects of a group can do. */
  update(layer: Layer, ctx: Ctx, parentInv: Mat2D | null, renderMatte: (id: string) => LayerNode | null, fixed = false): void {
    const ev = ctx.ev;
    const t = ctx.time;
    const tr = ev.transform(layer, t);
    const world = ev.renderMatrix(layer, t, tr);
    const rel = parentInv ? Mat.multiply(parentInv, world) : world;
    const frame = this.frameFor(layer, ctx, world);
    const opacity = Math.max(0, Math.min(1, tr.opacity));
    const blurred = ctx.motionBlur && ctx.comp.motionBlur.enabled && !!layer.motionBlur && !NO_VISUAL.has(layer.type) && layer.type !== 'group' && layer.type !== 'adjustment';
    if (this.content.resize) {
      this.content.resize(frame);
      const bounds = this.content.bounds();
      const anywhere = !fixed || blurred || layer.effects.some((e) => e.enabled);
      const seen = (o: number, at: Mat2D) => o > INVISIBLE && (anywhere || inFrame(boxOf(quadOf(at, bounds)), ctx.comp));
      // while playing, what comes into the picture soon gets ready
      const awake = seen(opacity, world) || (ctx.playing && seen(ev.transform(layer, t + AHEAD).opacity, ev.renderMatrix(layer, t + AHEAD)));
      if (!awake && this.asleep) {
        this.geometry = { quad: quadOf(world, bounds), anchor: Mat.apply(world, tr.anchor), matrix: world, bounds };
        this.outer.visible = false;
        return;
      }
      // it is drawn once more when it falls asleep, so that no video in it goes on playing
      this.asleep = !awake;
      if (!awake) frame.playing = false;
    }
    try {
      this.content.update(frame);
      this.services.diagnose(`layer:${layer.id}`, null);
    } catch (err) {
      this.services.diagnose(`layer:${layer.id}`, `Render error: ${String((err as Error)?.message ?? err)}`);
    }
    const bounds = this.content.bounds();
    this.geometry = { quad: quadOf(world, bounds), anchor: Mat.apply(world, tr.anchor), matrix: world, bounds };

    // masks (layer space)
    if (layer.masks.length) {
      this.maskRaster ??= new MaskRaster();
      const active = this.maskRaster.update(ev.masks(layer, t), bounds, ctx.viewScale * frame.worldScale);
      if (active) {
        if (this.maskRaster.sprite.parent !== this.masked) this.masked.addChild(this.maskRaster.sprite);
        if (this.masked.mask !== this.maskRaster.sprite) this.masked.setMask({ mask: this.maskRaster.sprite, channel: 'alpha' });
      } else this.clearMask();
    } else this.clearMask();

    // effects + compositing
    const ef = this.effectFrame(ctx, world, bounds, frame);
    const { filters, whole } = this.updateEffects(layer, ctx, ef);
    const multiPart = layer.type === 'group' || layer.type === 'shape' || layer.type === 'text' || layer.type === 'precomp';

    // motion blur (transform sampled)
    const mats = blurred ? sampleShutter(ev, layer, ctx) : null;
    const moving = !!mats && mats.some((m) => !Mat.equals(m, world, 0.05));
    if (moving && mats) {
      this.renderMotionBlur(ctx, mats, bounds, frame.worldScale, parentInv);
    } else if (this.mbOn) {
      this.mbOn = false;
      this.outer.removeChildren();
      this.outer.addChild(this.masked);
    }
    if (!moving) this.outer.setFromMatrix(toPixi(rel));

    const needStack = filters.length > 0 || layer.blendMode !== 'normal' || moving || (opacity < 0.9999 && multiPart && !this.content.flat);
    if (needStack) {
      this.stack ??= new StackFilter();
      const place = { host: this.root, matrix: rel, rect: bounds, scale: ef.pixelScale };
      this.stack.configure(filters, { place, opacity, blend: layer.blendMode, ...drawingArea(boxOf(this.geometry.quad), filters, whole, ctx, this.services.renderer) });
      if (this.outer.filters?.[0] !== this.stack || this.outer.filters.length !== 1) this.outer.filters = [this.stack];
      this.outer.alpha = 1;
    } else {
      if (this.outer.filters?.length) this.outer.filters = [];
      this.outer.alpha = opacity;
    }
    this.outer.visible = opacity > INVISIBLE;

    // track matte
    const matteNode = layer.matte ? renderMatte(layer.matte.layerId) : null;
    if (layer.matte && matteNode) this.applyMatte(layer.matte.mode, matteNode, ctx, parentInv);
    else this.clearMatte();
  }

  private clearMask() {
    if (this.masked.mask) this.masked.mask = null;
    if (this.maskRaster?.sprite.parent) this.maskRaster.sprite.removeFromParent();
  }

  private renderMotionBlur(ctx: Ctx, mats: Mat2D[], bounds: Rect, worldScale: number, parentInv: Mat2D | null) {
    const renderer = this.services.renderer;
    const res = affordable(Math.min(2, Math.max(0.1, ctx.viewScale * worldScale)), bounds.width, bounds.height);
    const pad = 2;
    this.mbRT = targetOfSize(this.mbRT, (bounds.width + pad * 2) * res, (bounds.height + pad * 2) * res);
    const ox = bounds.x - pad;
    const oy = bounds.y - pad;
    this.masked.removeFromParent();
    renderer.render({ container: this.masked, target: this.mbRT, clear: true, clearColor: [0, 0, 0, 0], transform: new Matrix(res, 0, 0, res, -ox * res, -oy * res) });
    while (this.mbSprites.length < mats.length) {
      const s = new Sprite(this.mbRT);
      s.blendMode = 'add';
      this.mbSprites.push(s);
      this.mbGroup.addChild(s);
    }
    this.mbSprites.forEach((s, i) => {
      s.visible = i < mats.length;
      if (!s.visible) return;
      s.texture = this.mbRT!;
      s.alpha = 1 / mats.length;
      const m = Mat.multiply(mats[i], Mat.multiply(Mat.translate(ox, oy), Mat.scaling(1 / res, 1 / res)));
      s.setFromMatrix(toPixi(m));
    });
    if (!this.mbOn) {
      this.outer.removeChildren();
      this.outer.addChild(this.mbGroup);
      this.mbOn = true;
    }
    this.outer.setFromMatrix(toPixi(parentInv ?? Mat.identity()));
  }

  private applyMatte(mode: string, src: LayerNode, ctx: Ctx, parentInv: Mat2D | null) {
    const renderer = this.services.renderer;
    this.matteRT = targetOfSize(this.matteRT, ctx.comp.width * ctx.viewScale, ctx.comp.height * ctx.viewScale);
    const luma = mode === 'luma' || mode === 'lumaInverted';
    this.matteFilter ??= new ShaderFilter(SHADERS.lumaToAlpha, { uInvert: { type: 'f32', value: 0 }, uUseLuma: { type: 'f32', value: 0 } }, { name: 'nexus-matte' });
    this.matteFilter.set('uUseLuma', luma ? 1 : 0);
    this.matteWrap.removeChildren();
    this.matteWrap.addChild(src.root);
    this.matteWrap.filters = luma ? [this.matteFilter] : [];
    renderer.render({ container: this.matteFilterWrap, target: this.matteRT, clear: true, clearColor: [0, 0, 0, 0], transform: new Matrix(ctx.viewScale, 0, 0, ctx.viewScale, 0, 0) });
    this.matteWrap.removeChildren();
    if (!this.matteSprite) this.matteSprite = new Sprite(this.matteRT);
    this.matteSprite.texture = this.matteRT;
    const local = Mat.multiply(parentInv ?? Mat.identity(), Mat.scaling(1 / ctx.viewScale, 1 / ctx.viewScale));
    this.matteSprite.setFromMatrix(toPixi(local));
    if (this.matteSprite.parent !== this.root) this.root.addChild(this.matteSprite);
    const inverse = mode === 'alphaInverted' || mode === 'lumaInverted';
    this.root.mask = null;
    this.root.setMask({ mask: this.matteSprite, channel: 'alpha', inverse });
  }

  private clearMatte() {
    if (this.root.mask) this.root.mask = null;
    if (this.matteSprite?.parent) this.matteSprite.removeFromParent();
  }

  /** Adjustment layer: apply effects to everything below at this level. */
  adjust(layer: Layer, children: Container[], ctx: Ctx, parentInv: Mat2D | null): Container[] {
    const ev = ctx.ev;
    const t = ctx.time;
    const tr = ev.transform(layer, t);
    const world = ev.renderMatrix(layer, t);
    const size = (layer.props.size?.value as Vec2 | undefined) ?? [ctx.comp.width, ctx.comp.height];
    const bounds: Rect = { x: -ctx.comp.width / 2, y: -ctx.comp.height / 2, width: ctx.comp.width, height: ctx.comp.height };
    void size;
    this.geometry = { quad: quadOf(world, bounds), anchor: Mat.apply(world, tr.anchor), matrix: world, bounds };
    const ef = this.effectFrame(ctx, Mat.identity(), { x: 0, y: 0, width: ctx.comp.width, height: ctx.comp.height }, this.frameFor(layer, ctx, world));
    ef.pixelScale = ctx.viewScale;
    const { filters } = this.updateEffects(layer, ctx, ef);
    const opacity = Math.max(0, Math.min(1, tr.opacity));
    if (!filters.length || opacity <= INVISIBLE) return children;
    this.below.removeChildren();
    for (const c of children) this.below.addChild(c);
    let mask: import('pixi.js').TextureSource | null = null;
    if (layer.masks.length && !parentInv) {
      this.maskRaster ??= new MaskRaster();
      const active = this.maskRaster.update(ev.masks(layer, t), bounds, ctx.viewScale);
      if (active) {
        this.adjMaskRT = targetOfSize(this.adjMaskRT, ctx.comp.width * ctx.viewScale, ctx.comp.height * ctx.viewScale);
        this.adjMaskHolder.removeChildren();
        const holder = new Container();
        holder.setFromMatrix(toPixi(world));
        holder.addChild(this.maskRaster.sprite);
        this.adjMaskHolder.addChild(holder);
        this.services.renderer.render({ container: this.adjMaskHolder, target: this.adjMaskRT, clear: true, clearColor: [0, 0, 0, 0], transform: new Matrix(ctx.viewScale, 0, 0, ctx.viewScale, 0, 0) });
        holder.removeChildren();
        this.adjMaskHolder.removeChildren();
        mask = this.adjMaskRT.source;
      }
    }
    this.stack ??= new StackFilter();
    const rect = { x: 0, y: 0, width: ctx.comp.width, height: ctx.comp.height };
    const place = { host: this.below, matrix: parentInv ?? Mat.identity(), rect, scale: ctx.viewScale };
    const area = drawingArea(rect, parentInv ? filters : [], false, ctx, this.services.renderer);
    this.stack.configure(filters, { place, opacity, blend: 'normal', adjustment: true, mirrorEdges: !parentInv, mask, ...area });
    this.below.filters = [this.stack];
    // top-level adjustments process the full composition frame
    if (!parentInv) this.below.filterArea = new Rectangle(0, 0, ctx.comp.width, ctx.comp.height);
    else this.below.filterArea = undefined as unknown as Rectangle;
    return [this.below];
  }

  destroy(): void {
    // Filters first: destroying a filter releases its bind groups, so the textures it
    // samples (masks, mattes, motion-blur buffers) can then be freed without dangling bindings.
    for (const e of this.effects.values()) {
      e.inst.destroy?.();
      e.inst.filters.forEach((f) => f.destroy());
    }
    this.effects.clear();
    this.outer.filters = null;
    this.below.filters = null;
    this.stack?.destroy();
    this.stack = null;
    this.root.mask = null;
    this.masked.mask = null;
    this.content.destroy();
    this.pictures.destroy();
    this.maskRaster?.destroy();
    this.matteRT?.destroy(true);
    this.mbRT?.destroy(true);
    this.adjMaskRT?.destroy(true);
    this.root.destroy({ children: false });
  }
}

/** The upright box around a quad. */
function boxOf(q: Vec2[]): Rect {
  const xs = q.map((p) => p[0]);
  const ys = q.map((p) => p[1]);
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

/** Opacity up to which nothing is drawn. */
const INVISIBLE = 0.0001;
/** Seconds that videos need to get going. */
const AHEAD = 0.4;

function inFrame(box: Rect, comp: Composition): boolean {
  return box.x < comp.width && box.y < comp.height && box.x + box.width > 0 && box.y + box.height > 0;
}

/** Largest texture, in pixels, that a layer is drawn on with smooth edges. */
const MAX_SMOOTH = 2 ** 24;
/** Texture size, in pixels, up to which effects always get the room they ask for. */
const SMALL = 2 ** 22;

/** What there is memory for: the parts of a layer outside of the frame, room around it for its effects, smooth edges. */
function drawingArea(box: Rect, filters: Filter[], whole: boolean, ctx: Ctx, renderer: Renderer): { whole: boolean; room: number; smooth: boolean } {
  const { viewScale: k, comp } = ctx;
  // Pixi's textures have powers of two as sides
  const side = (px: number) => 2 ** Math.ceil(Math.log2(Math.max(1, px)));
  let room = Math.ceil(filters.reduce((n, f) => n + (f.enabled ? f.padding : 0), 0));
  // twice the frame is enough to see everything that comes back into it
  const [frameW, frameH] = [Math.ceil(comp.width * k), Math.ceil(comp.height * k)];
  const [most, mostPixels] = [maxTextureSide(renderer), Math.max(SMALL, 4 * side(frameW) * side(frameH))];
  while (room > 0) {
    const [a, b] = [side(frameW + 2 * room), side(frameH + 2 * room)];
    if (a <= most && b <= most && a * b <= mostPixels) break;
    // the most room with which one of the sides gets shorter
    room = Math.max(0, Math.floor(Math.max(a / 2 - frameW, b / 2 - frameH) / 2));
  }
  if (whole) {
    const [w, h] = [side(box.width * k + 2 * room), side(box.height * k + 2 * room)];
    if (inFrame(box, comp) && w <= MAX_WHOLE.side && h <= MAX_WHOLE.side && w * h <= MAX_WHOLE.pixels) return { whole, room, smooth: w * h <= MAX_SMOOTH };
  }
  const shown = (from: number, size: number, frame: number) => Math.max(0, Math.min(frame, from + size) - Math.max(0, from)) * k;
  return { whole: false, room, smooth: side(shown(box.x, box.width, comp.width) + 2 * room) * side(shown(box.y, box.height, comp.height) + 2 * room) <= MAX_SMOOTH };
}

const textureSides = new WeakMap<Renderer, number>();

function maxTextureSide(renderer: Renderer): number {
  let most = textureSides.get(renderer);
  if (!most) {
    const { gl } = renderer as WebGLRenderer;
    textureSides.set(renderer, (most = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE) as number, gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) as number) || MAX_WHOLE.side));
  }
  return most;
}

function quadOf(m: Mat2D, b: Rect): [Vec2, Vec2, Vec2, Vec2] {
  return [
    Mat.apply(m, [b.x, b.y]),
    Mat.apply(m, [b.x + b.width, b.y]),
    Mat.apply(m, [b.x + b.width, b.y + b.height]),
    Mat.apply(m, [b.x, b.y + b.height]),
  ];
}

function sampleShutter(ev: CompositionEvaluator, layer: Layer, ctx: Ctx): Mat2D[] {
  const mbs = ctx.comp.motionBlur;
  const n = Math.max(2, Math.min(64, Math.round(mbs.samples)));
  const frameDur = 1 / ctx.comp.fps;
  const open = (mbs.shutterAngle / 360) * frameDur;
  const start = ctx.time + (mbs.shutterPhase / 360) * frameDur;
  const out: Mat2D[] = [];
  for (let i = 0; i < n; i++) out.push(ev.renderMatrix(layer, start + (open * i) / (n - 1)));
  return out;
}

function createContent(type: LayerType, nested: NestedCompFactory): LayerContent {
  switch (type) {
    case 'shape':
      return new ShapeContent();
    case 'text':
      return new TextContent();
    case 'solid':
      return new SolidContent();
    case 'image':
      return new ImageContent();
    case 'video':
      return new VideoContent();
    case 'precomp':
      return new PrecompContent(nested);
    case 'shader':
      return new ShaderContent(nested);
    case 'particles':
      return new ParticlesContent();
    case 'scene3d':
      return new Scene3DContent(nested);
    case 'group':
      return new GroupContent();
    default:
      return new EmptyContent();
  }
}

export class CompRenderer implements NestedComp {
  readonly stage = new Container();
  private readonly bg = new Graphics();
  private readonly root = new Container();
  private nodes = new Map<string, LayerNode>();
  private bgKey = '';

  constructor(
    private readonly services: EngineServices,
    readonly compId: string,
    /** The compositions around it. */
    private readonly around: readonly string[] = [],
  ) {
    this.stage.addChild(this.bg, this.root);
  }

  private nested: NestedCompFactory = (compId, within) => new CompRenderer(this.services, compId, within);

  update(frame: CompFrame): void {
    const comp = findComposition(frame.project, this.compId);
    if (!comp) {
      this.root.removeChildren();
      return;
    }
    this.stage.scale.set(frame.viewScale);
    const transparent = frame.transparent || !!comp.transparent;
    const bgKey = transparent ? 'none' : `${comp.background}|${comp.width}x${comp.height}`;
    if (bgKey !== this.bgKey) {
      this.bgKey = bgKey;
      this.bg.clear();
      if (!transparent) {
        const c = parseColor(comp.background);
        this.bg.rect(0, 0, comp.width, comp.height).fill({ color: (Math.round(c[0] * 255) << 16) | (Math.round(c[1] * 255) << 8) | Math.round(c[2] * 255), alpha: c[3] });
      }
    }
    const ev = new CompositionEvaluator(frame.project, comp, { expressions: frame.expressions, still: this.services.still });
    const ctx: Ctx = { ...frame, comp, ev, within: [...this.around, comp.id] };
    const mattes = matteSourceIds(comp);
    const renderable = ev.renderableLayers(frame.time, mattes);
    const renderSet = new Set(renderable.map((l) => l.id));
    const byId = new Map(comp.layers.map((l) => [l.id, l]));
    /** What a group shows. Groups that serve as a matte are not in the render list, nor are their members. */
    const membersOf = (g: Layer): Layer[] =>
      renderSet.has(g.id) ? renderable.filter((l) => l.groupId === g.id) : comp.layers.filter((l) => l.groupId === g.id && l.visible && !mattes.has(l.id) && ev.isActive(l, frame.time));
    const needed = new Set<string>();
    const need = (l: Layer | undefined) => {
      if (!l || needed.has(l.id)) return;
      needed.add(l.id);
      if (l.matte) need(byId.get(l.matte.layerId));
      if (l.type === 'group') membersOf(l).forEach(need);
    };
    renderable.forEach(need);
    for (const l of comp.layers) {
      if (!needed.has(l.id)) continue;
      const existing = this.nodes.get(l.id);
      if (existing && existing.type !== l.type) {
        existing.destroy();
        this.nodes.delete(l.id);
      }
      if (!this.nodes.has(l.id)) this.nodes.set(l.id, new LayerNode(l.type, this.services, this.nested));
    }
    for (const [id, node] of this.nodes) {
      if (!needed.has(id)) {
        node.destroy();
        this.nodes.delete(id);
      }
    }
    const matteGuard = new Set<string>();
    const renderMatte = (id: string): LayerNode | null => {
      const layer = byId.get(id);
      const node = this.nodes.get(id);
      if (!layer || !node || matteGuard.has(id)) return null;
      matteGuard.add(id);
      if (layer.type === 'group') fillGroup(layer, node);
      node.update(layer, ctx, null, renderMatte, true);
      matteGuard.delete(id);
      return node;
    };
    /** Whether the members of a group are seen where they are, not moved or spread by an effect on the group. */
    const isFixed = (g: Layer | undefined): boolean =>
      !g || (!g.effects.some((e) => e.enabled) && !comp.layers.some((l) => l.groupId === g.id && l.type === 'adjustment') && isFixed(g.groupId ? byId.get(g.groupId) : undefined));
    // members first: masks and effects of the group need to know how large it is now
    const fillGroup = (g: Layer, node: LayerNode) => compose(membersOf(g), (node.content as GroupContent).view, Mat.invert(ev.renderMatrix(g, frame.time)) ?? Mat.identity(), isFixed(g));
    const topLevel = renderable.filter((l) => !l.groupId || !renderSet.has(l.groupId));
    const compose = (items: Layer[], container: Container, parentInv: Mat2D | null, fixed: boolean) => {
      let children: Container[] = [];
      for (let i = items.length - 1; i >= 0; i--) {
        const layer = items[i];
        const node = this.nodes.get(layer.id);
        if (!node) continue;
        if (layer.type === 'adjustment') {
          children = node.adjust(layer, children, ctx, parentInv);
          continue;
        }
        if (NO_VISUAL.has(layer.type)) {
          // still track geometry for selection overlays
          node.update(layer, ctx, parentInv, renderMatte);
          continue;
        }
        if (layer.type === 'group') fillGroup(layer, node);
        node.update(layer, ctx, parentInv, renderMatte, fixed);
        children.push(node.root);
      }
      container.removeChildren();
      for (const c of children) container.addChild(c);
    };
    compose(topLevel, this.root, null, true);
  }

  geometry(layerId: string): LayerGeometry | null {
    return this.nodes.get(layerId)?.geometry ?? null;
  }

  /** The topmost layer at a composition-space point. Layers that are empty there come after those that can be seen. */
  hitTest(point: Vec2, layers: Layer[]): string | null {
    const covers = (l: Layer): boolean => {
      const { content, geometry } = this.nodes.get(l.id)!;
      return l.type !== 'adjustment' && (content.covers?.(Mat.apply(Mat.invert(geometry!.matrix), point)) ?? true);
    };
    const there = layers.filter((l) => {
      const g = this.nodes.get(l.id)?.geometry;
      return g && !l.locked && l.visible && pointInQuad(point, g.quad);
    });
    return (there.find(covers) ?? there[0])?.id ?? null;
  }

  /** Where the objects of a 3D layer are in its picture. */
  scene3d(layerId: string): SceneTools | null {
    return this.nodes.get(layerId)?.content.scene3d?.() ?? null;
  }

  destroy(): void {
    for (const n of this.nodes.values()) n.destroy();
    this.nodes.clear();
    this.stage.destroy({ children: true });
  }
}

export function pointInQuad(p: Vec2, q: Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = q.length - 1; i < q.length; j = i++) {
    const xi = q[i][0];
    const yi = q[i][1];
    const xj = q[j][0];
    const yj = q[j][1];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi || 1e-9) + xi) inside = !inside;
  }
  return inside;
}

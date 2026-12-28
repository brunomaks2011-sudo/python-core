/**
 * Public rendering facade. One Engine = one WebGL renderer + canvas. The studio viewer owns
 * one; exports create their own so rendering never blocks the editor.
 */
// shaders without generated code: the page's policy forbids eval()
import 'pixi.js/unsafe-eval';
import { autoDetectRenderer, CanvasPool, Container, Sprite, Texture, type Renderer, type WebGLRenderer } from 'pixi.js';
import { findComposition, type Box, type ExpressionResolver, type Layer, type Project, type TextLook, type Vec2 } from '@nexus/core';
import { AssetCache, type AssetUrlResolver } from './assets/AssetCache';
import { CompRenderer, type LayerGeometry } from './compose/CompRenderer';
import { EFFECT_IMPLS } from './effects/builtin';
import { ContextWatch } from './gl/context';
import { gpuDone } from './gl/wait';
import { forgetParticleTextures } from './layers/generated';
import { textInk } from './layers/text';
import type { EngineServices } from './layers/types';
import type { SceneTools } from './three/SceneView';

export interface EngineOptions {
  canvas?: HTMLCanvasElement;
  width?: number;
  height?: number;
  resolveAssetUrl: AssetUrlResolver;
  /** Called when something changed asynchronously (asset loaded, video frame ready). */
  onInvalidate?: () => void;
  onDiagnostics?: (diagnostics: ReadonlyMap<string, string>) => void;
  /** The graphics driver has stopped (true) or is back (false). Everything is drawn again by itself. */
  onContext?: (lost: boolean) => void;
  /** Keep the drawing buffer (needed to read frames back for export). */
  preserveDrawingBuffer?: boolean;
  /** Share an existing asset cache (exports reuse the viewer's decoded media). */
  assets?: AssetCache;
  /** For renders that nobody watches: videos are decoded picture by picture instead of played. */
  offline?: boolean;
}

export interface RenderOptions {
  /** Render pixels per composition pixel (1 = full resolution). */
  quality?: number;
  playing?: boolean;
  motionBlur?: boolean;
  /** Render with transparent background regardless of the composition setting. */
  transparent?: boolean;
  expressions?: ExpressionResolver;
  /** Exact output size in pixels (exports round to even sizes); defaults to comp size × quality. */
  size?: [number, number];
}

export interface RenderStats {
  width: number;
  height: number;
  ms: number;
  /** An exact render gave up waiting for media that did not load. */
  incomplete?: boolean;
}

/** How long an exact render waits for media that does not answer (a stalled download), in ms. */
const MEDIA_TIMEOUT = 30000;

export class Engine {
  readonly renderer: Renderer;
  readonly assets: AssetCache;
  private project: Project | null = null;
  private comps = new Map<string, CompRenderer>();
  private diagnostics = new Map<string, string>();
  private waits = new Set<Promise<unknown>>();
  private exporting = false;
  private services: EngineServices;
  private wrapper = new Container();
  private readonly copied = new Sprite(Texture.EMPTY);
  private invalidateQueued = false;
  private readonly context: ContextWatch;

  private constructor(renderer: Renderer, private readonly opts: EngineOptions) {
    this.renderer = renderer;
    this.context = new ContextWatch((renderer as WebGLRenderer).gl, (lost) => this.contextChanged(lost));
    this.assets = opts.assets ?? new AssetCache(opts.resolveAssetUrl, () => this.invalidate());
    const self = this;
    this.services = {
      renderer,
      assets: this.assets,
      invalidate: () => this.invalidate(),
      diagnose: (key, message) => this.diagnose(key, message),
      copy: (texture, canvas) => this.copy(texture, canvas),
      waitFor: (p) => {
        this.waits.add(p);
        p.finally(() => this.waits.delete(p)).catch(() => {});
      },
      get exporting() {
        return self.exporting;
      },
      offline: !!opts.offline,
      still: new WeakMap(),
      // a render that takes a while keeps the effects it began with, whatever happens to plugins
      effects: opts.offline ? { ...EFFECT_IMPLS } : EFFECT_IMPLS,
    };
  }

  static async create(opts: EngineOptions): Promise<Engine> {
    const renderer = await autoDetectRenderer({
      preference: 'webgl',
      canvas: opts.canvas,
      width: opts.width ?? 1920,
      height: opts.height ?? 1080,
      backgroundAlpha: 0,
      antialias: true,
      useBackBuffer: true,
      preserveDrawingBuffer: opts.preserveDrawingBuffer ?? false,
      resolution: 1,
      autoDensity: false,
      hello: false,
    }).catch(() => null);
    // browsers also refuse it for a while after the graphics driver has crashed several times
    if ((renderer as WebGLRenderer | null)?.context?.webGLVersion !== 2) {
      renderer?.destroy();
      throw new Error('WebGL 2 is not available. Restart the app or the browser, and check that hardware acceleration is turned on.');
    }
    return new Engine(renderer!, opts);
  }

  get canvas(): HTMLCanvasElement {
    return this.renderer.canvas as HTMLCanvasElement;
  }

  /** The graphics driver has stopped. Frames that are rendered meanwhile stay empty, exact ones wait. */
  get lost(): boolean {
    return this.context.lost;
  }

  /** How often the graphics driver was restarted while this engine was at work. */
  get restarts(): number {
    return this.context.restarts;
  }

  private contextChanged(lost: boolean) {
    if (!lost) {
      // layers draw on textures and canvases, which are empty now; new ones draw everything again
      for (const cr of this.comps.values()) cr.destroy();
      this.comps.clear();
      this.assets.dropPictures();
      forgetParticleTextures();
      CanvasPool.clear();
    }
    this.opts.onContext?.(lost);
    if (!lost) this.invalidate();
  }

  /** The project must not be changed in place afterwards: an edited one is a new object, in which only what was edited is new. */
  setProject(project: Project): void {
    this.project = project;
    this.assets.setProject(project);
    for (const [id, cr] of this.comps) {
      if (!findComposition(project, id)) {
        cr.destroy();
        this.comps.delete(id);
      }
    }
    if (this.diagnostics.size) this.pruneDiagnostics(project);
  }

  /** Forget problems of layers and effects that no longer exist. */
  private pruneDiagnostics(project: Project) {
    const layers = new Map(project.compositions.flatMap((c) => c.layers.map((l) => [l.id, l] as const)));
    for (const key of [...this.diagnostics.keys()]) {
      const [kind, layerId, part] = key.split(':');
      const layer = layers.get(layerId);
      if (!layer || (kind === 'effect' && !layer.effects.some((e) => e.id === part))) this.diagnose(key, null);
    }
  }

  private comp(compId: string): CompRenderer {
    let cr = this.comps.get(compId);
    if (!cr) {
      cr = new CompRenderer(this.services, compId);
      this.comps.set(compId, cr);
    }
    return cr;
  }

  private invalidate() {
    if (this.invalidateQueued) return;
    this.invalidateQueued = true;
    queueMicrotask(() => {
      this.invalidateQueued = false;
      this.opts.onInvalidate?.();
    });
  }

  private diagnose(key: string, message: string | null) {
    const prev = this.diagnostics.get(key);
    if ((message ?? undefined) === prev) return;
    if (message) this.diagnostics.set(key, message);
    else this.diagnostics.delete(key);
    this.opts.onDiagnostics?.(this.diagnostics);
  }

  getDiagnostics(): ReadonlyMap<string, string> {
    return this.diagnostics;
  }

  private prepare(compId: string, time: number, o: RenderOptions) {
    const project = this.project;
    const comp = project ? findComposition(project, compId) : undefined;
    if (!project || !comp) return null;
    const q = Math.max(0.05, Math.min(4, o.quality ?? 1));
    const w = Math.max(1, Math.round(o.size?.[0] ?? comp.width * q));
    const h = Math.max(1, Math.round(o.size?.[1] ?? comp.height * q));
    if (this.renderer.width !== w || this.renderer.height !== h) this.renderer.resize(w, h);
    const cr = this.comp(compId);
    cr.update({ project, time, viewScale: q, playing: !!o.playing, motionBlur: o.motionBlur ?? true, transparent: !!o.transparent, expressions: o.expressions });
    return { cr, w, h };
  }

  /** Render one frame synchronously into the engine canvas. */
  render(compId: string, time: number, o: RenderOptions = {}): RenderStats {
    if (this.lost) return { width: 0, height: 0, ms: 0 };
    const t0 = performance.now();
    const p = this.prepare(compId, time, o);
    this.show(p?.cr.stage ?? null);
    return p ? { width: p.w, height: p.h, ms: performance.now() - t0 } : { width: 0, height: 0, ms: 0 };
  }

  /** Draw something on the canvas, and nothing else. */
  private show(what: Container | null): void {
    // Pixi blends its back buffer over the canvas, so transparent frames would pile up
    // (clear() alone would wipe the target that was bound last)
    this.renderer.renderTarget.bind({ target: this.renderer.view.renderTarget, clear: true, clearColor: [0, 0, 0, 0] });
    if (!what) return;
    this.wrapper.removeChildren();
    this.wrapper.addChild(what);
    this.renderer.render({ container: this.wrapper, clear: true, clearColor: [0, 0, 0, 0] });
  }

  /** See EngineServices. What is larger than the canvas of the engine goes over in pieces. */
  private copy(texture: Texture, canvas: HTMLCanvasElement): void {
    const { width, height } = texture;
    if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
    const to = canvas.getContext('2d')!;
    to.clearRect(0, 0, width, height);
    const from = this.canvas;
    this.copied.texture = texture;
    for (let y = 0; y < height; y += from.height) {
      for (let x = 0; x < width; x += from.width) {
        this.copied.position.set(-x, -y);
        this.show(this.copied);
        const [w, h] = [Math.min(from.width, width - x), Math.min(from.height, height - y)];
        to.drawImage(from, 0, 0, w, h, x, y, w, h);
      }
    }
    this.copied.texture = Texture.EMPTY;
  }

  /**
   * Render a frame exactly: waits for media to load, videos to seek and 3D models to
   * parse before producing the final image (used by export and thumbnails).
   */
  async renderExact(compId: string, time: number, o: RenderOptions = {}): Promise<RenderStats> {
    this.exporting = true;
    try {
      await this.context.back();
      // An expression resolver may answer asynchronously (sandbox worker): it then
      // exposes pending()/flush(), and the frame is prepared again once values arrive.
      const expr = o.expressions as (ExpressionResolver & { pending?: () => boolean; flush?: () => Promise<void> }) | undefined;
      const deadline = performance.now() + MEDIA_TIMEOUT;
      let late = false;
      for (let i = 0; i < 40; i++) {
        // whatever is still loading registers again
        this.waits.clear();
        this.prepare(compId, time, o);
        const exprBusy = !!expr?.pending?.();
        if (!this.waits.size && !exprBusy && !this.assets.busy) break;
        const all = Promise.allSettled([...this.waits, this.assets.idle(), ...(exprBusy && expr?.flush ? [expr.flush()] : [])]);
        let timer: ReturnType<typeof setTimeout> | undefined;
        late = await Promise.race([all.then(() => false), new Promise<boolean>((r) => (timer = setTimeout(() => r(true), Math.max(0, deadline - performance.now()))))]);
        clearTimeout(timer);
        if (late) break;
      }
      const stats = this.render(compId, time, o);
      return this.lost ? await this.renderExact(compId, time, o) : { ...stats, incomplete: late };
    } finally {
      this.exporting = false;
    }
  }

  /**
   * The graphics driver answers. Browsers tell about a crash (`lost`) a moment later than it
   * happens, and until then pictures that are read from the canvas are simply empty. If this
   * is true after a picture was read, the picture is good.
   */
  alive(): boolean {
    if (this.lost) return false;
    const gl = (this.renderer as Partial<WebGLRenderer>).gl;
    if (!gl) return true;
    // the driver itself has to answer this; if it is gone, one of these two comes back
    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    return status !== 0 && status !== gl.FRAMEBUFFER_UNSUPPORTED;
  }

  /** Resolves when the GPU has finished the frame. Needs `preserveDrawingBuffer`: the canvas must outlive this task. */
  async settled(): Promise<void> {
    const gl = (this.renderer as Partial<WebGLRenderer>).gl;
    if (gl) await gpuDone(gl as WebGL2RenderingContext);
  }

  /** The room that the letters of texts take, each from the place of its layer. Waits for their fonts. */
  async textBoxes(looks: readonly TextLook[]): Promise<Box[]> {
    const measured = () => looks.map((look) => textInk(look, this.assets));
    measured();
    await this.assets.fontsLoaded();
    return measured();
  }

  geometry(compId: string, layerId: string): LayerGeometry | null {
    return this.comps.get(compId)?.geometry(layerId) ?? null;
  }

  /** Where the objects of a 3D layer are in its picture. */
  scene3d(compId: string, layerId: string): SceneTools | null {
    return this.comps.get(compId)?.scene3d(layerId) ?? null;
  }

  hitTest(compId: string, point: Vec2): string | null {
    const comp = this.project ? findComposition(this.project, compId) : undefined;
    const cr = this.comps.get(compId);
    if (!comp || !cr) return null;
    const layers: Layer[] = comp.layers.filter((l) => l.type !== 'audio');
    return cr.hitTest(point, layers);
  }

  /** Copy the current frame into a 2D canvas (thumbnails, snapshots). */
  snapshot(maxWidth = 0): HTMLCanvasElement {
    const src = this.canvas;
    const k = maxWidth > 0 ? Math.min(1, maxWidth / src.width) : 1;
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(src.width * k));
    c.height = Math.max(1, Math.round(src.height * k));
    c.getContext('2d')!.drawImage(src, 0, 0, c.width, c.height);
    return c;
  }

  destroy(): void {
    this.context.destroy();
    for (const cr of this.comps.values()) cr.destroy();
    this.comps.clear();
    if (!this.opts.assets) this.assets.destroy();
    this.renderer.destroy();
  }
}

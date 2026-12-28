/**
 * Loads and caches decoded assets (textures, fonts, audio, 3D models) for the engine.
 * Asset URIs are resolved by the host (desktop: nexus-asset://, web: IndexedDB blob URLs),
 * so the engine never touches the file system directly.
 */
import { CanvasTextMetrics, ImageSource, Texture } from 'pixi.js';
import { findFont, type Asset, type Project } from '@nexus/core';
import { drawingDetail, isDrawing, rasterize } from './drawing';
import { decodeSound } from './sound';

export type AssetUrlResolver = (asset: Asset) => string | Promise<string>;

interface Entry<T> {
  promise: Promise<T>;
  value?: T;
  error?: string;
}

export class AssetCache {
  private assets = new Map<string, Asset>();
  /** By asset and detail (always 1 for photos). */
  private textures = new Map<string, Map<number, Entry<Texture>>>();
  private buffers = new Map<string, Entry<ArrayBuffer>>();
  private fonts = new Map<string, Entry<FontFace>>();
  private readonly fontLoads = new Set<Promise<unknown>>();
  private urls = new Map<string, Entry<string>>();
  private audio = new Map<string, Entry<AudioBuffer>>();
  private pending = new Set<Promise<unknown>>();
  private cssFonts = new Set<string>();
  /** Bumped whenever something finished loading (fonts, textures) to invalidate caches. */
  epoch = 0;

  constructor(
    private readonly resolve: AssetUrlResolver,
    private readonly onChange: () => void = () => {},
  ) {}

  setProject(project: Project | null): void {
    const next = new Map((project?.assets ?? []).map((a) => [a.id, a]));
    // drop cache entries whose uri changed (replaced media)
    for (const [id, a] of this.assets) {
      const n = next.get(id);
      if (!n || n.uri !== a.uri) this.evict(id);
    }
    this.assets = next;
  }

  get(id: string | null | undefined): Asset | undefined {
    return id ? this.assets.get(id) : undefined;
  }

  private track<T>(p: Promise<T>): Promise<T> {
    this.pending.add(p);
    const done = () => {
      this.pending.delete(p);
      this.epoch++;
      this.onChange();
    };
    p.then(done, done);
    return p;
  }

  /**
   * Independent cache for an export. Decoded audio, file data and URLs are shared (they
   * never change); textures are not, so edits in the studio cannot pull media out of a
   * running render.
   */
  fork(): AssetCache {
    const c = new AssetCache(this.resolve);
    c.buffers = new Map(this.buffers);
    c.audio = new Map(this.audio);
    c.fonts = new Map(this.fonts);
    c.urls = new Map(this.urls);
    return c;
  }

  /** True while something is still loading. */
  get busy(): boolean {
    return this.pending.size > 0;
  }

  /** Resolves when every load started so far has settled. */
  async idle(): Promise<void> {
    while (this.pending.size) await Promise.allSettled([...this.pending]);
  }

  /** Resolves when the fonts that were asked for so far can be drawn, or cannot be had. */
  async fontsLoaded(): Promise<void> {
    await Promise.allSettled([...this.fontLoads]);
  }

  private trackFont<T>(p: Promise<T>): Promise<T> {
    this.fontLoads.add(p);
    void p.catch(() => undefined).then(() => this.fontLoads.delete(p));
    return this.track(p);
  }

  url(id: string): Promise<string> | null {
    const asset = this.assets.get(id);
    if (!asset) return null;
    let e = this.urls.get(id);
    if (!e) {
      const promise = Promise.resolve(this.resolve(asset));
      e = { promise };
      promise.then((v) => (e!.value = v), (err) => (e!.error = String(err)));
      this.urls.set(id, e);
    }
    return e.promise;
  }

  urlNow(id: string): string | undefined {
    return this.urls.get(id)?.value;
  }

  /**
   * Image texture (null until loaded; loading starts on first request). `scale` says how
   * large it appears relative to its natural size; drawings (SVG) are rasterized to match.
   * The texture measures the natural size either way.
   */
  texture(id: string | null | undefined, scale?: number): Texture | null {
    return this.loadTexture(id, scale)?.value ?? null;
  }

  private loadTexture(id: string | null | undefined, scale?: number): Entry<Texture> | null {
    const asset = id ? this.assets.get(id) : undefined;
    if (!id || !asset || asset.kind !== 'image') return null;
    const drawing = isDrawing(asset);
    const detail = drawing ? drawingDetail(asset, scale) : 1;
    let all = this.textures.get(id);
    if (!all) this.textures.set(id, (all = new Map()));
    let e = all.get(detail);
    if (!e) {
      const promise = this.track(
        (async () => {
          const url = await this.url(id)!;
          const res = await fetch(url);
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const blob = await res.blob();
          const bitmap = drawing ? await rasterize(blob, detail) : await createImageBitmap(blob, { premultiplyAlpha: 'premultiply' });
          // a drawing is shown at half to full size, where mipmaps would only soften it
          return new Texture({ source: new ImageSource({ resource: bitmap, resolution: detail, scaleMode: 'linear', autoGenerateMipmaps: !drawing }) });
        })(),
      );
      e = { promise };
      promise.then((v) => (e!.value = v), (err) => (e!.error = String(err?.message ?? err)));
      all.set(detail, e);
    }
    return e;
  }

  async textureAsync(id: string, scale?: number): Promise<Texture | null> {
    try {
      return (await this.loadTexture(id, scale)?.promise) ?? null;
    } catch {
      return null;
    }
  }

  error(id: string): string | undefined {
    const image = [...(this.textures.get(id)?.values() ?? [])].find((e) => e.error);
    return image?.error ?? this.buffers.get(id)?.error ?? this.audio.get(id)?.error ?? this.fonts.get(id)?.error;
  }

  /** Raw bytes (3D models). */
  bytes(id: string): Promise<ArrayBuffer> | null {
    const asset = this.assets.get(id);
    if (!asset) return null;
    let e = this.buffers.get(id);
    if (!e) {
      const promise = this.track(
        (async () => {
          const url = await this.url(id)!;
          const res = await fetch(url);
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res.arrayBuffer();
        })(),
      );
      e = { promise };
      promise.then((v) => (e!.value = v), (err) => (e!.error = String(err)));
      this.buffers.set(id, e);
    }
    return e.promise;
  }

  /** Decoded audio for audio layers and video soundtracks. */
  audioBuffer(id: string, ctx: BaseAudioContext): Promise<AudioBuffer> | null {
    const asset = this.assets.get(id);
    if (!asset) return null;
    let e = this.audio.get(id);
    if (!e) {
      const promise = this.track(this.url(id)!.then((url) => decodeSound(url, asset.kind === 'video', ctx)));
      e = { promise };
      promise.then((v) => (e!.value = v), (err) => (e!.error = String(err)));
      this.audio.set(id, e);
    }
    return e.promise;
  }

  audioBufferNow(id: string): AudioBuffer | undefined {
    return this.audio.get(id)?.value;
  }

  /** Whether the file could not be read as sound. When it is replaced, that is forgotten. */
  audioFailed(id: string): boolean {
    return this.audio.get(id)?.error !== undefined;
  }

  /**
   * CSS family for a font property (family name or font asset id). Starts loading the
   * font when needed; `busy` stays true until it can be drawn, so exact renders never
   * contain fallback glyphs.
   */
  fontFamily(font: string, weight: string, style: string, text: string): string {
    if (typeof document === 'undefined' || !document.fonts) return font;
    const imported = this.importedFont(font);
    if (imported) return imported;
    const family = findFont(font)?.css ?? font;
    const spec = `${style} ${weight} 64px "${family.replace(/["\\]/g, '')}"`;
    const chars = [...new Set(text)].sort().join('');
    const key = `${spec}|${chars}`;
    if (!this.cssFonts.has(key)) {
      if (this.cssFonts.size > 4000) this.cssFonts.clear();
      this.cssFonts.add(key);
      // false only for @font-face families whose files (per writing system) are not loaded yet
      if (chars && !document.fonts.check(spec, chars)) this.trackFont(document.fonts.load(spec, chars).then(() => CanvasTextMetrics.clearMetrics()));
    }
    return family;
  }

  /** Register a font asset as a CSS font face; returns the family to use. */
  private importedFont(id: string): string | null {
    const asset = this.assets.get(id);
    if (!asset || asset.kind !== 'font') return null;
    const family = `nexus-font-${id}`;
    if (!this.fonts.has(id) && typeof FontFace !== 'undefined') {
      const promise = this.trackFont(
        (async () => {
          const url = await this.url(id)!;
          // one file provides every weight: no synthetic bold, and variable fonts keep their axis
          const face = new FontFace(family, `url(${JSON.stringify(url)})`, { weight: '1 1000' });
          await face.load();
          (document.fonts as unknown as { add(f: FontFace): void }).add(face);
          CanvasTextMetrics.clearMetrics();
          return face;
        })(),
      );
      const e: Entry<FontFace> = { promise };
      promise.then((v) => (e.value = v), (err) => (e.error = String(err)));
      this.fonts.set(id, e);
    }
    return family;
  }

  /** Follow a load started elsewhere (3D fonts, models) so `busy` and `idle` include it. */
  follow<T>(p: Promise<T>): Promise<T> {
    return this.track(p);
  }

  /** Load all pictures again when they are needed. */
  dropPictures(): void {
    for (const id of [...this.textures.keys()]) this.dropPicture(id);
  }

  private dropPicture(id: string): void {
    for (const e of this.textures.get(id)?.values() ?? []) e.value?.destroy(true);
    this.textures.delete(id);
  }

  evict(id: string): void {
    this.dropPicture(id);
    this.buffers.delete(id);
    this.audio.delete(id);
    this.fonts.delete(id);
    this.urls.delete(id);
  }

  destroy(): void {
    this.dropPictures();
  }
}

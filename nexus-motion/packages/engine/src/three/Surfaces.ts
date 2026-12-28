/**
 * What is on 3D objects: images, videos and compositions as textures of Three.js.
 * It has a graphics context of its own, so every picture goes over there on a canvas.
 */
import type { Texture as PixiTexture } from 'pixi.js';
import type * as THREE_NS from 'three';
import { Pictures, type NestedCompFactory, type Picture } from '../layers/pictures';
import type { ContentFrame } from '../layers/types';
import type { ThreeModule } from './ThreeHost';

/** Longest side of a texture: of still pictures, and of those that change while somebody works. */
const LARGEST = 4096;
const LARGEST_LIVE = 2048;

/** Whether a picture has transparent parts, seen from a distance. */
function hasHoles(picture: HTMLCanvasElement): boolean {
  const small = document.createElement('canvas');
  small.width = Math.min(128, picture.width);
  small.height = Math.min(128, picture.height);
  const g = small.getContext('2d', { willReadFrequently: true })!;
  g.imageSmoothingQuality = 'high';
  g.drawImage(picture, 0, 0, small.width, small.height);
  const { data } = g.getImageData(0, 0, small.width, small.height);
  for (let i = 3; i < data.length; i += 4) if (data[i] < 250) return true;
  return false;
}

export class Surface {
  /** What is behind the object can be seen through it. */
  open = false;
  private readonly canvas = document.createElement('canvas');
  /** One that ends at its edges, and one that goes on around round objects. */
  private flat: THREE_NS.CanvasTexture | null = null;
  private round: THREE_NS.CanvasTexture | null = null;
  private shown: { texture: PixiTexture; stamp: number } | null = null;

  constructor(private readonly T: ThreeModule) {}

  /** True if something else is to be seen now. */
  show(picture: Picture, { services }: ContentFrame): boolean {
    const { texture, stamp } = picture;
    if (this.shown?.texture === texture && this.shown.stamp === stamp) return false;
    this.shown = { texture, stamp };
    const { canvas } = this;
    const before = [canvas.width, canvas.height];
    const { resource, pixelWidth, pixelHeight } = texture.source;
    if (resource) {
      const k = Math.min(1, (picture.open === null || services.offline ? LARGEST : LARGEST_LIVE) / Math.max(pixelWidth, pixelHeight, 1));
      const [w, h] = [pixelWidth, pixelHeight].map((n) => Math.max(1, Math.round(n * k)));
      if (canvas.width !== w || canvas.height !== h) Object.assign(canvas, { width: w, height: h });
      const g = canvas.getContext('2d')!;
      g.clearRect(0, 0, w, h);
      g.drawImage(resource as CanvasImageSource, 0, 0, w, h);
    } else services.copy(texture, canvas);
    this.open = picture.open ?? hasHoles(canvas);
    const resized = canvas.width !== before[0] || canvas.height !== before[1];
    for (const t of [this.flat, this.round]) {
      if (!t) continue;
      if (resized) t.dispose();
      t.needsUpdate = true;
    }
    return true;
  }

  /** The texture, once there is something to see. */
  texture(around: boolean): THREE_NS.Texture | null {
    if (!this.shown) return null;
    return around ? (this.round ??= this.make(true)) : (this.flat ??= this.make(false));
  }

  private make(around: boolean): THREE_NS.CanvasTexture {
    const { T } = this;
    const texture = new T.CanvasTexture(this.canvas);
    texture.colorSpace = T.SRGBColorSpace;
    texture.anisotropy = 8;
    if (around) texture.wrapS = T.RepeatWrapping;
    return texture;
  }

  dispose(): void {
    this.flat?.dispose();
    this.round?.dispose();
  }
}

/** What the objects of one 3D layer are covered with, by the id of the file or composition. */
export class Surfaces {
  /** Changes whenever something else is to be seen on one of them. */
  version = 0;
  private readonly all = new Map<string, Surface>();
  private readonly pictures: Pictures;

  constructor(factory: NestedCompFactory) {
    this.pictures = new Pictures(factory);
  }

  /** Bring those that are needed up to date, and let go of the others. */
  update(ids: ReadonlySet<string>, time: number, frame: ContentFrame, T: ThreeModule): void {
    for (const id of ids) {
      const picture = this.pictures.at(id, time, frame);
      let surface = this.all.get(id);
      if (!picture) {
        // the last picture stays while another one loads, unless there will be none
        if (surface && this.pictures.problem(id, frame)) this.drop(id, surface);
        continue;
      }
      if (!surface) this.all.set(id, (surface = new Surface(T)));
      if (surface.show(picture, frame)) this.version++;
    }
    for (const [id, surface] of this.all) if (!ids.has(id)) this.drop(id, surface);
    this.pictures.sweep();
  }

  get(id: string): Surface | null {
    return this.all.get(id) ?? null;
  }

  /** Why a picture cannot be seen. */
  problem(id: string, frame: ContentFrame): string | null {
    return this.pictures.problem(id, frame);
  }

  private drop(id: string, surface: Surface): void {
    surface.dispose();
    this.all.delete(id);
    this.version++;
  }

  /** Make all textures again: the graphics driver has lost them. */
  forget(): void {
    for (const [id, surface] of this.all) this.drop(id, surface);
  }

  destroy(): void {
    this.forget();
    this.pictures.destroy();
  }
}

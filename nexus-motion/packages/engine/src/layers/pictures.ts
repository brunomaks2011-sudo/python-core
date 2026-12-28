/**
 * Pictures that are part of a layer without being a layer: what is on a 3D object, the map of
 * an effect. They are named by the id of an image, a video or a composition. Videos and
 * compositions run along, from their beginning, and start over at their end.
 */
import type { Container, RenderTexture, Texture, TextureSource } from 'pixi.js';
import { findComposition, type Composition, type Vec2 } from '@nexus/core';
import { affordable, targetOfSize } from '../gl/target';
import type { ContentFrame } from './types';
import { repeated, VideoPicture } from './video';

/** What draws a composition: a CompRenderer, which cannot be imported here, because it imports this. */
export interface NestedComp {
  readonly stage: Container;
  update(frame: Pick<ContentFrame, 'project' | 'expressions' | 'viewScale' | 'playing' | 'motionBlur' | 'rootTime'> & { time: number; transparent: boolean }): void;
  destroy(): void;
}

/** `within`: the compositions around it, from the outside in. */
export type NestedCompFactory = (compId: string, within: readonly string[]) => NestedComp;

/** Compositions in compositions, at most. */
const DEEPEST = 12;

/** A composition as a texture. */
export class CompPicture {
  texture: RenderTexture | null = null;
  private nested: NestedComp | null = null;
  private compId = '';

  constructor(private readonly factory: NestedCompFactory) {}

  /** Null where a composition would be inside of itself. */
  draw(comp: Composition, time: number, resolution: number, transparent: boolean, frame: ContentFrame): RenderTexture | null {
    if (frame.within.includes(comp.id) || frame.within.length > DEEPEST) return null;
    if (comp.id !== this.compId) {
      this.nested?.destroy();
      this.nested = this.factory(comp.id, frame.within);
      this.compId = comp.id;
    }
    this.texture = targetOfSize(this.texture, comp.width * resolution, comp.height * resolution);
    const { project, rootTime, playing, motionBlur, expressions } = frame;
    this.nested!.update({ project, time, rootTime, viewScale: resolution, playing, motionBlur, transparent, expressions });
    frame.services.renderer.render({ container: this.nested!.stage, target: this.texture, clear: true, clearColor: [0, 0, 0, 0] });
    return this.texture;
  }

  destroy(): void {
    this.nested?.destroy();
    this.texture?.destroy(true);
  }
}

export interface Picture {
  texture: Texture;
  /** Its own size. Textures are smaller in a fast preview. */
  size: Vec2;
  /** Changes whenever something else is to be seen in the same texture. */
  stamp: number;
  /** Whether it has transparent parts. Null for images, where nobody has looked yet. */
  open: boolean | null;
}

export class Pictures {
  private readonly videos = new Map<string, VideoPicture>();
  private readonly comps = new Map<string, CompPicture>();
  /** Asked for since the last time that some were let go. */
  private readonly wanted = new Set<string>();
  private drawn = 0;

  constructor(private readonly factory: NestedCompFactory) {}

  /** `time`: how long it has been running. Null as long as there is nothing to see. */
  at(id: string | null | undefined, time: number, frame: ContentFrame): Picture | null {
    const { services, project } = frame;
    if (!id) return null;
    const file = services.assets.get(id);
    const sizeOf = (texture: Texture): Vec2 => [file?.width || texture.width, file?.height || texture.height];
    if (file?.kind === 'image') {
      const texture = services.assets.texture(id);
      return texture && { texture, size: sizeOf(texture), stamp: 0, open: null };
    }
    if (file?.kind === 'video') {
      this.wanted.add(id);
      let video = this.videos.get(id);
      if (!video) this.videos.set(id, (video = new VideoPicture(id)));
      video.follow(time, true, frame);
      const { texture } = video;
      return texture && { texture, size: sizeOf(texture), stamp: video.stamp, open: !!file.transparent };
    }
    const comp = findComposition(project, id);
    if (!comp) return null;
    let picture = this.comps.get(id);
    if (!picture) this.comps.set(id, (picture = new CompPicture(this.factory)));
    const size: Vec2 = [comp.width, comp.height];
    // several effects may ask for it, always at the same time
    if (this.wanted.has(id)) return picture.texture && { texture: picture.texture, size, stamp: this.drawn, open: !!comp.transparent };
    this.wanted.add(id);
    // in its own size. When the frame is larger or smaller than the composition, so is this
    const resolution = affordable(Math.min(2, Math.max(0.1, frame.viewScale)), comp.width, comp.height);
    const texture = picture.draw(comp, repeated(time, comp.duration), resolution, !!comp.transparent, frame);
    return texture && { texture, size, stamp: ++this.drawn, open: !!comp.transparent };
  }

  /** The same for shaders. */
  source(id: string | null | undefined, time: number, frame: ContentFrame): { source: TextureSource; size: Vec2 } | null {
    const picture = this.at(id, time, frame);
    return picture && { source: picture.texture.source, size: picture.size };
  }

  /** What is wrong with a picture that cannot be seen. */
  problem(id: string, frame: ContentFrame): string | null {
    const { services, project } = frame;
    if (!id) return null;
    const file = services.assets.get(id);
    if (file) return this.videos.get(id)?.problem ?? null;
    const comp = findComposition(project, id);
    if (!comp) return 'its file is no longer in the project';
    return frame.within.includes(id) ? `the composition "${comp.name}" would be inside of itself` : null;
  }

  /** Let go of those that were not asked for any more. */
  sweep(): void {
    for (const all of [this.videos, this.comps]) {
      for (const [id, picture] of all) {
        if (this.wanted.has(id)) continue;
        picture.destroy();
        all.delete(id);
      }
    }
    this.wanted.clear();
  }

  destroy(): void {
    this.wanted.clear();
    this.sweep();
  }
}

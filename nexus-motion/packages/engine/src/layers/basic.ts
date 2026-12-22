import { Container, Graphics, Sprite, Texture } from 'pixi.js';
import { parseColor, type PropValue, type Vec2 } from '@nexus/core';
import type { ContentFrame, LayerContent, Rect } from './types';

const num = (v: PropValue | undefined, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const vec = (v: PropValue | undefined, d: Vec2): Vec2 => (Array.isArray(v) && typeof v[0] === 'number' ? [Number(v[0]), Number(v[1])] : d);
export const hexToNum = (c: string) => {
  const rgba = parseColor(c);
  return (Math.round(rgba[0] * 255) << 16) | (Math.round(rgba[1] * 255) << 8) | Math.round(rgba[2] * 255);
};

/** No visual output (null, audio, camera, adjustment). */
export class EmptyContent implements LayerContent {
  readonly view = new Container();
  update(): void {}
  bounds(): Rect {
    return { x: -50, y: -50, width: 100, height: 100 };
  }
  destroy(): void {
    this.view.destroy();
  }
}

/** Group layers: members are attached to `view` by the composition renderer. */
export class GroupContent implements LayerContent {
  readonly view = new Container();
  update(): void {}
  bounds(): Rect {
    const b = this.view.getLocalBounds();
    return b.width > 0 ? { x: b.x, y: b.y, width: b.width, height: b.height } : { x: -50, y: -50, width: 100, height: 100 };
  }
  destroy(): void {
    this.view.removeChildren();
    this.view.destroy();
  }
}

export class SolidContent implements LayerContent {
  readonly view = new Graphics();
  private key = '';
  private size: Vec2 = [0, 0];
  update(frame: ContentFrame): void {
    const size = vec(frame.props.size, [frame.comp.width, frame.comp.height]);
    const color = String(frame.props.color ?? '#1B1F2A');
    const key = `${size}|${color}`;
    if (key === this.key) return;
    this.key = key;
    this.size = size;
    const rgba = parseColor(color);
    this.view.clear().rect(-size[0] / 2, -size[1] / 2, size[0], size[1]).fill({ color: hexToNum(color), alpha: rgba[3] });
  }
  bounds(): Rect {
    return { x: -this.size[0] / 2, y: -this.size[1] / 2, width: this.size[0], height: this.size[1] };
  }
  destroy(): void {
    this.view.destroy();
  }
}

export class ImageContent implements LayerContent {
  readonly view = new Sprite(Texture.EMPTY);
  constructor() {
    this.view.anchor.set(0.5);
  }
  update(frame: ContentFrame): void {
    const { assets } = frame.services;
    const id = frame.layer.source?.assetId;
    const scale = frame.worldScale * frame.viewScale;
    const tex = assets.texture(id, scale);
    // while a drawing is rasterized for another size, the last one stays
    if (tex) this.view.texture = tex;
    else if (id) frame.services.waitFor(assets.textureAsync(id, scale));
    const why = id ? (assets.get(id) ? assets.error(id) : 'its file is no longer in the project') : null;
    frame.services.diagnose(`layer:${frame.layer.id}:media`, why ? `The image cannot be shown: ${why}` : null);
    this.view.tint = hexToNum(String(frame.props.tint ?? '#FFFFFF'));
  }
  bounds(): Rect {
    const w = this.view.texture.width;
    const h = this.view.texture.height;
    return { x: -w / 2, y: -h / 2, width: w, height: h };
  }
  destroy(): void {
    this.view.destroy();
  }
}

import { Container, Graphics, Sprite, Text, TextStyle, Texture } from 'pixi.js';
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
    const tex = frame.services.assets.texture(frame.layer.source?.assetId);
    if (tex && this.view.texture !== tex) this.view.texture = tex;
    if (!tex && frame.layer.source?.assetId) {
      const p = frame.services.assets.textureAsync(frame.layer.source.assetId);
      frame.services.waitFor(p);
    }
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

function applyCase(text: string, mode: string): string {
  if (mode === 'upper') return text.toUpperCase();
  if (mode === 'lower') return text.toLowerCase();
  return text;
}

/** Typewriter reveal by characters, words or lines. */
export function revealText(text: string, amount: number, mode: string): string {
  const a = Math.max(0, Math.min(1, amount));
  if (a >= 1) return text;
  if (a <= 0) return '';
  if (mode === 'words') {
    const parts = text.split(/(\s+)/);
    const words = parts.filter((x) => x.trim()).length;
    let keep = Math.round(words * a);
    let out = '';
    for (const part of parts) {
      if (part.trim()) {
        if (keep <= 0) break;
        keep--;
      }
      out += part;
    }
    return out.trimEnd();
  }
  if (mode === 'lines') {
    const lines = text.split('\n');
    return lines.slice(0, Math.round(lines.length * a)).join('\n');
  }
  const chars = Array.from(text);
  return chars.slice(0, Math.round(chars.length * a)).join('');
}

export class TextContent implements LayerContent {
  readonly view: Text;
  private key = '';
  private fullBounds: Rect = { x: 0, y: 0, width: 0, height: 0 };
  constructor() {
    this.view = new Text({ text: '', style: new TextStyle({ fill: 0xffffff }) });
    this.view.anchor.set(0.5);
  }
  update(frame: ContentFrame): void {
    const p = frame.props;
    const raw = applyCase(String(p.text ?? ''), String(p.textCase ?? 'none'));
    const family = frame.services.assets.fontFamily(String(p.font || 'Inter'), String(p.fontWeight ?? '700'), String(p.fontStyle ?? 'normal'), raw);
    const shown = revealText(raw, num(p.reveal, 1), String(p.revealMode ?? 'characters'));
    const res = Math.min(4, Math.max(0.5, Math.ceil(frame.viewScale * frame.worldScale * 4) / 4));
    const key = JSON.stringify([shown, family, p.fontSize, p.fontWeight, p.fontStyle, p.align, p.fill, p.letterSpacing, p.lineHeight, p.wrapWidth, p.strokeEnabled, p.stroke, p.strokeWidth, res, frame.services.assets.epoch]);
    if (key === this.key) return;
    this.key = key;
    const fontSize = Math.max(1, num(p.fontSize, 96));
    const fill = parseColor(String(p.fill ?? '#FFFFFF'));
    const wrap = num(p.wrapWidth, 0);
    const style = new TextStyle({
      fontFamily: [...new Set([family, frame.services.assets.fontFamily('Inter', String(p.fontWeight ?? '700'), String(p.fontStyle ?? 'normal'), raw)]), 'Segoe UI', 'Helvetica Neue', 'Arial', 'sans-serif'],
      fontSize,
      fontWeight: String(p.fontWeight ?? '700') as TextStyle['fontWeight'],
      fontStyle: String(p.fontStyle ?? 'normal') as TextStyle['fontStyle'],
      align: String(p.align ?? 'center') as TextStyle['align'],
      fill: { color: hexToNum(String(p.fill ?? '#FFFFFF')), alpha: fill[3] },
      letterSpacing: num(p.letterSpacing, 0),
      lineHeight: fontSize * num(p.lineHeight, 1.15),
      wordWrap: wrap > 0,
      wordWrapWidth: wrap > 0 ? wrap : 100000,
      padding: Math.ceil(fontSize * 0.25),
      stroke: p.strokeEnabled === true ? { color: hexToNum(String(p.stroke ?? '#000000')), width: num(p.strokeWidth, 4), join: 'round' } : undefined,
    });
    this.view.resolution = res;
    this.view.style = style;
    // measure the fully revealed text so the anchor doesn't drift during reveal
    this.view.text = raw;
    const full = this.view.getLocalBounds();
    const fullW = full.width;
    const fullH = full.height;
    this.view.text = shown;
    // The layer's position is the point the text is aligned to: its left edge, middle or right edge.
    const x = p.align === 'left' ? 0 : p.align === 'right' ? -fullW : -fullW / 2;
    // Prefix reveal positioned from the full block's top-left keeps glyphs where they end up.
    this.view.anchor.set(0, 0);
    this.view.position.set(x, -fullH / 2);
    this.fullBounds = { x, y: -fullH / 2, width: fullW, height: fullH };
  }
  bounds(): Rect {
    return this.fullBounds;
  }
  destroy(): void {
    this.view.destroy();
  }
}

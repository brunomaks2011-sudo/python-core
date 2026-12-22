/**
 * Rasterizes a layer's mask stack (add / subtract / intersect, feather, opacity, invert)
 * into an alpha texture in layer space using Canvas2D compositing. The texture is only
 * redrawn when the evaluated masks change.
 */
import { Sprite, Texture } from 'pixi.js';
import { pathToSvg, type EvaluatedMask } from '@nexus/core';
import type { Rect } from '../layers/types';

const MAX_DIM = 4096;

export class MaskRaster {
  readonly sprite = new Sprite(Texture.EMPTY);
  private canvas = document.createElement('canvas');
  private ctx = this.canvas.getContext('2d')!;
  private tmp = document.createElement('canvas');
  private tctx = this.tmp.getContext('2d')!;
  private texture: Texture | null = null;
  private key = '';

  /** Returns false when no mask is active. */
  update(masks: EvaluatedMask[], bounds: Rect, resolution: number): boolean {
    const active = masks.filter((m) => m.mode !== 'none');
    if (!active.length) return false;
    const pad = Math.max(0, ...active.map((m) => m.feather)) + 2;
    const x0 = bounds.x - pad;
    const y0 = bounds.y - pad;
    const w = Math.max(1, bounds.width + pad * 2);
    const h = Math.max(1, bounds.height + pad * 2);
    let res = Math.max(0.05, resolution);
    if (w * res > MAX_DIM) res = MAX_DIM / w;
    if (h * res > MAX_DIM) res = Math.min(res, MAX_DIM / h);
    if (res > 0.1) res = Math.round(res * 100) / 100;
    const key = JSON.stringify([active, x0, y0, w, h, res]);
    if (key === this.key && this.texture) return true;
    this.key = key;
    const W = Math.max(1, Math.ceil(w * res));
    const H = Math.max(1, Math.ceil(h * res));
    if (this.canvas.width !== W || this.canvas.height !== H) {
      this.canvas.width = this.tmp.width = W;
      this.canvas.height = this.tmp.height = H;
      this.texture?.destroy(true);
      this.texture = null;
    }
    const ctx = this.ctx;
    const tctx = this.tctx;
    const toLocal = (c: CanvasRenderingContext2D) => c.setTransform(res, 0, 0, res, -x0 * res, -y0 * res);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, W, H);
    if (active[0].mode !== 'add') {
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, W, H);
    }
    for (const m of active) {
      // draw this mask into tmp (white, with opacity/feather/invert)
      tctx.setTransform(1, 0, 0, 1, 0, 0);
      tctx.globalCompositeOperation = 'source-over';
      tctx.filter = 'none';
      tctx.clearRect(0, 0, W, H);
      const path = new Path2D(pathToSvg(m.path));
      const blur = m.feather > 0 ? `blur(${(m.feather * res) / 2}px)` : 'none';
      toLocal(tctx);
      tctx.fillStyle = '#fff';
      if (m.inverted) {
        tctx.setTransform(1, 0, 0, 1, 0, 0);
        tctx.fillRect(0, 0, W, H);
        toLocal(tctx);
        tctx.globalCompositeOperation = 'destination-out';
        tctx.filter = blur;
        tctx.fill(path);
      } else {
        tctx.filter = blur;
        tctx.fill(path);
      }
      ctx.globalAlpha = Math.max(0, Math.min(1, m.opacity));
      ctx.globalCompositeOperation = m.mode === 'subtract' ? 'destination-out' : m.mode === 'intersect' ? 'destination-in' : 'source-over';
      if (m.mode === 'intersect' && m.opacity < 1) {
        // partially transparent intersect keeps a fraction of what lies outside
        ctx.globalAlpha = 1;
        tctx.setTransform(1, 0, 0, 1, 0, 0);
        tctx.filter = 'none';
        tctx.globalCompositeOperation = 'source-over';
        tctx.globalAlpha = 1 - m.opacity;
        tctx.fillRect(0, 0, W, H);
        tctx.globalAlpha = 1;
      }
      ctx.drawImage(this.tmp, 0, 0);
      ctx.globalAlpha = 1;
    }
    ctx.globalCompositeOperation = 'source-over';
    if (!this.texture) {
      this.texture = Texture.from(this.canvas);
      this.sprite.texture = this.texture;
    } else this.texture.source.update();
    this.sprite.position.set(x0, y0);
    this.sprite.scale.set(1 / res);
    return true;
  }

  get textureSource() {
    return this.texture?.source ?? null;
  }

  destroy(): void {
    this.sprite.destroy();
    this.texture?.destroy(true);
  }
}

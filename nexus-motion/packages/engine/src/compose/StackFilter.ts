/**
 * One filter per layer that runs the layer's effect chain and then a composite pass
 * applying opacity and the layer blend mode. Non-native blend modes read the backdrop
 * (Pixi back buffer) and implement the W3C compositing formulas, so all 24 modes work,
 * including hue/saturation/color/luminosity. Adjustment layers use the same pass to mix
 * the processed result with the untouched input by opacity (and an optional mask).
 */
import { Filter, RendererType, Texture, TexturePool, type FilterSystem, type RenderSurface, type TextureSource } from 'pixi.js';
import type { BlendMode } from '@nexus/core';
import { ShaderFilter } from '../gl/filters';
import { SHADERS } from '../effects/shaders';

const MODE_INDEX: Partial<Record<BlendMode, number>> = {
  add: 1, multiply: 2, screen: 3, overlay: 4, darken: 5, lighten: 6, 'color-dodge': 7, 'color-burn': 8, 'hard-light': 9,
  'soft-light': 10, difference: 11, exclusion: 12, hue: 13, saturation: 14, color: 15, luminosity: 16, subtract: 17,
  divide: 18, 'linear-burn': 19, 'linear-light': 20, 'vivid-light': 21, 'pin-light': 22, 'hard-mix': 23,
};
const NATIVE = new Set<BlendMode>(['normal', 'add', 'multiply', 'screen']);

export interface StackConfig {
  opacity: number;
  blend: BlendMode;
  /** Adjustment layer: mix processed with original by opacity instead of blending. */
  adjustment?: boolean;
  mask?: TextureSource | null;
}

export class StackFilter extends Filter {
  private effects: Filter[] = [];
  private readonly composite: ShaderFilter;
  private needsComposite = true;

  constructor() {
    super({ compatibleRenderers: RendererType.WEBGL, resources: {}, resolution: 'inherit' });
    this.composite = new ShaderFilter(
      SHADERS.composite,
      { uOpacity: { type: 'f32', value: 1 }, uMode: { type: 'i32', value: 0 }, uUseBack: { type: 'f32', value: 0 }, uMixOriginal: { type: 'f32', value: 0 }, uUseMask: { type: 'f32', value: 0 } },
      // blendRequired registers the `uBackTexture` binding (global filter group, slot 3); without
      // it the sampler falls back to texture unit 0 and reads the layer itself.
      { textures: { uOriginal: Texture.EMPTY.source, uMaskTex: Texture.WHITE.source }, name: 'nexus-composite', blendRequired: true },
    );
  }

  configure(effects: Filter[], cfg: StackConfig): void {
    this.effects = effects.filter((f) => f.enabled);
    let pad = 0;
    for (const f of this.effects) pad += f.padding;
    this.padding = Math.ceil(pad);
    const c = this.composite;
    c.set('uOpacity', Math.max(0, Math.min(1, cfg.opacity)));
    c.set('uMixOriginal', cfg.adjustment ? 1 : 0);
    c.set('uUseMask', cfg.mask ? 1 : 0);
    if (cfg.mask) c.setTexture('uMaskTex', cfg.mask);
    if (cfg.adjustment || NATIVE.has(cfg.blend)) {
      this.blendMode = cfg.adjustment ? 'normal' : (cfg.blend as 'normal' | 'add' | 'multiply' | 'screen');
      this.blendRequired = false;
      c.set('uUseBack', 0);
      c.set('uMode', 0);
    } else {
      this.blendMode = 'normal';
      this.blendRequired = true;
      c.set('uUseBack', 1);
      c.set('uMode', MODE_INDEX[cfg.blend] ?? 0);
    }
    this.needsComposite = cfg.adjustment || cfg.opacity < 0.9999 || this.blendRequired || this.effects.length === 0;
  }

  override apply(filterManager: FilterSystem, input: Texture, output: RenderSurface, clearMode: boolean): void {
    const temps: Texture[] = [];
    let src = input;
    const n = this.effects.length;
    for (let i = 0; i < n; i++) {
      const f = this.effects[i];
      const last = i === n - 1 && !this.needsComposite;
      if (last) {
        const prev = f.blendMode;
        f.blendMode = this.blendMode;
        f.apply(filterManager, src, output, clearMode);
        f.blendMode = prev;
        for (const t of temps) TexturePool.returnTexture(t);
        return;
      }
      const dst = TexturePool.getSameSizeTexture(input);
      f.apply(filterManager, src, dst, true);
      temps.push(dst);
      src = dst;
    }
    this.composite.setTexture('uOriginal', input.source);
    this.composite.blendMode = this.blendMode;
    filterManager.applyFilter(this.composite, src, output, clearMode);
    // don't keep a pooled texture bound after the pass
    this.composite.setTexture('uOriginal', Texture.EMPTY.source);
    for (const t of temps) TexturePool.returnTexture(t);
  }

  override destroy(destroyPrograms = false): void {
    this.composite.destroy(destroyPrograms);
    this.effects = [];
    super.destroy(destroyPrograms);
  }
}

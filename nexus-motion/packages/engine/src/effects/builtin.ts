/**
 * Effect implementations: map each effect type of the core catalog to Pixi filters.
 * Instances are cached per effect id and updated every frame with evaluated params.
 */
import { BlurFilter, ColorMatrixFilter, type Filter, type TextureSource, Texture } from 'pixi.js';
import { AdvancedBloomFilter } from 'pixi-filters/advanced-bloom';
import { CRTFilter } from 'pixi-filters/crt';
import { DropShadowFilter } from 'pixi-filters/drop-shadow';
import { GlowFilter } from 'pixi-filters/glow';
import { MotionBlurFilter } from 'pixi-filters/motion-blur';
import { OldFilmFilter } from 'pixi-filters/old-film';
import { OutlineFilter } from 'pixi-filters/outline';
import { TiltShiftFilter } from 'pixi-filters/tilt-shift';
import { colorToNumber, degToRad, hash01, type PropValue } from '@nexus/core';
import { ShaderFilter, type UniformSpec } from '../gl/filters';
import { SHADERS } from './shaders';
import { createCustomEffect } from './custom';

export interface EffectFrame {
  /** Composition time in seconds. */
  time: number;
  fps: number;
  /** Multiply layer-space pixel params by this to get filter pixels. */
  pixelScale: number;
  /** Approximate filtered area in filter pixels (used for normalized → px conversions). */
  areaW: number;
  areaH: number;
  textureFor(assetId: string | null | undefined): TextureSource | null;
}

export interface EffectInstance {
  filters: Filter[];
  update(p: Record<string, PropValue>, f: EffectFrame): void;
  destroy?(): void;
  /** Compile/configuration problem to surface in the UI. */
  error?: string | null;
}

interface EffectImpl {
  create(p: Record<string, PropValue>, f: EffectFrame): EffectInstance;
  /** Values that require rebuilding the filter when they change. */
  key?(p: Record<string, PropValue>, f: EffectFrame): string;
}

const num = (v: PropValue | undefined, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'boolean' ? (v ? 1 : 0) : d);
const vec = (v: PropValue | undefined, d: [number, number] = [0, 0]): [number, number] => (Array.isArray(v) && typeof v[0] === 'number' ? [Number(v[0]), Number(v[1] ?? 0)] : d);
const str = (v: PropValue | undefined, d = '') => (typeof v === 'string' ? v : d);
const bool = (v: PropValue | undefined) => v === true || v === 1;
const f32 = (value = 0) => ({ type: 'f32' as const, value });
const v2 = (value: number[] = [0, 0]) => ({ type: 'vec2<f32>' as const, value });
const v3 = (value: number[] = [0, 0, 0]) => ({ type: 'vec3<f32>' as const, value });

/** Build an effect from one of our GLSL shaders with a param→uniform mapping. */
function glsl(name: keyof typeof SHADERS, spec: UniformSpec, apply: (s: ShaderFilter, p: Record<string, PropValue>, f: EffectFrame) => void, padding?: (p: Record<string, PropValue>, f: EffectFrame) => number): EffectImpl {
  return {
    create(p, f) {
      const filter = new ShaderFilter(SHADERS[name], spec, { name: `nexus-${name}` });
      return {
        filters: [filter],
        update(pp, ff) {
          apply(filter, pp, ff);
          if (padding) filter.padding = Math.ceil(Math.max(0, padding(pp, ff)));
        },
      };
    },
  };
}

// Kawase blurs (bloom, shadow) fall off in steps: the outermost one has 1 / 2^passes of the light
const BLOOM_PASSES = 8;
const SHADOW_PASSES = 7;
/** How far such a blur spreads: every pass adds its own offset. */
const reach = (blur: number, passes: number) => (blur * (passes + 1) + passes) / 2;

const seedFor = (f: EffectFrame, rate = 24) => Math.floor(f.time * rate) * 0.6180339 % 1000;

export const EFFECT_IMPLS: Record<string, EffectImpl> = {
  blur: {
    key: (p) => `${num(p.quality, 4)}`,
    create(p) {
      const filter = new BlurFilter({ strength: 0, quality: Math.max(1, Math.round(num(p.quality, 4))), kernelSize: 9 });
      filter.repeatEdgePixels = false;
      return {
        filters: [filter],
        update(pp, f) {
          const s = Math.max(0, num(pp.amount)) * f.pixelScale * 0.5;
          const dims = str(pp.dimensions, 'both');
          filter.strengthX = dims === 'vertical' ? 0 : s;
          filter.strengthY = dims === 'horizontal' ? 0 : s;
          // sigma is 1.9 strengths; Pixi's own padding ends at one sigma, which shows as an edge
          filter.padding = Math.ceil(s * 5.7);
          filter.enabled = s > 0.01;
        },
      };
    },
  },
  directionalBlur: {
    create() {
      const filter = new MotionBlurFilter({ velocity: [0, 0], kernelSize: 25 });
      return {
        filters: [filter],
        update(p, f) {
          const a = degToRad(num(p.angle));
          const d = num(p.distance, 30) * f.pixelScale;
          filter.velocity = { x: Math.cos(a) * d, y: Math.sin(a) * d };
          filter.padding = Math.ceil(d);
          filter.enabled = d > 0.1;
        },
      };
    },
  },
  radialBlur: glsl('radialBlur', { uAngle: f32(), uCenter: v2([0.5, 0.5]), uRadius: f32(-1) }, (s, p, f) => {
    s.set('uAngle', degToRad(num(p.angle, 20)));
    s.set('uCenter', vec(p.center, [0.5, 0.5]));
    s.set('uRadius', num(p.radius, -1) > 0 ? num(p.radius) * f.pixelScale : -1);
  }),
  zoomBlur: glsl(
    'zoomBlur',
    { uStrength: f32(0.15), uCenter: v2([0.5, 0.5]), uInner: f32(0) },
    (s, p, f) => {
      s.set('uStrength', num(p.strength, 0.15));
      s.set('uCenter', vec(p.center, [0.5, 0.5]));
      s.set('uInner', num(p.innerRadius) * f.pixelScale);
    },
    // samples run toward the center, so edges smear outward by R·s/(1−s)
    (p, f) => {
      const k = Math.min(0.9, Math.max(0, num(p.strength, 0.15)));
      return Math.min(1500, (Math.max(f.areaW, f.areaH) / 2) * (k / (1 - k)));
    },
  ),
  tiltShift: {
    create() {
      const filter = new TiltShiftFilter({ blur: 60, gradientBlur: 600 });
      return {
        filters: [filter],
        update(p, f) {
          const st = vec(p.start, [0, 0.5]);
          const en = vec(p.end, [1, 0.5]);
          filter.blur = num(p.blur, 60) * f.pixelScale;
          filter.gradientBlur = num(p.gradientBlur, 600) * f.pixelScale;
          filter.start = { x: st[0] * f.areaW, y: st[1] * f.areaH };
          filter.end = { x: en[0] * f.areaW, y: en[1] * f.areaH };
        },
      };
    },
  },
  sharpen: glsl('sharpen', { uAmount: f32(0.5) }, (s, p) => s.set('uAmount', num(p.amount, 0.5))),

  glow: {
    key: (p, f) => `${Math.max(1, Math.round(num(p.distance, 18) * Math.min(4, f.pixelScale)))}`,
    create(p, f) {
      const distance = Math.max(1, Math.round(num(p.distance, 18) * Math.min(4, f.pixelScale)));
      const filter = new GlowFilter({ distance, outerStrength: 2, innerStrength: 0, color: 0x00e5ff, quality: 0.25, alpha: 1 });
      return {
        filters: [filter],
        update(pp) {
          filter.outerStrength = num(pp.outerStrength, 2.5);
          filter.innerStrength = num(pp.innerStrength, 0);
          filter.color = colorToNumber(str(pp.color, '#00E5FF'));
          filter.alpha = num(pp.alpha, 1);
          filter.knockout = bool(pp.knockout);
        },
      };
    },
  },
  bloom: {
    create() {
      const filter = new AdvancedBloomFilter({ threshold: 0.45, bloomScale: 1.4, brightness: 1, blur: 10, quality: BLOOM_PASSES });
      return {
        filters: [filter],
        update(p, f) {
          filter.threshold = num(p.threshold, 0.45);
          filter.bloomScale = num(p.intensity, 1.4);
          filter.brightness = num(p.brightness, 1);
          filter.blur = Math.max(0, num(p.blur, 10) * f.pixelScale);
          filter.padding = Math.ceil(reach(filter.blur, BLOOM_PASSES));
        },
      };
    },
  },
  dropShadow: {
    create() {
      const filter = new DropShadowFilter({ offset: { x: 10, y: 14 }, color: 0, alpha: 0.55, blur: 8, quality: SHADOW_PASSES });
      return {
        filters: [filter],
        update(p, f) {
          const o = vec(p.offset, [10, 14]);
          filter.offset = { x: o[0] * f.pixelScale, y: o[1] * f.pixelScale };
          filter.color = colorToNumber(str(p.color, '#000000'));
          filter.alpha = num(p.alpha, 0.55);
          filter.blur = Math.max(0, num(p.blur, 8) * f.pixelScale);
          filter.shadowOnly = bool(p.shadowOnly);
          filter.padding = Math.ceil(Math.max(Math.abs(o[0]), Math.abs(o[1])) * f.pixelScale + reach(filter.blur, SHADOW_PASSES));
        },
      };
    },
  },
  lightRays: glsl(
    'lightRays',
    { uAngle: f32(0.52), uParallel: f32(1), uCenter: v2([0.5, 0.5]), uGain: f32(0.55), uDetail: f32(2.6), uAlpha: f32(1), uTime: f32(0), uColor: v3([1, 0.96, 0.84]) },
    (s, p, f) => {
      s.set('uAngle', degToRad(num(p.angle, 30)));
      s.set('uParallel', bool(p.parallel ?? true));
      s.set('uCenter', vec(p.center, [0.5, 0.5]));
      s.set('uGain', num(p.gain, 0.55));
      s.set('uDetail', num(p.lacunarity, 2.6));
      s.set('uAlpha', num(p.alpha, 1));
      s.set('uTime', f.time * num(p.speed, 0.3));
      s.set('uColor', str(p.color, '#FFF4D6'));
    },
  ),
  lensFlare: glsl('lensFlare', { uCenter: v2([0.5, 0.5]), uIntensity: f32(1), uColor: v3([1, 0.8, 0.5]), uStreak: f32(0.6) }, (s, p) => {
    s.set('uCenter', vec(p.center, [0.5, 0.5]));
    s.set('uIntensity', num(p.intensity, 1));
    s.set('uColor', str(p.color, '#FFD38A'));
    s.set('uStreak', num(p.streak, 0.6));
  }),
  outline: {
    create() {
      const filter = new OutlineFilter({ thickness: 4, color: 0xffffff, alpha: 1, quality: 0.15 });
      return {
        filters: [filter],
        update(p, f) {
          filter.thickness = Math.max(0, num(p.thickness, 4) * f.pixelScale);
          filter.color = colorToNumber(str(p.color, '#FFFFFF'));
          filter.alpha = num(p.alpha, 1);
          filter.enabled = filter.thickness > 0.01;
        },
      };
    },
  },

  colorGrade: glsl(
    'colorGrade',
    { uExposure: f32(), uContrast: f32(1), uSaturation: f32(1), uVibrance: f32(), uTemperature: f32(), uTint: f32(), uLift: v3([0.5, 0.5, 0.5]), uGamma: v3([0.5, 0.5, 0.5]), uGain: v3([0.5, 0.5, 0.5]), uMix: f32(1) },
    (s, p) => {
      s.set('uExposure', num(p.exposure));
      s.set('uContrast', num(p.contrast, 1));
      s.set('uSaturation', num(p.saturation, 1));
      s.set('uVibrance', num(p.vibrance));
      s.set('uTemperature', num(p.temperature));
      s.set('uTint', num(p.tint));
      s.set('uLift', str(p.lift, '#808080'));
      s.set('uGamma', str(p.gamma, '#808080'));
      s.set('uGain', str(p.gain, '#808080'));
      s.set('uMix', num(p.mix, 1));
    },
  ),
  hueSaturation: glsl('hueSaturation', { uHue: f32(), uSaturation: f32(), uLightness: f32(), uColorize: f32(), uMix: f32(1) }, (s, p) => {
    s.set('uHue', num(p.hue));
    s.set('uSaturation', num(p.saturation));
    s.set('uLightness', num(p.lightness));
    s.set('uColorize', bool(p.colorize));
    s.set('uMix', num(p.alpha, 1));
  }),
  fill: glsl('fill', { uColor: v3([0.5, 0.3, 1]), uAlpha: f32(1) }, (s, p) => {
    s.set('uColor', str(p.color, '#7C4DFF'));
    s.set('uAlpha', num(p.alpha, 1));
  }),
  colorLook: {
    key: (p) => str(p.look, 'grayscale'),
    create(p) {
      const filter = new ColorMatrixFilter();
      const look = str(p.look, 'grayscale');
      switch (look) {
        case 'sepia': filter.sepia(false); break;
        case 'vintage': filter.vintage(false); break;
        case 'polaroid': filter.polaroid(false); break;
        case 'kodachrome': filter.kodachrome(false); break;
        case 'technicolor': filter.technicolor(false); break;
        case 'negative': filter.negative(false); break;
        case 'night': filter.night(0.3, false); break;
        case 'lsd': filter.lsd(false); break;
        // greyscale(scale) sums the channels (scale 1 = overexposed); desaturate keeps luminance
        default: filter.desaturate();
      }
      return {
        filters: [filter],
        update(pp) {
          filter.alpha = num(pp.amount, 1);
        },
      };
    },
  },
  gradientMap: glsl('gradientMap', { uShadows: v3(), uMidtones: v3([0.5, 0.5, 0.5]), uHighlights: v3([1, 1, 1]), uMix: f32(1) }, (s, p) => {
    s.set('uShadows', str(p.shadows, '#120A3A'));
    s.set('uMidtones', str(p.midtones, '#C1279B'));
    s.set('uHighlights', str(p.highlights, '#FFE6A8'));
    s.set('uMix', num(p.mix, 1));
  }),
  vignette: glsl('vignette', { uAmount: f32(0.6), uSize: f32(0.55), uSoftness: f32(0.45), uColor: v3() }, (s, p) => {
    s.set('uAmount', num(p.amount, 0.6));
    s.set('uSize', num(p.size, 0.55));
    s.set('uSoftness', Math.max(0.01, num(p.softness, 0.45)));
    s.set('uColor', str(p.color, '#000000'));
  }),
  levels: glsl('levels', { uInBlack: f32(0), uInWhite: f32(1), uGamma: f32(1), uOutBlack: f32(0), uOutWhite: f32(1) }, (s, p) => {
    s.set('uInBlack', num(p.inBlack, 0));
    s.set('uInWhite', num(p.inWhite, 1));
    s.set('uGamma', num(p.gamma, 1));
    s.set('uOutBlack', num(p.outBlack, 0));
    s.set('uOutWhite', num(p.outWhite, 1));
  }),

  chromaticAberration: glsl(
    'chromaticAberration',
    { uAmount: f32(6), uRadial: f32(1), uAngle: f32(0) },
    (s, p, f) => {
      s.set('uAmount', num(p.amount, 6) * f.pixelScale);
      s.set('uRadial', bool(p.radial));
      s.set('uAngle', degToRad(num(p.angle)));
    },
    (p, f) => num(p.amount, 6) * f.pixelScale,
  ),
  turbulentDisplace: glsl(
    'turbulentDisplace',
    { uAmount: f32(24), uSize: f32(120), uComplexity: f32(3), uEvolution: f32(0), uSeed: f32(1) },
    (s, p, f) => {
      s.set('uAmount', num(p.amount, 24) * f.pixelScale);
      s.set('uSize', Math.max(1, num(p.size, 120) * f.pixelScale));
      s.set('uComplexity', num(p.complexity, 3));
      s.set('uEvolution', f.time * num(p.evolution, 0.6));
      s.set('uSeed', num(p.seed, 1));
    },
    (p, f) => num(p.amount, 24) * f.pixelScale,
  ),
  displacementMap: {
    create() {
      const filter = new ShaderFilter(SHADERS.displacementMap, { uScale: v2([30, 30]), uOffset: v2(), uHasMap: f32(0) }, { textures: { uMap: Texture.WHITE.source }, name: 'nexus-displace' });
      return {
        filters: [filter],
        update(p, f) {
          const src = f.textureFor(typeof p.map === 'string' ? p.map : null);
          if (src) {
            src.addressMode = 'repeat';
            filter.setTexture('uMap', src);
          }
          filter.set('uHasMap', src ? 1 : 0);
          const sc = vec(p.scale, [30, 30]);
          filter.set('uScale', [sc[0] * f.pixelScale, sc[1] * f.pixelScale]);
          filter.set('uOffset', vec(p.offset));
          filter.padding = Math.ceil(Math.max(Math.abs(sc[0]), Math.abs(sc[1])) * f.pixelScale);
        },
      };
    },
  },
  waveWarp: glsl(
    'waveWarp',
    { uAmplitude: f32(12), uWavelength: f32(90), uDirection: f32(0), uPhase: f32(0) },
    (s, p, f) => {
      s.set('uAmplitude', num(p.amplitude, 12) * f.pixelScale);
      s.set('uWavelength', Math.max(1, num(p.wavelength, 90) * f.pixelScale));
      s.set('uDirection', degToRad(num(p.direction, 90)));
      s.set('uPhase', f.time * num(p.speed, 1) * Math.PI * 2);
    },
    (p, f) => Math.abs(num(p.amplitude, 12)) * f.pixelScale,
  ),
  bulge: glsl('bulge', { uCenter: v2([0.5, 0.5]), uRadius: f32(260), uStrength: f32(0.6) }, (s, p, f) => {
    s.set('uCenter', vec(p.center, [0.5, 0.5]));
    s.set('uRadius', num(p.radius, 260) * f.pixelScale);
    s.set('uStrength', num(p.strength, 0.6));
  }),
  twirl: glsl('twirl', { uCenter: v2([0.5, 0.5]), uRadius: f32(300), uAngle: f32(Math.PI) }, (s, p, f) => {
    s.set('uCenter', vec(p.center, [0.5, 0.5]));
    s.set('uRadius', num(p.radius, 300) * f.pixelScale);
    s.set('uAngle', degToRad(num(p.angle, 180)));
  }),
  shockwave: glsl(
    'shockwave',
    { uCenter: v2([0.5, 0.5]), uAmplitude: f32(24), uWavelength: f32(140), uBrightness: f32(1), uRadius: f32(-1), uCurrent: f32(0) },
    (s, p, f) => {
      s.set('uCenter', vec(p.center, [0.5, 0.5]));
      s.set('uAmplitude', num(p.amplitude, 24) * f.pixelScale);
      s.set('uWavelength', Math.max(1, num(p.wavelength, 140) * f.pixelScale));
      s.set('uBrightness', num(p.brightness, 1));
      const r = num(p.radius, -1);
      s.set('uRadius', r > 0 ? r * f.pixelScale : -1);
      s.set('uCurrent', f.time * num(p.speed, 600) * f.pixelScale);
    },
  ),
  lensDistortion: glsl('lensDistortion', { uAmount: f32(0.25), uZoom: f32(1) }, (s, p) => {
    s.set('uAmount', num(p.amount, 0.25));
    s.set('uZoom', Math.max(0.05, num(p.zoom, 1)));
  }),
  pixelate: glsl('pixelate', { uSize: f32(12) }, (s, p, f) => s.set('uSize', Math.max(1, num(p.size, 12) * f.pixelScale))),
  glitch: glsl(
    'glitch',
    { uSlices: f32(10), uOffset: f32(60), uDirection: f32(0), uSeed: f32(0), uRed: v2([6, 0]), uBlue: v2([-6, 0]), uIntensity: f32(1) },
    (s, p, f) => {
      s.set('uSlices', Math.max(2, num(p.slices, 10)));
      s.set('uOffset', num(p.offset, 60) * f.pixelScale);
      s.set('uDirection', degToRad(num(p.direction)));
      const rate = Math.max(0, num(p.rate, 12));
      s.set('uSeed', rate > 0 ? Math.floor(f.time * rate) * 1.618 : 0);
      const r = vec(p.red, [6, 0]);
      const b = vec(p.blue, [-6, 0]);
      s.set('uRed', [r[0] * f.pixelScale, r[1] * f.pixelScale]);
      s.set('uBlue', [b[0] * f.pixelScale, b[1] * f.pixelScale]);
      s.set('uIntensity', num(p.intensity, 1));
    },
    (p, f) => (num(p.offset, 60) + 12) * f.pixelScale,
  ),
  crt: {
    create() {
      const filter = new CRTFilter({ curvature: 2, lineWidth: 2, lineContrast: 0.35, noise: 0.2, vignetting: 0.3, noiseSize: 1 });
      return {
        filters: [filter],
        update(p, f) {
          filter.curvature = num(p.curvature, 2);
          filter.lineWidth = num(p.lineWidth, 2) * f.pixelScale;
          filter.lineContrast = num(p.lineContrast, 0.35);
          filter.noise = num(p.noise, 0.2);
          filter.vignetting = num(p.vignetting, 0.3);
          filter.time = f.time * 10;
          filter.seed = hash01(7, Math.floor(f.time * f.fps));
        },
      };
    },
  },
  filmGrain: glsl('filmGrain', { uAmount: f32(0.12), uSize: f32(1.4), uColored: f32(0), uSeed: f32(0) }, (s, p, f) => {
    s.set('uAmount', num(p.amount, 0.12));
    s.set('uSize', Math.max(0.5, num(p.size, 1.4) * f.pixelScale));
    s.set('uColored', bool(p.colored));
    s.set('uSeed', seedFor(f, f.fps));
  }),
  oldFilm: {
    create() {
      const filter = new OldFilmFilter({ sepia: 0.3, noise: 0.3, scratch: 0.5, scratchDensity: 0.3, vignetting: 0.3 });
      return {
        filters: [filter],
        update(p, f) {
          filter.sepia = num(p.sepia, 0.3);
          filter.noise = num(p.noise, 0.3);
          filter.scratch = num(p.scratch, 0.5);
          filter.scratchDensity = num(p.scratchDensity, 0.3);
          filter.vignetting = num(p.vignetting, 0.3);
          filter.seed = hash01(13, Math.floor(f.time * f.fps));
        },
      };
    },
  },
  noise: glsl('noise', { uAmount: f32(0.25), uSeed: f32(0) }, (s, p, f) => {
    s.set('uAmount', num(p.amount, 0.25));
    s.set('uSeed', bool(p.animated) ? seedFor(f, f.fps) : 0);
  }),
  chromaKey: glsl('chromaKey', { uKey: v3([0, 1, 0]), uSimilarity: f32(0.38), uSmoothness: f32(0.08), uSpill: f32(0.15) }, (s, p) => {
    s.set('uKey', str(p.keyColor, '#00FF00'));
    s.set('uSimilarity', num(p.similarity, 0.38));
    s.set('uSmoothness', num(p.smoothness, 0.08));
    s.set('uSpill', num(p.spill, 0.15));
  }),
  lumaKey: glsl('lumaKey', { uThreshold: f32(0.1), uSoftness: f32(0.1), uInvert: f32(0) }, (s, p) => {
    s.set('uThreshold', num(p.threshold, 0.1));
    s.set('uSoftness', num(p.softness, 0.1));
    s.set('uInvert', bool(p.invert));
  }),
  linearWipe: glsl('linearWipe', { uCompletion: f32(0.5), uAngle: f32(Math.PI / 2), uFeather: f32(0.05) }, (s, p) => {
    s.set('uCompletion', num(p.completion, 0.5));
    s.set('uAngle', degToRad(num(p.angle, 90)));
    s.set('uFeather', num(p.feather, 0.05));
  }),
  radialWipe: glsl('radialWipe', { uCompletion: f32(0.5), uStart: f32(0), uCenter: v2([0.5, 0.5]), uFeather: f32(0.02) }, (s, p) => {
    s.set('uCompletion', num(p.completion, 0.5));
    s.set('uStart', degToRad(num(p.startAngle)));
    s.set('uCenter', vec(p.center, [0.5, 0.5]));
    s.set('uFeather', num(p.feather, 0.02));
  }),
  dissolve: glsl('dissolve', { uCompletion: f32(0.4), uScale: f32(40), uEdgeColor: v3([1, 0.5, 0]), uEdgeWidth: f32(0.06) }, (s, p, f) => {
    s.set('uCompletion', num(p.completion, 0.4));
    s.set('uScale', Math.max(1, num(p.scale, 40) * f.pixelScale));
    s.set('uEdgeColor', str(p.edgeColor, '#FF7A00'));
    s.set('uEdgeWidth', num(p.edgeWidth, 0.06));
  }),
  halftone: glsl('halftone', { uScale: f32(1), uAngle: f32(0), uGray: f32(1) }, (s, p, f) => {
    s.set('uScale', Math.max(0.2, num(p.scale, 1) * f.pixelScale));
    s.set('uAngle', degToRad(num(p.angle, 5)));
    s.set('uGray', bool(p.grayscale));
  }),
  posterize: glsl('posterize', { uLevels: f32(6) }, (s, p) => s.set('uLevels', Math.max(2, num(p.levels, 6)))),
  kaleidoscope: glsl('kaleidoscope', { uSegments: f32(8), uRotation: f32(0), uCenter: v2([0.5, 0.5]) }, (s, p) => {
    s.set('uSegments', Math.max(2, Math.round(num(p.segments, 8))));
    s.set('uRotation', degToRad(num(p.rotation)));
    s.set('uCenter', vec(p.center, [0.5, 0.5]));
  }),
  customShader: {
    key: (p) => str(p.code),
    create(p) {
      return createCustomEffect(str(p.code));
    },
  },
};

/** Plugin hook: register an additional effect implementation (pairs with effectRegistry). */
export function registerEffectImpl(type: string, impl: EffectImpl): () => void {
  EFFECT_IMPLS[type] = impl;
  return () => {
    if (EFFECT_IMPLS[type] === impl) delete EFFECT_IMPLS[type];
  };
}

export type { EffectImpl };

/**
 * Built-in effect catalog (descriptors). Implementations live in @nexus/engine.
 */
import { MAX_GRADIENT_COLORS } from '../math/gradient';
import { parseShaderParams } from '../shaders/annotations';
import type { Effect } from '../model/types';
import { effectRegistry, P, type EffectDescriptor } from './descriptors';

export const DEFAULT_EFFECT_SHADER = `// Custom GLSL effect. Write vec4 effect(vec2 uv) — sample the layer with sampleTexture(uv).
// Built-ins: uTime (seconds), uResolution (size of the layer in px). Uniforms tagged @param become animatable properties.
uniform float uAmount; // @param label="Amount" min=0 max=1 default=0.5
uniform vec3 uTint;    // @param type=color default=#00E5FF

vec4 effect(vec2 uv) {
  vec4 c = sampleTexture(uv);
  float scan = 0.5 + 0.5 * sin(uv.y * uResolution.y * 0.5 + uTime * 6.0);
  vec3 tinted = mix(c.rgb, uTint * c.a, uAmount * scan);
  return vec4(tinted, c.a);
}
`;

const edges = (on = false) => P.bool('repeatEdges', 'Repeat Edge Pixels', on, { description: 'Keeps the edges of a photo or a video closed: its outermost pixels go on beyond them' });
const center = (label = 'Center') => P.vec2('center', label, [0.5, 0.5], { step: 0.01, description: 'Normalized (0..1) within the layer bounds' });

export const BUILTIN_EFFECTS: EffectDescriptor[] = [
  /* --------------------------------------------------------- Blur & Sharpen */
  {
    type: 'blur', name: 'Gaussian Blur', category: 'Blur & Sharpen', keywords: ['soft', 'defocus'],
    params: [
      P.num('amount', 'Blurriness', 12, { min: 0, softMax: 200, unit: 'px' }),
      P.enum('dimensions', 'Dimensions', 'both', [['both', 'Horizontal & Vertical'], ['horizontal', 'Horizontal'], ['vertical', 'Vertical']]),
      P.num('quality', 'Quality', 4, { min: 1, max: 10, step: 1, animatable: false }),
      edges(),
    ],
  },
  {
    type: 'directionalBlur', name: 'Directional Motion Blur', category: 'Blur & Sharpen', keywords: ['motion', 'streak', 'speed'],
    params: [P.angle('angle', 'Direction', 0), P.num('distance', 'Blur Length', 30, { min: 0, softMax: 300, unit: 'px' }), edges()],
  },
  {
    type: 'radialBlur', name: 'Radial Blur (Spin)', category: 'Blur & Sharpen', keywords: ['spin', 'rotate'],
    params: [P.angle('angle', 'Angle', 20), center(), P.num('radius', 'Radius', -1, { unit: 'px', description: '-1 = infinite' }), edges()],
  },
  {
    type: 'zoomBlur', name: 'Zoom Blur', category: 'Blur & Sharpen', keywords: ['speed', 'warp', 'hyperspace'],
    params: [P.num('strength', 'Strength', 0.15, { min: 0, max: 1, step: 0.01 }), center(), P.num('innerRadius', 'Inner Radius', 0, { min: 0, unit: 'px' }), edges()],
  },
  {
    type: 'tiltShift', name: 'Tilt-Shift (Lens Blur)', category: 'Blur & Sharpen', keywords: ['depth of field', 'dof', 'miniature', 'bokeh', 'lens'],
    params: [
      P.num('blur', 'Blur', 60, { min: 0, softMax: 300, unit: 'px' }),
      P.num('gradientBlur', 'Focus Falloff', 600, { min: 0, softMax: 2000, unit: 'px' }),
      P.vec2('start', 'Focus Line Start', [0, 0.5], { step: 0.01 }),
      P.vec2('end', 'Focus Line End', [1, 0.5], { step: 0.01 }),
      edges(true),
    ],
  },
  {
    type: 'sharpen', name: 'Sharpen', category: 'Blur & Sharpen',
    params: [P.num('amount', 'Amount', 0.5, { min: 0, max: 5, step: 0.01 })],
  },
  /* --------------------------------------------------------- Light & Glow */
  {
    type: 'glow', name: 'Glow', category: 'Light & Glow', keywords: ['neon', 'halo', 'light'],
    params: [
      P.num('distance', 'Radius', 18, { min: 1, max: 60, step: 1, unit: 'px', structural: true, animatable: false }),
      P.num('outerStrength', 'Outer Strength', 2.5, { min: 0, max: 20, step: 0.05 }),
      P.num('innerStrength', 'Inner Strength', 0, { min: 0, max: 20, step: 0.05 }),
      P.color('color', 'Color', '#00E5FF'),
      P.pct('alpha', 'Opacity', 1),
      P.bool('knockout', 'Glow Only', false),
    ],
  },
  {
    type: 'bloom', name: 'Bloom', category: 'Light & Glow', keywords: ['glow', 'highlights', 'cinematic'],
    params: [
      P.num('threshold', 'Threshold', 0.45, { min: 0, max: 1, step: 0.01 }),
      P.num('intensity', 'Intensity', 1.4, { min: 0, max: 10, step: 0.01 }),
      P.num('blur', 'Radius', 10, { min: 0, max: 60, step: 0.5, unit: 'px' }),
      P.num('brightness', 'Brightness', 1, { min: 0, max: 3, step: 0.01 }),
    ],
  },
  {
    type: 'dropShadow', name: 'Drop Shadow', category: 'Light & Glow', keywords: ['shadow', 'depth'],
    params: [
      P.vec2('offset', 'Offset', [10, 14], { unit: 'px' }),
      P.color('color', 'Color', '#000000'),
      P.pct('alpha', 'Opacity', 0.55),
      P.num('blur', 'Softness', 8, { min: 0, max: 60, step: 0.5, unit: 'px' }),
      P.bool('shadowOnly', 'Shadow Only', false),
    ],
  },
  {
    type: 'lightRays', name: 'Light Rays (God Rays)', category: 'Light & Glow', keywords: ['godrays', 'volumetric', 'sun', 'beams'],
    params: [
      P.angle('angle', 'Angle', 30),
      P.num('gain', 'Gain', 0.55, { min: 0, max: 1, step: 0.01 }),
      P.num('lacunarity', 'Detail', 2.6, { min: 0, max: 5, step: 0.01 }),
      P.bool('parallel', 'Parallel Rays', true),
      center('Source (when not parallel)'),
      P.pct('alpha', 'Opacity', 1),
      P.num('speed', 'Animation Speed', 0.3, { step: 0.01 }),
      P.color('color', 'Light Color', '#FFF4D6'),
    ],
  },
  {
    type: 'lensFlare', name: 'Lens Flare', category: 'Light & Glow', keywords: ['flare', 'sun', 'anamorphic', 'lens'],
    params: [
      center('Flare Center'),
      P.num('intensity', 'Intensity', 1, { min: 0, max: 5, step: 0.01 }),
      P.color('color', 'Color', '#FFD38A'),
      P.num('streak', 'Anamorphic Streak', 0.6, { min: 0, max: 2, step: 0.01 }),
    ],
  },
  {
    type: 'outline', name: 'Stroke / Outline', category: 'Light & Glow', keywords: ['border', 'edge'],
    params: [P.num('thickness', 'Thickness', 4, { min: 0, max: 30, step: 0.5, unit: 'px' }), P.color('color', 'Color', '#FFFFFF'), P.pct('alpha', 'Opacity', 1)],
  },
  /* --------------------------------------------------------- Color */
  {
    type: 'colorGrade', name: 'Color Grading', category: 'Color', keywords: ['lumetri', 'grade', 'exposure', 'contrast', 'lift gamma gain', 'temperature'],
    params: [
      P.num('exposure', 'Exposure', 0, { min: -5, max: 5, step: 0.01, unit: 'EV' }),
      P.num('contrast', 'Contrast', 1, { min: 0, max: 3, step: 0.01 }),
      P.num('saturation', 'Saturation', 1, { min: 0, max: 3, step: 0.01 }),
      P.num('vibrance', 'Vibrance', 0, { min: -1, max: 1, step: 0.01 }),
      P.num('temperature', 'Temperature', 0, { min: -1, max: 1, step: 0.01 }),
      P.num('tint', 'Tint', 0, { min: -1, max: 1, step: 0.01 }),
      P.color('lift', 'Lift (Shadows)', '#808080'),
      P.color('gamma', 'Gamma (Midtones)', '#808080'),
      P.color('gain', 'Gain (Highlights)', '#808080'),
      P.pct('mix', 'Mix', 1),
    ],
  },
  {
    type: 'hueSaturation', name: 'Hue / Saturation', category: 'Color', keywords: ['hsl', 'colorize'],
    params: [
      P.angle('hue', 'Hue', 0, { min: -180, max: 180 }),
      P.num('saturation', 'Saturation', 0, { min: -1, max: 1, step: 0.01 }),
      P.num('lightness', 'Lightness', 0, { min: -1, max: 1, step: 0.01 }),
      P.bool('colorize', 'Colorize', false),
      P.pct('alpha', 'Mix', 1),
    ],
  },
  {
    type: 'fill', name: 'Fill (Color Overlay)', category: 'Color', keywords: ['tint', 'overlay', 'solid'],
    params: [P.color('color', 'Color', '#7C4DFF'), P.pct('alpha', 'Opacity', 1)],
  },
  {
    type: 'gradientOverlay', name: 'Gradient Overlay', category: 'Color', keywords: ['ramp', 'gradient', 'overlay', 'four color', 'text'],
    params: [
      P.enum('kind', 'Type', 'linear', [['linear', 'Linear'], ['radial', 'Radial']]),
      P.num('count', 'Colors', 2, { min: 2, max: MAX_GRADIENT_COLORS, step: 1, animatable: false, description: 'How many colors the gradient has. They are evenly spread.' }),
      ...['#00E5FF', '#7C4DFF', '#FF4FA3', '#FFB547', '#FFF3C4'].map((c, i) => P.color(`color${i + 1}`, `Color ${i + 1}`, c, { showIf: (v) => i < 2 || Number(v.count ?? 2) > i })),
      P.angle('angle', 'Angle', 0, { showIf: (v) => v.kind !== 'radial', description: '0 runs to the right, 90 down.' }),
      P.pct('offset', 'Offset', 0, { min: -100, max: 100, description: 'Moves the colors along. 200 % is a full round.' }),
      P.pct('size', 'Size', 1, { min: 0.01, max: 100 }),
      center(),
      P.pct('mix', 'Opacity', 1),
    ],
  },
  {
    type: 'colorLook', name: 'Color Look (Presets)', category: 'Color', keywords: ['sepia', 'grayscale', 'vintage', 'black and white', 'film look', 'lut'],
    params: [
      P.enum('look', 'Look', 'grayscale', [['grayscale', 'Black & White'], ['sepia', 'Sepia'], ['vintage', 'Vintage'], ['polaroid', 'Polaroid'], ['kodachrome', 'Kodachrome'], ['technicolor', 'Technicolor'], ['negative', 'Negative'], ['night', 'Night Vision'], ['lsd', 'Psychedelic']]),
      P.pct('amount', 'Amount', 1),
    ],
  },
  {
    type: 'gradientMap', name: 'Gradient Map', category: 'Color', keywords: ['duotone', 'tritone'],
    params: [P.color('shadows', 'Shadows', '#120A3A'), P.color('midtones', 'Midtones', '#C1279B'), P.color('highlights', 'Highlights', '#FFE6A8'), P.pct('mix', 'Mix', 1)],
  },
  {
    type: 'vignette', name: 'Vignette', category: 'Color', keywords: ['darken edges', 'cinematic'],
    params: [P.pct('amount', 'Amount', 0.6), P.num('size', 'Size', 0.55, { min: 0, max: 1.5, step: 0.01 }), P.num('softness', 'Softness', 0.45, { min: 0.01, max: 1, step: 0.01 }), P.color('color', 'Color', '#000000')],
  },
  {
    type: 'levels', name: 'Levels', category: 'Color',
    params: [
      P.num('inBlack', 'Input Black', 0, { min: 0, max: 1, step: 0.005 }),
      P.num('inWhite', 'Input White', 1, { min: 0, max: 1, step: 0.005 }),
      P.num('gamma', 'Gamma', 1, { min: 0.1, max: 5, step: 0.01 }),
      P.num('outBlack', 'Output Black', 0, { min: 0, max: 1, step: 0.005 }),
      P.num('outWhite', 'Output White', 1, { min: 0, max: 1, step: 0.005 }),
    ],
  },
  /* --------------------------------------------------------- Distort */
  {
    type: 'chromaticAberration', name: 'Chromatic Aberration', category: 'Distort', keywords: ['rgb split', 'fringe', 'lens'],
    params: [P.num('amount', 'Amount', 6, { min: 0, softMax: 60, unit: 'px' }), P.bool('radial', 'Radial (Lens)', true), P.angle('angle', 'Angle', 0, { description: 'Used when not radial' })],
  },
  {
    type: 'turbulentDisplace', name: 'Turbulent Displace', category: 'Distort', keywords: ['liquid', 'warp', 'heat haze', 'noise', 'displacement'],
    params: [
      P.num('amount', 'Amount', 24, { min: 0, softMax: 300, unit: 'px' }),
      P.num('size', 'Size', 120, { min: 1, softMax: 1000, unit: 'px' }),
      P.num('complexity', 'Complexity', 3, { min: 1, max: 8, step: 1 }),
      P.num('evolution', 'Evolution Speed', 0.6, { step: 0.01 }),
      P.num('seed', 'Seed', 1, { step: 1 }),
      edges(),
    ],
  },
  {
    type: 'fluid', name: 'Fluid', category: 'Distort', keywords: ['liquid', 'ink', 'smoke', 'swirl', 'flow', 'water', 'paint', 'marble', 'curl noise', 'turbulence'],
    description: 'Carries the layer away with a swirling flow, like ink in water or smoke. Animate Flow from or to 0 to let it take shape or dissolve',
    params: [
      P.num('amount', 'Flow', 200, { min: 0, softMax: 1000, unit: 'px', description: 'How far the layer is carried at most. 0 leaves it as it is' }),
      P.num('size', 'Size of Swirls', 260, { min: 1, softMax: 1500, unit: 'px' }),
      P.num('detail', 'Detail', 3, { min: 1, max: 6, step: 0.1, description: 'How much smaller swirls there are in the large ones' }),
      P.pct('smear', 'Smear', 0.3, { description: 'Draws what flows out into veils' }),
      P.pct('loss', 'Dissolve', 0, { description: 'Thins out what has come far. 100% leaves nothing' }),
      P.vec2('drift', 'Drift', [0, 0], { unit: 'px', description: 'Where everything goes besides: upwards for smoke, downwards for paint' }),
      P.num('evolution', 'Evolution Speed', 0.5, { step: 0.01, description: 'How fast swirls form and vanish' }),
      P.num('seed', 'Seed', 1, { step: 1 }),
      edges(),
    ],
  },
  {
    type: 'displacementMap', name: 'Displacement Map', category: 'Distort', keywords: ['displace', 'map', 'refraction'],
    params: [
      P.asset('map', 'Map', ['image', 'video', 'composition'], { description: 'Red moves the layer to the side, green up and down; medium gray and transparent parts leave it where it is' }),
      P.vec2('scale', 'Max Displacement', [30, 30], { unit: 'px' }),
      P.vec2('offset', 'Map Offset', [0, 0], { step: 0.01 }),
      edges(),
    ],
  },
  {
    type: 'waveWarp', name: 'Wave Warp', category: 'Distort', keywords: ['wave', 'flag', 'wobble', 'ripple'],
    params: [
      P.num('amplitude', 'Wave Height', 12, { softMax: 200, unit: 'px' }),
      P.num('wavelength', 'Wave Width', 90, { min: 1, softMax: 1000, unit: 'px' }),
      P.angle('direction', 'Direction', 90),
      P.num('speed', 'Wave Speed', 1, { step: 0.01 }),
      edges(),
    ],
  },
  {
    type: 'bulge', name: 'Bulge / Pinch', category: 'Distort', keywords: ['fisheye', 'pinch', 'spherize'],
    params: [center(), P.num('radius', 'Radius', 260, { min: 0, unit: 'px' }), P.num('strength', 'Strength', 0.6, { min: -1, max: 1, step: 0.01 })],
  },
  {
    type: 'twirl', name: 'Twirl', category: 'Distort', keywords: ['twist', 'swirl', 'vortex'],
    params: [center(), P.num('radius', 'Radius', 300, { min: 0, unit: 'px' }), P.angle('angle', 'Angle', 180)],
  },
  {
    type: 'shockwave', name: 'Shockwave / Ripple', category: 'Distort', keywords: ['ripple', 'wave', 'impact', 'water'],
    params: [
      center(),
      P.num('amplitude', 'Amplitude', 24, { min: 0, softMax: 100 }),
      P.num('wavelength', 'Wavelength', 140, { min: 1, softMax: 500 }),
      P.num('radius', 'Max Radius', -1, { description: '-1 = unlimited' }),
      P.num('speed', 'Speed', 600, { unit: 'px/s' }),
      P.num('brightness', 'Brightness', 1, { min: 0, max: 3, step: 0.01 }),
    ],
  },
  {
    type: 'lensDistortion', name: 'Lens Distortion', category: 'Distort', keywords: ['barrel', 'pincushion', 'fisheye', 'wide angle'],
    params: [P.num('amount', 'Curvature', 0.25, { min: -1, max: 1, step: 0.01 }), P.num('zoom', 'Zoom', 1, { min: 0.2, max: 3, step: 0.01 })],
  },
  {
    type: 'pixelate', name: 'Pixelate / Mosaic', category: 'Distort', keywords: ['mosaic', 'retro', '8bit'],
    params: [P.num('size', 'Cell Size', 12, { min: 1, softMax: 200, unit: 'px' })],
  },
  {
    type: 'glitch', name: 'Digital Glitch', category: 'Distort', keywords: ['glitch', 'datamosh', 'corrupt', 'cyberpunk'],
    params: [
      P.num('slices', 'Slices', 10, { min: 2, max: 60, step: 1 }),
      P.num('offset', 'Displacement', 60, { min: 0, softMax: 400, unit: 'px' }),
      P.angle('direction', 'Direction', 0),
      P.num('rate', 'Glitch Rate', 12, { min: 0, max: 60, unit: '/s', description: 'How often the glitch pattern changes' }),
      P.vec2('red', 'Red Offset', [6, 0], { unit: 'px' }),
      P.vec2('blue', 'Blue Offset', [-6, 0], { unit: 'px' }),
      P.pct('intensity', 'Intensity', 1),
    ],
  },
  {
    type: 'crt', name: 'CRT / Scanlines', category: 'Stylize', keywords: ['retro', 'tv', 'vhs', 'scanlines'],
    params: [
      P.num('curvature', 'Curvature', 2, { min: 0, max: 10, step: 0.1 }),
      P.num('lineWidth', 'Line Width', 2, { min: 0, max: 10, step: 0.1 }),
      P.num('lineContrast', 'Line Contrast', 0.35, { min: 0, max: 1, step: 0.01 }),
      P.num('noise', 'Noise', 0.2, { min: 0, max: 1, step: 0.01 }),
      P.num('vignetting', 'Vignetting', 0.3, { min: 0, max: 1, step: 0.01 }),
    ],
  },
  /* --------------------------------------------------------- Noise & Grain */
  {
    type: 'filmGrain', name: 'Film Grain', category: 'Noise & Grain', keywords: ['grain', 'film', 'texture', 'analog'],
    params: [P.num('amount', 'Amount', 0.12, { min: 0, max: 1, step: 0.005 }), P.num('size', 'Grain Size', 1.4, { min: 0.5, max: 6, step: 0.05 }), P.bool('colored', 'Color Grain', false)],
  },
  {
    type: 'oldFilm', name: 'Old Film', category: 'Noise & Grain', keywords: ['scratches', 'vintage', 'sepia', 'dust'],
    params: [
      P.num('sepia', 'Sepia', 0.3, { min: 0, max: 1, step: 0.01 }),
      P.num('noise', 'Noise', 0.3, { min: 0, max: 1, step: 0.01 }),
      P.num('scratch', 'Scratches', 0.5, { min: -1, max: 1, step: 0.01 }),
      P.num('scratchDensity', 'Scratch Density', 0.3, { min: 0, max: 1, step: 0.01 }),
      P.num('vignetting', 'Vignetting', 0.3, { min: 0, max: 1, step: 0.01 }),
    ],
  },
  {
    type: 'noise', name: 'Noise', category: 'Noise & Grain', keywords: ['static', 'tv noise'],
    params: [P.num('amount', 'Amount', 0.25, { min: 0, max: 1, step: 0.01 }), P.bool('animated', 'Animated', true)],
  },
  /* --------------------------------------------------------- Keying & Matte */
  {
    type: 'chromaKey', name: 'Chroma Key (Green Screen)', category: 'Keying', keywords: ['green screen', 'blue screen', 'key', 'remove background'],
    params: [
      P.color('keyColor', 'Key Color', '#00FF00'),
      P.num('similarity', 'Similarity', 0.38, { min: 0, max: 1, step: 0.005 }),
      P.num('smoothness', 'Edge Softness', 0.08, { min: 0, max: 1, step: 0.005 }),
      P.num('spill', 'Spill Suppression', 0.15, { min: 0, max: 1, step: 0.005 }),
    ],
  },
  {
    type: 'lumaKey', name: 'Luma Key', category: 'Keying', keywords: ['luminance', 'remove black', 'remove white'],
    params: [P.num('threshold', 'Threshold', 0.1, { min: 0, max: 1, step: 0.005 }), P.num('softness', 'Softness', 0.1, { min: 0, max: 1, step: 0.005 }), P.bool('invert', 'Key Out Brights', false)],
  },
  /* --------------------------------------------------------- Transition */
  {
    type: 'linearWipe', name: 'Linear Wipe', category: 'Transition', keywords: ['wipe', 'reveal'],
    params: [P.pct('completion', 'Completion', 0.5), P.angle('angle', 'Wipe Angle', 90), P.num('feather', 'Feather', 0.05, { min: 0, max: 1, step: 0.005 })],
  },
  {
    type: 'radialWipe', name: 'Radial Wipe', category: 'Transition', keywords: ['clock wipe', 'reveal'],
    params: [P.pct('completion', 'Completion', 0.5), P.angle('startAngle', 'Start Angle', 0), center(), P.num('feather', 'Feather', 0.02, { min: 0, max: 0.5, step: 0.005 })],
  },
  {
    type: 'dissolve', name: 'Noise Dissolve', category: 'Transition', keywords: ['disintegrate', 'burn', 'fade'],
    params: [P.pct('completion', 'Completion', 0.4), P.num('scale', 'Noise Scale', 40, { min: 1, softMax: 400, unit: 'px' }), P.color('edgeColor', 'Edge Color', '#FF7A00'), P.num('edgeWidth', 'Edge Width', 0.06, { min: 0, max: 0.5, step: 0.005 })],
  },
  /* --------------------------------------------------------- Stylize */
  {
    type: 'halftone', name: 'Halftone', category: 'Stylize', keywords: ['dots', 'comic', 'print'],
    params: [P.num('scale', 'Dot Scale', 1, { min: 0.2, max: 10, step: 0.05 }), P.angle('angle', 'Angle', 5), P.bool('grayscale', 'Grayscale', true)],
  },
  {
    type: 'posterize', name: 'Posterize', category: 'Stylize', keywords: ['bands', 'levels'],
    params: [P.num('levels', 'Levels', 6, { min: 2, max: 64, step: 1 })],
  },
  {
    type: 'kaleidoscope', name: 'Kaleidoscope', category: 'Stylize', keywords: ['mirror', 'mandala', 'symmetry'],
    params: [P.num('segments', 'Segments', 8, { min: 2, max: 32, step: 1 }), P.angle('rotation', 'Rotation', 0), center()],
  },
  /* --------------------------------------------------------- Custom */
  {
    type: 'customShader', name: 'Custom GLSL Shader', category: 'Custom', keywords: ['shader', 'glsl', 'code', 'gpu'],
    params: [P.code('code', 'GLSL', DEFAULT_EFFECT_SHADER)],
    dynamicParams: (effect: Effect) => parseShaderParams(String(effect.params.code?.value ?? '')),
  },
];

for (const e of BUILTIN_EFFECTS) effectRegistry.register(e as EffectDescriptor & { [k: string]: unknown });

export function getEffectDescriptor(type: string): EffectDescriptor | undefined {
  return effectRegistry.get(type);
}

export function effectParamDescriptors(effect: Effect) {
  const d = getEffectDescriptor(effect.type);
  if (!d) return [];
  return d.dynamicParams ? [...d.params, ...d.dynamicParams(effect)] : d.params;
}

export const EFFECT_CATEGORIES = ['Blur & Sharpen', 'Light & Glow', 'Color', 'Distort', 'Noise & Grain', 'Keying', 'Transition', 'Stylize', 'Custom'];

/**
 * Built-in layer types and their properties.
 */
import { MAX_GRADIENT_COLORS } from '../math/gradient';
import { parseShaderParams } from '../shaders/annotations';
import type { Layer, PropValue } from '../model/types';
import { layerTypeRegistry, P, type LayerTypeDescriptor, type PropertyDescriptor } from './descriptors';
import { LABEL_COLORS } from './labels';

export const TRANSFORM_PROPS: PropertyDescriptor[] = [
  P.vec2('anchor', 'Anchor Point', [0, 0], { unit: 'px', group: 'Transform' }),
  P.vec2('position', 'Position', [960, 540], { unit: 'px', group: 'Transform' }),
  P.num('positionX', 'X Position', 960, { unit: 'px', group: 'Transform', hidden: true }),
  P.num('positionY', 'Y Position', 540, { unit: 'px', group: 'Transform', hidden: true }),
  P.vec2('scale', 'Scale', [1, 1], { display: 'percent', step: 0.01, group: 'Transform' }),
  P.angle('rotation', 'Rotation', 0, { group: 'Transform' }),
  P.pct('opacity', 'Opacity', 1, { group: 'Transform' }),
  P.angle('skew', 'Skew', 0, { min: -85, max: 85, group: 'Transform' }),
  P.angle('skewAxis', 'Skew Axis', 0, { group: 'Transform' }),
  P.num('depth', 'Depth (Z)', 0, { unit: 'px', group: 'Transform', description: '2.5D depth used by camera layers for parallax.' }),
];

const isShape = (...kinds: string[]) => (v: Record<string, PropValue>) => kinds.includes(String(v.shape));
const on = (key: string) => (v: Record<string, PropValue>) => !!v[key];
const fillGradient = (v: Record<string, PropValue>) => !!v.fillEnabled && v.fillType !== 'solid';
const fillColors = (n: number) => (v: Record<string, PropValue>) => fillGradient(v) && Number(v.gradientCount ?? 2) >= n;

const SHAPE_PROPS: PropertyDescriptor[] = [
  P.enum('shape', 'Shape', 'rectangle', ['rectangle', 'ellipse', 'polygon', 'star', 'path'], { group: 'Geometry' }),
  P.vec2('size', 'Size', [240, 240], { unit: 'px', group: 'Geometry', showIf: isShape('rectangle', 'ellipse') }),
  P.num('cornerRadius', 'Corner Radius', 0, { unit: 'px', min: 0, group: 'Geometry', showIf: isShape('rectangle') }),
  P.num('points', 'Points', 5, { min: 2, max: 100, step: 1, group: 'Geometry', showIf: isShape('polygon', 'star') }),
  P.num('outerRadius', 'Outer Radius', 120, { unit: 'px', min: 0, group: 'Geometry', showIf: isShape('polygon', 'star') }),
  P.num('innerRadius', 'Inner Radius', 55, { unit: 'px', min: 0, group: 'Geometry', showIf: isShape('star') }),
  P.pct('roundness', 'Roundness', 0, { group: 'Geometry', showIf: isShape('polygon', 'star'), min: -1 }),
  {
    key: 'path',
    label: 'Path',
    type: 'path',
    default: { closed: true, vertices: [{ p: [0, -120], i: [0, 0], o: [0, 0] }, { p: [110, 90], i: [0, 0], o: [0, 0] }, { p: [-110, 90], i: [0, 0], o: [0, 0] }] },
    group: 'Geometry',
    showIf: isShape('path'),
  },
  P.bool('fillEnabled', 'Fill', true, { group: 'Fill' }),
  P.enum('fillType', 'Fill Type', 'solid', [['solid', 'Solid'], ['linear', 'Linear Gradient'], ['radial', 'Radial Gradient']], { group: 'Fill', showIf: on('fillEnabled') }),
  P.num('gradientCount', 'Colors', 2, { min: 2, max: MAX_GRADIENT_COLORS, step: 1, animatable: false, group: 'Fill', showIf: fillGradient, description: 'How many colors the gradient has. They are evenly spread.' }),
  P.color('fill', 'Fill Color', '#00E5FF', { group: 'Fill', showIf: on('fillEnabled') }),
  P.color('fill2', 'Color 2', '#7C4DFF', { group: 'Fill', showIf: fillGradient }),
  P.color('fill3', 'Color 3', '#FF4FA3', { group: 'Fill', showIf: fillColors(3) }),
  P.color('fill4', 'Color 4', '#FFB547', { group: 'Fill', showIf: fillColors(4) }),
  P.color('fill5', 'Color 5', '#FFF3C4', { group: 'Fill', showIf: fillColors(5) }),
  P.angle('gradientAngle', 'Gradient Angle', 0, { group: 'Fill', showIf: (v) => fillGradient(v) && v.fillType === 'linear' && v.gradientFit !== false, description: '0 runs to the right, 90 down.' }),
  P.pct('gradientOffset', 'Gradient Offset', 0, { min: -100, max: 100, group: 'Fill', showIf: fillGradient, description: 'Moves the colors along. 200 % is a full round.' }),
  P.bool('gradientFit', 'Fit to Shape', true, { group: 'Fill', showIf: fillGradient }),
  P.vec2('gradientStart', 'Gradient Start', [-120, 0], { unit: 'px', group: 'Fill', showIf: (v) => fillGradient(v) && v.gradientFit === false }),
  P.vec2('gradientEnd', 'Gradient End', [120, 0], { unit: 'px', group: 'Fill', showIf: (v) => fillGradient(v) && v.gradientFit === false }),
  P.pct('fillOpacity', 'Fill Opacity', 1, { group: 'Fill', showIf: on('fillEnabled') }),
  P.bool('strokeEnabled', 'Stroke', false, { group: 'Stroke' }),
  P.color('stroke', 'Stroke Color', '#FFFFFF', { group: 'Stroke', showIf: on('strokeEnabled') }),
  P.num('strokeWidth', 'Stroke Width', 6, { unit: 'px', min: 0, softMax: 100, group: 'Stroke', showIf: on('strokeEnabled') }),
  P.pct('strokeOpacity', 'Stroke Opacity', 1, { group: 'Stroke', showIf: on('strokeEnabled') }),
  P.enum('lineJoin', 'Line Join', 'round', ['miter', 'round', 'bevel'], { group: 'Stroke', showIf: on('strokeEnabled') }),
  P.enum('lineCap', 'Line Cap', 'round', ['butt', 'round', 'square'], { group: 'Stroke', showIf: on('strokeEnabled') }),
  P.num('dash', 'Dash', 0, { unit: 'px', min: 0, group: 'Stroke', showIf: on('strokeEnabled') }),
  P.num('gap', 'Gap', 0, { unit: 'px', min: 0, group: 'Stroke', showIf: on('strokeEnabled') }),
  P.num('dashOffset', 'Dash Offset', 0, { unit: 'px', group: 'Stroke', showIf: on('strokeEnabled') }),
  P.pct('trimStart', 'Trim Start', 0, { group: 'Trim Paths' }),
  P.pct('trimEnd', 'Trim End', 1, { group: 'Trim Paths' }),
  P.pct('trimOffset', 'Trim Offset', 0, { group: 'Trim Paths', min: -10, max: 10 }),
  P.num('repeatCount', 'Copies', 1, { min: 1, max: 500, step: 1, group: 'Repeater' }),
  P.vec2('repeatOffset', 'Copy Offset', [0, 0], { unit: 'px', group: 'Repeater', showIf: (v) => Number(v.repeatCount) > 1 }),
  P.angle('repeatRotation', 'Copy Rotation', 0, { group: 'Repeater', showIf: (v) => Number(v.repeatCount) > 1 }),
  P.vec2('repeatScale', 'Copy Scale', [1, 1], { display: 'percent', group: 'Repeater', showIf: (v) => Number(v.repeatCount) > 1 }),
  P.pct('repeatEndOpacity', 'End Opacity', 1, { group: 'Repeater', showIf: (v) => Number(v.repeatCount) > 1 }),
];

const moves = (v: Record<string, unknown>) => v.revealStyle !== undefined && v.revealStyle !== 'type';

const TEXT_PROPS: PropertyDescriptor[] = [
  P.text('text', 'Text', 'NEXUS', { group: 'Text' }),
  { key: 'font', label: 'Font', type: 'font', default: 'Inter', group: 'Text', description: 'A bundled or installed family, or an imported font file.' },
  P.num('fontSize', 'Font Size', 96, { unit: 'px', min: 1, softMax: 400, group: 'Text' }),
  P.enum('fontWeight', 'Weight', '700', [['300', 'Light'], ['400', 'Regular'], ['500', 'Medium'], ['600', 'Semibold'], ['700', 'Bold'], ['800', 'Extra Bold'], ['900', 'Black']], { group: 'Text' }),
  P.enum('fontStyle', 'Style', 'normal', ['normal', 'italic'], { group: 'Text' }),
  P.enum('align', 'Align', 'center', ['left', 'center', 'right'], { group: 'Text', description: 'The layer position is the left edge, the middle or the right edge of the text.' }),
  P.enum('textCase', 'Case', 'none', [['none', 'As typed'], ['upper', 'UPPERCASE'], ['lower', 'lowercase']], { group: 'Text' }),
  P.color('fill', 'Fill Color', '#FFFFFF', { group: 'Text' }),
  P.num('letterSpacing', 'Tracking', 0, { unit: 'px', softMin: -20, softMax: 100, group: 'Text' }),
  P.num('lineHeight', 'Line Height', 1.15, { step: 0.01, min: 0.5, max: 4, group: 'Text' }),
  P.num('wrapWidth', 'Wrap Width', 0, { unit: 'px', min: 0, group: 'Text', description: '0 disables wrapping' }),
  P.num('fitWidth', 'Fit Width', 0, { unit: 'px', min: 0, group: 'Text', description: 'Shrinks the text when it is wider than this. 0 turns it off.' }),
  P.bool('strokeEnabled', 'Stroke', false, { group: 'Stroke' }),
  P.color('stroke', 'Stroke Color', '#000000', { group: 'Stroke', showIf: on('strokeEnabled') }),
  P.num('strokeWidth', 'Stroke Width', 4, { unit: 'px', min: 0, group: 'Stroke', showIf: on('strokeEnabled') }),
  P.pct('reveal', 'Reveal', 1, { group: 'Animator', description: 'How much of the text has appeared. Animate it from 0 to 1 with linear easing: every letter, word or line eases by itself. Back to 0 lets it leave again.' }),
  P.enum('revealMode', 'Reveal By', 'characters', [['characters', 'Letters'], ['words', 'Words'], ['lines', 'Lines']], { group: 'Animator' }),
  P.enum('revealStyle', 'Look', 'type', [['type', 'Typewriter'], ['fade', 'Fade'], ['rise', 'Rise'], ['drop', 'Drop'], ['slide', 'Slide'], ['zoom', 'Zoom'], ['pop', 'Pop'], ['spin', 'Spin']], { group: 'Animator', description: 'How each letter, word or line appears.' }),
  P.pct('revealOverlap', 'Overlap', 0.6, { group: 'Animator', showIf: moves, description: '0: one after another, 1: all at once.' }),
  P.enum('revealOrder', 'Order', 'forward', [['forward', 'First to last'], ['backward', 'Last to first'], ['center', 'From the middle'], ['edges', 'From the ends'], ['random', 'Random']], { group: 'Animator', showIf: moves }),
  P.num('revealAmount', 'Amount', 1, { min: 0, softMax: 3, step: 0.05, group: 'Animator', showIf: (v) => moves(v) && v.revealStyle !== 'fade', description: 'Strength of the movement.' }),
  P.bool('revealClip', 'Clip to Lines', false, { group: 'Animator', showIf: (v) => v.revealStyle === 'rise' || v.revealStyle === 'drop', description: 'Letters come out from behind the edge of their line.' }),
];

const PARTICLE_PROPS: PropertyDescriptor[] = [
  P.enum('emitterShape', 'Emitter Shape', 'point', ['point', 'line', 'circle', 'ring', 'rectangle'], { group: 'Emitter' }),
  P.vec2('emitterSize', 'Emitter Size', [200, 200], { unit: 'px', group: 'Emitter', showIf: (v) => v.emitterShape !== 'point' }),
  P.num('rate', 'Birth Rate', 60, { unit: '/s', min: 0, softMax: 2000, group: 'Emitter' }),
  P.num('burst', 'Initial Burst', 0, { min: 0, step: 1, group: 'Emitter' }),
  P.num('maxParticles', 'Max Particles', 3000, { min: 1, max: 50000, step: 1, group: 'Emitter', animatable: false }),
  P.num('seed', 'Random Seed', 1, { step: 1, group: 'Emitter', animatable: false }),
  P.num('prewarm', 'Pre-warm', 0, { unit: 's', min: 0, max: 30, group: 'Emitter', animatable: false }),
  P.num('lifetime', 'Life', 2.5, { unit: 's', min: 0.01, group: 'Particle' }),
  P.pct('lifetimeRandom', 'Life Random', 0.3, { group: 'Particle' }),
  P.num('speed', 'Velocity', 220, { unit: 'px/s', group: 'Particle' }),
  P.pct('speedRandom', 'Velocity Random', 0.4, { group: 'Particle' }),
  P.angle('direction', 'Direction', -90, { group: 'Particle' }),
  P.angle('spread', 'Spread', 360, { min: 0, max: 360, group: 'Particle' }),
  P.vec2('gravity', 'Gravity', [0, 120], { unit: 'px/s²', group: 'Physics' }),
  P.num('drag', 'Drag', 0.3, { min: 0, max: 10, step: 0.01, group: 'Physics' }),
  P.num('turbulence', 'Turbulence', 0, { min: 0, softMax: 2000, group: 'Physics' }),
  P.num('turbulenceScale', 'Turbulence Scale', 0.006, { min: 0.0001, max: 0.1, step: 0.0005, group: 'Physics' }),
  P.enum('particleShape', 'Shape', 'glow', ['circle', 'glow', 'square', 'star', 'spark', 'ring'], { group: 'Appearance' }),
  P.num('size', 'Birth Size', 14, { unit: 'px', min: 0, group: 'Appearance' }),
  P.num('sizeEnd', 'Death Size', 2, { unit: 'px', min: 0, group: 'Appearance' }),
  P.pct('sizeRandom', 'Size Random', 0.4, { group: 'Appearance' }),
  P.color('color', 'Birth Color', '#00E5FF', { group: 'Appearance' }),
  P.color('colorEnd', 'Death Color', '#7C4DFF', { group: 'Appearance' }),
  P.pct('opacityStart', 'Birth Opacity', 1, { group: 'Appearance' }),
  P.pct('opacityEnd', 'Death Opacity', 0, { group: 'Appearance' }),
  P.num('spin', 'Rotation Speed', 0, { unit: '°/s', group: 'Appearance' }),
  P.enum('particleBlend', 'Particle Blend', 'add', ['normal', 'add', 'screen'], { group: 'Appearance' }),
  P.bool('alignToVelocity', 'Align to Motion', false, { group: 'Appearance' }),
];

const SCENE3D_PROPS: PropertyDescriptor[] = [
  P.vec2('size', 'Render Size', [1920, 1080], { unit: 'px', group: 'Scene', animatable: false }),
  P.color('background', 'Background', '#00000000', { group: 'Scene' }),
  P.vec3('cameraPosition', 'Camera Position', [0, 1.2, 7], { group: 'Camera' }),
  P.vec3('cameraTarget', 'Camera Target', [0, 0, 0], { group: 'Camera' }),
  P.num('fov', 'Field of View', 45, { unit: '°', min: 5, max: 150, group: 'Camera' }),
  P.angle('cameraRoll', 'Camera Roll', 0, { group: 'Camera' }),
  P.bool('orbit', 'Auto Orbit', false, { group: 'Camera' }),
  P.num('orbitSpeed', 'Orbit Speed', 20, { unit: '°/s', group: 'Camera', showIf: on('orbit') }),
  P.enum('environment', 'Lighting Preset', 'studio', ['none', 'studio', 'sunset', 'night', 'neon'], { group: 'Lighting' }),
  P.color('ambientColor', 'Ambient Color', '#ffffff', { group: 'Lighting' }),
  P.num('ambientIntensity', 'Ambient Intensity', 0.35, { min: 0, max: 10, step: 0.01, group: 'Lighting' }),
  P.bool('shadows', 'Shadows', true, { group: 'Lighting' }),
  P.num('exposure', 'Exposure', 1, { min: 0, max: 8, step: 0.01, group: 'Rendering' }),
  P.enum('toneMapping', 'Tone Mapping', 'aces', [['aces', 'ACES Filmic'], ['agx', 'AgX'], ['neutral', 'Neutral'], ['none', 'None']], { group: 'Rendering' }),
  P.num('bloomStrength', 'Bloom', 0, { min: 0, max: 5, step: 0.01, group: 'Post FX' }),
  P.num('bloomRadius', 'Bloom Radius', 0.4, { min: 0, max: 1, step: 0.01, group: 'Post FX' }),
  P.num('bloomThreshold', 'Bloom Threshold', 0.75, { min: 0, max: 1, step: 0.01, group: 'Post FX' }),
  P.bool('dof', 'Depth of Field', false, { group: 'Post FX' }),
  P.num('dofFocus', 'Focus Distance', 7, { min: 0.1, step: 0.1, group: 'Post FX', showIf: on('dof') }),
  P.num('dofAperture', 'Aperture', 0.004, { min: 0, max: 0.1, step: 0.0005, group: 'Post FX', showIf: on('dof') }),
  P.bool('fog', 'Fog', false, { group: 'Atmosphere' }),
  P.color('fogColor', 'Fog Color', '#0b0d12', { group: 'Atmosphere', showIf: on('fog') }),
  P.num('fogDensity', 'Fog Density', 0.05, { min: 0, max: 1, step: 0.005, group: 'Atmosphere', showIf: on('fog') }),
];

export const DEFAULT_SHADER_CODE = `// NEXUS shader layer — Shadertoy-style. Uniforms with @param become animatable properties.
uniform float uSpeed;   // @param label="Speed" min=0 max=5 default=1
uniform float uScale;   // @param label="Scale" min=0.5 max=20 default=3
uniform vec3 uColorA;   // @param type=color default=#00E5FF
uniform vec3 uColorB;   // @param type=color default=#7C4DFF

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec2 p = (uv - 0.5) * vec2(iResolution.x / iResolution.y, 1.0) * uScale;
  float t = iTime * uSpeed;
  float v = sin(p.x + t) + sin(p.y * 1.3 - t * 0.8) + sin(length(p) * 1.7 - t * 1.4);
  v = 0.5 + 0.5 * sin(v * 1.6);
  vec3 col = mix(uColorA, uColorB, v);
  col *= 0.6 + 0.4 * smoothstep(1.2, 0.0, length(uv - 0.5));
  fragColor = vec4(col, 1.0);
}
`;

const shaderDynamicProps = (layer: Layer): PropertyDescriptor[] => {
  const code = String(layer.props.code?.value ?? '');
  return parseShaderParams(code, 'layer').map((p) => ({ ...p, group: p.group ?? 'Uniforms' }));
};

export const BUILTIN_LAYER_TYPES: LayerTypeDescriptor[] = [
  { type: 'shape', label: 'Shape', icon: 'Shapes', color: LABEL_COLORS.Cyan, description: 'Vector rectangle, ellipse, polygon, star or bezier path.', visual: true, effects: true, masks: true, props: SHAPE_PROPS },
  { type: 'text', label: 'Text', icon: 'Type', color: LABEL_COLORS.Violet, description: 'Styled text that can appear letter by letter, word by word or line by line.', visual: true, effects: true, masks: true, props: TEXT_PROPS },
  {
    type: 'solid',
    label: 'Solid',
    icon: 'Square',
    color: LABEL_COLORS.Gray,
    description: 'Flat color rectangle (backgrounds, mattes).',
    visual: true,
    effects: true,
    masks: true,
    props: [P.color('color', 'Color', '#1B1F2A', { group: 'Solid' }), P.vec2('size', 'Size', [1920, 1080], { unit: 'px', group: 'Solid' })],
  },
  { type: 'image', label: 'Image', icon: 'Image', color: LABEL_COLORS.Pink, description: 'Still image footage.', visual: true, effects: true, masks: true, props: [P.color('tint', 'Tint', '#FFFFFF', { group: 'Image' })] },
  {
    type: 'video',
    label: 'Video',
    icon: 'Film',
    color: LABEL_COLORS.Pink,
    description: 'Video footage (with audio).',
    visual: true,
    effects: true,
    masks: true,
    props: [P.pct('volume', 'Volume', 1, { max: 2, group: 'Audio' }), P.bool('loop', 'Loop', false, { group: 'Video' }), P.color('tint', 'Tint', '#FFFFFF', { group: 'Video' })],
  },
  {
    type: 'audio',
    label: 'Audio',
    icon: 'AudioLines',
    color: LABEL_COLORS.Green,
    description: 'Audio track.',
    visual: false,
    effects: false,
    masks: false,
    props: [P.pct('volume', 'Volume', 1, { max: 2, group: 'Audio' }), P.num('pan', 'Pan', 0, { min: -1, max: 1, step: 0.01, group: 'Audio' }), P.bool('loop', 'Loop', false, { group: 'Audio' })],
  },
  { type: 'null', label: 'Null Object', icon: 'Crosshair', color: LABEL_COLORS.Gray, description: 'Invisible controller for parenting and expressions.', visual: false, effects: false, masks: false, props: [] },
  { type: 'group', label: 'Group', icon: 'FolderOpen', color: LABEL_COLORS.Yellow, description: 'Groups layers: shared transform, opacity, blend mode, masks and effects.', visual: true, effects: true, masks: true, props: [] },
  { type: 'precomp', label: 'Composition', icon: 'Layers', color: LABEL_COLORS.Amber, description: 'Nested composition (precomp).', visual: true, effects: true, masks: true, props: [] },
  { type: 'adjustment', label: 'Adjustment Layer', icon: 'SlidersHorizontal', color: LABEL_COLORS.Teal, description: 'Applies its effects to all layers below it.', visual: true, effects: true, masks: true, props: [] },
  {
    type: 'shader',
    label: 'Shader',
    icon: 'Sparkles',
    color: LABEL_COLORS.Coral,
    description: 'Procedural GLSL generator (Shadertoy compatible).',
    visual: true,
    effects: true,
    masks: true,
    props: [P.code('code', 'GLSL Code', DEFAULT_SHADER_CODE, { group: 'Shader' }), P.vec2('size', 'Size', [1920, 1080], { unit: 'px', group: 'Shader' })],
    dynamicProps: shaderDynamicProps,
  },
  { type: 'particles', label: 'Particles', icon: 'Sparkle', color: LABEL_COLORS.Coral, description: 'Deterministic GPU particle emitter.', visual: true, effects: true, masks: true, props: PARTICLE_PROPS },
  { type: 'scene3d', label: '3D Scene', icon: 'Box', color: LABEL_COLORS.Blue, description: 'Three.js scene with meshes, 3D text, models, lights and camera.', visual: true, effects: true, masks: true, props: SCENE3D_PROPS },
  {
    type: 'camera',
    label: 'Camera',
    icon: 'Video',
    color: LABEL_COLORS.Gray,
    description: '2.5D camera: pans, zooms and rotates the composition with depth parallax.',
    visual: false,
    effects: false,
    masks: false,
    props: [
      P.num('zoom', 'Zoom', 1, { min: 0.01, step: 0.01, display: 'percent', group: 'Camera' }),
      P.num('perspective', 'Focal Length', 1200, { unit: 'px', min: 0, group: 'Camera', description: '0 disables depth parallax' }),
    ],
  },
];

for (const d of BUILTIN_LAYER_TYPES) layerTypeRegistry.register(d as LayerTypeDescriptor & { [k: string]: unknown });

export function getLayerType(type: string): LayerTypeDescriptor | undefined {
  return layerTypeRegistry.get(type);
}

/** All content property descriptors of a layer (static + dynamic). */
export function layerPropDescriptors(layer: Layer): PropertyDescriptor[] {
  const d = getLayerType(layer.type);
  if (!d) return [];
  return d.dynamicProps ? [...d.props, ...d.dynamicProps(layer)] : d.props;
}

export function transformDescriptor(key: string): PropertyDescriptor | undefined {
  return TRANSFORM_PROPS.find((p) => p.key === key);
}

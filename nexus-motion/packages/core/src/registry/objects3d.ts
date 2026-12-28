/**
 * Property schemas for objects living inside a `scene3d` layer.
 */
import type { Object3DKind } from '../model/types';
import { P, type PropertyDescriptor } from './descriptors';

const XFORM: PropertyDescriptor[] = [
  P.vec3('position', 'Position', [0, 0, 0], { group: 'Transform' }),
  P.vec3('rotation', 'Rotation', [0, 0, 0], { unit: '°', group: 'Transform' }),
  P.vec3('scale', 'Scale', [1, 1, 1], { step: 0.01, group: 'Transform' }),
  P.vec3('spin', 'Spin (°/s)', [0, 0, 0], { group: 'Transform', description: 'Continuous rotation speed per axis.' }),
];

const MATERIAL: PropertyDescriptor[] = [
  P.enum('material', 'Material', 'standard', [['standard', 'Standard'], ['physical', 'Glass, Clearcoat'], ['toon', 'Toon'], ['normal', 'Normals'], ['basic', 'Unlit']], { group: 'Material' }),
  P.color('color', 'Color', '#00E5FF', { group: 'Material' }),
  P.num('metalness', 'Metalness', 0.2, { min: 0, max: 1, step: 0.01, group: 'Material' }),
  P.num('roughness', 'Roughness', 0.35, { min: 0, max: 1, step: 0.01, group: 'Material' }),
  P.color('emissive', 'Emissive', '#000000', { group: 'Material' }),
  P.num('emissiveIntensity', 'Emissive Intensity', 1, { min: 0, max: 50, step: 0.05, group: 'Material' }),
  P.pct('opacity', 'Opacity', 1, { group: 'Material' }),
  P.num('transmission', 'Transmission', 0, { min: 0, max: 1, step: 0.01, group: 'Material', showIf: (v) => v.material === 'physical' }),
  P.bool('wireframe', 'Wireframe', false, { group: 'Material' }),
  P.bool('flatShading', 'Flat Shading', false, { group: 'Material' }),
  P.asset('map', 'Texture', ['image', 'video', 'composition'], { group: 'Material', description: 'A picture, a video or a composition on the surface. Videos and compositions run with the layer, with their sound, and start over at their end. The color of the object tints it.' }),
  P.bool('castShadow', 'Cast Shadows', true, { group: 'Shadows' }),
  P.bool('receiveShadow', 'Receive Shadows', true, { group: 'Shadows' }),
];

const LIGHT: PropertyDescriptor[] = [
  P.color('color', 'Color', '#ffffff', { group: 'Light' }),
  P.num('intensity', 'Intensity', 3, { min: 0, max: 1000, step: 0.1, group: 'Light' }),
  P.bool('castShadow', 'Cast Shadows', true, { group: 'Light' }),
];

const GEOMETRY: Partial<Record<Object3DKind, PropertyDescriptor[]>> = {
  box: [P.vec3('size', 'Size', [1.6, 1.6, 1.6], { group: 'Geometry' }), P.num('bevel', 'Bevel Radius', 0.08, { min: 0, max: 1, step: 0.01, group: 'Geometry', animatable: false })],
  sphere: [P.num('radius', 'Radius', 1, { min: 0.001, step: 0.01, group: 'Geometry' }), P.num('segments', 'Segments', 48, { min: 3, max: 256, step: 1, group: 'Geometry', animatable: false })],
  plane: [P.vec2('size', 'Size', [4, 4], { group: 'Geometry' })],
  cylinder: [
    P.num('radiusTop', 'Top Radius', 0.8, { min: 0, step: 0.01, group: 'Geometry' }),
    P.num('radiusBottom', 'Bottom Radius', 0.8, { min: 0, step: 0.01, group: 'Geometry' }),
    P.num('height', 'Height', 2, { min: 0.001, step: 0.01, group: 'Geometry' }),
  ],
  cone: [P.num('radius', 'Radius', 1, { min: 0.001, step: 0.01, group: 'Geometry' }), P.num('height', 'Height', 2, { min: 0.001, step: 0.01, group: 'Geometry' })],
  torus: [P.num('radius', 'Radius', 1.1, { min: 0.001, step: 0.01, group: 'Geometry' }), P.num('tube', 'Tube', 0.38, { min: 0.001, step: 0.01, group: 'Geometry' })],
  torusKnot: [
    P.num('radius', 'Radius', 1, { min: 0.001, step: 0.01, group: 'Geometry' }),
    P.num('tube', 'Tube', 0.3, { min: 0.001, step: 0.01, group: 'Geometry' }),
    P.num('p', 'P', 2, { step: 1, group: 'Geometry', animatable: false }),
    P.num('q', 'Q', 3, { step: 1, group: 'Geometry', animatable: false }),
  ],
  icosahedron: [P.num('radius', 'Radius', 1.2, { min: 0.001, step: 0.01, group: 'Geometry' }), P.num('detail', 'Detail', 0, { min: 0, max: 6, step: 1, group: 'Geometry', animatable: false })],
  capsule: [P.num('radius', 'Radius', 0.6, { min: 0.001, step: 0.01, group: 'Geometry' }), P.num('length', 'Length', 1.4, { min: 0, step: 0.01, group: 'Geometry' })],
  text3d: [
    P.text('text', 'Text', 'NEXUS', { group: 'Text' }),
    { key: 'font', label: 'Font', type: 'font', default: 'Inter', group: 'Text', outlineFont: true, description: 'A bundled family or an imported TTF, OTF or WOFF font.' },
    P.num('size', 'Size', 1, { min: 0.01, step: 0.01, group: 'Text' }),
    P.num('depth', 'Extrude Depth', 0.25, { min: 0, step: 0.01, group: 'Text' }),
    P.bool('bevel', 'Bevel', true, { group: 'Text' }),
    P.enum('align', 'Align', 'center', ['left', 'center', 'right'], { group: 'Text' }),
  ],
  model: [P.asset('asset', 'Model (GLTF/GLB)', ['model'], { group: 'Model' }), P.str('clip', 'Animation Clip', '', { group: 'Model' }), P.num('clipSpeed', 'Clip Speed', 1, { step: 0.05, group: 'Model' })],
  particles3d: [
    P.num('count', 'Count', 2000, { min: 1, max: 200000, step: 1, group: 'Particles', animatable: false }),
    P.num('spread', 'Spread', 6, { min: 0, step: 0.1, group: 'Particles' }),
    P.num('size', 'Point Size', 0.05, { min: 0.001, step: 0.005, group: 'Particles' }),
    P.color('color', 'Color', '#00E5FF', { group: 'Particles' }),
    P.color('color2', 'Color 2', '#7C4DFF', { group: 'Particles' }),
    P.num('speed', 'Swirl Speed', 0.3, { step: 0.01, group: 'Particles' }),
    P.enum('distribution', 'Distribution', 'sphere', ['sphere', 'cube', 'galaxy', 'ring'], { group: 'Particles' }),
    P.num('seed', 'Seed', 7, { step: 1, group: 'Particles', animatable: false }),
  ],
  group: [],
  pointLight: [...LIGHT, P.num('distance', 'Range', 0, { min: 0, step: 0.1, group: 'Light' })],
  directionalLight: [...LIGHT, P.vec3('target', 'Target', [0, 0, 0], { group: 'Light' })],
  spotLight: [
    ...LIGHT,
    P.vec3('target', 'Target', [0, 0, 0], { group: 'Light' }),
    P.angle('angle', 'Cone Angle', 30, { min: 1, max: 89, group: 'Light' }),
    P.num('penumbra', 'Penumbra', 0.4, { min: 0, max: 1, step: 0.01, group: 'Light' }),
  ],
};

const isLight = (k: Object3DKind) => k === 'pointLight' || k === 'directionalLight' || k === 'spotLight';

export const OBJECT3D_LABELS: Record<Object3DKind, string> = {
  box: 'Box', sphere: 'Sphere', plane: 'Plane', cylinder: 'Cylinder', cone: 'Cone', torus: 'Torus', torusKnot: 'Torus Knot',
  icosahedron: 'Icosahedron', capsule: 'Capsule', text3d: '3D Text', model: 'Model (GLTF)', particles3d: '3D Particles',
  group: 'Group', pointLight: 'Point Light', directionalLight: 'Directional Light', spotLight: 'Spot Light',
};

const descriptors = new Map<Object3DKind, PropertyDescriptor[]>();

export function object3DDescriptors(kind: Object3DKind): PropertyDescriptor[] {
  let list = descriptors.get(kind);
  if (!list) descriptors.set(kind, (list = collect(kind)));
  return list;
}

function collect(kind: Object3DKind): PropertyDescriptor[] {
  const geo = GEOMETRY[kind] ?? [];
  if (isLight(kind)) return [...XFORM.slice(0, 1), ...geo];
  if (kind === 'group') return XFORM;
  if (kind === 'particles3d') return [...XFORM, ...geo];
  if (kind === 'model') return [...XFORM, ...geo, ...MATERIAL.filter((m) => ['castShadow', 'receiveShadow', 'opacity'].includes(m.key))];
  return [...XFORM, ...geo, ...MATERIAL];
}

export const OBJECT3D_KINDS = Object.keys(OBJECT3D_LABELS) as Object3DKind[];

/**
 * @nexus/core — the platform-independent heart of NEXUS MOTION:
 * document model, property registries, animation math and evaluation.
 */
export * from './math/vec';
export * as Mat from './math/matrix';
export type { Mat2D } from './math/matrix';
export * as Space from './math/space';
export type { Mat4 } from './math/space';
export * from './math/color';
export * from './math/bezier';
export * from './math/gradient';
export * from './math/path';
export * from './math/random';
export * from './math/noise';

export * from './model/types';
export * from './model/ids';
export * from './model/factory';
export * from './model/query';
export * from './model/blend';

export * from './registry/descriptors';
export * from './registry/labels';
export * from './registry/layerTypes';
export * from './registry/effects';
export * from './registry/objects3d';
export * from './registry/shapes';
export * from './registry/fonts';
export * from './shaders/annotations';

export * from './animation/easing';
export * from './animation/interpolate';
export * from './animation/keyframes';
export * from './animation/motion';
export * from './animation/evaluator';
export * from './animation/fit';
export * from './animation/bounds';
export * from './animation/sound';

export * from './physics';

export * from './project/ops';
export * from './project/time';
export * from './project/hierarchy';
export * from './project/items';
export * from './project/texture';
export * from './project/scriptMerge';
export * from './project/serialize';
export * from './project/versions';

export * from './codegen/declarative';

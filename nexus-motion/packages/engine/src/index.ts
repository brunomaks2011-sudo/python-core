/**
 * @nexus/engine — GPU renderer for NEXUS MOTION compositions.
 *
 * Pixi.js (WebGL) renders 2D layers, effects, masks, mattes and blending; Three.js renders
 * 3D scene layers into textures that composite with 2D. Audio uses WebAudio and exports
 * use WebCodecs (mediabunny), gifenc and fflate, with an optional native FFmpeg bridge.
 */
export { Engine, type EngineOptions, type RenderOptions, type RenderStats } from './Engine';
export { AssetCache, type AssetUrlResolver } from './assets/AssetCache';
export { videoFacts, type VideoFacts } from './assets/videoFile';
export { CompRenderer, pointInQuad, type CompFrame, type LayerGeometry } from './compose/CompRenderer';
export { SceneView, type ObjectPlace, type SceneCamera, type SceneTools, type Sight } from './three/SceneView';
export { encodeWav, listenTo } from './assets/sound';
export { AudioEngine, computePeaks, type AwaitedExpressions, type PlayOptions, type WaveformPeaks } from './audio/AudioEngine';
export { collectAudioClips, type AudioClip } from './audio/clips';
export { Listener } from './audio/listen';
export {
  Exporter,
  ExportAbortedError,
  FORMAT_INFO,
  planExport,
  type ExportFile,
  type ExportHooks,
  type ExportPhase,
  type ExportProgress,
  type ExportQuality,
  type ExportResult,
  type ExportSettings,
  type ExporterOptions,
  type FfmpegBridge,
  type FfmpegJob,
  type FfmpegSession,
} from './export/Exporter';
export { EFFECT_IMPLS, registerEffectImpl, type EffectFrame, type EffectImpl, type EffectInstance } from './effects/builtin';
export { compileUserShader, createCustomEffect, createLayerShader, shaderEffect, type ShaderEffectSpec } from './effects/custom';
export { validateFragment, type GlslDiagnostic } from './gl/filters';
export { simulateParticles, particleParams, type ParticleParams } from './particles/simulate';
export { partPose, partProgress, revealRanks, textParts, typedLines, type PartPose, type TextPart } from './layers/reveal';
export type { EngineServices, LayerContent, ContentFrame, Rect } from './layers/types';

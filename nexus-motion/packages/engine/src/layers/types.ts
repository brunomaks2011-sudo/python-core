import type { Container, Renderer, Texture } from 'pixi.js';
import type { Composition, CompositionEvaluator, ExpressionResolver, Layer, Project, PropValue, StillValues, Vec2 } from '@nexus/core';
import type { AssetCache } from '../assets/AssetCache';
import type { EffectImpl } from '../effects/builtin';
import type { SceneTools } from '../three/SceneView';

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Services shared by all renderers of one Engine. */
export interface EngineServices {
  renderer: Renderer;
  assets: AssetCache;
  /** Ask the host to render again (asset loaded, video seeked...). */
  invalidate(): void;
  /**
   * Report or clear a problem (shown in the UI). Keys: `layer:<id>` for render errors,
   * which the compositor sets and clears on every frame, `layer:<id>:<what>` for problems
   * found by the layer's content, `effect:<layer>:<effect>`.
   */
  diagnose(key: string, message: string | null): void;
  /** Async work the next exported frame must wait for. */
  waitFor(p: Promise<unknown>): void;
  /**
   * Copy a texture onto a canvas, which takes its size: Three.js cannot use the textures of
   * Pixi. What has been drawn for the current frame is not lost, because layers only prepare it.
   */
  copy(texture: Texture, canvas: HTMLCanvasElement): void;
  /** Rendering an exact frame right now. */
  readonly exporting: boolean;
  /** Frames go to files, never to a viewer (EngineOptions.offline). */
  readonly offline: boolean;
  /** Effects by type. */
  readonly effects: Readonly<Record<string, EffectImpl>>;
  /** Values of properties that do not move, which every frame needs again. */
  readonly still: StillValues;
}

export interface ContentFrame {
  services: EngineServices;
  project: Project;
  comp: Composition;
  layer: Layer;
  evaluator: CompositionEvaluator;
  expressions?: ExpressionResolver;
  /** The same object as in the last frame if nothing moves. */
  props: Readonly<Record<string, PropValue>>;
  compTime: number;
  localTime: number;
  sourceTime: number;
  /** Render pixels per composition pixel. */
  viewScale: number;
  /** Scale of this layer's content on screen relative to its own pixels, along the axis that shows most detail. */
  worldScale: number;
  playing: boolean;
  /** Time of the composition that is shown or played, which this one may be nested in. */
  rootTime: number;
  /** The compositions that this layer is in, from the outside in. The last one is its own. */
  within: readonly string[];
  motionBlur: boolean;
}

export interface LayerContent {
  readonly view: Container;
  update(frame: ContentFrame): void;
  /**
   * Content that takes time to draw has this. It sets the bounds without drawing, so that
   * nothing needs to be drawn while the layer is invisible or outside of the picture.
   */
  resize?(frame: ContentFrame): void;
  /** Bounds of the content in layer space (anchor-relative, before transform). */
  bounds(): Rect;
  /**
   * The content consists of parts, but no two of them lie on top of each other. Then the parts
   * can be made transparent instead of a picture of the whole, which takes much less time.
   */
  readonly flat?: boolean;
  /** Content that can be empty in large parts tells whether something is drawn at a point of the layer. */
  covers?(point: Vec2): boolean;
  /** 3D scenes: where their objects are in the picture. */
  scene3d?(): SceneTools | null;
  destroy(): void;
}

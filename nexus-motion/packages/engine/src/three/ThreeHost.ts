/**
 * Shared Three.js renderer used by every 3D scene layer. Three.js is loaded lazily the
 * first time a composition contains a 3D layer, keeping the 2D studio fast to start.
 */
import type * as THREE_NS from 'three';
import type { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import type { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import type { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import type { BokehPass } from 'three/addons/postprocessing/BokehPass.js';
import type { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import type { FontData } from 'three/addons/loaders/FontLoader.js';
import { ContextWatch } from '../gl/context';
import { OutlineFonts } from './OutlineFonts';

export type ThreeModule = typeof THREE_NS;

export interface ThreeAddons {
  EffectComposer: typeof EffectComposer;
  RenderPass: typeof RenderPass;
  UnrealBloomPass: typeof UnrealBloomPass;
  BokehPass: typeof BokehPass;
  OutputPass: typeof OutputPass;
  RoomEnvironment: typeof import('three/addons/environments/RoomEnvironment.js').RoomEnvironment;
  RoundedBoxGeometry: typeof import('three/addons/geometries/RoundedBoxGeometry.js').RoundedBoxGeometry;
  TextGeometry: typeof import('three/addons/geometries/TextGeometry.js').TextGeometry;
  GLTFLoader: typeof import('three/addons/loaders/GLTFLoader.js').GLTFLoader;
  cloneSkinned: typeof import('three/addons/utils/SkeletonUtils.js').clone;
  fonts: OutlineFonts;
}

export interface PostFX {
  /** Behind everything: red, green, blue and opacity as they are shown, 0 to 1. */
  background: readonly [number, number, number, number];
  bloomStrength: number;
  bloomRadius: number;
  bloomThreshold: number;
  dof: boolean;
  dofFocus: number;
  dofAperture: number;
}

/**
 * The end of the post effects. Unlike the pass of three.js it keeps the opacity of the
 * picture, lets glow shine on what is behind the layer, and shows the background in exactly
 * the color that was chosen, like without post effects.
 */
const FINISH = `
precision highp float;
uniform sampler2D tDiffuse; // the objects, colors multiplied with their opacity
uniform sampler2D tGlow;
uniform float glow;
uniform vec4 background;
#include <tonemapping_pars_fragment>
#include <colorspace_pars_fragment>
varying vec2 vUv;

vec3 shown(vec3 light) {
#if defined(ACES_FILMIC_TONE_MAPPING)
  light = ACESFilmicToneMapping(light);
#elif defined(AGX_TONE_MAPPING)
  light = AgXToneMapping(light);
#elif defined(NEUTRAL_TONE_MAPPING)
  light = NeutralToneMapping(light);
#endif
  return clamp(sRGBTransferOETF(vec4(light, 1.0)).rgb, 0.0, 1.0);
}

void main() {
  vec4 objects = texture2D(tDiffuse, vUv);
  vec4 bloom = texture2D(tGlow, vUv);
  vec3 light = bloom.rgb * bloom.a * glow;
  float a = clamp(objects.a, 0.0, 1.0);
  vec3 solid = shown((a > 0.0 ? objects.rgb / a : vec3(0.0)) + light);
  // beside the objects, light hides what is behind it as much as it is bright
  vec3 halo = shown(light);
  vec4 color = vec4(mix(halo, solid, a), mix(max(halo.r, max(halo.g, halo.b)), 1.0, a));
  gl_FragColor = color + vec4(background.rgb * background.a, background.a) * (1.0 - color.a);
}`;

export class ThreeHost {
  readonly canvas: HTMLCanvasElement;
  readonly renderer: THREE_NS.WebGLRenderer;
  private composer: EffectComposer | null = null;
  private renderPass: RenderPass | null = null;
  private bloom: UnrealBloomPass | null = null;
  private bokeh: BokehPass | null = null;
  private finish: OutputPass | null = null;
  private envCache = new Map<string, THREE_NS.Texture>();
  private readonly context: ContextWatch;

  private constructor(
    readonly T: ThreeModule,
    readonly addons: ThreeAddons,
  ) {
    this.canvas = document.createElement('canvas');
    this.renderer = new T.WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: true, premultipliedAlpha: true, preserveDrawingBuffer: true });
    this.renderer.outputColorSpace = T.SRGBColorSpace;
    this.renderer.shadowMap.type = T.PCFSoftShadowMap;
    this.context = new ContextWatch(this.renderer.getContext(), (lost) => {
      if (lost) return;
      this.envCache.clear();
      this.composer = null;
    });
  }

  /** The graphics driver has stopped: nothing can be drawn. */
  get lost(): boolean {
    return this.context.lost;
  }

  /** Changes when everything has to be drawn again. */
  get restarts(): number {
    return this.context.restarts;
  }

  /** Resolves when it is possible to draw. */
  back(): Promise<void> {
    return this.context.back();
  }

  static async load(): Promise<ThreeHost> {
    const [T, ec, rp, ub, bp, op, re, rb, tg, gl, su, fl, fontJson] = await Promise.all([
      import('three'),
      import('three/addons/postprocessing/EffectComposer.js'),
      import('three/addons/postprocessing/RenderPass.js'),
      import('three/addons/postprocessing/UnrealBloomPass.js'),
      import('three/addons/postprocessing/BokehPass.js'),
      import('three/addons/postprocessing/OutputPass.js'),
      import('three/addons/environments/RoomEnvironment.js'),
      import('three/addons/geometries/RoundedBoxGeometry.js'),
      import('three/addons/geometries/TextGeometry.js'),
      import('three/addons/loaders/GLTFLoader.js'),
      import('three/addons/utils/SkeletonUtils.js'),
      import('three/addons/loaders/FontLoader.js'),
      import('three/examples/fonts/helvetiker_bold.typeface.json'),
    ]);
    const builtin = ((fontJson as { default?: unknown }).default ?? fontJson) as unknown as FontData;
    return new ThreeHost(T, {
      EffectComposer: ec.EffectComposer,
      RenderPass: rp.RenderPass,
      UnrealBloomPass: ub.UnrealBloomPass,
      BokehPass: bp.BokehPass,
      OutputPass: op.OutputPass,
      RoomEnvironment: re.RoomEnvironment,
      RoundedBoxGeometry: rb.RoundedBoxGeometry,
      TextGeometry: tg.TextGeometry,
      GLTFLoader: gl.GLTFLoader,
      cloneSkinned: su.clone,
      fonts: new OutlineFonts(fl.Font, builtin),
    });
  }

  /** Pre-filtered environment map for image based lighting presets. */
  environment(preset: string): THREE_NS.Texture | null {
    if (preset === 'none') return null;
    const hit = this.envCache.get(preset);
    if (hit) return hit;
    const T = this.T;
    const pmrem = new T.PMREMGenerator(this.renderer);
    let tex: THREE_NS.Texture;
    if (preset === 'studio') {
      tex = pmrem.fromScene(new this.addons.RoomEnvironment(), 0.04).texture;
    } else {
      // simple gradient skies rendered into an env map
      const scene = new T.Scene();
      const colors: Record<string, [string, string]> = { sunset: ['#ff9a5a', '#2a1a4a'], night: ['#1a2a5a', '#02040a'], neon: ['#ff2fd0', '#00e5ff'] };
      const [top, bottom] = colors[preset] ?? ['#ffffff', '#404040'];
      const geo = new T.SphereGeometry(10, 32, 16);
      const mat = new T.ShaderMaterial({
        side: T.BackSide,
        uniforms: { top: { value: new T.Color(top) }, bottom: { value: new T.Color(bottom) } },
        vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
        fragmentShader: 'uniform vec3 top; uniform vec3 bottom; varying vec3 vP; void main(){ gl_FragColor = vec4(mix(bottom, top, smoothstep(-0.4, 0.8, vP.y)), 1.0); }',
      });
      scene.add(new T.Mesh(geo, mat));
      tex = pmrem.fromScene(scene, 0.02).texture;
      geo.dispose();
      mat.dispose();
    }
    pmrem.dispose();
    this.envCache.set(preset, tex);
    return tex;
  }

  render(scene: THREE_NS.Scene, camera: THREE_NS.PerspectiveCamera, width: number, height: number, fx: PostFX): HTMLCanvasElement {
    const r = this.renderer;
    if (this.canvas.width !== width || this.canvas.height !== height) r.setSize(width, height, false);
    r.setPixelRatio(1);
    const [red, green, blue, opacity] = fx.background;
    r.setClearColor(new this.T.Color().setRGB(red, green, blue, this.T.SRGBColorSpace), opacity);
    if (fx.bloomStrength <= 0.001 && !fx.dof) {
      r.render(scene, camera);
      return this.canvas;
    }
    const composer = (this.composer ??= this.passes(scene, camera));
    composer.setSize(width, height);
    // the passes exchange their buffers; only one of them has smooth edges
    composer.writeBuffer = composer.renderTarget1;
    composer.readBuffer = composer.renderTarget2;
    this.renderPass!.scene = scene;
    this.renderPass!.camera = camera;
    this.bokeh!.scene = scene;
    this.bokeh!.camera = camera;
    this.bokeh!.enabled = fx.dof;
    const bu = this.bokeh!.uniforms as Record<string, { value: number }>;
    bu.focus.value = fx.dofFocus;
    bu.aperture.value = fx.dofAperture;
    bu.maxblur.value = 0.02;
    this.bloom!.enabled = fx.bloomStrength > 0.001;
    this.bloom!.strength = fx.bloomStrength;
    this.bloom!.radius = fx.bloomRadius;
    this.bloom!.threshold = fx.bloomThreshold;
    const fu = this.finish!.uniforms as Record<string, { value: unknown }>;
    fu.glow.value = this.bloom!.enabled ? 1 : 0;
    fu.tGlow.value = this.bloom!.renderTargetsHorizontal[0].texture;
    (fu.background.value as THREE_NS.Vector4).set(red, green, blue, opacity);
    composer.render();
    return this.canvas;
  }

  private passes(scene: THREE_NS.Scene, camera: THREE_NS.PerspectiveCamera): EffectComposer {
    const { T, addons: A, renderer: r } = this;
    const composer = new A.EffectComposer(r);
    composer.renderTarget2.samples = 4;

    this.renderPass = new A.RenderPass(scene, camera);
    // only the objects, on nothing. Glass still sees the background, which is the clear color
    this.renderPass.render = (_renderer, _write, read) => {
      const color = r.getClearColor(new T.Color());
      const alpha = r.getClearAlpha();
      r.setRenderTarget(read);
      r.setClearColor(0x000000, 0);
      r.clear();
      r.setClearColor(color, alpha);
      r.autoClear = false;
      r.render(this.renderPass!.scene, this.renderPass!.camera);
      r.autoClear = true;
    };

    this.bokeh = new A.BokehPass(scene, camera, { focus: 7, aperture: 0.004, maxblur: 0.02 });
    const blur = this.bokeh.materialBokeh;
    blur.fragmentShader = blur.fragmentShader.replace('gl_FragColor.a = 1.0;', '');

    this.bloom = new A.UnrealBloomPass(new T.Vector2(1, 1), 0, 0.4, 0.8);
    // it would write into the opacity: the last pass adds the glow instead
    this.bloom.blendMaterial.visible = false;

    this.finish = new A.OutputPass();
    Object.assign(this.finish.uniforms, { tGlow: { value: null }, glow: { value: 0 }, background: { value: new T.Vector4() } });
    this.finish.material.fragmentShader = FINISH;

    for (const pass of [this.renderPass, this.bokeh, this.bloom, this.finish]) composer.addPass(pass);
    return composer;
  }

  dispose(): void {
    this.context.destroy();
    this.composer?.dispose();
    for (const t of this.envCache.values()) t.dispose();
    this.renderer.dispose();
  }
}

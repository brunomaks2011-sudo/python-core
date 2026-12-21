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
  bloomStrength: number;
  bloomRadius: number;
  bloomThreshold: number;
  dof: boolean;
  dofFocus: number;
  dofAperture: number;
}

export class ThreeHost {
  readonly canvas: HTMLCanvasElement;
  readonly renderer: THREE_NS.WebGLRenderer;
  private composer: EffectComposer | null = null;
  private renderPass: RenderPass | null = null;
  private bloom: UnrealBloomPass | null = null;
  private bokeh: BokehPass | null = null;
  private envCache = new Map<string, THREE_NS.Texture>();

  private constructor(
    readonly T: ThreeModule,
    readonly addons: ThreeAddons,
  ) {
    this.canvas = document.createElement('canvas');
    this.renderer = new T.WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: true, premultipliedAlpha: true, preserveDrawingBuffer: true });
    this.renderer.outputColorSpace = T.SRGBColorSpace;
    this.renderer.shadowMap.type = T.PCFSoftShadowMap;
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
    const usePost = fx.bloomStrength > 0.001 || fx.dof;
    if (!usePost) {
      r.render(scene, camera);
      return this.canvas;
    }
    const A = this.addons;
    if (!this.composer) {
      this.composer = new A.EffectComposer(r);
      this.renderPass = new A.RenderPass(scene, camera);
      this.bloom = new A.UnrealBloomPass(new this.T.Vector2(width, height), 0, 0.4, 0.8);
      this.bokeh = new A.BokehPass(scene, camera, { focus: 7, aperture: 0.004, maxblur: 0.02 });
      this.composer.addPass(this.renderPass);
      this.composer.addPass(this.bokeh);
      this.composer.addPass(this.bloom);
      this.composer.addPass(new A.OutputPass());
    }
    this.composer.setSize(width, height);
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
    this.composer.render();
    return this.canvas;
  }

  dispose(): void {
    this.composer?.dispose();
    for (const t of this.envCache.values()) t.dispose();
    this.renderer.dispose();
  }
}

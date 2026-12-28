/** Layers rendered offscreen into a texture: precomps, GLSL shader layers and particles. */
import { Container, Matrix, Particle, ParticleContainer, Rectangle, Sprite, Texture, type RenderTexture } from 'pixi.js';
import { findComposition, type Composition, type PropValue, type Vec2 } from '@nexus/core';
import { createLayerShader } from '../effects/custom';
import { affordable, targetOfSize } from '../gl/target';
import { particleParams, simulateParticles, type ParticleState } from '../particles/simulate';
import type { ContentFrame, LayerContent, Rect } from './types';

const vec = (v: PropValue | undefined, d: Vec2): Vec2 => (Array.isArray(v) && typeof v[0] === 'number' ? [Number(v[0]), Number(v[1])] : d);

/** Minimal surface of CompRenderer needed by precomp layers (avoids an import cycle). */
export interface NestedComp {
  readonly stage: Container;
  update(frame: { project: ContentFrame['project']; time: number; rootTime?: number; viewScale: number; playing: boolean; motionBlur: boolean; transparent: boolean; expressions?: ContentFrame['expressions'] }): void;
  destroy(): void;
}
export type NestedCompFactory = (compId: string, depth: number) => NestedComp;

export class PrecompContent implements LayerContent {
  readonly view = new Sprite(Texture.EMPTY);
  private rt: RenderTexture | null = null;
  private nested: NestedComp | null = null;
  private compId: string | null = null;
  private size: Vec2 = [1920, 1080];
  private res = 1;

  constructor(private readonly factory: NestedCompFactory) {
    this.view.anchor.set(0.5);
  }

  private shown(frame: ContentFrame): Composition | undefined {
    const id = frame.layer.source?.compositionId;
    const comp = id ? findComposition(frame.project, id) : undefined;
    if (comp) this.size = [comp.width, comp.height];
    return comp;
  }

  resize(frame: ContentFrame): void {
    this.shown(frame);
  }

  update(frame: ContentFrame): void {
    const comp = this.shown(frame);
    if (!comp || frame.depth > 12) {
      this.view.visible = false;
      return;
    }
    this.view.visible = true;
    if (comp.id !== this.compId) {
      this.nested?.destroy();
      this.nested = this.factory(comp.id, frame.depth + 1);
      this.compId = comp.id;
    }
    const res = Math.min(2, Math.max(0.1, frame.viewScale * Math.min(2, frame.worldScale)));
    this.res = affordable(Math.round(res * 20) / 20, comp.width, comp.height);
    this.rt = targetOfSize(this.rt, comp.width * this.res, comp.height * this.res);
    // where its time is bent, it stands still at its ends
    const time = frame.layer.timeRemap?.enabled ? Math.max(0, Math.min(comp.duration - 1 / comp.fps, frame.sourceTime)) : frame.sourceTime;
    this.nested!.update({ project: frame.project, time, rootTime: frame.rootTime, viewScale: this.res, playing: frame.playing, motionBlur: frame.motionBlur, transparent: true, expressions: frame.expressions });
    frame.services.renderer.render({ container: this.nested!.stage, target: this.rt, clear: true, clearColor: [0, 0, 0, 0] });
    if (this.view.texture !== this.rt) this.view.texture = this.rt;
    this.view.scale.set(1 / this.res);
  }

  bounds(): Rect {
    return { x: -this.size[0] / 2, y: -this.size[1] / 2, width: this.size[0], height: this.size[1] };
  }

  destroy(): void {
    this.nested?.destroy();
    this.view.destroy();
    this.rt?.destroy(true);
  }
}

export class ShaderContent implements LayerContent {
  readonly view = new Sprite(Texture.EMPTY);
  private quad = new Sprite(Texture.WHITE);
  private holder = new Container();
  private rt: RenderTexture | null = null;
  private shader: ReturnType<typeof createLayerShader> | null = null;
  private code = '';
  private size: Vec2 = [1920, 1080];

  constructor() {
    this.view.anchor.set(0.5);
    this.holder.addChild(this.quad);
  }

  resize(frame: ContentFrame): void {
    this.size = vec(frame.props.size, [frame.comp.width, frame.comp.height]).map((v) => Math.max(0, v)) as Vec2;
  }

  update(frame: ContentFrame): void {
    this.resize(frame);
    const code = String(frame.props.code ?? '');
    if (code !== this.code || !this.shader) {
      this.code = code;
      this.shader = createLayerShader(code);
      this.quad.filters = [this.shader.filter];
    }
    frame.services.diagnose(`layer:${frame.layer.id}:shader`, this.shader.ok ? null : this.shader.compiled.diagnostics.map((d) => (d.line ? `line ${d.line}: ${d.message}` : d.message)).join('\n'));
    const res = affordable(Math.min(2, Math.max(0.1, frame.viewScale * Math.min(2, frame.worldScale))), ...this.size);
    const w = Math.max(1, Math.round(this.size[0] * res));
    const h = Math.max(1, Math.round(this.size[1] * res));
    this.rt = targetOfSize(this.rt, w, h);
    this.quad.width = w;
    this.quad.height = h;
    this.holder.filterArea = new Rectangle(0, 0, w, h);
    const dur = Math.max(1e-6, frame.layer.outPoint - frame.layer.inPoint);
    this.shader.update(frame.props, { time: frame.compTime, fps: frame.comp.fps, pixelScale: res, width: this.size[0], height: this.size[1], textureFor: (id) => frame.services.assets.textureSource(id) }, frame.sourceTime, (frame.compTime - frame.layer.inPoint) / dur);
    frame.services.renderer.render({ container: this.holder, target: this.rt, clear: true, clearColor: [0, 0, 0, 0] });
    if (this.view.texture !== this.rt) this.view.texture = this.rt;
    this.view.scale.set(this.size[0] / w, this.size[1] / h);
  }

  bounds(): Rect {
    return { x: -this.size[0] / 2, y: -this.size[1] / 2, width: this.size[0], height: this.size[1] };
  }

  destroy(): void {
    this.view.destroy();
    this.holder.destroy({ children: true });
    this.rt?.destroy(true);
  }
}

/* ------------------------------------------------------------------ particles */

const SPRITE_SIZE = 64;
const spriteCache = new Map<string, Texture>();

/** Draw them again when they are needed. Another engine may still show the old ones, so they are not destroyed. */
export function forgetParticleTextures(): void {
  spriteCache.clear();
}

function particleTexture(shape: string): Texture {
  const hit = spriteCache.get(shape);
  if (hit) return hit;
  const c = document.createElement('canvas');
  c.width = c.height = SPRITE_SIZE;
  const g = c.getContext('2d')!;
  const m = SPRITE_SIZE / 2;
  g.fillStyle = '#fff';
  g.strokeStyle = '#fff';
  switch (shape) {
    case 'glow': {
      const grad = g.createRadialGradient(m, m, 0, m, m, m);
      grad.addColorStop(0, 'rgba(255,255,255,1)');
      grad.addColorStop(0.25, 'rgba(255,255,255,0.7)');
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grad;
      g.fillRect(0, 0, SPRITE_SIZE, SPRITE_SIZE);
      break;
    }
    case 'square':
      g.fillRect(6, 6, SPRITE_SIZE - 12, SPRITE_SIZE - 12);
      break;
    case 'star': {
      g.beginPath();
      for (let i = 0; i < 10; i++) {
        const r = i % 2 ? m * 0.42 : m - 2;
        const a = -Math.PI / 2 + (i * Math.PI) / 5;
        g.lineTo(m + Math.cos(a) * r, m + Math.sin(a) * r);
      }
      g.closePath();
      g.fill();
      break;
    }
    case 'spark': {
      const grad = g.createLinearGradient(0, m, SPRITE_SIZE, m);
      grad.addColorStop(0, 'rgba(255,255,255,0)');
      grad.addColorStop(0.7, 'rgba(255,255,255,1)');
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grad;
      g.beginPath();
      g.ellipse(m, m, m - 2, m * 0.14, 0, 0, Math.PI * 2);
      g.fill();
      break;
    }
    case 'ring':
      g.lineWidth = 6;
      g.beginPath();
      g.arc(m, m, m - 6, 0, Math.PI * 2);
      g.stroke();
      break;
    default:
      g.beginPath();
      g.arc(m, m, m - 2, 0, Math.PI * 2);
      g.fill();
  }
  const tex = Texture.from(c);
  spriteCache.set(shape, tex);
  return tex;
}

export class ParticlesContent implements LayerContent {
  readonly view = new Container();
  private pc: ParticleContainer<Particle> | null = null;
  private shape = '';
  private pool: Particle[] = [];
  private state: ParticleState | undefined;
  private extent = 400;

  private ensure(shape: string) {
    if (this.pc && shape === this.shape) return;
    if (this.pc) {
      this.view.removeChild(this.pc);
      this.pc.destroy();
    }
    this.shape = shape;
    this.pool = [];
    this.pc = new ParticleContainer<Particle>({
      texture: particleTexture(shape),
      dynamicProperties: { position: true, rotation: true, vertex: true, color: true, uvs: false },
      boundsArea: new Rectangle(-8192, -8192, 16384, 16384),
    });
    this.view.addChild(this.pc);
  }

  update(frame: ContentFrame): void {
    const shape = String(frame.props.particleShape ?? 'glow');
    this.ensure(shape);
    const pc = this.pc!;
    const pp = particleParams(frame.props);
    this.state = simulateParticles(pp, frame.sourceTime, this.state);
    const st = this.state;
    const tex = particleTexture(shape);
    while (this.pool.length < st.count) {
      const p = new Particle({ texture: tex, anchorX: 0.5, anchorY: 0.5 });
      this.pool.push(p);
      pc.addParticle(p);
    }
    let maxR = 100;
    const inv = 1 / SPRITE_SIZE;
    for (let i = 0; i < this.pool.length; i++) {
      const p = this.pool[i];
      if (i < st.count) {
        p.x = st.x[i];
        p.y = st.y[i];
        const s = st.size[i] * inv;
        p.scaleX = shape === 'spark' ? s * 2.2 : s;
        p.scaleY = s;
        p.rotation = st.rotation[i];
        p.tint = st.tint[i];
        p.alpha = st.alpha[i];
        const r = Math.max(Math.abs(st.x[i]), Math.abs(st.y[i]));
        if (r > maxR) maxR = r;
      } else {
        p.alpha = 0;
        p.scaleX = p.scaleY = 0;
      }
    }
    this.extent = maxR + pp.size;
    const blend = String(frame.props.particleBlend ?? 'add');
    pc.blendMode = blend === 'add' ? 'add' : blend === 'screen' ? 'screen' : 'normal';
    void Matrix;
  }

  bounds(): Rect {
    return { x: -this.extent, y: -this.extent, width: this.extent * 2, height: this.extent * 2 };
  }

  /** Most of the area is empty, and single particles are too small to press. */
  covers(): boolean {
    return false;
  }

  destroy(): void {
    this.view.destroy({ children: true });
  }
}

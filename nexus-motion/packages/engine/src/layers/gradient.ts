import { BufferImageSource, FillGradient, Matrix, Texture } from 'pixi.js';
import { gradientColor, parseColor, type GradientKind, type Vec2 } from '@nexus/core';

const STRIP = 512;
const DISC = 256;

export interface GradientLook {
  colors: string[];
  offset: number;
  /** Start and end of a linear gradient, middle and a point of the rim of a radial one. */
  from: Vec2;
  to: Vec2;
}

/** The colors of a gradient as a picture: a strip, or a disc for radial ones. */
interface Paint {
  key: string;
  kind: GradientKind;
  pixels: Uint8Array;
  texture: Texture;
  users: number;
}

/** Shapes with the same colors share a picture. */
const painted = new Map<string, Paint>();
/** Pictures that nobody uses. They wait for new colors: Pixi can't forget a texture it has drawn a large shape with. */
const spare: Record<GradientKind, Paint[]> = { linear: [], radial: [] };

function release(paint: Paint) {
  if (--paint.users > 0) return;
  painted.delete(paint.key);
  spare[paint.kind].push(paint);
}

/** The picture of these colors, for someone who gives up `old`. */
function paintOf(kind: GradientKind, colors: string[], offset: number, old: Paint | null): Paint {
  const key = `${kind}|${colors.join()}|${offset}`;
  if (old?.key === key) return old;
  const known = painted.get(key);
  if (old) release(old);
  if (known) {
    known.users++;
    return known;
  }
  const paint = spare[kind].pop() ?? newPaint(kind);
  paint.key = key;
  paint.users = 1;
  painted.set(key, paint);
  draw(paint, colors, offset);
  return paint;
}

function newPaint(kind: GradientKind): Paint {
  const [width, height] = kind === 'radial' ? [DISC, DISC] : [STRIP, 1];
  const pixels = new Uint8Array(width * height * 4);
  // `draw` has multiplied the colors by their alpha already
  const source = new BufferImageSource({ resource: pixels, width, height, format: 'rgba8unorm', alphaMode: 'premultiplied-alpha', scaleMode: 'linear', addressMode: 'clamp-to-edge' });
  return { key: '', kind, pixels, texture: new Texture({ source }), users: 0 };
}

function draw({ kind, pixels, texture }: Paint, colors: string[], offset: number) {
  const stops = colors.map((c) => parseColor(c));
  const strip = new Uint8Array(STRIP * 4);
  for (let i = 0; i < STRIP; i++) {
    const [r, g, b, a] = gradientColor(stops, (i + 0.5) / STRIP, offset);
    strip.set([r * a, g * a, b * a, a].map((v) => Math.round(v * 255)), i * 4);
  }
  if (kind === 'linear') pixels.set(strip);
  else {
    const to = new Uint32Array(pixels.buffer);
    const from = new Uint32Array(strip.buffer);
    const mid = DISC / 2;
    for (let y = 0; y < DISC; y++) {
      for (let x = 0; x < DISC; x++) {
        const t = Math.hypot(x + 0.5 - mid, y + 0.5 - mid) / (mid - 1);
        to[y * DISC + x] = from[Math.min(STRIP - 1, Math.floor(t * STRIP))];
      }
    }
  }
  texture.source.update();
}

/**
 * The gradient of a shape. Pixi takes it for one of its own, whose linear gradients run the wrong
 * way when they point up or left, and which draw a new texture for every change.
 */
export class ShapeGradient extends FillGradient {
  private paint: Paint | null = null;

  constructor(readonly kind: GradientKind) {
    super({ type: 'linear', colorStops: [], textureSpace: 'global' });
    this.transform = new Matrix();
  }

  /** Called by Pixi; everything is there already. */
  override buildGradient(): void {}

  /** The same gradient on a copy of the shape that was moved, turned or scaled. */
  on(copy: Matrix): FillGradient {
    return Object.create(this, { transform: { value: this.transform.clone().prepend(copy) } }) as FillGradient;
  }

  look({ colors, offset, from, to }: GradientLook): void {
    const [dx, dy] = [to[0] - from[0], to[1] - from[1]];
    const length = Math.max(1e-3, Math.hypot(dx, dy));
    if (this.kind === 'radial') {
      const k = length / (DISC / 2 - 1);
      this.transform.set(k, 0, 0, k, from[0] - (k * DISC) / 2, from[1] - (k * DISC) / 2);
    } else {
      const [ux, uy] = Math.hypot(dx, dy) > 1e-3 ? [dx / length, dy / length] : [1, 0];
      this.transform.set((ux * length) / STRIP, (uy * length) / STRIP, -uy, ux, from[0], from[1]);
    }
    this.paint = paintOf(this.kind, colors, offset, this.paint);
    this.texture = this.paint.texture;
  }

  override destroy(): void {
    if (this.paint) release(this.paint);
    this.paint = null;
  }
}

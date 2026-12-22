import { RenderTexture } from 'pixi.js';

/** Largest side and number of pixels of a texture that holds a layer with all that is outside of the frame. */
export const MAX_WHOLE = { side: 8192, pixels: 2 ** 25 };

/** Texture pixels per unit of a layer: as many as asked for, or as there is memory for. */
export function affordable(resolution: number, width: number, height: number): number {
  const most = Math.min(MAX_WHOLE.side / Math.max(width, height, 1), Math.sqrt(MAX_WHOLE.pixels / Math.max(width * height, 1)));
  return Math.min(resolution, most);
}

/**
 * A render target of the given size in pixels, reusing `rt` when there is one.
 * `dynamic` matters: only then do sprites that show the target learn about a new size.
 */
export function targetOfSize(rt: RenderTexture | null | undefined, width: number, height: number): RenderTexture {
  const w = Math.max(1, Math.ceil(width));
  const h = Math.max(1, Math.ceil(height));
  if (!rt) return RenderTexture.create({ width: w, height: h, resolution: 1, antialias: true, dynamic: true });
  if (rt.width !== w || rt.height !== h) rt.resize(w, h);
  return rt;
}

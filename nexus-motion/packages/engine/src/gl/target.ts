import { RenderTexture } from 'pixi.js';

/**
 * A render target of the given size in pixels, reusing `rt` when there is one.
 * `dynamic` matters: only then do sprites that show the target learn about a new size.
 */
export function targetOfSize(rt: RenderTexture | null | undefined, width: number, height: number): RenderTexture {
  const w = Math.max(1, Math.ceil(width));
  const h = Math.max(1, Math.ceil(height));
  if (!rt) return RenderTexture.create({ width: w, height: h, resolution: 1, antialias: false, dynamic: true });
  if (rt.width !== w || rt.height !== h) rt.resize(w, h);
  return rt;
}

/** SVG drawings are redrawn for the size they appear at, so they stay sharp at any scale. */
import type { Asset } from '@nexus/core';

const SVG = 'image/svg+xml';

export const isDrawing = (a: Asset): boolean => a.mime === SVG || /\.svg$/i.test(a.name);

/** Longest side of a rasterized drawing in pixels. */
const MAX_SIZE = 4096;
/** Longest side when the size on screen is unknown (3D materials, shaders). */
const GOOD_SIZE = 1024;

/**
 * Pixels per unit a drawing is rasterized with when it appears at `scale`: a power of two
 * that is never smaller than needed, so that a zoom redraws it only now and then.
 */
export function drawingDetail(size: { width?: number; height?: number }, scale?: number): number {
  const longest = Math.max(1, size.width || 512, size.height || 512);
  const needed = scale ?? Math.max(1, GOOD_SIZE / longest);
  // a hair above a step does not need the next one
  const step = Math.ceil(Math.log2(Math.max(needed, 1 / 16)) - 0.01);
  return 2 ** Math.min(step, Math.floor(Math.log2(MAX_SIZE / longest)));
}

/** createImageBitmap() cannot read SVG, an <img> can, and it draws at any size without loss. */
export async function rasterize(blob: Blob, detail: number): Promise<ImageBitmap> {
  const url = URL.createObjectURL(blob.type === SVG ? blob : new Blob([blob], { type: SVG }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round((img.naturalWidth || 512) * detail));
    canvas.height = Math.max(1, Math.round((img.naturalHeight || 512) * detail));
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
    return await createImageBitmap(canvas, { premultiplyAlpha: 'premultiply' });
  } finally {
    URL.revokeObjectURL(url);
  }
}

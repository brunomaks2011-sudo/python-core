/** Pictures for a model: scaled down and encoded, from files, assets or rendered frames. */
import type { ImagePart } from '@nexus/ai';
import { blobToBase64 } from '@nexus/ai';
import { uid, type Asset } from '@nexus/core';
import { platform } from '../../platform';
import { editor } from '../../state/editor';
import { engineHost } from '../engineHost';
import type { Attachment } from './threads';

export const MAX_REFERENCE = 1280;

const encode = (c: HTMLCanvasElement, mime: string, quality?: number) =>
  new Promise<Blob>((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error('The picture could not be encoded.'))), mime, quality));

/** Has any pixel that is not opaque (sampled). */
function hasAlpha(c: HTMLCanvasElement): boolean {
  const probe = document.createElement('canvas');
  probe.width = probe.height = 48;
  const g = probe.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(c, 0, 0, 48, 48);
  const d = g.getImageData(0, 0, 48, 48).data;
  for (let i = 3; i < d.length; i += 4) if (d[i] < 250) return true;
  return false;
}

/** Scale to at most `max` pixels on the long side; JPEG unless there is transparency. */
export async function imageOf(src: CanvasImageSource & { width: number; height: number }, max = MAX_REFERENCE): Promise<{ part: ImagePart; width: number; height: number }> {
  const k = Math.min(1, max / Math.max(src.width, src.height));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(src.width * k));
  c.height = Math.max(1, Math.round(src.height * k));
  const g = c.getContext('2d')!;
  g.imageSmoothingQuality = 'high';
  g.drawImage(src, 0, 0, c.width, c.height);
  const mime = hasAlpha(c) ? 'image/png' : 'image/jpeg';
  const blob = await encode(c, mime, 0.88);
  return { part: { type: 'image', mime, data: await blobToBase64(blob) }, width: c.width, height: c.height };
}

async function decode(blob: Blob): Promise<HTMLCanvasElement> {
  // through an <img>: createImageBitmap does not read SVG
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.naturalWidth || 1024;
    c.height = img.naturalHeight || 1024;
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    return c;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function attachBlob(blob: Blob, name: string, max = MAX_REFERENCE): Promise<Attachment> {
  let picture: HTMLCanvasElement;
  try {
    picture = await decode(blob);
  } catch {
    throw new Error(`${name} is not an image the browser can read.`);
  }
  return { id: uid('att'), name, part: (await imageOf(picture, max)).part };
}

export async function attachAsset(asset: Asset, max = MAX_REFERENCE): Promise<Attachment> {
  const res = await fetch(await platform.assetUrl(asset));
  return attachBlob(await res.blob(), asset.name, max);
}

/** The frame at the playhead, rendered at full quality. */
export async function attachFrame(max = MAX_REFERENCE): Promise<Attachment | null> {
  const shot = await engineHost.exactFrame(max);
  if (!shot) return null;
  return { id: uid('att'), name: `Frame at ${Math.round(editor.time() * 100) / 100} s`, part: (await imageOf(shot, max)).part };
}

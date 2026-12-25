import { describe, expect, it } from 'vitest';
import { GIFEncoder, applyPalette, quantize } from 'gifenc';
import { GifWriter } from '../src/export/gif';

const [width, height] = [16, 8];

/** A picture whose left half has one color and whose right half is `right`. */
function picture(right: number[]): Uint8ClampedArray {
  const px = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) px.set(i % width < width / 2 ? [255, 0, 0, 255] : right, i * 4);
  return px;
}

describe('GIF files', () => {
  it('are the same as when they are written in one go', async () => {
    const frames = [picture([0, 255, 0, 255]), picture([0, 0, 255, 255]), picture([255, 255, 255, 255])];
    const gif = await GifWriter.create();
    for (const [i, rgba] of frames.entries()) await gif.add({ rgba, width, height, colors: 256, alpha: false, delay: 4 + i }, 0);
    const file = await gif.finish();

    const whole = GIFEncoder();
    frames.forEach((rgba, i) => {
      const palette = quantize(rgba, 256, { format: 'rgb565' });
      whole.writeFrame(applyPalette(rgba, palette, 'rgb565'), width, height, { palette, delay: (4 + i) * 10, repeat: 0 });
    });
    whole.finish();
    expect([...file]).toEqual([...whole.bytes()]);
  });

  it('can have holes and play once', async () => {
    const gif = await GifWriter.create();
    await gif.add({ rgba: picture([0, 0, 0, 0]), width, height, colors: 256, alpha: true, delay: 10 }, -1);
    const file = Buffer.from(await gif.finish());
    expect(file.subarray(0, 6).toString()).toBe('GIF89a');
    expect(file.includes('NETSCAPE')).toBe(false);
    // the block before the picture says that a color stands for nothing, and to clear the last frame
    const control = file.indexOf(Buffer.from([0x21, 0xf9, 0x04]));
    expect(file[control + 3] & 1).toBe(1);
    expect((file[control + 3] >> 2) & 7).toBe(2);
    expect(file.at(-1)).toBe(0x3b);
  });
});

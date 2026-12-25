/**
 * GIF files. Finding the best colors for a picture takes a while, so frames are made in
 * workers, several at a time, and put together in their order.
 */
import { applyPalette, GIFEncoder, quantize } from 'gifenc';

export interface GifFrame {
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
  colors: number;
  alpha: boolean;
  /** How long it is shown, in 1/100 s. */
  delay: number;
  /** The first frame brings along the beginning of the file, with how often to repeat (0: forever, -1: never). */
  begin: { repeat: number } | null;
}

/** The part of the file that a frame takes. */
export function encodeFrame({ rgba, width, height, colors, alpha, delay, begin }: GifFrame): Uint8Array {
  const format = alpha ? 'rgba4444' : 'rgb565';
  const palette = quantize(rgba, colors, alpha ? { format, oneBitAlpha: true } : { format });
  const index = applyPalette(rgba, palette, format);
  const clear = alpha ? palette.findIndex((c) => c[3] === 0) : -1;
  const gif = GIFEncoder({ auto: false });
  if (begin) gif.writeHeader();
  gif.writeFrame(index, width, height, {
    first: !!begin,
    palette,
    delay: delay * 10,
    repeat: begin?.repeat ?? 0,
    transparent: clear >= 0,
    transparentIndex: Math.max(0, clear),
    dispose: alpha ? 2 : -1,
  });
  return gif.bytes();
}

export type GifAnswer = { bytes: Uint8Array } | { error: string } | 'ready';

const END = 0x3b;

export class GifWriter {
  private parts: Array<Promise<Uint8Array>> = [];
  /** What each worker still has to answer, in this order. */
  private asked: Array<Array<{ resolve: (bytes: Uint8Array) => void; reject: (e: Error) => void }>>;

  private constructor(private readonly workers: Worker[]) {
    this.asked = workers.map(() => []);
    workers.forEach((w, i) => {
      w.onmessage = ({ data }: MessageEvent<GifAnswer>) => {
        if (data === 'ready') return;
        const next = this.asked[i].shift();
        if ('bytes' in data) next?.resolve(data.bytes);
        else next?.reject(new Error(data.error));
      };
      w.onerror = (e) => this.fail(i, e.message || 'A GIF encoder stopped');
    });
  }

  /** Where there are no workers, frames are made on this thread. */
  static async create(): Promise<GifWriter> {
    const count = typeof Worker === 'undefined' ? 0 : Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1));
    const workers = Array.from({ length: count }, () => new Worker(new URL('./gifWorker.ts', import.meta.url), { type: 'module', name: 'nexus-gif' }));
    const started = await Promise.all(
      workers.map(
        (w) =>
          new Promise<boolean>((ok) => {
            w.onmessage = () => ok(true);
            w.onerror = () => ok(false);
          }),
      ),
    );
    if (started.every(Boolean)) return new GifWriter(workers);
    for (const w of workers) w.terminate();
    return new GifWriter([]);
  }

  private fail(worker: number, message: string): void {
    for (const { reject } of this.asked[worker].splice(0)) reject(new Error(message));
  }

  private make(frame: GifFrame): Promise<Uint8Array> {
    if (!this.workers.length) return new Promise((ok) => ok(encodeFrame(frame)));
    const i = this.parts.length % this.workers.length;
    return new Promise((resolve, reject) => {
      this.asked[i].push({ resolve, reject });
      this.workers[i].postMessage(frame, [frame.rgba.buffer]);
    });
  }

  /** Resolves when there is room for the next frame. The pixels are given away. */
  async add(frame: Omit<GifFrame, 'begin'>, repeat: number): Promise<void> {
    const part = this.make({ ...frame, begin: this.parts.length ? null : { repeat } });
    part.catch(() => {}); // whoever waits for it hears of it
    this.parts.push(part);
    await this.parts[this.parts.length - 1 - this.workers.length];
  }

  async finish(): Promise<Uint8Array> {
    const parts = await Promise.all(this.parts);
    const file = new Uint8Array(parts.reduce((n, p) => n + p.length, 0) + 1);
    let at = 0;
    for (const p of parts) {
      file.set(p, at);
      at += p.length;
    }
    file[at] = END;
    this.destroy();
    return file;
  }

  destroy(): void {
    this.workers.forEach((w, i) => {
      w.terminate();
      this.fail(i, 'The GIF was given up');
    });
  }
}

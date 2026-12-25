/** Makes frames of GIF files, see gif.ts. */
import { encodeFrame, type GifAnswer, type GifFrame } from './gif';

const scope = globalThis as unknown as { postMessage(answer: GifAnswer, transfer?: Transferable[]): void };

addEventListener('message', ({ data }: MessageEvent<GifFrame>) => {
  try {
    const bytes = encodeFrame(data);
    scope.postMessage({ bytes }, [bytes.buffer]);
  } catch (e) {
    scope.postMessage({ error: String((e as Error)?.message ?? e) });
  }
});
scope.postMessage('ready');

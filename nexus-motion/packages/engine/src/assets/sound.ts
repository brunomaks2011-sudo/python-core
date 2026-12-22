/** Decoding sound files and the sound of videos, listening to them, and writing WAV files. */
import type { SoundFacts } from '@nexus/core';
import { Listener } from '../audio/listen';
import { nextTask } from '../gl/wait';
import { eachSound, readSoundtrack } from './videoFile';

/** Everything that can be heard in a file, at the rate of `ctx`. */
export async function decodeSound(url: string, video: boolean, ctx: BaseAudioContext): Promise<AudioBuffer> {
  if (video) {
    const sound = await readSoundtrack(url);
    if (sound) return sound.sampleRate === ctx.sampleRate ? sound : ctx.decodeAudioData(encodeWav(sound).buffer as ArrayBuffer);
  }
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return ctx.decodeAudioData(await res.arrayBuffer());
}

/** Milliseconds of work before other tasks get their turn. */
const SLICE = 6;

/**
 * Find out what can be heard in a file, little by little in the background. Null when there
 * is nothing to hear, or nothing that this runtime can decode.
 */
export async function listenTo(url: string, video: boolean, signal?: AbortSignal): Promise<SoundFacts | null> {
  let listener: Listener | null = null;
  let since = performance.now();
  const rest = async () => {
    if (performance.now() - since < SLICE) return;
    await nextTask();
    signal?.throwIfAborted();
    since = performance.now();
  };
  const take = (piece: Float32Array[], rate: number) => {
    listener ??= new Listener(rate);
    listener.push(piece);
    return rest();
  };
  if (!(await eachSound(url, take))) {
    signal?.throwIfAborted();
    listener = null;
    const whole = await decodeSound(url, video, new OfflineAudioContext(1, 1, 24000)).catch(() => null);
    if (!whole) return null;
    const channels = Array.from({ length: whole.numberOfChannels }, (_, c) => whole.getChannelData(c));
    for (let at = 0; at < whole.length; at += 4096) await take(channels.map((c) => c.subarray(at, at + 4096)), whole.sampleRate);
  }
  signal?.throwIfAborted();
  const steps = (listener as Listener | null)?.finishing();
  for (let step = steps?.next(); step; step = steps!.next()) {
    if (step.done) return step.value.facts;
    await rest();
  }
  return null;
}

/** Encode an AudioBuffer as a 16-bit PCM WAV file. */
export function encodeWav(buffer: AudioBuffer): Uint8Array {
  const ch = buffer.numberOfChannels;
  const n = buffer.length;
  const bytes = 44 + n * ch * 2;
  const out = new Uint8Array(bytes);
  const v = new DataView(out.buffer);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF');
  v.setUint32(4, bytes - 8, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, ch, true);
  v.setUint32(24, buffer.sampleRate, true);
  v.setUint32(28, buffer.sampleRate * ch * 2, true);
  v.setUint16(32, ch * 2, true);
  v.setUint16(34, 16, true);
  str(36, 'data');
  v.setUint32(40, n * ch * 2, true);
  const data = Array.from({ length: ch }, (_, c) => buffer.getChannelData(c));
  let o = 44;
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < ch; c++) {
      const s = Math.max(-1, Math.min(1, data[c][i]));
      v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      o += 2;
    }
  }
  return out;
}

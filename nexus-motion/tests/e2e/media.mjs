/** Inspect rendered files with ffprobe/ffmpeg (skipped gracefully when not installed). */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

export const hasFfmpeg = spawnSync('ffprobe', ['-version']).status === 0 && spawnSync('ffmpeg', ['-version']).status === 0;
if (!hasFfmpeg) console.log('  (ffmpeg not found: exported files are only checked by signature)');

const MAGIC = {
  webm: (b) => b.readUInt32BE(0) === 0x1a45dfa3,
  mp4: (b) => b.toString('latin1', 4, 8) === 'ftyp',
  mov: (b) => b.toString('latin1', 4, 8) === 'ftyp',
  gif: (b) => b.toString('latin1', 0, 6) === 'GIF89a',
  zip: (b) => b.readUInt32LE(0) === 0x04034b50,
  wav: (b) => b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WAVE',
  png: (b) => b.readUInt32BE(0) === 0x89504e47,
  jpg: (b) => b.readUInt16BE(0) === 0xffd8,
};

export function assertSignature(bytes, kind) {
  assert.ok(MAGIC[kind](bytes), `the file is a real ${kind.toUpperCase()}`);
}

/** Streams of a media file with exact (decoded) frame counts. */
export function probe(file) {
  const out = execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-show_streams', '-show_format', '-of', 'json', file], { maxBuffer: 1 << 26 });
  const info = JSON.parse(out);
  const video = info.streams.find((s) => s.codec_type === 'video');
  const audio = info.streams.find((s) => s.codec_type === 'audio');
  const rate = (r) => {
    const [a, b] = String(r ?? '0/1').split('/').map(Number);
    return b ? a / b : 0;
  };
  return {
    duration: Number(info.format.duration),
    video: video && { codec: video.codec_name, width: video.width, height: video.height, fps: rate(video.avg_frame_rate), frames: Number(video.nb_read_frames), alpha: video.tags?.alpha_mode === '1' || /a/.test(String(video.pix_fmt).replace('bgra', 'a').replace('yuv', '').replace('gray', '')) },
    audio: audio && { codec: audio.codec_name, channels: audio.channels, rate: Number(audio.sample_rate) },
  };
}

/** RGBA pixels of decoded frame `n`: `at(x, y)` → [r, g, b, a]. */
export function frameOf(file, n, { width, height, decoder } = {}) {
  const raw = execFileSync(
    'ffmpeg',
    ['-v', 'error', ...(decoder ? ['-c:v', decoder] : []), '-i', file, '-vf', `select=eq(n\\,${n})`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'],
    { maxBuffer: 1 << 28 },
  );
  assert.equal(raw.length, width * height * 4, `frame ${n} decodes to ${width}×${height}`);
  return { at: (x, y) => [...raw.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)] };
}

/** Peak sample level (0..1) of a media file's audio. */
export function audioPeak(file, start = 0, length = 10) {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-ss', String(start), '-t', String(length), '-i', file, '-ac', '1', '-f', 's16le', '-'], { maxBuffer: 1 << 28 });
  let peak = 0;
  for (let i = 0; i + 1 < raw.length; i += 2) peak = Math.max(peak, Math.abs(raw.readInt16LE(i)));
  return peak / 32768;
}

export const read = (file) => readFileSync(file);

/** A WAV file with a sine tone, for audio tests. */
export function toneWav(seconds = 1, freq = 440, rate = 48000) {
  const n = Math.round(seconds * rate);
  const b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0, 'latin1');
  b.writeUInt32LE(36 + n * 2, 4);
  b.write('WAVEfmt ', 8, 'latin1');
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36, 'latin1');
  b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin((i / rate) * Math.PI * 2 * freq) * 16000), 44 + i * 2);
  return b;
}

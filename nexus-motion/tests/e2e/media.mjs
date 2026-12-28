/** Inspect rendered files with ffprobe/ffmpeg (skipped gracefully when not installed). */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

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

/** A clip of 320×180 whose pictures carry their number (five bars, one per bit), with a tone. */
export function countingClip(file, codec, frames = 30, fps = 30) {
  execFileSync('ffmpeg', [
    ...['-v', 'error', '-y'],
    ...['-f', 'lavfi', '-i', `nullsrc=s=320x180:r=${fps},geq=lum='if(bitand(N\\,pow(2\\,floor(X/64)))\\,235\\,16)':cb=128:cr=128`],
    ...['-f', 'lavfi', '-i', 'sine=440:r=48000', '-frames:v', String(frames), '-t', String(frames / fps)],
    ...['-pix_fmt', 'yuv420p', ...codec, file],
  ]);
}

/** The numbers seen at height `y` in every picture of a file made from such a clip. */
export function countFrames(file, { width = 320, height = 180, y = 90 } = {}) {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-fps_mode', 'passthrough', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { maxBuffer: 1 << 28 });
  const numbers = [];
  for (let at = 0; at < raw.length; at += width * height) numbers.push([0, 1, 2, 3, 4].reduce((n, bit) => n + (raw[at + y * width + 32 + bit * 64] > 128 ? 1 << bit : 0), 0));
  return numbers;
}

/** Peak sample level (0..1) of a media file's audio. */
export function audioPeak(file, start = 0, length = 10) {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-ss', String(start), '-t', String(length), '-i', file, '-ac', '1', '-f', 's16le', '-'], { maxBuffer: 1 << 28 });
  let peak = 0;
  for (let i = 0; i + 1 < raw.length; i += 2) peak = Math.max(peak, Math.abs(raw.readInt16LE(i)));
  return peak / 32768;
}

export const read = (file) => readFileSync(file);

/** 16-bit mono WAV. `at` gives the sample at a time, from -1 to 1. */
function wav(seconds, rate, at) {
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
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, at(i / rate))) * 32767), 44 + i * 2);
  return b;
}

/** A sine tone. */
export const toneWav = (seconds = 1, freq = 440, rate = 48000) => wav(seconds, rate, (t) => 0.5 * Math.sin(t * Math.PI * 2 * freq));

/** One tone after another, a second each: [[frequency, loudness], …]. */
export const tonesWav = (tones, rate = 48000) => wav(tones.length, rate, (t) => { const [freq, level] = tones[Math.min(tones.length - 1, Math.floor(t))]; return level * Math.sin(t * Math.PI * 2 * freq); });

/** Frequency and loudness (peak) of the sound in a part of a file. */
export function toneIn(file, start, length) {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-af', `atrim=${start}:${start + length}`, '-ac', '1', '-ar', '48000', '-f', 's16le', '-'], { maxBuffer: 1 << 28 });
  const n = raw.length >> 1;
  let peak = 0;
  let ups = 0;
  let [first, last] = [0, 0];
  for (let i = 0; i < n; i++) {
    const [a, b] = [i ? raw.readInt16LE(i * 2 - 2) : 0, raw.readInt16LE(i * 2)];
    peak = Math.max(peak, Math.abs(b));
    if (i && a < 0 && b >= 0) {
      last = i + b / (a - b);
      if (!ups++) first = last;
    }
  }
  return { freq: ups > 1 && peak > 100 ? ((ups - 1) * 48000) / (last - first) : 0, peak: peak / 32768 };
}

/** Drums: a bass drum on every beat and a hiss between them, beginning after `offset` seconds. */
export function drumsWav({ bpm = 120, beats = 16, offset = 0.25, tail = 0 } = {}) {
  const beat = 60 / bpm;
  let seed = 7;
  const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  return wav(offset + beats * beat + tail, 24000, (t) => {
    const hiss = noise();
    if (t < offset || t >= offset + beats * beat) return 0;
    const since = (t - offset) % beat;
    const between = (since + beat / 2) % beat;
    return 0.8 * Math.sin(2 * Math.PI * (50 * since + 3 * (1 - Math.exp(-30 * since)))) * Math.exp(-12 * since) + 0.12 * hiss * Math.exp(-50 * between);
  });
}

/** A PNG of one color. */
export function png(w, h, [r, g, b]) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf) => {
    let c = 0xffffffff;
    for (const x of buf) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const out = Buffer.alloc(8 + data.length + 4);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc(body), 8 + data.length);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.concat(Array.from({ length: w }, () => Buffer.from([r, g, b])))]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.concat(Array.from({ length: h }, () => row)))), chunk('IEND', Buffer.alloc(0))]);
}

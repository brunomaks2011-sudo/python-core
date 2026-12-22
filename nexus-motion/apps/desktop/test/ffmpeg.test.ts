import { execFileSync, spawnSync } from 'node:child_process';
import { readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { checkJob, encodeArgs, Ffmpeg, findFfmpeg, type EncodeJob } from '../src/ffmpeg';
import { bytes, tempDir } from './helpers';

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
const base: Omit<EncodeJob, 'output'> = { width: 64, height: 32, fps: 30, container: 'mp4', codec: 'h264', alpha: false, quality: 'high', audio: null };
const args = (j: Partial<EncodeJob>, audio: string | null = null) => encodeArgs({ ...base, ...j }, audio, '/out/file.part').join(' ');

describe('arguments', () => {
  it('describe the raw frames and the colours', () => {
    const a = args({});
    expect(a).toContain('-f rawvideo -pixel_format rgba -video_size 64x32 -framerate 30 -i pipe:0');
    expect(a).toContain('-c:v libx264 -preset medium -crf 18');
    expect(a).toContain('format=yuv420p');
    expect(a).toContain('-colorspace bt709');
    expect(a).toContain('+faststart');
    expect(a.endsWith('-f mp4 /out/file.part')).toBe(true);
    expect(a).not.toContain('-map');
  });
  it('use exact broadcast rates', () => {
    expect(args({ fps: 29.97 })).toContain('-framerate 30000/1001 ');
    expect(args({ fps: 23.976 })).toContain('-framerate 24000/1001 ');
    expect(args({ fps: 59.94 })).toContain('-framerate 60000/1001 ');
    expect(args({ fps: 25 })).toContain('-framerate 25 ');
    expect(args({ fps: 12.5 })).toContain('-framerate 12.5 ');
  });
  it('keep transparency where the codec has it', () => {
    expect(args({ codec: 'prores', container: 'mov', alpha: true })).toMatch(/yuva444p10le.*-profile:v 4444.*-alpha_bits 16/);
    expect(args({ codec: 'prores', container: 'mov' })).toMatch(/yuv422p10le.*-profile:v hq/);
    expect(args({ codec: 'vp9', container: 'webm', alpha: true })).toMatch(/yuva420p.*-auto-alt-ref 0/);
  });
  it('add sound in a format the container knows', () => {
    expect(args({}, '/tmp/a.wav')).toMatch(/-i pipe:0 -i \/tmp\/a\.wav -map 0:v -map 1:a .*-c:a aac/);
    expect(args({ codec: 'prores', container: 'mov' }, '/tmp/a.wav')).toContain('-c:a pcm_s16le');
    expect(args({ codec: 'vp9', container: 'webm' }, '/tmp/a.wav')).toContain('-c:a libopus');
  });
  it('take only known formats and sizes', () => {
    expect(checkJob({ ...base, extra: 'x', output: '/etc/passwd' })).toEqual(base);
    for (const bad of [{ width: 0 }, { width: 1.5 }, { height: 99999 }, { fps: 0 }, { fps: NaN }, { container: 'avi' }, { codec: 'h264 -i /etc/passwd' }, { audio: 'x' }]) expect(() => checkJob({ ...base, ...bad })).toThrow();
    expect(() => checkJob(null)).toThrow();
  });
});

describe.runIf(hasFfmpeg)('encoding', () => {
  let dir: string;
  beforeAll(async () => {
    dir = await tempDir();
  });
  const make = () => new Ffmpeg(() => findFfmpeg(process.env, null));
  const frame = (r: number, g: number, b: number, a = 255) => {
    const d = new Uint8Array(64 * 32 * 4);
    for (let i = 0; i < d.length; i += 4) d.set([r, g, b, a], i);
    return d;
  };
  const probe = (file: string) => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-show_streams', '-of', 'json', file], { encoding: 'utf8' })).streams as Array<Record<string, string>>;
  /** 0.4 s of silence as 16-bit mono. */
  const wav = () => {
    const n = 48000 * 0.4;
    const b = Buffer.alloc(44 + n * 2);
    b.write('RIFF', 0);
    b.writeUInt32LE(36 + n * 2, 4);
    b.write('WAVEfmt ', 8);
    b.writeUInt32LE(16, 16);
    b.writeUInt16LE(1, 20);
    b.writeUInt16LE(1, 22);
    b.writeUInt32LE(48000, 24);
    b.writeUInt32LE(96000, 28);
    b.writeUInt16LE(2, 32);
    b.writeUInt16LE(16, 34);
    b.write('data', 36);
    b.writeUInt32LE(n * 2, 40);
    return new Uint8Array(b);
  };

  it('writes a video with sound', async () => {
    const f = make();
    const output = join(dir, 'a b.mp4');
    const id = await f.begin({ ...base, fps: 29.97, audio: wav(), output });
    for (let i = 0; i < 12; i++) await f.write(id, frame(255, i * 20, 0));
    const r = await f.finish(id);
    expect(r.path).toBe(output);
    const [v, a] = probe(output);
    expect(v).toMatchObject({ codec_name: 'h264', width: 64, height: 32, nb_read_frames: '12', r_frame_rate: '30000/1001', pix_fmt: 'yuv420p', color_space: 'bt709', color_range: 'tv' });
    expect(a.codec_name).toBe('aac');
    expect(await readdir(dir)).toEqual(['a b.mp4']);
    // the colour survives the conversion
    const px = execFileSync('ffmpeg', ['-v', 'error', '-i', output, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
    expect(Math.abs(px[0] - 255) + px[1] + px[2]).toBeLessThan(12);
  });

  it('writes transparent ProRes', async () => {
    const f = make();
    const output = join(dir, 'alpha.mov');
    const id = await f.begin({ ...base, codec: 'prores', container: 'mov', alpha: true, output });
    for (let i = 0; i < 3; i++) await f.write(id, frame(0, 200, 90, 128));
    await f.finish(id);
    expect(probe(output)[0]).toMatchObject({ codec_name: 'prores', profile: '4444', nb_read_frames: '3' });
    const px = execFileSync('ffmpeg', ['-v', 'error', '-i', output, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-']);
    expect(Math.abs(px[3] - 128)).toBeLessThan(3);
  });

  it('keeps an earlier file when it is stopped, and cleans up', async () => {
    const f = make();
    const output = join(dir, 'stopped.mp4');
    await writeFile(output, 'earlier');
    const id = await f.begin({ ...base, output });
    await f.write(id, frame(1, 2, 3));
    await f.abort(id);
    await expect(f.write(id, frame(1, 2, 3))).rejects.toThrow('ended');
    expect((await readdir(dir)).filter((n) => n.startsWith('stopped'))).toEqual(['stopped.mp4']);
    await f.abort(id);
    await f.abortAll();
  });

  it('explains what went wrong', async () => {
    const f = make();
    const id = await f.begin({ ...base, output: join(dir, 'no', 'such', 'folder.mp4') });
    await expect(
      (async () => {
        for (let i = 0; i < 200; i++) await f.write(id, frame(0, 0, 0));
        await f.finish(id);
      })(),
    ).rejects.toThrow(/could not encode the video: .*No such file/);
    const wrong = await f.begin({ ...base, output: join(dir, 'x.mp4') });
    await expect(f.write(wrong, bytes(1, 2, 3))).rejects.toThrow('wrong size');
    await f.abort(wrong);
  });
});

describe('finding FFmpeg', () => {
  it('notices when it is installed later', async () => {
    let found: string | null = null;
    const f = new Ffmpeg(async () => found);
    expect(await f.available()).toBe(false);
    await expect(f.begin({ ...base, output: '/x.mp4' })).rejects.toThrow('not found');
    found = '/usr/bin/ffmpeg';
    expect(await f.available()).toBe(true);
  });
  it.runIf(hasFfmpeg)('ignores files that do not run', async () => {
    const dir = await tempDir();
    await writeFile(join(dir, 'ffmpeg'), 'not a program', { mode: 0o755 });
    const path = await findFfmpeg({ ...process.env, NEXUS_FFMPEG: join(dir, 'ffmpeg') }, dir);
    expect(path).toMatch(/ffmpeg$/);
    expect(path!.startsWith(dir)).toBe(false);
  });
});

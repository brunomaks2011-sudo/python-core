/** Native encoding: raw frames go to an FFmpeg process, which writes the file. */
import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { access, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { moveInto } from './store';

export interface EncodeJob {
  width: number;
  height: number;
  fps: number;
  container: 'mov' | 'mp4' | 'webm';
  codec: 'prores' | 'h264' | 'h265' | 'vp9';
  alpha: boolean;
  quality: string;
  /** WAV soundtrack. */
  audio?: Uint8Array | null;
  /** Where the file goes. */
  output: string;
}

/** Broadcast rates are fractions. */
const rate = (fps: number): string => {
  const whole = Math.round(fps);
  return Math.abs(fps - (whole * 1000) / 1001) < 0.01 && whole % 6 === 0 ? `${whole * 1000}/1001` : String(fps);
};

const LEVELS = ['very-low', 'low', 'medium', 'high', 'very-high'];
const pickLevel = (values: number[], quality: string) => values[Math.max(0, LEVELS.indexOf(quality))] ?? values[3];

export function checkJob(v: unknown): Omit<EncodeJob, 'output'> {
  const j = v as EncodeJob;
  const size = (n: unknown) => Number.isInteger(n) && (n as number) >= 2 && (n as number) <= 16384;
  if (!j || !size(j.width) || !size(j.height) || !(j.fps >= 1 && j.fps <= 240)) throw new Error('Invalid size or frame rate');
  if (!['mov', 'mp4', 'webm'].includes(j.container) || !['prores', 'h264', 'h265', 'vp9'].includes(j.codec)) throw new Error('Unsupported format');
  if (j.audio != null && !(j.audio instanceof Uint8Array)) throw new Error('Invalid soundtrack');
  return { width: j.width, height: j.height, fps: j.fps, container: j.container, codec: j.codec, alpha: !!j.alpha, quality: String(j.quality), audio: j.audio ?? null };
}

export function encodeArgs(job: Omit<EncodeJob, 'output' | 'audio'>, audioFile: string | null, output: string): string[] {
  const args = ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pixel_format', 'rgba', '-video_size', `${job.width}x${job.height}`, '-framerate', rate(job.fps), '-i', 'pipe:0'];
  if (audioFile) args.push('-i', audioFile, '-map', '0:v', '-map', '1:a');
  const pixels = job.codec === 'prores' ? (job.alpha ? 'yuva444p10le' : 'yuv422p10le') : job.codec === 'vp9' && job.alpha ? 'yuva420p' : 'yuv420p';
  // the canvas is full-range RGB; video players expect limited-range BT.709 and need to be told
  args.push('-vf', `scale=out_color_matrix=bt709:out_range=limited:flags=bicubic+accurate_rnd+full_chroma_int,format=${pixels},setparams=range=limited:color_primaries=bt709:color_trc=bt709:colorspace=bt709`);
  args.push('-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv');
  if (job.codec === 'prores') args.push('-c:v', 'prores_ks', '-profile:v', job.alpha ? '4444' : 'hq', '-vendor', 'apl0', '-qscale:v', String(pickLevel([16, 13, 11, 9, 5], job.quality)), ...(job.alpha ? ['-alpha_bits', '16'] : []));
  else if (job.codec === 'h264') args.push('-c:v', 'libx264', '-preset', 'medium', '-crf', String(pickLevel([32, 28, 23, 18, 14], job.quality)));
  else if (job.codec === 'h265') args.push('-c:v', 'libx265', '-preset', 'medium', '-crf', String(pickLevel([34, 30, 26, 21, 17], job.quality)), '-tag:v', 'hvc1', '-x265-params', 'log-level=error');
  else args.push('-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', String(pickLevel([45, 40, 33, 27, 20], job.quality)), '-deadline', 'good', '-cpu-used', '4', '-row-mt', '1', ...(job.alpha ? ['-auto-alt-ref', '0'] : []));
  if (audioFile) args.push(...(job.container === 'webm' ? ['-c:a', 'libopus', '-b:a', '192k'] : job.codec === 'prores' ? ['-c:a', 'pcm_s16le'] : ['-c:a', 'aac', '-b:a', '256k']));
  if (job.container !== 'webm') args.push('-movflags', '+faststart');
  return [...args, '-f', job.container, output];
}

/** Apps started from a desktop do not get the shell's PATH. */
const PLACES = process.platform === 'win32' ? ['C:\\ffmpeg\\bin', 'C:\\Program Files\\ffmpeg\\bin'] : ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/snap/bin', '/opt/local/bin'];

export async function findFfmpeg(env: NodeJS.ProcessEnv, bundled: string | null): Promise<string | null> {
  const exe = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
  const dirs = [...(env.PATH ?? '').split(delimiter), ...PLACES].filter(Boolean);
  for (const file of [env.NEXUS_FFMPEG, bundled && join(bundled, exe), ...dirs.map((d) => join(d, exe))]) {
    if (file && (await access(file, constants.X_OK).then(() => runs(file), () => false))) return file;
  }
  return null;
}

const runs = (file: string) =>
  new Promise<boolean>((done) => {
    const p = spawn(file, ['-version'], { stdio: 'ignore', windowsHide: true });
    p.on('error', () => done(false));
    p.on('exit', (code) => done(code === 0));
  });

class Encoding {
  private log = '';
  private ended: Promise<number | null>;
  private failure: Error | null = null;

  constructor(
    private readonly process: ChildProcess,
    private readonly job: Omit<EncodeJob, 'audio'>,
    private readonly part: string,
    private readonly temp: string | null,
  ) {
    process.stderr!.setEncoding('utf8').on('data', (s: string) => (this.log = (this.log + s).slice(-4000)));
    process.stdin!.on('error', () => {}); // reported by write() and finish()
    this.ended = new Promise((done) => {
      process.on('error', (err) => {
        this.failure = err;
        done(null);
      });
      process.on('close', done);
    });
  }

  private problem(): Error {
    const lines = this.log.trim().split('\n').filter(Boolean);
    return new Error(`FFmpeg could not encode the video${this.failure ? `: ${this.failure.message}` : lines.length ? `: ${lines.slice(-3).join(' ')}` : ''}`);
  }

  async write(rgba: Uint8Array): Promise<void> {
    if (rgba.byteLength !== this.job.width * this.job.height * 4) throw new Error('A frame has the wrong size');
    const ok = await new Promise<boolean>((done) => {
      const stdin = this.process.stdin!;
      if (!stdin.writable) return done(false);
      // the callback comes when the encoder has taken the frame, which also slows us down to its speed
      stdin.write(rgba, (err) => done(!err));
    });
    if (!ok) {
      await this.ended;
      throw this.problem();
    }
  }

  async finish(): Promise<{ path: string; bytes: number }> {
    this.process.stdin!.end();
    const code = await this.ended;
    if (code !== 0) {
      await this.clean();
      throw this.problem();
    }
    await moveInto(this.part, this.job.output);
    await this.clean();
    return { path: this.job.output, bytes: (await stat(this.job.output)).size };
  }

  async abort(): Promise<void> {
    this.process.kill('SIGKILL');
    await this.ended;
    await this.clean();
  }

  private async clean(): Promise<void> {
    await rm(this.part, { force: true });
    if (this.temp) await rm(this.temp, { recursive: true, force: true });
  }
}

export class Ffmpeg {
  private path: Promise<string | null> | null = null;
  private readonly sessions = new Map<string, Encoding>();

  constructor(private readonly find: () => Promise<string | null>) {}

  async available(): Promise<boolean> {
    this.path ??= this.find();
    const found = !!(await this.path);
    // it may be installed while the app is open
    if (!found) this.path = null;
    return found;
  }

  async begin(job: EncodeJob): Promise<string> {
    if (!(await this.available())) throw new Error('FFmpeg was not found on this computer');
    let temp: string | null = null;
    let audioFile: string | null = null;
    if (job.audio) {
      temp = await mkdtemp(join(tmpdir(), 'nexus-render-'));
      audioFile = join(temp, 'soundtrack.wav');
      await writeFile(audioFile, job.audio);
    }
    const { audio: _, ...rest } = job;
    const part = `${job.output}.part`;
    const child = spawn((await this.path)!, encodeArgs(rest, audioFile, part), { stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true });
    const id = randomUUID();
    this.sessions.set(id, new Encoding(child, rest, part, temp));
    return id;
  }

  private session(id: string): Encoding {
    const s = this.sessions.get(id);
    if (!s) throw new Error('This render has ended');
    return s;
  }

  async write(id: string, rgba: Uint8Array): Promise<void> {
    await this.session(id).write(rgba);
  }

  async finish(id: string): Promise<{ path: string; bytes: number }> {
    const s = this.session(id);
    this.sessions.delete(id);
    return s.finish();
  }

  async abort(id: string): Promise<void> {
    const s = this.sessions.get(id);
    this.sessions.delete(id);
    await s?.abort();
  }

  async abortAll(): Promise<void> {
    await Promise.allSettled([...this.sessions.keys()].map((id) => this.abort(id)));
  }
}

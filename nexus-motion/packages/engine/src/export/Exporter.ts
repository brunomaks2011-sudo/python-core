/**
 * Offline rendering + encoding. Every export runs on its own Engine (own WebGL context and
 * canvas) so the editor keeps working; frames are produced with Engine.renderExact so media
 * is always loaded and seeked before a frame is captured. Rendering is time-sliced to keep
 * the interface responsive, and can be cancelled through an AbortSignal.
 */
import {
  AudioBufferSource,
  BufferTarget,
  CanvasSource,
  canEncodeVideo,
  getFirstEncodableAudioCodec,
  Mp4OutputFormat,
  MovOutputFormat,
  Output,
  Quality,
  StreamTarget,
  WebMOutputFormat,
  type AudioCodec,
  type StreamTargetChunk,
  type VideoCodec,
} from 'mediabunny';
import { GIFEncoder, applyPalette, quantize } from 'gifenc';
import { zipSync } from 'fflate';
import { findComposition, type ExpressionResolver, type Project } from '@nexus/core';
import { nextTask } from '../gl/wait';
import { Engine } from '../Engine';
import { AssetCache, type AssetUrlResolver } from '../assets/AssetCache';
import { AudioEngine, encodeWav } from '../audio/AudioEngine';

export type ExportFormat = 'mp4' | 'webm' | 'mov' | 'gif' | 'png-sequence' | 'jpeg-sequence' | 'wav';
export type ExportQuality = 'low' | 'medium' | 'high' | 'very-high';

export interface ExportSettings {
  compId: string;
  format: ExportFormat;
  /** Output width in pixels; height follows the composition aspect. Defaults to the comp width. */
  width?: number;
  /** Frame rate; defaults to the composition frame rate. */
  fps?: number;
  /** Time range in seconds (defaults to the work area, else the whole composition). */
  start?: number;
  end?: number;
  quality?: ExportQuality;
  /** Explicit video bitrate in bits per second (overrides quality). */
  bitrate?: number;
  /** Preferred video codec; falls back to the first encodable codec when unavailable. */
  codec?: VideoCodec | 'auto';
  /** Keep alpha (WebM VP9/VP8, PNG sequence, GIF, ProRes 4444 MOV through FFmpeg). */
  transparent?: boolean;
  audio?: boolean;
  motionBlur?: boolean;
  /** 0..1 for JPEG sequences. */
  jpegQuality?: number;
  gifColors?: number;
  /** 0 = loop forever, -1 = play once. */
  gifRepeat?: number;
  /** Force the desktop FFmpeg encoder (H.264/ProRes in MOV/MP4 with any codec support). */
  encoder?: 'webcodecs' | 'ffmpeg';
  /** Base name for files inside image-sequence archives. */
  name?: string;
}

export type ExportPhase = 'preparing' | 'audio' | 'rendering' | 'finalizing' | 'done';

export interface ExportProgress {
  phase: ExportPhase;
  frame: number;
  total: number;
  /** Frames rendered per second (wall clock). */
  speed: number;
  /** Estimated seconds remaining. */
  eta: number;
}

export interface ExportResult {
  /** Encoded file (undefined when frames were written through `writeFile`). */
  data?: Uint8Array;
  mime: string;
  extension: string;
  videoCodec?: string;
  audioCodec?: string;
  frames: number;
  width: number;
  height: number;
  fps: number;
  warnings: string[];
  /** Where the file is, when it was written while it was encoded. */
  path?: string;
  bytes?: number;
}

/** A file that is written while it is encoded. Parts can come out of order. */
export interface ExportFile {
  write(data: Uint8Array, position: number): Promise<void>;
  close(): Promise<{ path?: string; bytes: number }>;
  abort(): Promise<void>;
}

/** Native FFmpeg encoder offered by the desktop shell (see apps/desktop). */
export interface FfmpegJob {
  width: number;
  height: number;
  fps: number;
  container: 'mov' | 'mp4' | 'webm' | 'gif';
  codec: 'prores' | 'h264' | 'h265' | 'vp9';
  alpha: boolean;
  quality: ExportQuality;
  /** 16-bit WAV soundtrack, if any. */
  audio?: Uint8Array | null;
  /** Desktop: the file to write. */
  output?: string;
}

export interface FfmpegSession {
  /** Raw RGBA frame, `width*height*4` bytes, straight (non-premultiplied) alpha. */
  write(rgba: Uint8Array): Promise<void>;
  finish(): Promise<{ data?: Uint8Array; path?: string; bytes?: number }>;
  abort(): Promise<void>;
}

export interface FfmpegBridge {
  available(): Promise<boolean>;
  begin(job: FfmpegJob): Promise<FfmpegSession>;
}

export interface ExportHooks {
  onProgress?(p: ExportProgress): void;
  signal?: AbortSignal;
  /** Bake expressions for a batch of root times before they are rendered. */
  prepareExpressions?(times: number[]): Promise<ExpressionResolver | undefined>;
  ffmpeg?: FfmpegBridge | null;
  /** Write the video to a file as it is encoded (desktop). When absent it is built in memory. */
  openFile?(): Promise<ExportFile>;
  /** Write sequence frames directly (desktop). When absent, frames are zipped in memory. */
  writeFile?(name: string, data: Uint8Array): Promise<void>;
}

export interface ExporterOptions {
  resolveAssetUrl: AssetUrlResolver;
  /** The editor's cache; exports reuse its decoded media through an independent fork. */
  assets?: AssetCache;
}

const MAX_SIZE = 8192;
const EXPRESSION_BATCH = 240;
/** Encoded data is handed on in parts of this size. */
const STREAM_CHUNK = 4 * 1024 * 1024;

export const FORMAT_INFO: Record<ExportFormat, { label: string; extension: string; mime: string; video: boolean; audio: boolean; alpha: boolean }> = {
  mp4: { label: 'MP4 (H.264 / HEVC / AV1)', extension: 'mp4', mime: 'video/mp4', video: true, audio: true, alpha: false },
  webm: { label: 'WebM (VP9 / AV1)', extension: 'webm', mime: 'video/webm', video: true, audio: true, alpha: true },
  mov: { label: 'QuickTime MOV', extension: 'mov', mime: 'video/quicktime', video: true, audio: true, alpha: false },
  gif: { label: 'Animated GIF', extension: 'gif', mime: 'image/gif', video: true, audio: false, alpha: true },
  'png-sequence': { label: 'PNG sequence', extension: 'zip', mime: 'application/zip', video: true, audio: false, alpha: true },
  'jpeg-sequence': { label: 'JPEG sequence', extension: 'zip', mime: 'application/zip', video: true, audio: false, alpha: false },
  wav: { label: 'WAV audio', extension: 'wav', mime: 'audio/wav', video: false, audio: true, alpha: false },
};

export class ExportAbortedError extends Error {
  constructor() {
    super('Export cancelled');
    this.name = 'AbortError';
  }
}

interface FrameSink {
  /** Called after the engine canvas holds frame `index`. */
  frame(index: number, time: number): Promise<void>;
  finish(): Promise<Omit<ExportResult, 'frames' | 'width' | 'height' | 'fps' | 'warnings'>>;
  abort(): Promise<void>;
}

/** Plan of an export: resolved range, size and frame times. */
export function planExport(project: Project, s: ExportSettings) {
  const comp = findComposition(project, s.compId);
  if (!comp) throw new Error('Composition not found');
  const fps = Math.max(1, Math.min(240, s.fps ?? comp.fps));
  const wa = comp.workArea;
  const start = Math.max(0, s.start ?? wa?.[0] ?? 0);
  const end = Math.min(comp.duration, s.end ?? wa?.[1] ?? comp.duration);
  if (!(end > start)) throw new Error('Empty time range');
  const total = Math.max(1, Math.round((end - start) * fps));
  let width = Math.round(Math.min(MAX_SIZE, s.width ?? comp.width));
  let height = Math.round((width * comp.height) / comp.width);
  if (height > MAX_SIZE) {
    height = MAX_SIZE;
    width = Math.round((height * comp.width) / comp.height);
  }
  const needsEven = s.format === 'mp4' || s.format === 'mov' || s.format === 'webm';
  if (needsEven) {
    width += width % 2;
    height += height % 2;
  }
  const times = Array.from({ length: total }, (_, i) => start + i / fps);
  return { comp, fps, start, end, total, width: Math.max(2, width), height: Math.max(2, height), scale: width / comp.width, times };
}

/** Reads the engine canvas back as straight-alpha RGBA. */
class Readback {
  private canvas: HTMLCanvasElement | OffscreenCanvas;
  private ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    this.canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(width, height) : Object.assign(document.createElement('canvas'), { width, height });
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D;
  }
  capture(src: HTMLCanvasElement): void {
    this.ctx.clearRect(0, 0, this.width, this.height);
    this.ctx.drawImage(src, 0, 0, this.width, this.height);
  }
  pixels(): Uint8ClampedArray {
    return this.ctx.getImageData(0, 0, this.width, this.height).data;
  }
  async encode(type: 'image/png' | 'image/jpeg', quality?: number): Promise<Uint8Array> {
    const c = this.canvas;
    let blob: Blob;
    if ('convertToBlob' in c) blob = await c.convertToBlob({ type, quality });
    else blob = await new Promise<Blob>((res, rej) => (c as HTMLCanvasElement).toBlob((b) => (b ? res(b) : rej(new Error('Encoding failed'))), type, quality));
    return new Uint8Array(await blob.arrayBuffer());
  }
  /** Fill transparent pixels with an opaque color (JPEG has no alpha). */
  flatten(color = '#000000'): void {
    this.ctx.globalCompositeOperation = 'destination-over';
    this.ctx.fillStyle = color;
    this.ctx.fillRect(0, 0, this.width, this.height);
    this.ctx.globalCompositeOperation = 'source-over';
  }
}

function qualityOf(s: ExportSettings): Quality {
  if (s.bitrate) return new Quality(s.bitrate);
  return new Quality(s.quality ?? 'high');
}

/** Pick an encodable codec, honouring the user's preference first. */
async function pickVideoCodec(
  preferred: VideoCodec | 'auto' | undefined,
  candidates: VideoCodec[],
  supported: VideoCodec[],
  opts: { width: number; height: number; fps: number; quality: Quality; alpha: boolean },
): Promise<VideoCodec | null> {
  const list = [...(preferred && preferred !== 'auto' ? [preferred] : []), ...candidates].filter((c, i, a) => a.indexOf(c) === i && supported.includes(c));
  for (const codec of list) {
    try {
      if (await canEncodeVideo(codec, { width: opts.width, height: opts.height, quality: opts.quality, frameRate: opts.fps, alpha: opts.alpha ? 'keep' : 'discard' })) return codec;
    } catch {
      /* try next */
    }
  }
  return null;
}

export class Exporter {
  constructor(private readonly opts: ExporterOptions) {}

  /** Codecs WebCodecs can encode in this runtime, for the render-queue UI. */
  static async capabilities(width = 1920, height = 1080): Promise<{ video: VideoCodec[]; audio: AudioCodec[] }> {
    const video: VideoCodec[] = [];
    const audio: AudioCodec[] = [];
    if (typeof VideoEncoder === 'undefined') return { video, audio };
    for (const c of ['avc', 'hevc', 'vp9', 'av1', 'vp8'] as VideoCodec[]) {
      try {
        if (await canEncodeVideo(c, { width, height })) video.push(c);
      } catch {
        /* unsupported */
      }
    }
    for (const c of ['aac', 'opus', 'mp3', 'vorbis', 'flac'] as AudioCodec[]) {
      try {
        if (await getFirstEncodableAudioCodec([c], { numberOfChannels: 2, sampleRate: 48000 })) audio.push(c);
      } catch {
        /* unsupported */
      }
    }
    return { video, audio };
  }

  async export(project: Project, settings: ExportSettings, hooks: ExportHooks = {}): Promise<ExportResult> {
    const plan = planExport(project, settings);
    const warnings: string[] = [];
    const signal = hooks.signal;
    const progress = (phase: ExportPhase, frame: number, speed = 0) =>
      hooks.onProgress?.({ phase, frame, total: plan.total, speed, eta: speed > 0 ? (plan.total - frame) / speed : 0 });
    progress('preparing', 0);
    if (plan.width > 4096 || plan.height > 4096) warnings.push('Output is larger than 4K; encoding support depends on the GPU and codec.');

    const assets = this.opts.assets?.fork() ?? new AssetCache(this.opts.resolveAssetUrl);
    assets.setProject(project);
    const audio = new AudioEngine(assets);
    if (settings.format === 'wav') {
      progress('audio', 0);
      try {
        const buffer = await audio.mixdown(project, settings.compId, plan.start, plan.end, { signal });
        if (!buffer) throw new Error('The composition has no audible audio in this range');
        const data = encodeWav(buffer);
        progress('done', plan.total);
        return { data, mime: 'audio/wav', extension: 'wav', frames: 0, width: 0, height: 0, fps: plan.fps, warnings, audioCodec: 'pcm-s16' };
      } finally {
        audio.destroy();
        assets.destroy();
      }
    }

    const engine = await Engine.create({
      width: plan.width,
      height: plan.height,
      preserveDrawingBuffer: true,
      resolveAssetUrl: this.opts.resolveAssetUrl,
      assets,
    });
    engine.setProject(project);
    const transparent = !!settings.transparent && FORMAT_INFO[settings.format].alpha;
    if (settings.transparent && !transparent && settings.format !== 'mov') warnings.push(`${FORMAT_INFO[settings.format].label} cannot store transparency; rendering over the background.`);

    let sink: FrameSink | null = null;
    try {
      // Soundtrack first: mixdown is fast and lets the muxer interleave cheaply.
      let soundtrack: AudioBuffer | null = null;
      if (settings.audio !== false && FORMAT_INFO[settings.format].audio) {
        progress('audio', 0);
        soundtrack = await audio.mixdown(project, settings.compId, plan.start, plan.end, { sampleRate: 48000, signal });
      }
      signal?.throwIfAborted();
      sink = await this.createSink(engine, settings, plan, soundtrack, hooks, warnings);
      let expressions: ExpressionResolver | undefined;
      const t0 = performance.now();
      let lastYield = t0;
      for (let i = 0; i < plan.total; i++) {
        if (signal?.aborted) throw new ExportAbortedError();
        if (hooks.prepareExpressions && i % EXPRESSION_BATCH === 0) expressions = await hooks.prepareExpressions(plan.times.slice(i, i + EXPRESSION_BATCH));
        const time = plan.times[i];
        const { incomplete } = await engine.renderExact(settings.compId, time, {
          quality: plan.scale,
          size: [plan.width, plan.height],
          transparent,
          motionBlur: settings.motionBlur ?? true,
          expressions,
        });
        if (incomplete) warnings.push(`Media did not finish loading for the frame at ${time.toFixed(2)} s`);
        await engine.settled();
        await sink.frame(i, time);
        const now = performance.now();
        if (now - lastYield > 24) {
          progress('rendering', i + 1, (i + 1) / ((now - t0) / 1000));
          await nextTask();
          lastYield = performance.now();
        }
      }
      if (signal?.aborted) throw new ExportAbortedError();
      progress('finalizing', plan.total);
      const out = await sink.finish();
      progress('done', plan.total);
      return { ...out, frames: plan.total, width: plan.width, height: plan.height, fps: plan.fps, warnings };
    } catch (e) {
      await sink?.abort().catch(() => {});
      if (signal?.aborted) throw new ExportAbortedError();
      throw e;
    } finally {
      audio.destroy();
      engine.destroy();
      assets.destroy();
    }
  }

  /** Render one frame to PNG/JPEG (thumbnails, "Save frame as"). */
  async exportFrame(project: Project, compId: string, time: number, o: { width?: number; type?: 'image/png' | 'image/jpeg'; transparent?: boolean; quality?: number } = {}): Promise<Uint8Array> {
    const comp = findComposition(project, compId);
    if (!comp) throw new Error('Composition not found');
    const width = Math.max(1, Math.round(Math.min(MAX_SIZE, o.width ?? comp.width)));
    const height = Math.max(1, Math.round((width * comp.height) / comp.width));
    const assets = this.opts.assets?.fork() ?? new AssetCache(this.opts.resolveAssetUrl);
    const engine = await Engine.create({ width, height, preserveDrawingBuffer: true, resolveAssetUrl: this.opts.resolveAssetUrl, assets });
    try {
      engine.setProject(project);
      await engine.renderExact(compId, time, { quality: width / comp.width, size: [width, height], transparent: o.transparent });
      await engine.settled();
      const rb = new Readback(width, height);
      rb.capture(engine.canvas);
      if ((o.type ?? 'image/png') === 'image/jpeg') rb.flatten(comp.background);
      return await rb.encode(o.type ?? 'image/png', o.quality);
    } finally {
      engine.destroy();
      assets.destroy();
    }
  }

  private async createSink(
    engine: Engine,
    s: ExportSettings,
    plan: ReturnType<typeof planExport>,
    soundtrack: AudioBuffer | null,
    hooks: ExportHooks,
    warnings: string[],
  ): Promise<FrameSink> {
    const wantsFfmpeg = s.encoder === 'ffmpeg' || (s.format === 'mov' && !!s.transparent);
    if (wantsFfmpeg && (s.format === 'mp4' || s.format === 'mov' || s.format === 'webm')) {
      if (hooks.ffmpeg && (await hooks.ffmpeg.available())) return this.ffmpegSink(engine, s, plan, soundtrack, hooks.ffmpeg);
      warnings.push('FFmpeg is not available in this runtime; using the built-in WebCodecs encoder.');
      if (s.format === 'mov' && s.transparent) warnings.push('Transparent MOV (ProRes 4444) needs the desktop app with FFmpeg; export WebM or a PNG sequence for alpha.');
    }
    switch (s.format) {
      case 'mp4':
      case 'webm':
      case 'mov':
        return this.mediaSink(engine, s, plan, soundtrack, hooks, warnings);
      case 'gif':
        return this.gifSink(engine, s, plan, warnings);
      case 'png-sequence':
      case 'jpeg-sequence':
        return this.sequenceSink(engine, s, plan, hooks);
      default:
        throw new Error(`Unsupported format: ${s.format}`);
    }
  }

  private async mediaSink(engine: Engine, s: ExportSettings, plan: ReturnType<typeof planExport>, soundtrack: AudioBuffer | null, hooks: ExportHooks, warnings: string[]): Promise<FrameSink> {
    if (typeof VideoEncoder === 'undefined') throw new Error('This runtime has no WebCodecs video encoder. Use the desktop app (FFmpeg) or export an image sequence.');
    // both ways put the index first, so that players can start before the file is complete
    const fastStart = hooks.openFile ? 'reserve' : 'in-memory';
    const format = s.format === 'webm' ? new WebMOutputFormat() : s.format === 'mov' ? new MovOutputFormat({ fastStart }) : new Mp4OutputFormat({ fastStart });
    const quality = qualityOf(s);
    const alpha = s.format === 'webm' && !!s.transparent;
    const candidates: VideoCodec[] = s.format === 'webm' ? (alpha ? ['vp9', 'vp8', 'av1'] : ['vp9', 'av1', 'vp8']) : ['avc', 'hevc', 'av1', 'vp9'];
    const codec = await pickVideoCodec(s.codec, candidates, format.getSupportedVideoCodecs(), { width: plan.width, height: plan.height, fps: plan.fps, quality, alpha });
    if (!codec) throw new Error(`No ${s.format.toUpperCase()} video encoder is available at ${plan.width}×${plan.height}. Try WebM, a smaller size, or the desktop FFmpeg encoder.`);
    if (s.codec && s.codec !== 'auto' && s.codec !== codec) warnings.push(`Codec ${s.codec} is not available here; used ${codec}.`);
    else if (s.format !== 'webm' && codec !== 'avc' && (!s.codec || s.codec === 'auto')) warnings.push(`H.264 encoding is unavailable in this runtime; the file uses ${codec.toUpperCase()}.`);

    const file = await hooks.openFile?.();
    const memory = file ? null : new BufferTarget();
    const output = new Output({
      format,
      target: file ? new StreamTarget(new WritableStream<StreamTargetChunk>({ write: (c) => file.write(c.data, c.position) }), { chunked: true, chunkSize: STREAM_CHUNK }) : memory!,
    });
    const video = new CanvasSource(engine.canvas, {
      codec,
      quality,
      keyFrameInterval: 2,
      alpha: alpha ? 'keep' : 'discard',
      latencyMode: 'quality',
    });
    output.addVideoTrack(video, { frameRate: plan.fps, maximumPacketCount: plan.total });
    let audioSource: AudioBufferSource | null = null;
    let audioCodec: AudioCodec | null = null;
    if (soundtrack) {
      const prefs: AudioCodec[] = s.format === 'webm' ? ['opus', 'vorbis'] : ['aac', 'opus', 'mp3'];
      const supported = format.getSupportedAudioCodecs();
      audioCodec = await getFirstEncodableAudioCodec(
        prefs.filter((c) => supported.includes(c)),
        { numberOfChannels: soundtrack.numberOfChannels, sampleRate: soundtrack.sampleRate },
      ).catch(() => null);
      if (audioCodec) {
        audioSource = new AudioBufferSource({ codec: audioCodec, quality: new Quality('high') });
        // the shortest usual packet has 960 samples; the rest is reserve
        output.addAudioTrack(audioSource, { maximumPacketCount: Math.ceil((soundtrack.length / 960) * 1.35) + 32 });
      } else warnings.push('No audio encoder is available for this container; exported without sound.');
    }
    await output.start();
    if (audioSource && soundtrack) {
      await audioSource.add(soundtrack);
      audioSource.close();
    }
    const dt = 1 / plan.fps;
    return {
      frame: (i) => video.add(i * dt, dt),
      finish: async () => {
        await output.finalize();
        const written = await file?.close();
        const buf = memory?.buffer;
        if (!written && !buf) throw new Error('Encoder produced no data');
        return {
          data: buf ? new Uint8Array(buf) : undefined,
          path: written?.path,
          bytes: written?.bytes,
          mime: await output.getMimeType().catch(() => FORMAT_INFO[s.format].mime),
          extension: FORMAT_INFO[s.format].extension,
          videoCodec: codec,
          audioCodec: audioCodec ?? undefined,
        };
      },
      abort: async () => {
        await output.cancel().catch(() => {});
        await file?.abort();
      },
    };
  }

  private async gifSink(engine: Engine, s: ExportSettings, plan: ReturnType<typeof planExport>, warnings: string[]): Promise<FrameSink> {
    if (plan.fps > 50) warnings.push('GIF supports at most 50 fps; frame timing is rounded.');
    if (plan.width * plan.height > 1280 * 720) warnings.push('Large GIFs encode slowly and produce big files; consider a smaller width.');
    const gif = GIFEncoder();
    const rb = new Readback(plan.width, plan.height);
    const colors = Math.max(2, Math.min(256, s.gifColors ?? 256));
    const alpha = !!s.transparent;
    // GIF delays are in 1/100 s: distribute rounding error so long animations keep their duration.
    let acc = 0;
    return {
      frame: async (i) => {
        rb.capture(engine.canvas);
        const rgba = rb.pixels();
        const format = alpha ? 'rgba4444' : 'rgb565';
        const palette = quantize(rgba, colors, alpha ? { format, oneBitAlpha: true } : { format });
        const index = applyPalette(rgba, palette, format);
        const exact = (i + 1) * (100 / plan.fps);
        const delayCs = Math.max(2, Math.round(exact - acc));
        acc += delayCs;
        const transparentIndex = alpha ? palette.findIndex((c) => c[3] === 0) : -1;
        gif.writeFrame(index, plan.width, plan.height, {
          palette,
          delay: delayCs * 10,
          repeat: s.gifRepeat ?? 0,
          transparent: transparentIndex >= 0,
          transparentIndex: Math.max(0, transparentIndex),
          dispose: alpha ? 2 : -1,
        });
      },
      finish: async () => {
        gif.finish();
        return { data: gif.bytes(), mime: 'image/gif', extension: 'gif', videoCodec: 'gif' };
      },
      abort: async () => {},
    };
  }

  private async sequenceSink(engine: Engine, s: ExportSettings, plan: ReturnType<typeof planExport>, hooks: ExportHooks): Promise<FrameSink> {
    const png = s.format === 'png-sequence';
    const rb = new Readback(plan.width, plan.height);
    const files: Record<string, Uint8Array> = {};
    const base = (s.name || 'frame').replace(/[^\w.-]+/g, '_');
    const digits = Math.max(4, String(plan.total).length);
    const comp = plan.comp;
    return {
      frame: async (i) => {
        rb.capture(engine.canvas);
        if (!png) rb.flatten(comp.background);
        const bytes = await rb.encode(png ? 'image/png' : 'image/jpeg', png ? undefined : (s.jpegQuality ?? 0.92));
        const name = `${base}_${String(i).padStart(digits, '0')}.${png ? 'png' : 'jpg'}`;
        if (hooks.writeFile) await hooks.writeFile(name, bytes);
        else files[name] = bytes;
      },
      finish: async () => {
        if (hooks.writeFile) return { mime: png ? 'image/png' : 'image/jpeg', extension: png ? 'png' : 'jpg', videoCodec: png ? 'png' : 'jpeg' };
        // Images are already compressed: store them without deflate.
        const data = zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, [v, { level: 0 }]])) as never);
        return { data, mime: 'application/zip', extension: 'zip', videoCodec: png ? 'png' : 'jpeg' };
      },
      abort: async () => {},
    };
  }

  private async ffmpegSink(engine: Engine, s: ExportSettings, plan: ReturnType<typeof planExport>, soundtrack: AudioBuffer | null, bridge: FfmpegBridge): Promise<FrameSink> {
    const alpha = !!s.transparent && (s.format === 'mov' || s.format === 'webm');
    const codec: FfmpegJob['codec'] = s.format === 'webm' ? 'vp9' : alpha || (s.format === 'mov' && s.codec === 'prores') ? 'prores' : s.codec === 'hevc' ? 'h265' : 'h264';
    const session = await bridge.begin({
      width: plan.width,
      height: plan.height,
      fps: plan.fps,
      container: s.format as FfmpegJob['container'],
      codec,
      alpha,
      quality: s.quality ?? 'high',
      audio: soundtrack ? encodeWav(soundtrack) : null,
    });
    const rb = new Readback(plan.width, plan.height);
    return {
      frame: async () => {
        rb.capture(engine.canvas);
        const px = rb.pixels();
        await session.write(new Uint8Array(px.buffer, px.byteOffset, px.byteLength));
      },
      finish: async () => {
        const r = await session.finish();
        return { data: r.data, path: r.path, bytes: r.bytes, mime: FORMAT_INFO[s.format].mime, extension: FORMAT_INFO[s.format].extension, videoCodec: codec, audioCodec: soundtrack ? 'aac' : undefined };
      },
      abort: () => session.abort(),
    };
  }
}

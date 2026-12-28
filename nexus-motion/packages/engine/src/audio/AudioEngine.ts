/**
 * Audio for previews and exports. The sounds of a composition (see clips.ts) are scheduled on
 * WebAudio (live playback) or an OfflineAudioContext (export mixdown). What does not run
 * evenly is worked out here (see bent.ts), piece by piece, shortly before it is heard.
 */
import type { ExpressionResolver, Project } from '@nexus/core';
import type { AssetCache } from '../assets/AssetCache';
import { nextTask } from '../gl/wait';
import { addPiece, planPiece, type BentMix } from './bent';
import { collectAudioClips, isBent, type AudioClip, type BentClip } from './clips';

/** Expressions that are evaluated elsewhere, so that their values can take a moment. */
export type AwaitedExpressions = ExpressionResolver & {
  /** Whether the values of a frame are there. */
  ready?(compId: string, time: number): boolean;
  /** Resolves when all that was asked for has been evaluated. */
  flush?(): Promise<void>;
};

/** Min/max peaks for waveform drawing. */
export interface WaveformPeaks {
  /** Peaks per second of source audio. */
  rate: number;
  min: Float32Array;
  max: Float32Array;
  duration: number;
}

const peakCache = new WeakMap<AudioBuffer, Map<number, WaveformPeaks>>();

export function computePeaks(buffer: AudioBuffer, rate = 200): WaveformPeaks {
  let byRate = peakCache.get(buffer);
  if (!byRate) peakCache.set(buffer, (byRate = new Map()));
  const hit = byRate.get(rate);
  if (hit) return hit;
  const n = Math.max(1, Math.ceil(buffer.duration * rate));
  const min = new Float32Array(n);
  const max = new Float32Array(n);
  const spp = buffer.sampleRate / rate;
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c));
  for (let i = 0; i < n; i++) {
    const s0 = Math.floor(i * spp);
    const s1 = Math.min(buffer.length, Math.floor((i + 1) * spp));
    let lo = 0;
    let hi = 0;
    for (const data of channels) {
      for (let s = s0; s < s1; s++) {
        const v = data[s];
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
    }
    min[i] = lo;
    max[i] = hi;
  }
  const peaks = { rate, min, max, duration: buffer.duration };
  byRate.set(rate, peaks);
  return peaks;
}

interface Scheduled {
  src: AudioBufferSourceNode;
  nodes: AudioNode[];
}

/** Schedule clips that run evenly on any BaseAudioContext. `from` = root time at context time `ctxStart`. */
function scheduleClips(
  ctx: BaseAudioContext,
  dest: AudioNode,
  clips: AudioClip[],
  buffers: (assetId: string) => AudioBuffer | undefined,
  from: number,
  ctxStart: number,
  until = Infinity,
  fade = 0,
): Scheduled[] {
  const out: Scheduled[] = [];
  for (const clip of clips) {
    if (isBent(clip)) continue;
    const s = scheduleClip(ctx, dest, clip, buffers(clip.assetId), from, ctxStart, until, fade);
    if (s) out.push(s);
  }
  return out;
}

function scheduleClip(
  ctx: BaseAudioContext,
  dest: AudioNode,
  clip: AudioClip,
  buffer: AudioBuffer | undefined,
  from: number,
  ctxStart: number,
  until = Infinity,
  fade = 0,
): Scheduled | null {
  if (!buffer) return null;
  const t0 = Math.max(from, clip.start);
  let t1 = Math.min(clip.end, until);
  if (!clip.loop) t1 = Math.min(t1, clip.origin + buffer.duration / clip.rate);
  if (t1 - t0 < 1e-4) return null;
  let offset = (t0 - clip.origin) * clip.rate;
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  if (clip.loop) {
    src.loop = true;
    src.loopStart = 0;
    src.loopEnd = buffer.duration;
    offset = ((offset % buffer.duration) + buffer.duration) % buffer.duration;
  } else offset = Math.max(0, offset);
  src.playbackRate.value = clip.rate;
  const gain = ctx.createGain();
  const pan = ctx.createStereoPanner();
  const when = ctxStart + (t0 - from);
  const stopAt = ctxStart + (t1 - from);
  if (clip.animated) {
    const span = t1 - t0;
    const steps = Math.max(1, Math.min(4000, Math.ceil(span * 30)));
    gain.gain.setValueAtTime(clip.gain(t0), when);
    pan.pan.setValueAtTime(clip.pan(t0), when);
    for (let i = 1; i <= steps; i++) {
      const t = t0 + (span * i) / steps;
      gain.gain.linearRampToValueAtTime(clip.gain(t), ctxStart + (t - from));
      pan.pan.linearRampToValueAtTime(clip.pan(t), ctxStart + (t - from));
    }
  } else {
    gain.gain.value = clip.gain(t0);
    pan.pan.value = clip.pan(t0);
  }
  let out: AudioNode = gain;
  if (fade > 0) {
    const env = ctx.createGain();
    env.gain.setValueAtTime(0, when);
    env.gain.linearRampToValueAtTime(1, when + fade);
    env.gain.setValueAtTime(1, Math.max(when + fade, stopAt - fade));
    env.gain.linearRampToValueAtTime(0, stopAt);
    gain.connect(env);
    out = env;
  }
  src.connect(gain);
  out.connect(pan);
  pan.connect(dest);
  src.start(Math.max(ctx.currentTime, when), offset);
  src.stop(stopAt);
  return { src, nodes: out === gain ? [gain, pan] : [gain, out, pan] };
}

export interface PlayOptions {
  expressions?: AwaitedExpressions;
}

/** Seconds of sound that are worked out at once, and how far ahead of what is heard. */
const PIECE = 0.5;
const AHEAD = 1.5;
/** What follows each other fades into one another for this long. */
const SEAM = 0.004;
/** So long before it is heard, a sound is started. */
const LEAD = 0.03;

const stereo = (b: AudioBuffer) => [b.getChannelData(0), b.getChannelData(1)] as [Float32Array, Float32Array];

/** Fade a sound in and out within so many samples. */
function ramp(channels: readonly Float32Array[], into: number, out: number): void {
  for (const data of channels) {
    for (let i = 0; i < into; i++) data[i] *= i / into;
    for (let i = 0; i < out; i++) data[data.length - 1 - i] *= (i + 1) / (out + 1);
  }
}

/** Asks expressions, and knows whether an answer is still on its way. */
class Asking {
  private missing = false;
  readonly resolver: ExpressionResolver | undefined;

  constructor(private readonly expressions: AwaitedExpressions | undefined) {
    this.resolver =
      expressions &&
      ((compId, layerId, path, time) => {
        if (expressions.ready && !expressions.ready(compId, time)) this.missing = true;
        // in passing: the picture shows another moment
        return expressions(compId, layerId, path, time, true);
      });
  }

  /** Ask until every answer is there. A value can depend on another one, so it can take several rounds. */
  async all<T>(ask: () => T): Promise<T> {
    for (let round = 0; ; round++) {
      this.missing = false;
      const answer = ask();
      if (!this.missing || !this.expressions?.flush || round > 16) return answer;
      await this.expressions.flush();
    }
  }
}

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private decodeCtx: OfflineAudioContext | null = null;
  private master: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private analyserL: AnalyserNode | null = null;
  private analyserR: AnalyserNode | null = null;
  private playing: Scheduled[] = [];
  /** Everything that plays goes through here, so that it can fade. */
  private bus: GainNode | null = null;
  /** What was found when it was started or changed last. */
  private heard: AudioClip[] = [];
  private session = 0;
  private snippets = 0;
  private from = 0;
  private ctxStart = 0;
  private failed = new Set<string>();
  private volume = 1;
  private mutedAll = false;
  private active = false;

  constructor(
    private readonly assets: AssetCache,
    private readonly onChange: () => void = () => {},
  ) {}

  private context(): AudioContext {
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: 'interactive' });
      this.master = this.ctx.createGain();
      this.master.gain.value = this.mutedAll ? 0 : this.volume;
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 1024;
      const split = this.ctx.createChannelSplitter(2);
      this.analyserL = this.ctx.createAnalyser();
      this.analyserR = this.ctx.createAnalyser();
      this.analyserL.fftSize = this.analyserR.fftSize = 1024;
      this.master.connect(this.analyser);
      this.master.connect(split);
      split.connect(this.analyserL, 0);
      split.connect(this.analyserR, 1);
      this.master.connect(this.ctx.destination);
    }
    return this.ctx;
  }

  private decoder(): BaseAudioContext {
    this.decodeCtx ??= new OfflineAudioContext(2, 1, 48000);
    return this.decodeCtx;
  }

  /** Decoded buffer for an asset, starting the decode when needed. */
  buffer(assetId: string): AudioBuffer | undefined {
    const now = this.assets.audioBufferNow(assetId);
    if (now || this.failed.has(assetId)) return now;
    const p = this.assets.audioBuffer(assetId, this.decoder());
    p?.then(
      () => this.onChange(),
      () => this.failed.add(assetId),
    );
    return undefined;
  }

  /** Decode all audio a composition needs (call when the project changes). */
  async preload(project: Project, compId: string): Promise<void> {
    const clips = collectAudioClips(project, compId);
    await Promise.allSettled(
      [...new Set(clips.map((c) => c.assetId))].map((id) => (this.failed.has(id) ? null : this.assets.audioBuffer(id, this.decoder()))),
    );
  }

  /** Waveform peaks for the timeline, or null while decoding. */
  peaks(assetId: string, rate = 200): WaveformPeaks | null {
    const b = this.buffer(assetId);
    return b ? computePeaks(b, rate) : null;
  }

  get isPlaying(): boolean {
    return this.active;
  }

  /** Current playback position in root-composition time. */
  get time(): number {
    if (!this.ctx || !this.active) return this.from;
    return this.from + Math.max(0, this.ctx.currentTime - this.ctxStart);
  }

  get available(): boolean {
    return typeof AudioContext !== 'undefined';
  }

  setVolume(v: number): void {
    this.volume = Math.max(0, Math.min(2, v));
    if (this.master) this.master.gain.value = this.mutedAll ? 0 : this.volume;
  }

  setMuted(m: boolean): void {
    this.mutedAll = m;
    if (this.master) this.master.gain.value = m ? 0 : this.volume;
  }

  /** Start playback at root time `from`. Returns immediately; missing buffers join when decoded. */
  play(project: Project, compId: string, from: number, opts: PlayOptions = {}): void {
    this.stop();
    if (!this.available) return;
    const ctx = this.context();
    void ctx.resume();
    this.active = true;
    this.from = from;
    this.ctxStart = ctx.currentTime + LEAD;
    this.begin(project, compId, from, opts);
  }

  /** The project was changed while it plays. What is heard changes with it, and the clock runs on. */
  update(project: Project, compId: string, opts: PlayOptions = {}): void {
    if (!this.active || !this.ctx) return;
    const same = (a: AudioClip, b: AudioClip | undefined) => a.key === b?.key && a.assetId === b.assetId && a.basis.length === b.basis.length && a.basis.every((v, i) => v === b.basis[i]);
    const clips = collectAudioClips(project, compId, opts);
    if (clips.length === this.heard.length && clips.every((c, i) => same(c, this.heard[i]))) return;
    const from = this.time + LEAD;
    this.fadeOut(this.rootToCtx(from));
    this.begin(project, compId, from, opts, SEAM);
  }

  private rootToCtx(time: number): number {
    return this.ctxStart + (time - this.from);
  }

  private begin(project: Project, compId: string, from: number, opts: PlayOptions, fade = SEAM / 2): void {
    const ctx = this.ctx!;
    const session = ++this.session;
    const when = this.rootToCtx(from);
    const bus = ctx.createGain();
    // what goes on in the middle of a sound would click
    bus.gain.setValueAtTime(0, when);
    bus.gain.linearRampToValueAtTime(1, when + fade);
    bus.connect(this.master!);
    this.bus = bus;
    const asking = new Asking(opts.expressions);
    const clips = collectAudioClips(project, compId, { expressions: asking.resolver });
    this.heard = clips;
    const even = (clip: AudioClip, buf: AudioBuffer, at: number) => {
      const s = scheduleClip(ctx, bus, clip, buf, at, this.rootToCtx(at));
      if (s) this.playing.push(s);
    };
    const bent: BentClip[] = [];
    for (const clip of clips) {
      const buf = this.buffer(clip.assetId);
      if (buf && isBent(clip)) bent.push(clip);
      else if (buf) even(clip, buf, from);
      else {
        this.assets.audioBuffer(clip.assetId, this.decoder())?.then(
          (b) => {
            if (session !== this.session) return;
            const at = Math.max(from, this.time + LEAD);
            if (isBent(clip)) void this.follow([clip], () => b, asking, session, at);
            else even(clip, b, at);
          },
          () => this.failed.add(clip.assetId),
        );
      }
    }
    if (bent.length) void this.follow(bent, (id) => this.buffer(id), asking, session, from);
  }

  /** Work out sound that does not run evenly while it is heard, a little ahead of it. */
  private async follow(clips: BentClip[], sound: BentMix['sound'], asking: Asking, session: number, from: number): Promise<void> {
    const ctx = this.context();
    const mix: BentMix = { clips, sound, rate: ctx.sampleRate, origin: from };
    const [piece, seam] = [PIECE, SEAM].map((s) => Math.round(s * mix.rate));
    const end = Math.max(...clips.map((c) => c.end));
    let first = 0;
    let fresh = true;
    while (from + first / mix.rate < end) {
      const plan = await asking.all(() => planPiece(mix, first, piece + seam));
      while (session === this.session && from + first / mix.rate - this.time > AHEAD) await new Promise((r) => setTimeout(r, 100));
      if (session !== this.session) return;
      const when = this.rootToCtx(from + first / mix.rate);
      if (when < ctx.currentTime) {
        // the computer was busy: go on from where the sound is by now
        first += Math.ceil((ctx.currentTime + LEAD - when) * mix.rate);
        fresh = true;
        continue;
      }
      if (plan.length) {
        const buffer = ctx.createBuffer(2, piece + seam, mix.rate);
        const out = stereo(buffer);
        addPiece(out, plan, first);
        ramp(out, fresh ? 0 : seam, seam);
        const s: Scheduled = { src: ctx.createBufferSource(), nodes: [] };
        s.src.buffer = buffer;
        s.src.connect(this.bus!);
        s.src.start(when);
        s.src.onended = () => {
          s.src.disconnect();
          this.playing = this.playing.filter((x) => x !== s);
        };
        this.playing.push(s);
      }
      first += piece;
      fresh = false;
    }
  }

  /** Play a short snippet at `time` (timeline scrubbing). */
  scrub(project: Project, compId: string, time: number, opts: PlayOptions = {}, length = 0.09): void {
    if (!this.available || this.active) return;
    const ctx = this.context();
    void ctx.resume();
    const asking = new Asking(opts.expressions);
    const clips = collectAudioClips(project, compId, { expressions: asking.resolver });
    const start = ctx.currentTime + 0.01;
    for (const s of scheduleClips(ctx, this.master!, clips, (id) => this.buffer(id), time, start, time + length, 0.01)) {
      s.src.onended = () => s.nodes.forEach((n) => n.disconnect());
    }
    const bent = clips.filter(isBent);
    if (bent.length) void this.snippet(bent, asking, time, length, ++this.snippets);
  }

  private async snippet(clips: BentClip[], asking: Asking, time: number, length: number, turn: number): Promise<void> {
    const ctx = this.context();
    const mix: BentMix = { clips, sound: (id) => this.buffer(id), rate: ctx.sampleRate, origin: time };
    const [size, fade] = [length, 0.01].map((s) => Math.round(s * mix.rate));
    const plan = await asking.all(() => planPiece(mix, 0, size));
    if (!plan.length || this.active || turn !== this.snippets) return;
    const buffer = ctx.createBuffer(2, size, mix.rate);
    const out = stereo(buffer);
    addPiece(out, plan, 0);
    ramp(out, fade, fade);
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(this.master!);
    src.onended = () => src.disconnect();
    src.start(ctx.currentTime + 0.01);
  }

  stop(): void {
    this.session++;
    if (this.ctx) this.fadeOut(this.ctx.currentTime);
    this.heard = [];
    this.active = false;
  }

  /** Let what plays end at a time of the audio clock, without a click. */
  private fadeOut(when: number): void {
    const { bus, playing } = this;
    this.playing = [];
    this.bus = null;
    if (!bus) return;
    const end = when + SEAM;
    bus.gain.cancelScheduledValues(when);
    bus.gain.setValueAtTime(1, when);
    bus.gain.linearRampToValueAtTime(0, end);
    for (const s of playing) s.src.stop(end);
    setTimeout(() => bus.disconnect(), (end - this.ctx!.currentTime) * 1000 + 100);
  }

  /** RMS levels of the master bus per channel (0..1) for meters. */
  levels(): [number, number] {
    const rms = (a: AnalyserNode | null) => {
      if (!a) return 0;
      const data = new Float32Array(a.fftSize);
      a.getFloatTimeDomainData(data);
      let s = 0;
      for (let i = 0; i < data.length; i++) s += data[i] * data[i];
      return Math.sqrt(s / data.length);
    };
    return [rms(this.analyserL), rms(this.analyserR)];
  }

  /** Render the composition's audio between two root times (export). Null when silent. */
  async mixdown(
    project: Project,
    compId: string,
    start: number,
    end: number,
    opts: { sampleRate?: number; channels?: number; expressions?: AwaitedExpressions; signal?: AbortSignal } = {},
  ): Promise<AudioBuffer | null> {
    const asking = new Asking(opts.expressions);
    const clips = collectAudioClips(project, compId, { expressions: asking.resolver }).filter((c) => c.end > start && c.start < end);
    if (!clips.length || typeof OfflineAudioContext === 'undefined') return null;
    const buffers = new Map<string, AudioBuffer>();
    await Promise.all(
      [...new Set(clips.map((c) => c.assetId))].map(async (id) => {
        try {
          const b = await this.assets.audioBuffer(id, this.decoder());
          if (b) buffers.set(id, b);
        } catch {
          this.failed.add(id);
        }
      }),
    );
    opts.signal?.throwIfAborted();
    if (!buffers.size) return null;
    const sampleRate = opts.sampleRate ?? 48000;
    const length = Math.max(1, Math.ceil((end - start) * sampleRate));
    const ctx = new OfflineAudioContext(opts.channels ?? 2, length, sampleRate);
    const scheduled = scheduleClips(ctx, ctx.destination, clips, (id) => buffers.get(id), start, 0, end);
    const bent = clips.filter((c): c is BentClip => isBent(c) && buffers.has(c.assetId));
    if (!scheduled.length && !bent.length) return null;
    if (bent.length) {
      const src = ctx.createBufferSource();
      src.buffer = await this.bentSound(ctx, length, { clips: bent, sound: (id) => buffers.get(id), rate: sampleRate, origin: start }, asking, opts.signal);
      src.connect(ctx.destination);
      src.start(0);
    }
    return ctx.startRendering();
  }

  /** All that does not run evenly, in one piece. The window stays responsive meanwhile. */
  private async bentSound(ctx: BaseAudioContext, length: number, mix: BentMix, asking: Asking, signal?: AbortSignal): Promise<AudioBuffer> {
    const buffer = ctx.createBuffer(2, length, mix.rate);
    const [left, right] = [buffer.getChannelData(0), buffer.getChannelData(1)];
    const piece = Math.round(PIECE * mix.rate);
    for (let first = 0; first < length; first += piece) {
      const size = Math.min(piece, length - first);
      const plan = await asking.all(() => planPiece(mix, first, size));
      addPiece([left.subarray(first, first + size), right.subarray(first, first + size)], plan, first);
      await nextTask();
      signal?.throwIfAborted();
    }
    return buffer;
  }

  destroy(): void {
    this.stop();
    void this.ctx?.close();
    this.ctx = null;
  }
}

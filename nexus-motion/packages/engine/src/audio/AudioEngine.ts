/**
 * Audio for previews and exports. Audio layers and the soundtracks of video layers are
 * collected recursively through precompositions, mapped to root-composition time, and
 * scheduled on WebAudio (live playback) or an OfflineAudioContext (export mixdown).
 */
import { CompositionEvaluator, findComposition, hasExpression, isAnimated, type AnimProp, type Composition, type ExpressionResolver, type Layer, type Project } from '@nexus/core';
import type { AssetCache } from '../assets/AssetCache';

export interface AudioClip {
  /** Unique path of layer ids from the root composition. */
  key: string;
  layerId: string;
  compId: string;
  assetId: string;
  /** Root time at which source time 0 would play. */
  origin: number;
  /** Source seconds per root second. */
  rate: number;
  /** Audible window in root time. */
  start: number;
  end: number;
  loop: boolean;
  /** True when volume or pan are animated (needs automation). */
  animated: boolean;
  gain(rootTime: number): number;
  pan(rootTime: number): number;
}

interface CollectOptions {
  expressions?: ExpressionResolver;
}

const MAX_DEPTH = 12;

function isDynamic(p: AnimProp | undefined): boolean {
  return isAnimated(p) || hasExpression(p);
}

/** Collect every audible clip of a composition (pure: no WebAudio needed). */
export function collectAudioClips(project: Project, compId: string, opts: CollectOptions = {}): AudioClip[] {
  const out: AudioClip[] = [];
  const root = findComposition(project, compId);
  if (!root) return out;
  const walk = (comp: Composition, a: number, b: number, w0: number, w1: number, path: string, depth: number) => {
    if (depth > MAX_DEPTH || w1 <= w0) return;
    const ev = new CompositionEvaluator(project, comp, { expressions: opts.expressions });
    const soloActive = comp.layers.some((l) => l.solo);
    const groupMuted = (l: Layer): boolean => {
      let g = l.groupId ? ev.layer(l.groupId) : undefined;
      for (let i = 0; g && i < 64; i++) {
        if (g.muted) return true;
        g = g.groupId ? ev.layer(g.groupId) : undefined;
      }
      return false;
    };
    for (const layer of comp.layers) {
      if (layer.muted || (soloActive && !layer.solo) || groupMuted(layer)) continue;
      const stretch = layer.stretch || 1;
      const l0 = Math.max(w0, a + b * layer.inPoint);
      const l1 = Math.min(w1, a + b * layer.outPoint);
      if (l1 <= l0) continue;
      // root = a + b * compTime ; compTime = startTime + layerTime * stretch
      const origin = a + b * layer.startTime;
      const scale = b * stretch; // root seconds per layer second
      if (layer.type === 'precomp') {
        const nested = layer.source?.compositionId ? findComposition(project, layer.source.compositionId) : undefined;
        if (!nested) continue;
        const n0 = Math.max(l0, origin);
        const n1 = Math.min(l1, origin + scale * nested.duration);
        walk(nested, origin, scale, n0, n1, `${path}/${layer.id}`, depth + 1);
        continue;
      }
      if (layer.type !== 'audio' && layer.type !== 'video') continue;
      const assetId = layer.source?.assetId;
      const asset = assetId ? project.assets.find((x) => x.id === assetId) : undefined;
      if (!asset || (asset.kind !== 'audio' && asset.kind !== 'video')) continue;
      if (asset.kind === 'video' && asset.hasAudio === false) continue;
      const volumeProp = layer.props.volume;
      const panProp = layer.props.pan;
      const animated = isDynamic(volumeProp) || isDynamic(panProp);
      const loop = !!ev.value(layer, 'props.loop', layer.inPoint, false);
      // footage is silent before its first sample unless it loops
      const start = loop ? l0 : Math.max(l0, origin);
      if (l1 <= start) continue;
      const toComp = (t: number) => (t - a) / b;
      out.push({
        key: `${path}/${layer.id}`,
        layerId: layer.id,
        compId: comp.id,
        assetId: asset.id,
        origin,
        rate: 1 / scale,
        start,
        end: l1,
        loop,
        animated,
        gain: (t) => Math.max(0, Number(ev.value(layer, 'props.volume', toComp(t), 1))),
        pan: (t) => Math.max(-1, Math.min(1, Number(ev.value(layer, 'props.pan', toComp(t), 0)))),
      });
    }
  };
  walk(root, 0, 1, 0, root.duration, '', 0);
  return out;
}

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

/** Schedule clips on any BaseAudioContext. `from` = root time at context time `ctxStart`. */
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
  expressions?: ExpressionResolver;
}

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private decodeCtx: OfflineAudioContext | null = null;
  private master: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private analyserL: AnalyserNode | null = null;
  private analyserR: AnalyserNode | null = null;
  private playing: Scheduled[] = [];
  private session = 0;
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
    const session = ++this.session;
    this.active = true;
    this.from = from;
    this.ctxStart = ctx.currentTime + 0.03;
    const clips = collectAudioClips(project, compId, opts);
    for (const clip of clips) {
      const buf = this.buffer(clip.assetId);
      if (buf) {
        const s = scheduleClip(ctx, this.master!, clip, buf, from, this.ctxStart);
        if (s) this.playing.push(s);
        continue;
      }
      this.assets.audioBuffer(clip.assetId, this.decoder())?.then((b) => {
        if (session !== this.session) return;
        const s = scheduleClip(ctx, this.master!, clip, b, Math.max(from, this.time + 0.05), this.ctxStart + Math.max(0, this.time + 0.05 - from));
        if (s) this.playing.push(s);
      }, () => this.failed.add(clip.assetId));
    }
  }

  /** Play a short snippet at `time` (timeline scrubbing). */
  scrub(project: Project, compId: string, time: number, length = 0.09): void {
    if (!this.available || this.active) return;
    const ctx = this.context();
    void ctx.resume();
    const clips = collectAudioClips(project, compId);
    const start = ctx.currentTime + 0.01;
    for (const s of scheduleClips(ctx, this.master!, clips, (id) => this.buffer(id), time, start, time + length, 0.01)) {
      s.src.onended = () => s.nodes.forEach((n) => n.disconnect());
    }
  }

  stop(): void {
    this.session++;
    for (const s of this.playing) {
      try {
        s.src.stop();
      } catch {
        /* not started */
      }
      s.src.disconnect();
      s.nodes.forEach((n) => n.disconnect());
    }
    this.playing = [];
    this.active = false;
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
    opts: { sampleRate?: number; channels?: number; expressions?: ExpressionResolver; signal?: AbortSignal } = {},
  ): Promise<AudioBuffer | null> {
    const clips = collectAudioClips(project, compId, { expressions: opts.expressions }).filter((c) => c.end > start && c.start < end);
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
    if (!scheduled.length) return null;
    return ctx.startRendering();
  }

  destroy(): void {
    this.stop();
    void this.ctx?.close();
    this.ctx = null;
  }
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

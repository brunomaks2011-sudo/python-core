/**
 * Listening to a sound: how loud it is at every moment, in all and in parts of the
 * spectrum, where something starts, and where the beat is. The samples come piece by
 * piece, so a long file needs little memory.
 *
 * The beat is found as described by D. Ellis in "Beat Tracking by Dynamic Programming"
 * (2007): the tempo comes from the autocorrelation of all onsets, the beats are the chain of
 * onsets that fits this tempo best.
 */
import { SOUND_BANDS, SOUND_VALUES, writeLevels, type SoundFacts } from '@nexus/core';

/** Samples per second that are looked at. */
const RATE = 24_000;
/** Samples per look: 43 ms. */
const SIZE = 1024;
const LOOKS_PER_SECOND = 93.75;
/** Moments per second whose loudness is kept, fewer when there would be more than this. */
const MOMENTS_PER_SECOND = 30;
const MAX_MOMENTS = 18_000;
/** Bands for finding onsets, two for each one that is kept. */
const FINE = SOUND_BANDS * 2;
const LOWEST = 45;
const HIGHEST = 11_000;
/** Bands that count as bass, middle and treble: up to 180 Hz, up to 2.8 kHz, and above. */
const PARTS = [
  [0, 3],
  [3, 9],
  [9, 12],
];
const TEMPO = { slowest: 50, fastest: 220, usual: 120 };
/**
 * Part of the energy of the onsets that has to come back after one beat. Talk, noise and sea
 * stay below 0.12, music is above 0.4. In a short piece chance alone brings back more.
 */
const steadyFrom = (looks: number) => 0.16 + 3 / Math.sqrt(looks);
/** Looks to go through before others may have a turn. */
const STEP = 4096;

export interface Heard {
  facts: SoundFacts;
  /** Seconds. */
  duration: number;
}

/* ---------------------------------------------------------------- spectrum */

/** Power spectrum of real samples: a complex transform of half the size. */
class Spectrum {
  readonly power: Float32Array;
  private readonly re: Float32Array;
  private readonly im: Float32Array;
  private readonly cos: Float32Array;
  private readonly sin: Float32Array;
  private readonly order: Uint16Array;
  private readonly window: Float32Array;

  constructor(private readonly size: number) {
    const half = size / 2;
    this.power = new Float32Array(half);
    this.re = new Float32Array(half);
    this.im = new Float32Array(half);
    this.cos = Float32Array.from({ length: half }, (_, i) => Math.cos((-2 * Math.PI * i) / size));
    this.sin = Float32Array.from({ length: half }, (_, i) => Math.sin((-2 * Math.PI * i) / size));
    this.window = Float32Array.from({ length: size }, (_, i) => (0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 0.5)) / size)) * (2 / size));
    const bits = Math.log2(half);
    this.order = Uint16Array.from({ length: half }, (_, i) => {
      let r = 0;
      for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b);
      return r;
    });
  }

  /** The `size` samples in a ring that starts at `at`. */
  read(ring: Float32Array, at: number): void {
    const { re, im, cos, sin, order, window, size, power } = this;
    const half = size / 2;
    const mask = size - 1;
    for (let i = 0; i < half; i++) {
      const j = order[i];
      re[i] = ring[(at + 2 * j) & mask] * window[2 * j];
      im[i] = ring[(at + 2 * j + 1) & mask] * window[2 * j + 1];
    }
    for (let len = 2; len <= half; len *= 2) {
      const step = size / len;
      const mid = len / 2;
      for (let from = 0; from < half; from += len) {
        for (let k = 0; k < mid; k++) {
          const a = from + k;
          const b = a + mid;
          const c = cos[k * step];
          const s = sin[k * step];
          const x = re[b] * c - im[b] * s;
          const y = re[b] * s + im[b] * c;
          re[b] = re[a] - x;
          im[b] = im[a] - y;
          re[a] += x;
          im[a] += y;
        }
      }
    }
    power[0] = 0;
    for (let k = 1; k < half; k++) {
      const m = half - k;
      const er = (re[k] + re[m]) / 2;
      const ei = (im[k] - im[m]) / 2;
      const or = (im[k] + im[m]) / 2;
      const oi = (re[m] - re[k]) / 2;
      const x = er + or * cos[k] - oi * sin[k];
      const y = ei + or * sin[k] + oi * cos[k];
      power[k] = x * x + y * y;
    }
  }
}

/* ---------------------------------------------------------------- lists that grow */

class Growing<T extends Float32Array | Uint8Array> {
  length = 0;
  constructor(private data: T) {}
  /** Room for `n` more values, filled with 0. */
  add(n: number): { data: T; at: number } {
    if (this.length + n > this.data.length) {
      const more = new (this.data.constructor as new (n: number) => T)(Math.max(this.data.length * 2, this.length + n));
      more.set(this.data as never);
      this.data = more;
    }
    this.length += n;
    return { data: this.data, at: this.length - n };
  }
  get all(): T {
    return this.data.subarray(0, this.length) as T;
  }
}

/* ---------------------------------------------------------------- listening */

export class Listener {
  private readonly skip: number;
  private readonly rate: number;
  private readonly hop: number;
  private readonly spectrum: Spectrum;
  private readonly ring: Float32Array;
  /** For every fine band: first bin, and how much of each bin belongs to it. */
  private readonly bands: Array<{ from: number; parts: Float32Array }>;
  /** Samples of the last piece that did not fill a sample at the lower rate. */
  private rest = 0;
  private restCount = 0;
  private count = 0;
  private samples = 0;
  /** Half a decibel per step, from -100 dB. */
  private readonly loud = new Growing(new Uint8Array(FINE * 4096));
  private readonly moments = new Growing(new Float32Array(SOUND_VALUES * 1024));
  private readonly fine = new Float32Array(FINE);
  private readonly now = new Float32Array(SOUND_VALUES);

  constructor(private readonly sampleRate: number) {
    this.skip = Math.max(1, Math.round(sampleRate / RATE));
    this.rate = sampleRate / this.skip;
    this.hop = Math.max(1, Math.round(this.rate / LOOKS_PER_SECOND));
    this.spectrum = new Spectrum(SIZE);
    this.ring = new Float32Array(SIZE);
    const bin = this.rate / SIZE;
    const edge = (i: number) => LOWEST * (HIGHEST / LOWEST) ** (i / FINE);
    this.bands = Array.from({ length: FINE }, (_, i) => {
      const lo = Math.min(SIZE / 2 - 1, edge(i) / bin + 0.5);
      const hi = Math.min(SIZE / 2 - 1, edge(i + 1) / bin + 0.5);
      const from = Math.floor(lo);
      return { from, parts: Float32Array.from({ length: Math.ceil(hi) - from }, (_, k) => Math.max(0, Math.min(hi, from + k + 1) - Math.max(lo, from + k))) };
    });
    // the first look is at the very beginning
    this.count = SIZE / 2;
  }

  /** The next piece, one list of samples per channel. */
  push(channels: readonly Float32Array[]): void {
    const n = channels[0]?.length ?? 0;
    const k = 1 / (channels.length * this.skip);
    const mask = SIZE - 1;
    this.samples += n;
    for (let i = 0; i < n; i++) {
      for (const c of channels) this.rest += c[i];
      if (++this.restCount < this.skip) continue;
      const v = this.rest * k;
      this.ring[this.count & mask] = v === v ? v : 0;
      this.rest = this.restCount = 0;
      this.count++;
      if (this.count >= SIZE && (this.count - SIZE) % this.hop === 0) this.look();
    }
  }

  private look(): void {
    this.spectrum.read(this.ring, this.count & (SIZE - 1));
    const { power } = this.spectrum;
    const { fine, now } = this;
    const { data, at } = this.loud.add(FINE);
    for (let b = 0; b < FINE; b++) {
      const { from, parts } = this.bands[b];
      let sum = 0;
      for (let i = 0; i < parts.length; i++) sum += power[from + i] * parts[i];
      fine[b] = sum;
      data[at + b] = Math.max(0, Math.min(255, (10 * Math.log10(sum + 1e-12) + 100) * 2));
    }
    now.fill(0);
    for (let b = 0; b < SOUND_BANDS; b++) {
      const v = fine[2 * b] + fine[2 * b + 1];
      now[4 + b] = v;
      now[0] += v;
      now[1 + PARTS.findIndex(([from, to]) => b >= from && b < to)] += v;
    }
    const time = (this.loud.length / FINE - 1) * (this.hop / this.rate);
    const moment = Math.round(time * MOMENTS_PER_SECOND);
    while (this.moments.length <= moment * SOUND_VALUES) this.moments.add(SOUND_VALUES);
    const kept = this.moments.all;
    for (let i = 0; i < SOUND_VALUES; i++) {
      const j = moment * SOUND_VALUES + i;
      if (now[i] > kept[j]) kept[j] = now[i];
    }
  }

  /** The result all at once. */
  finish(): Heard {
    const steps = this.finishing();
    for (;;) {
      const step = steps.next();
      if (step.done) return step.value;
    }
  }

  /** The result in steps of a few milliseconds, for those who have something else to do in between. */
  *finishing(): Generator<void, Heard> {
    const duration = this.samples / this.sampleRate;
    // what is still in the ring has not been in the middle of a look
    const silence = [new Float32Array((SIZE / 2) * this.skip)];
    this.push(silence);
    const perLook = this.hop / this.rate;
    const onsets = yield* onsetsOf(this.loud.all, FINE);
    const tempo = yield* tempoOf(onsets, perLook);
    const beats = tempo ? (yield* beatsOf(onsets, tempo)).map((i) => i * perLook) : [];
    const { rate, levels } = yield* levelsOf(this.moments.all);
    const inside = (list: number[]) => list.filter((t) => t < duration).map((t) => String(Math.round(Math.max(0, t) * 1000) / 1000)).join(' ');
    // two sounds in a row are no rhythm
    const steady = beats.length > 2 ? steadied(beats) : [];
    return {
      duration,
      facts: {
        tempo: steady.length ? Math.round(600 / usual(steady)) / 10 : 0,
        beats: inside(steady),
        hits: inside(hitsOf(onsets, perLook).map((i) => i * perLook)),
        rate,
        levels,
      },
    };
  }
}

/* ---------------------------------------------------------------- loudness */

/** Loudness as bytes; every part is measured against its own loudest moments. */
function* levelsOf(power: Float32Array): Generator<void, { rate: number; levels: string }> {
  const n = power.length / SOUND_VALUES;
  const join = Math.max(1, Math.ceil(n / MAX_MOMENTS));
  const count = Math.ceil(n / join);
  const out = new Uint8Array(count * SOUND_VALUES);
  const tops: number[] = [];
  for (let i = 0; i < SOUND_VALUES; i++) {
    const all = Float32Array.from({ length: n }, (_, m) => Math.sqrt(power[m * SOUND_VALUES + i])).sort();
    tops.push(all[Math.floor((n - 1) * 0.995)] ?? 0);
    yield;
  }
  // a part with nothing but a trace of sound stays quiet
  const least = Math.max(...tops) * 0.004;
  for (let m = 0; m < n; m++) {
    if (m % STEP === 0) yield;
    for (let i = 0; i < SOUND_VALUES; i++) {
      const v = Math.min(255, Math.round((Math.sqrt(power[m * SOUND_VALUES + i]) / Math.max(least, tops[i], 1e-5)) * 255));
      const j = Math.floor(m / join) * SOUND_VALUES + i;
      if (v > out[j]) out[j] = v;
    }
  }
  return { rate: MOMENTS_PER_SECOND / join, levels: writeLevels(out) };
}

/* ---------------------------------------------------------------- onsets */

/** How much louder it gets at every look, over all bands, above what is usual around it. */
function* onsetsOf(loud: Uint8Array, bands: number): Generator<void, Float32Array> {
  const n = loud.length / bands;
  let top = 0;
  for (const v of loud) if (v > top) top = v;
  yield;
  // 60 dB below the loudest there is only noise
  const floor = Math.max(0, top - 120);
  const rise = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    if (i % STEP === 0) yield;
    let sum = 0;
    for (let b = 0; b < bands; b++) {
      // before the beginning there is silence
      const d = Math.max(floor, loud[i * bands + b]) - Math.max(floor, loud[(i - 2) * bands + b] ?? 0);
      if (d > 0) sum += d;
    }
    rise[i] = sum / bands;
  }
  const around = Math.round(LOOKS_PER_SECOND * 0.6);
  const out = new Float32Array(n);
  let sum = 0;
  let from = 0;
  let to = 0;
  let square = 0;
  for (let i = 0; i < n; i++) {
    for (; to < Math.min(n, i + around); to++) sum += rise[to];
    for (; from < i - around; from++) sum -= rise[from];
    out[i] = Math.max(0, rise[i] - sum / (to - from));
    square += out[i] * out[i];
  }
  const spread = Math.sqrt(square / Math.max(1, n));
  // steps of less than a decibel are not something that starts
  const scale = 1 / Math.max(spread, 0.35);
  for (let i = 0; i < n; i++) out[i] *= scale;
  return out;
}

/** Peaks of the onsets, at least 60 ms apart. */
function hitsOf(onsets: Float32Array, perLook: number): number[] {
  const near = Math.round(0.06 / perLook);
  const out: number[] = [];
  for (let i = 0; i < onsets.length; i++) {
    const v = onsets[i];
    if (v < 1.8) continue;
    let peak = true;
    for (let j = Math.max(0, i - near); peak && j <= Math.min(onsets.length - 1, i + near); j++) if (onsets[j] > v || (onsets[j] === v && j < i)) peak = false;
    if (peak) out.push(between(onsets, i));
  }
  return out;
}

/** Where a peak is, more exactly than the looks. */
function between(v: Float32Array, i: number): number {
  const a = v[i - 1] ?? 0;
  const b = v[i];
  const c = v[i + 1] ?? 0;
  const bend = a - 2 * b + c;
  return bend < 0 ? i + (0.5 * (a - c)) / bend : i;
}

/* ---------------------------------------------------------------- beat */

/** Looks from beat to beat; 0 when nothing repeats. */
function* tempoOf(onsets: Float32Array, perLook: number): Generator<void, number> {
  // ten minutes from the middle say enough
  const n = Math.min(onsets.length, 60_000);
  const shortest = Math.floor(60 / TEMPO.fastest / perLook);
  // a loop of two seconds may hold two slow beats, or eight fast ones
  const longest = Math.min(Math.ceil(60 / TEMPO.slowest / perLook), n >> 1);
  if (longest < shortest * 2) return 0;
  const v = onsets.subarray((onsets.length - n) >> 1, ((onsets.length - n) >> 1) + n);
  let mean = 0;
  for (const x of v) mean += x / n;
  const back = new Float32Array(Math.min(n - 1, longest * 4 + 2));
  for (let lag = 0; lag < back.length; lag++) {
    if (lag % 32 === 0) yield;
    let sum = 0;
    for (let i = 0; i + lag < n; i++) sum += (v[i] - mean) * (v[i + lag] - mean);
    back[lag] = sum / (n - lag);
  }
  const at = (lag: number) => {
    let best = 0;
    for (let i = Math.floor(lag) - 1; i <= Math.ceil(lag) + 1; i++) if ((back[i] ?? 0) > best) best = back[i];
    return best;
  };
  let best = 0;
  let period = 0;
  for (let lag = shortest; lag <= longest; lag++) {
    if (back[lag] < back[lag - 1] || back[lag] < back[lag + 1]) continue;
    const octaves = Math.log2((lag * perLook * TEMPO.usual) / 60);
    const score = (back[lag] + 0.5 * at(2 * lag) + 0.25 * at(3 * lag) + 0.25 * at(4 * lag)) * Math.exp(-0.5 * (octaves / 0.9) ** 2);
    if (score > best) {
      best = score;
      period = lag;
    }
  }
  if (!period || at(period) < steadyFrom(n) * back[0]) return 0;
  return between(back, period);
}

/** The chain of onsets that keeps to the tempo best. */
function* beatsOf(onsets: Float32Array, period: number): Generator<void, number[]> {
  const n = onsets.length;
  const from = Math.max(1, Math.round(period / 2));
  const to = Math.round(period * 2);
  const cost = Float32Array.from({ length: to + 1 }, (_, d) => (d < from ? 0 : -100 * Math.log(d / period) ** 2));
  // a beat may be a little off
  const local = new Float32Array(n);
  const width = Math.max(1, Math.round(period / 16));
  for (let i = 0; i < n; i++) {
    if (i % STEP === 0) yield;
    for (let d = -width; d <= width; d++) local[i] += (onsets[i + d] ?? 0) * Math.exp(-0.5 * (d / (width / 2)) ** 2);
  }
  const top = local.reduce((a, b) => Math.max(a, b), 0);
  const score = new Float32Array(n);
  const before = new Int32Array(n).fill(-1);
  let started = false;
  for (let i = 0; i < n; i++) {
    if (i % STEP === 0) yield;
    let best = -Infinity;
    let link = -1;
    for (let d = from; d <= to && d <= i; d++) {
      const s = score[i - d] + cost[d];
      if (s > best) {
        best = s;
        link = i - d;
      }
    }
    score[i] = local[i] + (link >= 0 ? Math.max(0, best) : 0);
    if (started || local[i] >= 0.01 * top) {
      started = true;
      if (best > 0) before[i] = link;
    }
  }
  const peaks: number[] = [];
  for (let i = 1; i < n - 1; i++) if (score[i] > score[i - 1] && score[i] >= score[i + 1]) peaks.push(i);
  if (!peaks.length) return [];
  const middle = [...peaks].map((i) => score[i]).sort((a, b) => a - b)[peaks.length >> 1];
  const end = peaks.findLast((i) => score[i] * 2 > middle) ?? peaks[peaks.length - 1];
  // what sounds last may be between two beats: the best of the last ones ends the chain
  const last = peaks.filter((i) => i > end - period && i <= end).reduce((a, b) => (score[b] > score[a] ? b : a));
  const chain: number[] = [];
  for (let i = last; i >= 0; i = before[i]) chain.push(i);
  chain.reverse();
  // no beats in the silence before and after
  let square = 0;
  for (const i of chain) square += local[i] ** 2 / chain.length;
  const enough = 0.5 * Math.sqrt(square);
  const loud = (i: number) => local[i] > enough;
  const first = chain.findIndex(loud);
  return first < 0 ? [] : chain.slice(first, chain.findLastIndex(loud) + 1);
}

/** Seconds from beat to beat, measured over several so that small errors do not count. */
function usual(beats: number[]): number {
  const k = Math.min(8, beats.length - 1);
  const steps = beats.slice(k).map((t, i) => (t - beats[i]) / k);
  return steps.sort((a, b) => a - b)[steps.length >> 1];
}

/** Takes out the small errors of single beats where the rhythm is even. */
function steadied(beats: number[]): number[] {
  const reach = 4;
  if (beats.length < 2 * reach + 1) return beats;
  return beats.map((t, i) => {
    const from = Math.max(0, Math.min(beats.length - 2 * reach - 1, i - reach));
    const part = beats.slice(from, from + 2 * reach + 1);
    const midI = reach;
    const midT = part.reduce((a, b) => a + b, 0) / part.length;
    let up = 0;
    let down = 0;
    part.forEach((v, j) => {
      up += (j - midI) * (v - midT);
      down += (j - midI) ** 2;
    });
    const line = (j: number) => midT + (up / down) * (j - midI);
    return part.every((v, j) => Math.abs(v - line(j)) < 0.03) ? line(i - from) : t;
  });
}

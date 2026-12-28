/**
 * Sound that does not run evenly: faster, slower, backwards, with jumps, or with a loudness
 * that expressions decide. The browser can only play a file at a speed, so this works out the
 * samples. The time of a clip is looked at every few milliseconds, and between two looks
 * the file runs evenly.
 */
import { heardAtSpeed, RUSH } from '@nexus/core';
import type { BentClip } from './clips';

/** The part of an AudioBuffer that is needed. */
export type Samples = Pick<AudioBuffer, 'sampleRate' | 'length' | 'numberOfChannels' | 'getChannelData'>;

/** Seconds between two looks. */
const LOOK = 1 / 200;
/** How long a cut takes: the sound before it fades into the one after it, so that it does not click. */
const CUT = 0.0025;

/* ---------------------------------------------------------------- resampling */

const FINE = 256;

/** A windowed sinc: what a sample contributes at a distance. `reach` is half its width in samples of the file. */
function kernel(reach: number) {
  const table = Float32Array.from({ length: reach * FINE + 2 }, (_, i) => {
    const x = i / FINE;
    if (x >= reach) return 0;
    const window = 0.5 + 0.5 * Math.cos((Math.PI * x) / reach);
    return x === 0 ? 1 : (window * Math.sin(Math.PI * x)) / (Math.PI * x);
  });
  return { reach, table };
}
const EXACT = kernel(8);
/** For what rushes by. It takes in so many samples that this is enough. */
const COARSE = kernel(4);

/** Left and right from left and right: out = [ll l + lr r, rl l + rr r] */
type Blend = [ll: number, lr: number, rl: number, rr: number];

/** The same law as that of a StereoPannerNode. */
export function panned(gain: number, pan: number, mono: boolean): Blend {
  const x = (mono || pan <= 0 ? (mono ? (pan + 1) / 2 : pan + 1) : pan) * (Math.PI / 2);
  const [c, s] = [Math.cos(x) * gain, Math.sin(x) * gain];
  if (mono) return [c, 0, s, 0];
  return pan <= 0 ? [gain, c, 0, s] : [c, 0, s, gain];
}

const wide = new WeakMap<Samples, [Float32Array, Float32Array]>();

/** The channels of a file: one, or left and right. Those of surround sound are mixed as a browser does it. */
function channelsOf(file: Samples): [Float32Array, Float32Array | null] {
  const n = file.numberOfChannels;
  if (n < 2) return [file.getChannelData(0), null];
  if (n !== 4 && n !== 6) return [file.getChannelData(0), file.getChannelData(1)];
  let both = wide.get(file);
  if (!both) {
    const h = Math.SQRT1_2;
    const shares = n === 4 ? [[0.5, 0, 0.5, 0], [0, 0.5, 0, 0.5]] : [[1, 0, h, 0, h, 0], [0, 1, h, 0, 0, h]];
    both = shares.map((list) => {
      const sum = new Float32Array(file.length);
      list.forEach((share, c) => {
        if (!share) return;
        const data = file.getChannelData(c);
        for (let i = 0; i < sum.length; i++) sum[i] += data[i] * share;
      });
      return sum;
    }) as [Float32Array, Float32Array];
    wide.set(file, both);
  }
  return both;
}

interface Point {
  /** Sample of the output. */
  n: number;
  /** Second of the file. */
  s: number;
  blend: Blend;
}

/** Add what is heard from one point to the next. `first` is the sample that `out` begins with. */
function addPart(out: readonly [Float32Array, Float32Array], first: number, file: Samples, loop: boolean, p: Point, q: Point): void {
  const long = q.n - p.n;
  const from = Math.max(p.n, first);
  const to = Math.min(q.n, first + out[0].length);
  if (to <= from || (!p.blend.some(Boolean) && !q.blend.some(Boolean))) return;
  const { length } = file;
  const [d0, d1] = channelsOf(file);
  const start = p.s * file.sampleRate;
  const speed = ((q.s - p.s) * file.sampleRate) / long;
  // what is played faster has tones that are too high to be stored: a wider filter leaves them out
  const pace = Math.max(1, Math.abs(speed));
  const { reach, table } = pace > 2 ? COARSE : EXACT;
  const span = reach * pace;
  const fine = FINE / pace;
  const [left, right] = out;
  const [a, b] = [p.blend, q.blend];
  for (let n = from; n < to; n++) {
    const pos = start + speed * (n - p.n);
    let i0 = Math.ceil(pos - span);
    let i1 = Math.floor(pos + span);
    const inside = i0 >= 0 && i1 < length;
    if (!inside && !loop) {
      i0 = Math.max(0, i0);
      i1 = Math.min(length - 1, i1);
      if (i1 < i0) continue;
    }
    let [l, r, sum] = [0, 0, 0];
    for (let i = i0; i <= i1; i++) {
      const x = (i < pos ? pos - i : i - pos) * fine;
      const k = x | 0;
      const w = table[k] + (table[k + 1] - table[k]) * (x - k);
      const at = inside || !loop ? i : ((i % length) + length) % length;
      l += w * d0[at];
      if (d1) r += w * d1[at];
      sum += w;
    }
    // where the filter hangs over an end of the file, there is silence
    const level = 1 / (inside || loop ? sum : pace);
    const u = (n - p.n) / long;
    left[n - first] += level * (l * (a[0] + (b[0] - a[0]) * u) + r * (a[1] + (b[1] - a[1]) * u));
    right[n - first] += level * (l * (a[2] + (b[2] - a[2]) * u) + r * (a[3] + (b[3] - a[3]) * u));
  }
}

/* ---------------------------------------------------------------- where it runs */

/** A stretch without jumps. */
interface Run {
  points: Point[];
  /** It begins or ends with a cut, not because nothing further was looked at. */
  cutIn: boolean;
  cutOut: boolean;
}

const SILENT: Blend = [0, 0, 0, 0];
const audible = (speed: number) => (Math.abs(speed) <= RUSH ? speed : NaN);
const scaled = (b: Blend, f: number) => b.map((v) => v * f) as Blend;
const mixed = (a: Blend, b: Blend, u: number) => a.map((v, i) => v + (b[i] - v) * u) as Blend;

/** How loud it is where one speed becomes another. NaN: there is nothing on that side. */
function loudness(before: number, after: number): number {
  const speed = Number.isNaN(before) ? after : Number.isNaN(after) ? before : (before + after) / 2;
  return Number.isNaN(speed) ? 0 : heardAtSpeed(speed);
}

/** Follow a clip from one sample to another. Samples are counted from the root time `origin`. */
export function followClip(clip: BentClip, mono: boolean, rate: number, origin: number, first: number, last: number): Run[] {
  // one look earlier: a cut shortly before can still be heard
  const k0 = Math.floor(first / (rate * LOOK)) - 1;
  const k1 = Math.ceil(last / (rate * LOOK));
  const timeOf = (k: number) => origin + k * LOOK;
  const sampleOf = (k: number) => Math.round(k * LOOK * rate);
  if (timeOf(k1) < clip.start || timeOf(k0) > clip.end) return [];
  const place = (t: number) => (t >= clip.start && t < clip.end ? clip.at(t) : NaN);
  const seconds: number[] = [];
  const blends: Blend[] = [];
  for (let k = k0 - 1; k <= k1 + 1; k++) {
    const t = timeOf(k);
    seconds.push(place(t));
    // a cut goes on a little longer than the clip
    const within = Math.max(clip.start, Math.min(clip.end - 1e-6, t));
    const blend = panned(clip.gain(within), clip.pan(within), mono);
    blends.push(blend.every(Number.isFinite) ? blend : SILENT);
  }
  const s = (k: number) => seconds[k - k0 + 1];
  /** Speed from one look to the next, NaN where it begins, ends or jumps in between. */
  const speed = (k: number) => audible((s(k + 1) - s(k)) / LOOK);

  const runs: Run[] = [];
  let run: Run | null = null;
  const begin = (cutIn: boolean) => runs.push((run = { points: [], cutIn, cutOut: false }));

  for (let k = k0; k < k1; k++) {
    const [n0, n1] = [sampleOf(k), sampleOf(k + 1)];
    const put = (n: number, second: number, volume: number) =>
      run!.points.push({ n, s: second, blend: scaled(mixed(blends[k - k0 + 1], blends[k - k0 + 2], (n - n0) / (n1 - n0)), volume) });
    const [came, now, next] = [speed(k - 1), speed(k), speed(k + 1)];
    if (!Number.isNaN(now)) {
      if (!run) {
        begin(false);
        put(n0, s(k), loudness(came, now));
      }
      put(n1, s(k + 1), loudness(now, next));
      continue;
    }
    // find the moment of the cut
    let [lo, hi, before, after] = [timeOf(k), timeOf(k + 1), s(k), s(k + 1)];
    if (Number.isNaN(before) && Number.isNaN(after)) continue;
    for (let i = 0; i < 12; i++) {
      const mid = (lo + hi) / 2;
      const there = place(mid);
      if (Number.isNaN(there) !== Number.isNaN(before) || Math.abs(there - before) > Math.abs(after - there)) [hi, after] = [mid, there];
      else [lo, before] = [mid, there];
    }
    const n = Math.max(n0, Math.min(n1, Math.round((hi - origin) * rate)));
    if (!Number.isNaN(before)) {
      const pace = n > n0 ? audible(((before - s(k)) * rate) / (n - n0)) : came;
      if (!run) {
        begin(false);
        put(n0, s(k), loudness(came, pace));
      }
      if (n > n0) put(n, before, loudness(pace, pace));
      run!.cutOut = true;
      run = null;
    }
    if (!Number.isNaN(after)) {
      const pace = n1 > n ? audible(((s(k + 1) - after) * rate) / (n1 - n)) : next;
      begin(true);
      if (n1 > n) put(n, after, loudness(pace, pace));
      put(n1, s(k + 1), loudness(pace, next));
    }
  }
  const fade = Math.max(1, Math.round(CUT * rate));
  return runs.map((r) => soften(r, fade));
}

/** Fade in after a cut, and go on for a moment after one while fading out. */
function soften(run: Run, fade: number): Run {
  let { points } = run;
  if (points.length && run.cutOut) {
    const [p, q] = [points[points.length - 2], points[points.length - 1]];
    const pace = p && q.n > p.n ? (q.s - p.s) / (q.n - p.n) : 0;
    points = [...points, { n: q.n + fade, s: q.s + pace * fade, blend: SILENT }];
  }
  if (points.length > 1 && run.cutIn) {
    const [begin, end] = [points[0].n, points[0].n + fade];
    const out: Point[] = [];
    points.forEach((q, i) => {
      const p = points[i - 1];
      if (p && p.n < end && q.n > end) {
        const u = (end - p.n) / (q.n - p.n);
        out.push({ n: end, s: p.s + (q.s - p.s) * u, blend: mixed(p.blend, q.blend, u) });
      }
      out.push(q.n < end ? { ...q, blend: scaled(q.blend, (q.n - begin) / fade) } : q);
    });
    points = out;
  }
  return { ...run, points };
}

export interface BentMix {
  clips: readonly BentClip[];
  sound(assetId: string): Samples | undefined;
  /** Samples per second of the output. */
  rate: number;
  /** Root time of sample 0. */
  origin: number;
}

/** What is needed to add a piece of the sound. Expressions are asked here, and only here. */
export function planPiece(mix: BentMix, first: number, length: number): Array<{ clip: BentClip; file: Samples; runs: Run[] }> {
  return mix.clips.flatMap((clip) => {
    const file = mix.sound(clip.assetId);
    const runs = file?.length ? followClip(clip, file.numberOfChannels === 1, mix.rate, mix.origin, first, first + length) : [];
    return file && runs.length ? [{ clip, file, runs }] : [];
  });
}

/** Add a piece of the sound to left and right. Pieces that follow each other fit together. */
export function addPiece(out: readonly [Float32Array, Float32Array], plan: ReturnType<typeof planPiece>, first: number): void {
  for (const { clip, file, runs } of plan) {
    for (const { points } of runs) {
      for (let i = 1; i < points.length; i++) if (points[i].n > points[i - 1].n) addPart(out, first, file, clip.loop, points[i - 1], points[i]);
    }
  }
}

/**
 * What can be heard in a file: its beats, when something starts to sound, and how loud it
 * is at every moment. The studio finds this out once (engine/audio/listen.ts) and keeps it
 * with the file, so scripts and expressions can follow the sound without having it, and
 * give the same result in every render.
 */
import type { Asset, Layer, SoundFacts } from '../model/types';
import { evaluateProp } from './keyframes';

/** Parts of the spectrum, from low to high. */
export const SOUND_BANDS = 12;
/** For every moment: everything, bass, middle and treble, then the bands. */
export const SOUND_VALUES = 4 + SOUND_BANDS;
const PARTS = ['all', 'bass', 'mid', 'treble'] as const;

/** A part of the spectrum by name, or a place in it from 0 (lowest) to 1 (highest). */
export type SoundPart = (typeof PARTS)[number] | number;

export interface Sound {
  /** Of the file. */
  readonly name: string;
  /** Of the file, in seconds. */
  readonly duration: number;
  /** Beats per minute, 0 without a steady rhythm. */
  readonly tempo: number;
  /** When the beats are, in seconds. */
  readonly beats: readonly number[];
  /** When something starts to sound: a drum, a word, a click. */
  readonly hits: readonly number[];
  /** How loud it is at a time, from 0 to 1. With `fall` it takes that many seconds to go down again. */
  level(part: SoundPart, time: number, fall?: number): number;
  /** 1 on every beat, then down to 0 within `fade` seconds. */
  pulse(fade: number, time: number): number;
  /** Beats so far with the part of the next one: 0 before the first, 1 on it, 1.5 half way to the second. */
  beat(time: number): number;
}

/** Where a sound is in a composition. */
export interface SoundPlace {
  start: number;
  /** Seconds of the composition for one second of the sound. */
  stretch: number;
  from: number;
  to: number;
  loop: boolean;
  /** Second of the sound at a second of the composition, where it does not run evenly (time remapping). */
  at?(time: number): number;
}

/** Above this speed a sound cannot be recognized, or it is a jump. */
export const RUSH = 16;

/** How much of a sound is left at a speed: nothing when it stands still, and nothing when it rushes by. */
export function heardAtSpeed(speed: number): number {
  const s = Math.abs(speed);
  return s > RUSH ? 0 : Math.max(0, Math.min(1, (s - 0.02) / 0.06));
}

interface Decoded {
  beats: number[];
  hits: number[];
  levels: Uint8Array;
}

/** Is this what a file may say about its sound? It comes from project files. */
export function isSoundFacts(v: unknown): v is SoundFacts {
  const f = v as SoundFacts;
  const isText = (s: unknown, of: RegExp) => typeof s === 'string' && s.length < 5_000_000 && of.test(s);
  const isNumber = (n: unknown, max: number) => typeof n === 'number' && n >= 0 && n <= max;
  return !!f && typeof f === 'object' && isNumber(f.tempo, 1000) && isNumber(f.rate, 1000) && f.rate > 0 && isText(f.beats, /^[\d. ]*$/) && isText(f.hits, /^[\d. ]*$/) && isText(f.levels, /^[A-Za-z0-9+/]*={0,2}$/) && f.levels.length % 4 === 0;
}

const decoded = new WeakMap<SoundFacts, Decoded>();

const times = (s: string): number[] => (s ? s.split(' ').map(Number).filter(Number.isFinite) : []);

export function writeLevels(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function decode(facts: SoundFacts): Decoded {
  let d = decoded.get(facts);
  if (!d) {
    const text = atob(facts.levels);
    const levels = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i++) levels[i] = text.charCodeAt(i);
    decoded.set(facts, (d = { beats: times(facts.beats), hits: times(facts.hits), levels }));
  }
  return d;
}

/** Where a layer has its sound. */
export function soundPlace(layer: Layer): SoundPlace {
  const remap = layer.timeRemap?.enabled ? layer.timeRemap : null;
  const stretch = layer.stretch || 1;
  return {
    start: layer.startTime,
    stretch,
    from: layer.inPoint,
    to: layer.outPoint,
    loop: !!layer.props.loop && !!evaluateProp(layer.props.loop, 0, 'boolean', false),
    ...(remap && { at: (time: number) => evaluateProp(remap, (time - layer.startTime) / stretch, 'number') }),
  };
}

/** Index of the first value that is not below `v`. */
function firstFrom(sorted: number[], v: number): number {
  let [lo, hi] = [0, sorted.length];
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] < v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Second of the file at a time of the composition. */
export const secondAt = (p: SoundPlace, time: number): number => (p.at ? p.at(time) : (time - p.start) / p.stretch);

/** When the times of a file come by where it runs unevenly, or backwards. */
function passed(list: number[], duration: number, p: SoundPlace & Required<Pick<SoundPlace, 'at'>>): number[] {
  const out: number[] = [];
  /** What comes by while the file goes from `a` to `b`. The end belongs to the next step. */
  const collect = (from: number, span: number, a: number, b: number) => {
    const [lo, hi] = b > a ? [a, b] : [b, a];
    const [first, last] = p.loop && duration > 0 ? [Math.floor(lo / duration), Math.floor(hi / duration)] : [0, 0];
    for (let round = first; round <= last; round++) {
      const base = round * duration;
      for (let k = firstFrom(list, lo - base); k < list.length && list[k] + base <= hi; k++) {
        const t = list[k] + base;
        if (t !== b) out.push(from + ((t - a) / (b - a)) * span);
      }
    }
  };
  const step = (from: number, span: number, a: number, b: number) => {
    if (heardAtSpeed((b - a) / span)) return collect(from, span, a, b);
    // a jump: what is right before it and right after it is heard all the same
    for (let i = 0; i < 16; i++) {
      const half = span / 2;
      const mid = p.at(from + half);
      const [early, late] = [(mid - a) / half, (b - mid) / half];
      if (Math.abs(late) <= RUSH) {
        if (heardAtSpeed(late)) collect(from + half, half, mid, b);
        b = mid;
      } else if (Math.abs(early) <= RUSH) {
        if (heardAtSpeed(early)) collect(from, half, a, mid);
        [from, a] = [from + half, mid];
      } else break;
      span = half;
    }
    // and what it lands on, as if the rest ran at the speed after the jump
    const speed = (p.at(from + span + 1e-5) - b) / 1e-5;
    if (heardAtSpeed(speed)) collect(from, span, b - speed * span, b);
  };
  const steps = Math.max(1, Math.min(200_000, Math.ceil((p.to - p.from) * 120)));
  const span = (p.to - p.from) / steps;
  let here = p.at(p.from);
  for (let i = 0; i < steps && out.length < 100_000; i++) {
    const start = here;
    here = p.at(p.from + (i + 1) * span);
    if (here !== start) step(p.from + i * span, span, start, here);
  }
  return out;
}

/** Times of the file as times of the composition. */
function placed(list: number[], duration: number, p: SoundPlace): number[] {
  if (p.at) return passed(list, duration, { ...p, at: p.at });
  const out: number[] = [];
  const length = duration * p.stretch;
  const first = p.loop && length > 0 ? Math.floor((p.from - p.start) / length) : 0;
  const last = p.loop && length > 0 ? Math.ceil((p.to - p.start) / length) : 1;
  for (let round = first; round < last && out.length < 100_000; round++) {
    for (const t of list) {
      const at = p.start + round * length + t * p.stretch;
      if (at >= p.from - 1e-6 && at < p.to) out.push(at);
    }
  }
  return out;
}

const NAMES = PARTS.map((p) => `"${p}"`).join(', ');
const NOTHING: SoundFacts = { tempo: 0, beats: '', hits: '', rate: 1, levels: '' };

/** Where a part is among the values of a moment; between two bands with a fraction. */
function placeOf(part: SoundPart): number {
  if (typeof part !== 'string') return PARTS.length + Math.max(0, Math.min(1, Number(part) || 0)) * (SOUND_BANDS - 1);
  const i = PARTS.indexOf(part);
  if (i < 0) throw new Error(`There is no part "${part}" of the sound. Use ${NAMES}, or a number from 0 to 1`);
  return i;
}

/**
 * The sound of a file, in seconds of the file, or with `places` as it is heard in a
 * composition. Silent as long as nothing is known about it.
 */
export function readSound(file: Pick<Asset, 'name' | 'duration' | 'sound'>, places?: readonly SoundPlace[]): Sound {
  const facts = file.sound ?? NOTHING;
  const { beats: beatTimes, hits: hitTimes, levels } = decode(facts);
  const moments = Math.floor(levels.length / SOUND_VALUES);
  const duration = file.duration ?? moments / facts.rate;
  let beats: readonly number[] | undefined;
  let hits: readonly number[] | undefined;
  const list = (times: number[]) => Object.freeze(places ? places.flatMap((p) => placed(times, duration, p)).sort((a, b) => a - b) : [...times]);

  /** How loud a part of the spectrum is at every moment of the file. */
  const partOf = (at: number, loop: boolean) => {
    const round = loop ? Math.max(1, Math.round(duration * facts.rate)) : 0;
    const i = Math.floor(at);
    const f = at - i;
    return (moment: number): number => {
      const m = round ? ((moment % round) + round) % round : moment;
      if (m < 0 || m >= moments) return 0;
      const v = levels[m * SOUND_VALUES + i] / 255;
      return f ? v * (1 - f) + (levels[m * SOUND_VALUES + i + 1] / 255) * f : v;
    };
  };
  const between = (one: (moment: number) => number, now: number) => {
    const m = Math.floor(now);
    return one(m) * (1 - (now - m)) + one(m + 1) * (now - m);
  };

  /** How loud it is `t` seconds into the file. `since`: when it began to be heard. */
  const levelIn = (t: number, at: number, fall: number, stretch: number, since: number, loop: boolean): number => {
    const one = partOf(at, loop);
    const now = t * facts.rate;
    const m = Math.floor(now);
    let top = between(one, now);
    // what was louder before may still be falling
    const moment = stretch / facts.rate;
    const long = Math.min(5, fall, since);
    for (let k = m; (now - k) * moment < long; k--) top = Math.max(top, one(k) * (1 - ((now - k) * moment) / fall));
    return top;
  };
  /** How loud it is at a time of the composition where the sound runs unevenly. */
  const levelAt = (time: number, at: number, fall: number, p: SoundPlace & Required<Pick<SoundPlace, 'at'>>): number => {
    const one = partOf(at, p.loop);
    const heard = (t: number) => between(one, p.at(t) * facts.rate) * heardAtSpeed((p.at(t + 1 / 240) - p.at(t - 1 / 240)) * 120);
    let top = heard(time);
    const long = Math.min(5, fall, time - p.from);
    // small steps, because the moments of the file come by at any time
    const step = 0.25 / facts.rate;
    for (let ago = step; ago < long; ago += step) top = Math.max(top, heard(time - ago) * (1 - ago / fall));
    return top;
  };
  /** How many beats there have been at a time. */
  const beatsUntil = (time: number): number => {
    const all = sound.beats;
    let lo = 0;
    let hi = all.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (all[mid] <= time + 1e-6) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };

  const sound: Sound = {
    name: file.name,
    duration,
    get tempo() {
      const even = facts.tempo / (places?.[0]?.stretch ?? 1);
      const all = sound.beats;
      if (!places?.some((p) => p.at) || all.length < 2) return even;
      const gaps = all.slice(1).map((t, i) => t - all[i]);
      return 60 / gaps.sort((a, b) => a - b)[gaps.length >> 1];
    },
    get beats() {
      return (beats ??= list(beatTimes));
    },
    get hits() {
      return (hits ??= list(hitTimes));
    },
    level(part, time, fall = 0) {
      const at = placeOf(part);
      const now = Number(time);
      if (!Number.isFinite(now)) return 0;
      if (!places) return levelIn(now, at, fall, 1, Infinity, false);
      let top = 0;
      for (const p of places) {
        if (now < p.from || now >= p.to) continue;
        top = Math.max(top, p.at ? levelAt(now, at, fall, { ...p, at: p.at }) : levelIn((now - p.start) / p.stretch, at, fall, p.stretch, now - p.from, p.loop));
      }
      return top;
    },
    pulse(fade, time) {
      const n = beatsUntil(time);
      const left = n ? 1 - (time - sound.beats[n - 1]) / Math.max(1e-3, fade) : 0;
      return left > 0 ? left * left : 0;
    },
    beat(time) {
      const n = beatsUntil(time);
      const { beats } = sound;
      return n > 0 && n < beats.length ? n + Math.max(0, time - beats[n - 1]) / (beats[n] - beats[n - 1]) : n;
    },
  };
  return Object.freeze(sound);
}

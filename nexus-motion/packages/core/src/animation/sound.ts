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
  return {
    start: layer.startTime,
    stretch: layer.stretch || 1,
    from: layer.inPoint,
    to: layer.outPoint,
    loop: !!layer.props.loop && !!evaluateProp(layer.props.loop, 0, 'boolean', false),
  };
}

/** Times of the file as times of the composition. */
function placed(list: number[], duration: number, p: SoundPlace): number[] {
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

  /** How loud it is `t` seconds into the file. `since`: when it began to be heard. */
  const levelIn = (t: number, at: number, fall: number, stretch: number, since: number, loop: boolean): number => {
    const round = loop ? Math.max(1, Math.round(duration * facts.rate)) : 0;
    const i = Math.floor(at);
    const f = at - i;
    const one = (moment: number): number => {
      const m = round ? ((moment % round) + round) % round : moment;
      if (m < 0 || m >= moments) return 0;
      const v = levels[m * SOUND_VALUES + i] / 255;
      return f ? v * (1 - f) + (levels[m * SOUND_VALUES + i + 1] / 255) * f : v;
    };
    const now = t * facts.rate;
    const m = Math.floor(now);
    let top = one(m) * (1 - (now - m)) + one(m + 1) * (now - m);
    // what was louder before may still be falling
    const moment = stretch / facts.rate;
    const long = Math.min(5, fall, since);
    for (let k = m; (now - k) * moment < long; k--) top = Math.max(top, one(k) * (1 - ((now - k) * moment) / fall));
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
    tempo: facts.tempo / (places?.[0]?.stretch ?? 1),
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
      for (const p of places) if (now >= p.from && now < p.to) top = Math.max(top, levelIn((now - p.start) / p.stretch, at, fall, p.stretch, now - p.from, p.loop));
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

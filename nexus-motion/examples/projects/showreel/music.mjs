/**
 * The music of the showreel, calculated from nothing but sine waves, saws and noise:
 * 14 bars at 120 bpm in F minor. `node music.mjs` writes music.mp3 (needs FFmpeg).
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const RATE = 44100;
export const BPM = 120;
const BEAT = 60 / BPM;
const BAR = 4 * BEAT;
const STEP = BEAT / 4;
const BARS = 14;
const LENGTH = BARS * BAR;
const N = Math.round(LENGTH * RATE);

const TAU = Math.PI * 2;
const hz = (note) => 440 * 2 ** ((note - 69) / 12);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const stereo = () => [new Float64Array(N), new Float64Array(N)];

/** Noise that is the same every time. */
function noise(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (((t ^ (t >>> 14)) >>> 0) / 4294967296) * 2 - 1;
  };
}

/** A saw without the harsh tones that a plain one has on a computer. */
function saw(freq, phase = 0) {
  const step = freq / RATE;
  let p = phase % 1;
  return () => {
    let v = 2 * p - 1;
    if (p < step) v -= (1 - p / step) ** 2 * -1;
    else if (p > 1 - step) v -= ((p - 1) / step + 1) ** 2;
    p += step;
    if (p >= 1) p -= 1;
    return v;
  };
}

/** Low, band and high part of a signal around a frequency that may move. */
function filter(resonance = 0.7) {
  let a = 0;
  let b = 0;
  const k = 1 / resonance;
  return (x, cutoff) => {
    const g = Math.tan((Math.PI * clamp(cutoff, 20, 18000)) / RATE);
    const h = (x - a * (g + k) - b) / (1 + g * (g + k));
    const band = g * h + a;
    const low = g * band + b;
    a = g * h + band;
    b = g * band + low;
    return { low, band, high: h };
  };
}

/** Add a voice: `play(t)` gives its samples, t counts from its start. */
function add([left, right], at, seconds, gain, pan, play) {
  const from = Math.round(at * RATE);
  const l = gain * Math.cos(((pan + 1) * Math.PI) / 4);
  const r = gain * Math.sin(((pan + 1) * Math.PI) / 4);
  for (let i = 0, end = Math.min(N - from, Math.round(seconds * RATE)); i < end; i++) {
    // no click at the end
    const v = play(i / RATE) * Math.min(1, (end - i) / 200);
    left[from + i] += v * l;
    right[from + i] += v * r;
  }
}

/* ---------------------------------------------------------------- instruments */

function kick(out, at, gain = 1) {
  add(out, at, 0.42, gain, 0, (t) => {
    // the pitch falls from a knock to a boom
    const phase = 48 * t + (170 / 38) * (1 - Math.exp(-38 * t));
    return Math.sin(TAU * phase) * Math.exp(-6.5 * t) * Math.min(1, t * 2000) + Math.exp(-420 * t) * 0.35;
  });
}

function clap(out, at, gain, seed) {
  const n = noise(seed);
  const f = filter(1.1);
  add(out, at, 0.4, gain, 0.05, (t) => {
    const bursts = Math.exp(-260 * (t % 0.011)) * (t < 0.033 ? 1 : 0) + (t >= 0.033 ? Math.exp(-17 * (t - 0.033)) : 0);
    return f(n(), 1750).band * bursts * 1.9;
  });
}

function hat(out, at, gain, seconds, pan, seed) {
  const n = noise(seed);
  const f = filter(0.9);
  add(out, at, seconds * 3, gain, pan, (t) => f(n(), 8200).high * Math.exp(-t / (seconds * 0.45)) * Math.min(1, t * 4000));
}

/** A key of a keyboard going down. */
function key(out, at, gain, pan, seed) {
  const n = noise(seed);
  const f = filter(3);
  add(out, at, 0.05, gain, pan, (t) => f(n(), 2400 + (seed % 7) * 260).band * Math.exp(-170 * t) + Math.sin(TAU * 190 * t) * Math.exp(-110 * t) * 0.5);
}

function crash(out, at, gain, seconds, seed) {
  for (const pan of [-0.8, 0.8]) {
    const n = noise(seed + pan * 10);
    const f = filter(0.7);
    add(out, at, seconds, gain, pan, (t) => f(n(), 4200).high * Math.exp((-3.4 * t) / seconds) * Math.min(1, t * 900));
  }
}

function bass(out, at, note, seconds, gain) {
  const v = saw(hz(note));
  const f = filter(1.6);
  add(out, at, seconds + 0.06, gain, 0, (t) => {
    const body = f(v(), 160 + 1500 * Math.exp(-9 * t)).low + 0.75 * Math.sin(TAU * hz(note) * t);
    return body * Math.min(1, t * 400) * (t < seconds ? 1 : Math.max(0, 1 - (t - seconds) / 0.05));
  });
}

/** Three saws slightly out of tune for each note, wide in stereo. */
function pad(out, at, notes, seconds, gain, cutoff) {
  notes.forEach((note, i) => {
    [-0.09, 0, 0.09].forEach((off, j) => {
      const v = saw(hz(note + off), i * 0.31 + j * 0.37);
      const f = filter(0.7);
      const thin = filter(0.7);
      add(out, at, seconds + 0.5, gain / notes.length, (j - 1) * 0.8, (t) => thin(f(v(), cutoff(t / seconds)).low, 240).high * Math.min(1, t / 0.12) * Math.min(1, Math.max(0, (seconds + 0.5 - t) / 0.5)));
    });
  });
}

function pluck(out, at, note, gain, bright, pan, ring = 0.22) {
  const a = saw(hz(note));
  const b = saw(hz(note + 0.06), 0.5);
  const f = filter(1.4);
  add(out, at, ring * 5, gain, pan, (t) => f(a() - b(), 250 + bright * Math.exp(-t * 15)).low * Math.exp(-t / ring) * Math.min(1, t * 900));
}

function lead(out, at, note, seconds, gain) {
  const voices = [-0.06, 0.05].map((off, i) => saw(hz(note + off), i * 0.4));
  const f = filter(1.1);
  add(out, at, seconds + 0.2, gain, 0, (t) => {
    const v = voices.reduce((sum, s) => sum + s(), 0) * 0.5 + 0.5 * Math.sin(TAU * hz(note + 12) * t + 0.4 * Math.sin(TAU * 5.5 * t));
    return f(v, 900 + 2600 * Math.exp(-5 * t)).low * Math.min(1, t * 120) * (t < seconds ? 1 : Math.exp(-(t - seconds) * 22));
  });
}

/** Noise that climbs towards a drop. */
function riser(out, at, seconds, gain, seed) {
  for (const pan of [-0.6, 0.6]) {
    const n = noise(seed + pan * 10);
    const f = filter(2.2);
    add(out, at, seconds, gain, pan, (t) => f(n(), 300 * 28 ** (t / seconds)).band * (t / seconds) ** 2);
  }
}

/* ---------------------------------------------------------------- the piece */

/** Root of the bass, and the notes above it, for each bar. */
const CHORDS = [
  [29, [53, 56, 60, 63]], // Fm7
  [25, [53, 56, 61, 65]], // Db
  [29, [53, 56, 60, 67]], // Fm9
  [25, [53, 56, 61, 65]], // Db
  [32, [51, 56, 60, 63]], // Ab
  [27, [51, 55, 58, 65]], // Eb9
  [34, [53, 58, 61, 65]], // Bbm
  [24, [52, 55, 60, 67]], // C
  [29, [53, 56, 60, 67]], // Fm9
  [25, [53, 56, 61, 65]], // Db
  [32, [51, 56, 60, 63]], // Ab
  [27, [51, 55, 58, 65]], // Eb9
  [29, [53, 56, 60, 67]], // Fm9, held to the end
  [29, [53, 56, 60, 67]],
];

/** The scenes of the film start with these bars. */
export const PARTS = { code: 0, shapes: 2, type: 4, space: 6, sound: 8, wall: 10, end: 12 };

/** All samples: [left, right], from -1 to 1. */
export function render() {
  const drums = stereo();
  const music = stereo();
  const wet = stereo();
  const at = (bar, step = 0) => bar * BAR + step * STEP;
  const groove = (bar) => (bar >= 2 && bar < 6) || (bar >= 8 && bar < 12);

  for (let bar = 0; bar < 12; bar++) {
    const [root, notes] = CHORDS[bar];
    const second = bar >= 8;

    if (groove(bar)) {
      for (let beat = 0; beat < 4; beat++) kick(drums, at(bar, beat * 4), 0.95);
      for (const beat of [1, 3]) {
        clap(drums, at(bar, beat * 4), 0.55, bar * 31 + beat);
        clap(wet, at(bar, beat * 4), 0.16, bar * 31 + beat);
      }
      for (let s = 0; s < 16; s++) {
        const open = s % 4 === 2;
        hat(drums, at(bar, s), open ? 0.26 : [0.1, 0.07, 0, 0.13][s % 4] * (second ? 1.3 : 1), open ? 0.12 : 0.035, s % 2 ? 0.35 : -0.25, bar * 97 + s);
      }
      // the bass leaves room for the kick
      const line = second ? [2, 3, 6, 7, 10, 11, 14, 15] : [2, 6, 7, 10, 14];
      for (const s of line) bass(music, at(bar, s), root + 12 + (s === 7 || s === 15 ? 12 : 0), STEP * (s % 4 === 2 ? 1.6 : 0.8), 0.42);
    }
    // a roll into the drop after the break
    if (bar === 7) {
      const roll = [0, 4, 8, 10, 12, 13, 14, 14.5, 15, 15.5];
      roll.forEach((s, i) => clap(drums, at(bar, s), 0.16 + 0.035 * i, 700 + i));
      riser(music, at(6, 8), BAR * 1.5, 0.5, 71);
    }
    if (bar === 11) [12, 13, 14, 15].forEach((s, i) => clap(drums, at(bar, s), 0.22 + i * 0.07, 800 + i));

    // chords: soft at first, wide open in the break, short in the groove
    const shape = bar < 2 ? (k) => 260 + 340 * ((bar + k) / 2) : bar === 6 || bar === 7 ? (k) => 500 + 2600 * ((bar - 6 + k) / 2) ** 1.5 : () => 900;
    pad(music, at(bar), notes, BAR, bar < 2 ? 0.16 + 0.1 * bar : groove(bar) ? 0.3 : 0.5, shape);
    if (groove(bar)) for (const s of [0, 3, 6, 11]) for (const n of notes.slice(1)) pluck(wet, at(bar, s), n + 12, 0.05, 2600, 0, 0.12);

    // broken chords run through the whole piece
    for (let s = 0; s < 16; s++) {
      const slow = bar === 6 || bar === 7;
      if (slow && s % 2) continue;
      const note = [...notes, notes[1] + 12, notes[2] + 12][[0, 2, 1, 3, 4, 2, 5, 3][s % 8]] + (slow ? 12 : bar >= 10 ? 12 : 0);
      const bright = bar < 2 ? 500 + 1900 * ((bar * 16 + s) / 32) : slow ? 2600 : 1900;
      const gain = (bar < 2 ? 0.15 : slow ? 0.22 : 0.16) * (s % 4 ? 0.8 : 1.1);
      pluck(music, at(bar, s), note, gain, bright, s % 2 ? 0.45 : -0.45);
      pluck(wet, at(bar, s), note, gain * 0.4, bright, s % 2 ? -0.6 : 0.6);
    }
    // someone writes code
    if (bar < 2) for (let s = 0; s < 16; s++) if (bar * 16 + s < 27) key(drums, at(bar, s), 0.34 + 0.12 * ((s * 7) % 3 === 0), ((s * 5) % 7) / 7 - 0.4, 40 + bar * 16 + s);
  }

  const tune = [[0, 72, 3], [3, 75, 3], [6, 79, 4], [11, 77, 2], [13, 75, 3], [16, 72, 3], [19, 68, 3], [22, 77, 6], [32, 72, 3], [35, 75, 3], [38, 80, 4], [43, 79, 2], [45, 77, 3], [48, 74, 3], [51, 75, 3], [54, 79, 8]];
  for (const [s, note, steps] of tune) {
    lead(music, at(8, s), note, steps * STEP * 0.92, 0.2);
    lead(wet, at(8, s), note, steps * STEP * 0.92, 0.1);
  }

  // where a new part starts
  for (const [bar, gain] of [[2, 0.3], [8, 0.34], [12, 0.36]]) {
    crash(drums, at(bar), gain, 2.6, bar);
    kick(wet, at(bar), 0.5);
  }
  riser(music, at(1, 8), BAR / 2, 0.32, 13);
  kick(drums, at(12), 1);
  pad(music, at(12), CHORDS[12][1], 3.2, 0.85, (k) => 300 + 3000 * Math.exp(-3.2 * k));
  bass(music, at(12), 41, 2.6, 0.34);
  [0, 2, 4, 6, 8, 10].forEach((s, i) => pluck(wet, at(12, s), [77, 80, 84, 87, 84, 91][i], 0.12 - i * 0.014, 2200, i % 2 ? 0.5 : -0.5, 0.3));

  return master(drums, music, wet, groove);
}

/** Echoes, room, the pumping of the music under the kick, and loudness. */
function master(drums, music, wet, groove) {
  // each side hears the echo of the other one
  const gap = Math.round(STEP * 3 * RATE);
  for (let i = gap; i < N; i++) {
    const l = wet[0][i - gap];
    wet[0][i] += wet[1][i - gap] * 0.42;
    wet[1][i] += l * 0.42;
  }
  // low tones would make the room boom
  for (const side of wet) {
    const f = filter(0.7);
    for (let i = 0; i < N; i++) side[i] = f(side[i], 260).high;
  }
  const room = reverb(wet);
  const out = stereo();
  let peak = 0;
  for (let i = 0; i < N; i++) {
    const t = i / RATE;
    const beat = (t % BEAT) / BEAT;
    const duck = groove(Math.floor(t / BAR)) ? 0.35 + 0.65 * Math.min(1, beat * 1.7) ** 1.5 : 1;
    const end = Math.min(1, (LENGTH - t) / 2.2);
    for (const c of [0, 1]) {
      const v = Math.tanh((drums[c][i] * 0.85 + (music[c][i] * 0.72 + wet[c][i] * 0.75 + room[c][i] * 0.34) * duck) * 1.12) * end * end;
      out[c][i] = v;
      peak = Math.max(peak, Math.abs(v));
    }
  }
  for (const c of [0, 1]) for (let i = 0; i < N; i++) out[c][i] *= 0.8 / peak;
  return out;
}

/** A room of eight echoes that feed each other. */
function reverb(input) {
  const sizes = [1557, 1617, 1491, 1422, 1277, 1356, 1188, 1116].map((n) => Math.round(n * 1.9));
  const lines = sizes.map((n) => new Float64Array(n));
  const damp = new Float64Array(8);
  const out = stereo();
  for (let i = 0; i < N; i++) {
    const heard = lines.map((line, k) => (damp[k] += (line[i % sizes[k]] - damp[k]) * 0.55));
    const all = heard.reduce((a, b) => a + b, 0) / 4;
    lines.forEach((line, k) => (line[i % sizes[k]] = input[k % 2][i] + (heard[k] - all) * 0.83));
    out[0][i] = (heard[0] + heard[2] - heard[4] + heard[6]) * 0.5;
    out[1][i] = (heard[1] + heard[3] - heard[5] + heard[7]) * 0.5;
  }
  return out;
}

/** A sound file from samples, 16 bits. */
export function wav([left, right], rate = RATE) {
  const data = Buffer.alloc(44 + left.length * 4);
  data.write('RIFF', 0);
  data.writeUInt32LE(36 + left.length * 4, 4);
  data.write('WAVEfmt ', 8);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(2, 22);
  data.writeUInt32LE(rate, 24);
  data.writeUInt32LE(rate * 4, 28);
  data.writeUInt16LE(4, 32);
  data.writeUInt16LE(16, 34);
  data.write('data', 36);
  data.writeUInt32LE(left.length * 4, 40);
  for (let i = 0; i < left.length; i++) {
    data.writeInt16LE(Math.round(clamp(left[i], -1, 1) * 32767), 44 + i * 4);
    data.writeInt16LE(Math.round(clamp(right[i], -1, 1) * 32767), 46 + i * 4);
  }
  return data;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const file = fileURLToPath(new URL('music.mp3', import.meta.url));
  const { status, stderr } = spawnSync('ffmpeg', ['-y', '-v', 'error', '-i', '-', '-c:a', 'libmp3lame', '-b:a', '128k', '-metadata', 'title=Showreel', '-metadata', 'artist=NEXUS MOTION', file], { input: wav(render()), encoding: 'utf8' });
  if (status) throw new Error(stderr || 'FFmpeg is needed to write music.mp3');
  console.log(`Wrote ${file}`);
}

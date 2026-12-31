// Звук игры: сигналы пульта синтезируются на лету, пуски и взрывы берутся из sfx.js. Ни одного файла. Включается после первого касания.
import { BAKE } from './sfx.js';
let C = null, out = null, noiseB = null, room = null, vol = .55, muted = false;
const last = new Map(), baked = new Map(), live = new Map();
/** Готовые отсчёты считаются один раз, при первом использовании. */
function buffer(n) { let b = baked.get(n); if (!b) { const d = BAKE[n](C.sampleRate); b = C.createBuffer(1, d.length, C.sampleRate); b.copyToChannel(d, 0); baked.set(n, b); } return b; }
/** Доля отражённого звука: открытая местность, эхо от леса. */
const WET = { eject: .30, roar: .34, burst: .42, hit: .50, pop: .30, launch: .16, gun: .24, kill: .30, boom: .40 };
function clip(n, t, g) {
  const s = C.createBufferSource(), a = C.createGain(); s.buffer = buffer(n); s.playbackRate.value = .94 + Math.random() * .12; a.gain.value = g; s.connect(a); a.connect(out);
  if (WET[n] && room) { const w = C.createGain(); w.gain.value = WET[n]; a.connect(w); w.connect(room); } s.start(t); live.set(n, [s, a]);
}
/** Эхо: затухающий шум с редкими отражениями. */
function echo() {
  const r = C.sampleRate, n = Math.round(r * 1.9), b = C.createBuffer(2, n, r); for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); let y = 0; for (let i = 0; i < n; i++) { const t = i / r; y += ((Math.random() * 2 - 1) - y) * .22; d[i] = y * Math.exp(-t * 3.1) * Math.min(1, t / .05) * .5; } for (const [t, g] of [[.11, .5], [.23, .34], [.41, .22]]) d[Math.round((t + c * .013) * r)] += g; }
  const v = C.createConvolver(), g = C.createGain(); v.buffer = b; g.gain.value = .8; v.connect(g); g.connect(out); return v;
}
export const audio = {
  init() {
    if (C) { if (C.state === 'suspended') C.resume().catch(() => {}); return; }
    try {
      C = new (window.AudioContext || window.webkitAudioContext)();
      out = C.createGain(); out.gain.value = muted ? 0 : vol;
      const c = C.createDynamicsCompressor(); out.connect(c); c.connect(C.destination);
      noiseB = C.createBuffer(1, C.sampleRate * 1.5, C.sampleRate); const d = noiseB.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; room = echo();
      // тяжёлые звуки считаются заранее, по одному, чтобы первый пуск не задержал кадр
      const q = ['eject', 'roar', 'hit', 'launch', 'kill', 'boom', 'gun', 'burst', 'pop'], go = () => { const n = q.shift(); if (n && C) { buffer(n); setTimeout(go, 120); } }; setTimeout(go, 1500);
    } catch { C = null; }
  },
  set(v, m) { vol = v; muted = m; if (out) out.gain.setTargetAtTime(m ? 0 : v, C.currentTime, .05); },
  get muted() { return muted; },
  play(n, side = 0, g = 1, wait = 0) {
    if (!C || muted || C.state !== 'running') return;
    const t = C.currentTime + wait, gap = { boom: .12, launch: .14, kill: .10, contact: .25, click: .03, gun: .12, burst: .05, latch: .1, press: .1, arm: .05 }[n] ?? .3;
    if (t - (last.get(n) || -9) < gap) return; last.set(n, t);
    BAKE[n] ? clip(n, t, g) : (S[n] || S.click)(t, g, side);
  },
  /** Плавно обрывает звук: отпущенная клавиша пуска, закрытое окно. */
  stop(n, ms = 60) { const l = live.get(n); if (!l || !C) return; live.delete(n); const t = C.currentTime; l[1].gain.setTargetAtTime(0, t, ms / 3000); l[0].stop(t + ms / 1000 * 2); },
};
function osc(t, f0, f1, d, g, type = 'sine', at = .005) {
  const o = C.createOscillator(), a = C.createGain(); o.type = type; o.frequency.setValueAtTime(f0, t); if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + d);
  a.gain.setValueAtTime(.0001, t); a.gain.linearRampToValueAtTime(g, t + at); a.gain.exponentialRampToValueAtTime(.0001, t + d); o.connect(a); a.connect(out); o.start(t); o.stop(t + d + .05);
}
function noise(t, d, g, f0, f1, q = .8, type = 'lowpass') {
  const s = C.createBufferSource(), f = C.createBiquadFilter(), a = C.createGain(); s.buffer = noiseB; s.loop = true; f.type = type; f.Q.value = q; f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(f1, t + d);
  a.gain.setValueAtTime(.0001, t); a.gain.linearRampToValueAtTime(g, t + .012); a.gain.exponentialRampToValueAtTime(.0001, t + d); s.connect(f); f.connect(a); a.connect(out); s.start(t, Math.random()); s.stop(t + d + .05);
}
const S = {
  click: (t, g) => { osc(t, 1500, 900, .05, .10 * g, 'triangle'); },
  ok: (t, g) => { osc(t, 660, 660, .09, .12 * g, 'triangle'); osc(t + .07, 990, 990, .14, .12 * g, 'triangle'); },
  no: (t, g) => { osc(t, 220, 160, .18, .16 * g, 'square'); },
  contact: (t, g, s) => { osc(t, s ? 880 : 1040, s ? 880 : 1040, .10, .07 * g); osc(t + .12, s ? 660 : 1300, s ? 660 : 1300, .10, .05 * g); },
  alarm: (t, g, s) => { if (s) for (let i = 0; i < 3; i++) { osc(t + i * .5, 520, 520, .24, .10 * g, 'sawtooth', .03); osc(t + .25 + i * .5, 390, 390, .24, .10 * g, 'sawtooth', .03); } else { osc(t, 280, 640, 1, .11 * g, 'sawtooth', .2); osc(t + 1, 640, 280, 1.1, .11 * g, 'sawtooth', .05); } },
  ballistic: (t, g) => { for (let i = 0; i < 5; i++) osc(t + i * .16, 1250, 900, .12, .13 * g, 'square'); },
  clear: (t, g) => { osc(t, 520, 520, .3, .10 * g, 'triangle', .04); osc(t + .22, 780, 780, .5, .10 * g, 'triangle', .04); },
  event: (t, g) => { osc(t, 740, 740, .16, .10 * g, 'triangle'); osc(t + .13, 932, 932, .16, .10 * g, 'triangle'); osc(t + .26, 1108, 1108, .3, .09 * g, 'triangle'); },
  win: (t, g) => { [392, 523, 659, 784, 1046].forEach((f, i) => osc(t + i * .16, f, f, .7, .13 * g, 'triangle', .02)); },
  lose: (t, g) => { [392, 349, 311, 233].forEach((f, i) => osc(t + i * .26, f, f, .8, .13 * g, 'triangle', .02)); },
};

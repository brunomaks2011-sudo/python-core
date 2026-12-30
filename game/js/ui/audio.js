// Звук синтезируется на лету: ни одного файла. Включается после первого касания.
let C = null, out = null, noiseB = null, vol = .55, muted = false;
const last = new Map();
export const audio = {
  init() {
    if (C) { if (C.state === 'suspended') C.resume().catch(() => {}); return; }
    try {
      C = new (window.AudioContext || window.webkitAudioContext)();
      out = C.createGain(); out.gain.value = muted ? 0 : vol;
      const c = C.createDynamicsCompressor(); out.connect(c); c.connect(C.destination);
      noiseB = C.createBuffer(1, C.sampleRate * 1.5, C.sampleRate); const d = noiseB.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    } catch { C = null; }
  },
  set(v, m) { vol = v; muted = m; if (out) out.gain.setTargetAtTime(m ? 0 : v, C.currentTime, .05); },
  get muted() { return muted; },
  play(n, side = 0, g = 1) {
    if (!C || muted || C.state !== 'running') return;
    const t = C.currentTime, gap = { boom: .07, launch: .09, kill: .08, contact: .25, click: .03, gun: .08 }[n] ?? .3;
    if (t - (last.get(n) || -9) < gap) return; last.set(n, t);
    (S[n] || S.click)(t, g, side);
  },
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
  launch: (t, g) => { noise(t, .7, .22 * g, 700, 3600, .7, 'bandpass'); osc(t, 90, 45, .4, .14 * g); },
  gun: (t, g) => { for (let i = 0; i < 4; i++) noise(t + i * .055, .045, .14 * g, 2400, 700, 1.2, 'bandpass'); },
  kill: (t, g) => { noise(t, .45, .26 * g, 1800, 160); osc(t, 150, 48, .3, .18 * g); },
  boom: (t, g) => { noise(t, 1.3, .5 * g, 900, 60); osc(t, 84, 28, .9, .5 * g); },
  alarm: (t, g, s) => { if (s) for (let i = 0; i < 3; i++) { osc(t + i * .5, 520, 520, .24, .10 * g, 'sawtooth', .03); osc(t + .25 + i * .5, 390, 390, .24, .10 * g, 'sawtooth', .03); } else { osc(t, 280, 640, 1, .11 * g, 'sawtooth', .2); osc(t + 1, 640, 280, 1.1, .11 * g, 'sawtooth', .05); } },
  ballistic: (t, g) => { for (let i = 0; i < 5; i++) osc(t + i * .16, 1250, 900, .12, .13 * g, 'square'); },
  clear: (t, g) => { osc(t, 520, 520, .3, .10 * g, 'triangle', .04); osc(t + .22, 780, 780, .5, .10 * g, 'triangle', .04); },
  event: (t, g) => { osc(t, 740, 740, .16, .10 * g, 'triangle'); osc(t + .13, 932, 932, .16, .10 * g, 'triangle'); osc(t + .26, 1108, 1108, .3, .09 * g, 'triangle'); },
  win: (t, g) => { [392, 523, 659, 784, 1046].forEach((f, i) => osc(t + i * .16, f, f, .7, .13 * g, 'triangle', .02)); },
  lose: (t, g) => { [392, 349, 311, 233].forEach((f, i) => osc(t + i * .26, f, f, .8, .13 * g, 'triangle', .02)); },
};

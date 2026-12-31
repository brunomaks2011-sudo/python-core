// Звуки пусков, стрельбы и взрывов. Считаются в самой игре, без записей: шум двигателя, треск сверхзвуковой струи, удары, раскаты.
// Каждая функция отдаёт готовые отсчёты, поэтому её можно проверить и без браузера.
const TAU = Math.PI * 2, clamp = (v, a = 0, b = 1) => v < a ? a : v > b ? b : v;
const seed = s => () => { s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };

/** Собирает звук: f(t, R) → отсчёт до ограничителя. Концы гасятся, пик приводится к peak. */
function make(rate, d, no, peak, f) {
  const n = Math.round(rate * d), o = new Float32Array(n), R = seed(no); let m = 1e-6;
  for (let i = 0; i < n; i++) { const t = i / rate, v = f(t, R) * clamp((d - t) / Math.min(.25, d * .3)); o[i] = v; const a = Math.abs(v); if (a > m) m = a; }
  for (let i = 0; i < n; i++) o[i] *= peak / m; return o;
}
/** Фильтр первого порядка; частота меняется на ходу, коэффициент пересчитывается изредка. */
function lp(rate) { let y = 0, k = 0, f0 = -1; return (x, f) => { if (f !== f0) { f0 = f; k = 1 - Math.exp(-TAU * f / rate); } return y += (x - y) * k; }; }
const step = (v, q) => Math.round(v / q) * q;

/** Ракетный двигатель: низкий гул, шипение струи и треск. Ракета уходит — верх гаснет первым. */
function motor(rate, { d, hold, top, low, crack, rise, fall, no, peak }) {
  const a = lp(rate), a2 = lp(rate), b = lp(rate), b2 = lp(rate), c = lp(rate), c2 = lp(rate), e = lp(rate); let imp = 0, fl = 1, fT = 1, k = 0, cut = top;
  return make(rate, d, no, peak, (t, R) => {
    const w = R() * 2 - 1; if (k++ % 256 === 0) { const far = clamp((t - hold) / (d - hold)); cut = top * (low / top) ** (far ** .62); fT = .66 + .68 * R(); } fl = e(fT, 9);
    const rum = a2(a(w, 150), 150) * 13, m = b(w, cut), hiss = m - b2(m, 320); if (R() < crack / rate) imp += (.5 + 2.4 * R() ** 3) * (R() < .82 ? 1 : -.7); imp *= 1 - 900 / rate; const cr = c(imp, cut * 1.3) - c2(imp, 60);
    return Math.tanh((rum * .85 + hiss * 1.25 + cr * .95) * fl * 1.5) * clamp(t / rise) ** 1.3 * (t < hold ? 1 : Math.exp(-(t - hold) / fall));
  });
}
/** Взрыв: фронт, тело и долгий раскат. */
function blast(rate, { d, top, low, sub, punch, tail, no, peak, crack = 0 }) {
  const a = lp(rate), a2 = lp(rate), b = lp(rate), c = lp(rate), e = lp(rate); let k = 0, cut = top, ph = 0, imp = 0, fT = 1;
  return make(rate, d, no, peak, (t, R) => {
    const w = R() * 2 - 1; if (k++ % 128 === 0) { cut = low + (top - low) * Math.exp(-t * punch); fT = .55 + .9 * R(); } const fl = e(fT, 7);
    const body = a2(a(w, cut), cut) * Math.exp(-t * 2.6 / d * 1.6) * 5, rum = b(w, 95) * 7 * clamp(t / .12) * Math.exp(-t / tail) * fl; ph += TAU * (sub[1] + (sub[0] - sub[1]) * Math.exp(-t * 9)) / rate;
    if (crack && t > .10 && R() < crack * Math.exp(-t * 2.4) / rate) imp += .5 + R(); imp *= 1 - 1500 / rate; return Math.tanh(body * 1.5 + rum + Math.sin(ph) * 1.5 * Math.exp(-t * 4.2) + c(imp, 2600) * .7) * clamp(t / .004);
  });
}
/** Один выстрел пушки: щелчок и короткий удар. */
function shot(rate, no, soft) { const a = lp(rate), b = lp(rate); return (t, R) => t < 0 || t > .16 ? 0 : (a(R() * 2 - 1, soft ? 700 : 5200) * Math.exp(-t * (soft ? 60 : 110)) * 2.2 + b(R() * 2 - 1, 420) * Math.exp(-t * 34) * 4 + Math.sin(TAU * (62 + 90 * Math.exp(-t * 60)) * t) * Math.exp(-t * 30) * .9) * clamp(t / .0012); }
function volley(rate, { n, gap, soft, d, no, peak }) {
  const J = seed(no + 9), at = Array.from({ length: n }, (_, i) => i * gap + J() * gap * .18), g = at.map(() => .75 + .25 * J()), v = at.map((_, i) => shot(rate, i, soft)), e = lp(rate), e2 = lp(rate); let env = 0;
  return make(rate, d, no, peak, (t, R) => { let s = 0; for (let i = 0; i < n; i++) if (t >= at[i] && t < at[i] + .16) s += v[i](t - at[i], R) * g[i]; env = Math.max(env * (1 - 5 / rate), Math.min(1, Math.abs(s))); return Math.tanh((s + e2(e(R() * 2 - 1, 260), 260) * 4 * env) * 1.2); });
}
/** Металл: набор затухающих тонов. */
const metal = (t, l) => l.reduce((s, [at, f, k, g]) => t < at ? s : s + Math.sin(TAU * f * (t - at)) * Math.exp(-(t - at) * k) * g, 0);

export const BAKE = {
  // на карте: приглушено расстоянием
  launch: r => motor(r, { d: 2.3, hold: .30, top: 2100, low: 240, crack: 50, rise: .10, fall: .62, no: 3, peak: .55 }),
  gun: r => volley(r, { n: 6, gap: .074, soft: 1, d: 1.1, no: 5, peak: .5 }),
  kill: r => blast(r, { d: 1.7, top: 1500, low: 90, sub: [92, 34], punch: 9, tail: .42, no: 8, peak: .62 }),
  boom: r => blast(r, { d: 3.2, top: 3600, low: 80, sub: [78, 26], punch: 6, tail: .95, no: 11, peak: .95, crack: 60 }),
  // в окне наблюдения: рядом
  eject: r => { const a = lp(r), b = lp(r); let ph = 0; return make(r, .75, 21, .85, (t, R) => { const w = R() * 2 - 1; ph += TAU * (38 + 74 * Math.exp(-t * 17)) / r; return Math.tanh((b(a(w, 260 + 3400 * Math.exp(-step(t, .004) * 13)), 3600) * 3.1 * Math.exp(-t * 7.5) + Math.sin(ph) * 1.5 * Math.exp(-t * 8)) * 1.4) * clamp(t / .005); }); },
  roar: r => motor(r, { d: 4.4, hold: 1.15, top: 7200, low: 380, crack: 150, rise: .045, fall: 1.05, no: 31, peak: .95 }),
  burst: r => volley(r, { n: 11, gap: .058, d: 1.15, no: 41, peak: .85 }),
  hit: r => blast(r, { d: 3.0, top: 5200, low: 90, sub: [96, 27], punch: 7, tail: .85, no: 51, peak: .95, crack: 110 }),
  pop: r => blast(r, { d: .9, top: 1700, low: 160, sub: [120, 52], punch: 14, tail: .16, no: 61, peak: .5 }),
  // пульт
  latch: r => make(r, .34, 71, .42, (t, R) => metal(t, [[0, 2350, 60, .5], [0, 3870, 85, .35], [0, 610, 45, .4], [.085, 1480, 42, .6], [.085, 2960, 70, .4], [.085, 240, 30, .7]]) + (R() * 2 - 1) * (Math.exp(-t * 260) + (t > .085 ? Math.exp(-(t - .085) * 200) : 0)) * .5),
  press: r => make(r, .30, 72, .55, (t, R) => metal(t, [[0, 190, 24, 1], [0, 92, 16, .9], [0, 1240, 80, .3]]) + (R() * 2 - 1) * Math.exp(-t * 170) * .5),
  arm: r => { let ph = 0, p2 = 0; return make(r, .74, 73, .20, t => { const f = 230 + 330 * clamp(t / .6); ph += TAU * f / r; p2 += TAU * f * 1.5 / r; return (Math.sin(ph) + .35 * Math.sin(ph * 2) + .4 * Math.sin(p2) * clamp(t / .6)) * clamp(t / .05) * (.45 + .55 * clamp(t / .6)); }); },
};

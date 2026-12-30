// Создание новой партии. Все объекты вымышлены: места выбираются случайно (по зерну) рядом с городами,
// реальные координаты военных объектов нигде не используются.
import { seedRng, next, dist, kmU, sin, cos, PI, exp } from './math.js';
import { SITE_KEYS, SITE_COUNT, SITE, UNIT, WING, START_UNITS, START_WINGS, START_STOCK, START_RES, CODENAMES, ARM_KEYS } from './catalog.js';

export const VERSION = 3;

export function newSide(o = {}) {
  return {
    budget: START_RES.budget, ammo: START_RES.ammo, cp: START_RES.cp, sp: START_RES.sp,
    st: { ...START_STOCK }, pp: Object.fromEntries(ARM_KEYS.map(k => [k, 0])), prod: { uav: 4, decoy: 2, jet: 1, cruise: 3, ball: 2, recon: 1 },
    auto: { air: 1, rep: 1, sup: 1, pvo: 0, strike: 0, ci: 0 }, up: { det: 0, pk: 0, log: 0, str: 0 }, inc: 1, skill: 1, crews: 6, seq: 100,
    log: [], hist: [], ts: [], heat: {}, mem: {},
    k: { det: 0, kill: { uav: 0, decoy: 0, jet: 0, cruise: 0, ball: 0, air: 0, recon: 0 }, inb: 0, leak: 0, shots: 0, hits: 0, dmg: 0, taken: 0, lostU: 0, lostP: 0, raids: 0, sent: 0, sentLost: 0, sites: 0, ew: 0, by: { L: 0, M: 0, S: 0, G: 0, A: 0, E: 0 }, trains: 0, cov: 0, spent: 0 },
    ...o,
  };
}

export function newState(env, o = {}) {
  const seed = (o.seed ?? 1) >>> 0;
  const s = {
    v: VERSION, seed, rng: seedRng(seed), t: 0, t0: o.t0 ?? 1776045600, id: 1,
    mode: o.mode || 'free', me: o.me ?? 0, ctl: o.ctl || ['me', 'ai'], diff: o.diff ?? 1, name: o.name || '',
    opt: { hours: 120, lim: 40, ev: 1, wx: 1, free: 0, raid: 1, ...o.opt },
    sd: [newSide(), newSide()], sites: [], units: [], wings: [], air: [], shots: [], trains: [], ord: [], raids: [], cov: [], wx: [],
    tr: [[], []], reg: env.regions.map(() => ({ pw: 100, inf: 100, ci: 0, wa: 0, bl: 0, pr: 0, al: 0, hit: 0, ev: [] })),
    ch: [], jobs: [], obj: [], scr: o.scr || [], over: null,
  };
  const r = () => next(s.rng);
  for (const side of [0, 1]) genSites(env, s, side, r);
  for (const side of [0, 1]) { genUnits(env, s, side, r, o.units?.[side] || START_UNITS[side]); genWings(env, s, side, r, o.wings?.[side] || START_WINGS[side]); }
  for (const side of [0, 1]) {
    const open = s.sites.filter(q => q.s === side && ['radar', 'power', 'hub', 'factory', 'airfield'].includes(q.t));
    const dark = s.sites.filter(q => q.s === side && !open.includes(q));
    shuffle(open, r).forEach((q, i) => { q.kn = i < open.length * .86 ? 1 : 0; });
    shuffle(dark, r).forEach((q, i) => { q.kn = i < dark.length * .45 ? 1 : 0; });
  }
  if (s.opt.wx) for (let i = 0; i < 5; i++) s.wx.push(newStorm(env, s, r, i < 2));
  return s;
}

export function shuffle(a, r) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

export function pick(list, w, r) {
  let t = 0;
  const ws = list.map(q => { const v = Math.max(0, w(q)); t += v; return v; });
  if (t <= 0) return null;
  let q = r() * t;
  for (let i = 0; i < list.length; i++) if ((q -= ws[i]) <= 0) return list[i];
  return list[list.length - 1];
}

/** Случайное место в регионе рядом с городом: суша, свой регион, не ближе gap км к другим объектам. */
export function placeIn(env, s, reg, r, gap, near = 5, far = 17) {
  const cs = env.regCities[reg - 1];
  for (let k = 0; k < 60; k++) {
    const c = cs[Math.floor(r() * r() * cs.length)], a = r() * 2 * PI, d = near + r() * (far - near) + k * .25, u = d / kmU(c.y);
    const x = Math.round(c.x + sin(a) * u), y = Math.round(c.y - cos(a) * u);
    if (env.reg(x, y) !== reg || env.isWater(x, y)) continue;
    const g = gap * (1 - k / 70);
    if (s.sites.some(q => Math.abs(q.x - x) < 9000 && dist(q.x, q.y, x, y) < g)) continue;
    return { x, y, cid: env.nearCity(x, y).id };
  }
  const c = cs[0];
  return { x: c.x + 150, y: c.y + 150, cid: c.id };
}

export function addSite(env, s, side, t, reg, p, nm) {
  const q = { id: s.id++, t, s: side, nm, reg, cid: p.cid, x: p.x, y: p.y, hp: 100, on: 1, rp: 0, fire: 0, cool: 0, kn: 1, kh: 100, kt: 0 };
  s.sites.push(q);
  return q;
}

function genSites(env, s, side, r) {
  const left = { ...SITE_COUNT }, names = shuffle(CODENAMES.slice(), r), R = env.regions.filter(q => q.side === side), F = q => env.frontKm[q.id - 1], P = q => env.pop[q.id - 1];
  const cnt = new Map(R.map(q => [q.id, 0])), gap = side ? 60 : 34;
  const W = {
    hq: q => (F(q) < 110 ? .15 : F(q) < 700 ? 1 : .25) * (.4 + P(q) / 2e6),
    airfield: q => (F(q) < 90 ? .25 : F(q) < 900 ? 1 : .5) * (.7 + P(q) / 4e6),
    radar: q => F(q) < 500 ? 1.2 : 1, power: q => .5 + P(q) / 1.6e6, factory: q => .4 + P(q) / 1.5e6,
    depot: q => (F(q) < 80 ? .3 : 1) * (.6 + P(q) / 4e6), hub: q => .5 + P(q) / 2e6,
    missile: q => F(q) < 70 ? .3 : F(q) < 520 ? 1.4 : .06, uav: q => F(q) < 60 ? .5 : F(q) < 520 ? 1.4 : .06,
  };
  const put = (t, reg) => {
    left[t]--; cnt.set(reg.id, cnt.get(reg.id) + 1);
    addSite(env, s, side, t, reg.id, placeIn(env, s, reg.id, r, gap), names.pop());
  };
  const code = c => R.find(q => q.code === c);
  if (side) {
    // дальние регионы: по одному объекту, набор типов сбалансирован
    const far = shuffle(R.filter(q => F(q) > 1400), r), types = [];
    for (const [t, n] of [['power', 6], ['factory', 6], ['hub', 6], ['radar', 7], ['depot', 3], ['airfield', 3]]) for (let i = 0; i < n; i++) types.push(t);
    shuffle(types, r);
    far.forEach((q, i) => put(types[i % types.length], q));
    put('radar', code('RU-KGD'));
  }
  // «Незаменимые» регионы: каждому не меньше base объектов
  const base = side ? 1 : 3, keys = SITE_KEYS.slice();
  for (let k = 0; k < base; k++) for (const q of shuffle(R.slice(), r)) {
    if (cnt.get(q.id) > k) continue;
    const have = s.sites.filter(z => z.reg === q.id).map(z => z.t);
    const t = pick(keys.filter(t => left[t] > 0), t => W[t](q) * left[t] * (have.includes(t) ? .15 : 1), r);
    if (t) put(t, q);
  }
  for (const t of keys) while (left[t] > 0) {
    const pool = side ? R.filter(q => F(q) < 1400 && q.code !== 'RU-KGD') : R;
    const q = pick(pool, q => W[t](q) / (1 + cnt.get(q.id) * cnt.get(q.id) * .6) * (s.sites.some(z => z.reg === q.id && z.t === t) ? .25 : 1), r);
    put(t, q || pool[0]);
  }
}

/** Насколько объект под угрозой (0..1) — по удалению от линии соприкосновения. */
export const exposure = (env, q) => exp(-env.frontKm[q.reg - 1] / 1000) + .1;

export function addUnit(env, s, side, k, x, y, nm) {
  const reg = env.reg(x, y);
  const u = { id: s.id++, k, s: side, nm, reg, cid: env.nearCity(x, y).id, x, y, hp: 100, xp: 0, rd: UNIT[k].ready || 0, st: 'ok', u: 0, md: 0, on: 1, cd: 0, ch: 0, mv: null, kn: 0, kx: 0, ky: 0, kl: 0 };
  s.units.push(u);
  return u;
}

export const unitName = (s, side, k) => `${UNIT[k].n} №${s.units.reduce((m, u) => u.s === side && u.k === k ? Math.max(m, +u.nm.split('№')[1] || 0) : m, 0) + 1}`;

function genUnits(env, s, side, r, comp) {
  const sites = s.sites.filter(q => q.s === side), reach = { L: 70, M: 34, S: 16, G: 11, R: 130, E: 50 }, pow = { L: 2.4, M: 1.7, S: 1, G: .55, R: 0, E: .5 };
  const cover = new Map(sites.map(q => [q.id, 0])), order = ['R', 'E', 'L', 'M', 'S', 'G'];
  for (const role of order) for (const k of Object.keys(comp).filter(k => UNIT[k].role === role)) for (let i = 0; i < comp[k]; i++) {
    const done = s.units.filter(u => u.s === side && UNIT[u.k].role === role);
    let best = null, bs = -1;
    for (const q of sites) {
      let v = role === 'R' ? (q.t === 'radar' ? .3 : 1) : SITE[q.t].val / (1 + cover.get(q.id) * 1.6);
      v *= exposure(env, q) * (.75 + r() * .5);
      const near = done.reduce((m, u) => Math.min(m, dist(u.x, u.y, q.x, q.y)), 1e9), min = { L: 260, M: 120, S: 60, G: 40, R: 420, E: 320 }[role] * (side ? 1.35 : 1);
      if (near < min) v *= .12 + .5 * near / min;
      if (v > bs) { bs = v; best = q; }
    }
    let x = best.x, y = best.y;
    for (let t = 0; t < 20; t++) {
      const a = r() * 2 * PI, d = (role === 'L' ? 9 : role === 'R' ? 14 : 3.5) + r() * 7, u = d / kmU(best.y);
      x = Math.round(best.x + sin(a) * u); y = Math.round(best.y - cos(a) * u);
      if (env.side(x, y) === side && !env.isWater(x, y)) break;
      x = best.x + 90; y = best.y + 60;
    }
    addUnit(env, s, side, k, x, y, unitName(s, side, k));
    for (const q of sites) { const d = dist(q.x, q.y, x, y); if (d < reach[role]) cover.set(q.id, cover.get(q.id) + pow[role] * (1 - d / reach[role] * .6)); }
  }
}

export function addWing(env, s, side, k, b) {
  const n = s.wings.filter(w => w.s === side).length + 1;
  const w = { id: s.id++, k, s: side, nm: `${n}-я эскадрилья ${WING[k].n}`, b: b.id, n: WING[k].size, rdy: WING[k].size, svc: [], xp: 0, kl: 0 };
  s.wings.push(w);
  return w;
}

function genWings(env, s, side, r, comp) {
  const F = q => env.frontKm[q.reg - 1];
  const af = s.sites.filter(q => q.s === side && q.t === 'airfield').sort((a, b) => (F(a) < 110 ? 5e3 : 0) + F(a) - (F(b) < 110 ? 5e3 : 0) - F(b));
  let i = 0;
  for (const k of Object.keys(comp)) for (let n = 0; n < comp[k]; n++) {
    const pool = WING[k].role === 'F' ? af.slice(0, 7) : WING[k].role === 'W' ? af.slice(3, 7) : af.slice(1, 7);
    const load = q => s.wings.filter(w => w.b === q.id).length;
    pool.sort((a, b) => load(a) - load(b));
    addWing(env, s, side, k, pool[0]);
    i++;
  }
}

export function newStorm(env, s, r, west) {
  const D = env.D.box;
  const x = west ? D.x0 + (D.x1 - D.x0) * (.02 + r() * .2) : D.x0 + (D.x1 - D.x0) * r(), y = west ? D.y0 + (D.y1 - D.y0) * (.55 + r() * .4) : D.y0 + (D.y1 - D.y0) * (.3 + r() * .6);
  const k = kmU(y), rx = (130 + r() * 210) / k, ry = rx * (.45 + r() * .4), v = (22 + r() * 30) / k / 60, a = PI * (.25 + r() * .5);
  return { id: s.id++, x, y, rx, ry, rot: r() * PI, vx: v * sin(a), vy: -v * cos(a) * .6, pw: .35 + r() * .6, seed: r(), t1: s.t + Math.floor((18 + r() * 40) * 720) };
}

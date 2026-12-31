// ИИ командующего. Пользуется только той картиной, которую сторона видит сама (контакты и разведданные).
// Эти же модули работают как «Автоматика» игрока.
import { dist, clamp } from './math.js';
import { UNIT, WING, SITE, AIR, ARM_KEYS, PKI, DIFF, ROLE, AMMO_BUY, HELPER_KEEP } from './catalog.js';
import { weakest, nearSite, protection, PACKS } from './events.js';
import { pick, exposure } from './gen.js';

const H = 720;
const THEMES = {
  power: { power: 2.6, hub: 1.2 }, blind: { radar: 2.8, hq: 1.6, units: 2 }, air: { airfield: 2.8, uav: 1.8, missile: 1.8 },
  supply: { depot: 2.6, hub: 2.4 }, plant: { factory: 2.8, power: 1.3 }, head: { hq: 3, missile: 1.6 }, deep: { deep: 2.6 },
};

export function aiStep(S, side) {
  const s = S.s, D = s.sd[side], full = s.ctl[side] === 'ai', A = full ? { air: 1, pvo: 1, rep: 1, sup: 1, strike: 1, ci: 1, build: 1 } : D.auto, M = D.mem, t = s.t;
  const K = DIFF[s.diff] || DIFF[1], skill = full ? K.skill : .85;
  if (A.air) airDefence(S, side, D, M, skill);
  if (A.pvo && t > (M.np || 0)) { M.np = t + Math.floor((full ? .8 : 1.2) * H); positions(S, side, D, skill); }
  // помощник игрока закупает технику только на бюджет сверх резерва, ИИ-противник — на весь
  if ((A.build || (!full && A.pvo && D.budget > HELPER_KEEP)) && t > (M.nb || 0) && !(A.sup && D.ammo < 110)) { M.nb = t + Math.floor(.5 * H); build(S, side, D, skill); }
  if (A.rep && t > (M.nh || 0)) { M.nh = t + H; repairs(S, side, D, full); }
  if (A.sup && t > (M.ns || 0)) { M.ns = t + 2 * H; supply(S, side, D, M); }
  if (A.ci) counter(S, side, D);
  if (A.strike) { offence(S, side, D, M, K, skill, full); }
}

function airDefence(S, side, D, M, skill) {
  const s = S.s, tr = s.tr[side], air = s.air.filter(a => a.s === side && a.w);
  // дальнее обнаружение
  if (!air.some(a => a.k === 'awacs') && s.t > (M.na || 0)) {
    M.na = s.t + 90;
    const w = s.wings.find(w => w.s === side && WING[w.k].role === 'W' && w.rdy > 0 && S.obj.get(w.b)?.hp >= 35);
    if (w) { const c = s.sites.filter(q => q.s === side && S.e.frontKm[q.reg - 1] > 130 && S.e.frontKm[q.reg - 1] < 380 && dist(q.x, q.y, S.obj.get(w.b).x, S.obj.get(w.b).y) < 1100); const q = c.length ? c[Math.floor(S.r() * c.length)] : null; if (q) S.cmd({ k: 'fly', s: side, m: 'orb', id: w.id, x: q.x, y: q.y }); }
  }
  let fl = air.filter(a => a.k === 'fighter').length;
  const max = Math.round(1 + 3 * skill);
  if (fl >= max || !tr.length) return;
  const L = [];
  for (const t of tr) {
    if (t.st !== 'l' || t.cl < 1 || t.dead || t.k === 'decoy' && t.cl === 2 || t.k === 'ball' || (t.as && S.air.has(t.as))) continue;
    const g = S.e.side(t.x, t.y);
    if (g === 1 - side && !(t.k === 'recon' || t.k === 'strike')) continue;
    if (g === 1 - side && S.e.toFront(t.x, t.y) > 40) continue;
    let cov = 0; const X = t.x + t.vx * 100, Y = t.y + t.vy * 100, A = AIR[t.k] || AIR.uav;
    for (const u of s.units) { const U = UNIT[u.k]; if (u.s !== side || !U.rng || u.st !== 'ok' || u.rd < 1) continue; const r = U.role === 'L' ? 45 : U.rng; if (dist(u.x, u.y, X, Y) < r) cov += U.pk[PKI[t.k] ?? 0]; }
    const v = (A.cat === 'cruise' ? 3 : A.cat === 'air' ? 2.6 : t.k === 'recon' ? 1.8 : t.k === 'jet' ? 1.8 : .5) / (.45 + cov);
    if (v > .85) L.push([v * (.85 + .3 * S.r()), t]);
  }
  L.sort((a, b) => b[0] - a[0]);
  for (const [, t] of L.slice(0, 2)) {
    if (fl >= max) break;
    const r = S.cmd({ k: 'fly', s: side, m: 'int', a: t.a, n: 2, auto: 1 });
    if (r.ok) fl++;
  }
}

function positions(S, side, D, skill) {
  const s = S.s;
  // сначала добиваемся перезарядки и работы радаров, затем двигаем слабо используемые средства
  const free = s.units.filter(u => u.s === side && u.st === 'ok' && ['M', 'S', 'G'].includes(UNIT[u.k].role) && !s.tr[side].some(t => t.st === 'l' && dist(t.x, t.y, u.x, u.y) < 160));
  let worst = null, wv = 1e9;
  for (const u of free) {
    let v = 0;
    for (const q of s.sites) if (q.s === side && dist(q.x, q.y, u.x, u.y) < UNIT[u.k].rng) v += SITE[q.t].val * exposure(S.e, q) * (q.hp > 0 ? 1 : .1) / (1 + protection(S, side, q.x, q.y, u.id) * .6);
    const g = s.reg[u.reg - 1]; if (g?.hit && s.t - g.hit < 40 * H) v *= 1.5;
    if (v < wv) { wv = v; worst = u; }
  }
  if (worst) {
    const role = UNIT[worst.k].role, q = weakest(S, side, role, .3 / skill);
    if (q) {
      const v = SITE[q.t].val * exposure(S.e, q) / (1 + protection(S, side, q.x, q.y, worst.id) * .6), d = dist(q.x, q.y, worst.x, worst.y);
      if (v > wv * 1.7 + .1 && d < 1500 && d > UNIT[worst.k].rng) { const p = nearSite(S, q, role); S.cmd({ k: 'move', s: side, id: worst.id, x: p[0], y: p[1] }); }
    }
  }
  // давно вскрытые позиции меняются
  const known = s.units.filter(u => u.s === side && u.kn && s.t - u.kn < 3 * H && u.st === 'ok' && UNIT[u.k].role !== 'G' && Math.abs(u.x - u.kx) < 9);
  if (known.length && S.r() < .35 * skill) { const u = known[Math.floor(S.r() * known.length)], p = nearSite(S, { x: u.x, y: u.y, s: side }, 'M'); S.cmd({ k: 'move', s: side, id: u.id, x: p[0], y: p[1], m: 'road' }); }
}

function build(S, side, D, skill) {
  const s = S.s, n = s.units.filter(u => u.s === side).length;
  if (D.budget < 150 || n > 84) return;
  const cnt = {}; for (const u of s.units) if (u.s === side) cnt[UNIT[u.k].role] = (cnt[UNIT[u.k].role] || 0) + 1;
  for (const o of s.ord) if (o.s === side && o.k === 'u') cnt[UNIT[o.key].role] = (cnt[UNIT[o.key].role] || 0) + 1;
  const want = { L: 6, M: 14, S: 15, G: 22, R: 4, E: 4 };
  const role = pick(Object.keys(ROLE), r => Math.max(.05, want[r] / ((cnt[r] || 0) + 1)) * { L: .5, M: 1, S: 1, G: .8, R: .35, E: .35 }[r], () => S.r());
  const l = Object.keys(UNIT).filter(k => UNIT[k].side === side && UNIT[k].role === role && UNIT[k].cost < D.budget - 60 && UNIT[k].sp <= D.sp);
  if (!l.length) return;
  l.sort((a, b) => UNIT[b].cost - UNIT[a].cost);
  const k = l[S.r() < .6 ? 0 : l.length - 1];
  const q = role === 'R' ? pick(s.sites.filter(q => q.s === side && q.t !== 'radar'), q => exposure(S.e, q), () => S.r()) : weakest(S, side, role, .25 / skill);
  if (!q) return;
  const p = nearSite(S, q, role);
  S.cmd({ k: 'buy', s: side, key: k, x: p[0], y: p[1] });
  // потери авиации восполняются
  if (D.budget > 330 && S.r() < .4) {
    const w = s.wings.filter(w => w.s === side && w.n < 2)[0], b = s.sites.find(q => q.s === side && q.t === 'airfield' && q.hp > 60 && s.wings.filter(w => w.b === q.id).length < 3);
    if (w && b) S.cmd({ k: 'buyWing', s: side, key: w.k, b: b.id });
  }
}

function repairs(S, side, D, full) {
  if (!full) return;
  const l = S.s.sites.filter(q => q.s === side && q.hp < 45).sort((a, b) => SITE[b.t].val - SITE[a.t].val);
  if (l.length && D.cp > 16 && D.budget > 160) S.cmd({ k: 'emer', s: side, id: l[0].id });
  if (l.length > 7 && D.crews < 9 && D.budget > 280) S.cmd({ k: 'crew', s: side });
}

function supply(S, side, D, M) {
  const s = S.s, low = s.sites.filter(q => q.s === side && q.hp < 50).length;
  if (D.ammo < 170 && D.sp >= PACKS[0].c) S.cmd({ k: 'pack', s: side, i: 0 });
  for (let i = 0; i < 3 && D.ammo < 140 && D.budget >= AMMO_BUY.cost.budget; i++) S.cmd({ k: 'ammo', s: side });
  if (D.sp > 75) {
    const i = D.ammo < 170 ? 0 : low > 9 ? 3 : D.budget < 90 ? 1 : pick([0, 1, 2, 3, 4], i => [.5, 1, 1.4, low * .2, 1.4][i], () => S.r());
    if (D.sp >= PACKS[i].c) S.cmd({ k: 'pack', s: side, i });
  }
  if (D.cp > 22 && s.trains.filter(q => q.s === side).length < 6) { const h = s.sites.filter(q => q.s === side && q.t === 'hub' && q.hp > 40); if (h.length) S.cmd({ k: 'region', s: side, act: 'train', reg: h[Math.floor(S.r() * h.length)].reg }); }
  const w = { uav: 4, decoy: 2, jet: 1, cruise: 3, ball: 2, recon: 1 };
  if (D.st.uav < 14) w.uav = 5; if (D.st.uav > 90) w.uav = 2; if (D.st.cruise < 8) w.cruise = 5; if (D.st.ball > 14) w.ball = 1; if (D.st.recon > 6) w.recon = 0; if (D.st.decoy > 40) w.decoy = 0;
  S.cmd({ k: 'prod', s: side, w });
  void M;
}

function counter(S, side, D) {
  if (D.cp < 4 || D.budget < 50) return;
  for (const t of S.s.tr[side]) {
    if (S.s.t - t.t0 > 80 || t.cl < 1 || (t.k !== 'uav' && t.k !== 'decoy') || !t.rg) continue;
    if (S.e.regions[t.rg - 1].side !== side || S.e.toFront(t.x, t.y) < 420) continue;
    const g = S.s.reg[t.rg - 1];
    if (g.ci > S.s.t || S.r() > .25) continue;
    S.cmd({ k: 'region', s: side, act: 'ci', reg: t.rg }); return;
  }
}

function offence(S, side, D, M, K, skill, full) {
  const s = S.s, t = s.t, foe = 1 - side;
  if (M.nr === undefined) M.nr = t + Math.floor(S.rr(.15, .9) * H);
  if (!M.th || t > M.tu) { M.th = pick(Object.keys(THEMES), () => 1, () => S.r()); M.tu = t + Math.floor(S.rr(14, 30) * H); }
  // разведка
  if (t > (M.nc || 0) && D.st.recon > 0) {
    M.nc = t + Math.floor(S.rr(3.5, 7) * H);
    const l = s.sites.filter(q => q.s === foe && (!q.kn || t - q.kt > 14 * H) && S.e.frontKm[q.reg - 1] < 900);
    const q = pick(l, q => (q.kn ? 1 : 1.6) * SITE[q.t].val, () => S.r());
    if (q) S.cmd({ k: 'recon', s: side, x: q.x + S.rr(-1200, 1200), y: q.y + S.rr(-1200, 1200) });
  }
  // скрытые площадки
  for (const c of s.cov) if (c.s === side && c.rdy < t && c.n > 0 && !s.raids.some(r => r.s === side && r.st === 'go' && r.w.some(w => w.b === c.id))) {
    const q = pick(s.sites.filter(q => q.s === foe && q.kn && q.kh > 5 && dist(q.x, q.y, c.x, c.y) < 850), q => SITE[q.t].val * (q.kh + 30) / (1 + dist(q.x, q.y, c.x, c.y) / 300), () => S.r());
    if (q) S.cmd({ k: 'raid', s: side, tg: q.id, mix: { uav: c.n }, style: 'direct', ai: 1, sync: 0 });
    else if (!c.per) c.dead = 1;
  }
  if (full && t > (M.nv ??= t + Math.floor(S.rr(4, 9) * H))) {
    M.nv = t + Math.floor(S.rr(9, 18) / skill * H);
    if (D.cp > 8 && D.budget > 130 && D.st.uav > 16) {
      const R = pick(S.e.regions.filter(r => r.side === foe), r => { let v = 0; for (const q of s.sites) if (q.s === foe && q.kn && q.kh > 20 && q.reg === r.id) v += SITE[q.t].val; for (const n of r.near) for (const q of s.sites) if (q.reg === n && q.kn && q.kh > 20) v += .4; return v * (S.e.frontKm[r.id - 1] > 700 ? 1.8 : 1); }, () => S.r());
      if (R) S.cmd({ k: 'covert', s: side, reg: R.id });
    }
  }
  if (t < M.nr) return;
  const st = D.st, pw = st.uav + st.jet * 2.5 + st.cruise * 4 + st.ball * 6, x = S.r(), rf = s.opt.raid * (full ? K.raid : 1);
  let size = x < .5 ? 'small' : x < .84 ? 'mid' : 'mass';
  if (size === 'mass' && pw < 95) size = 'mid';
  if (size === 'mid' && pw < 34) size = 'small';
  if (st.uav + st.cruise * 2 < 5) { M.nr = t + 2 * H; return; }
  const n = launchStrike(S, side, { size, rf, theme: M.th, skill, ai: 1 });
  M.nr = t + Math.floor((n ? { small: S.rr(1.1, 2.3), mid: S.rr(2.3, 4), mass: S.rr(4.5, 7) }[size] : .7) * (full ? K.gap : 1.15) * H / Math.sqrt(s.opt.raid));
}

/** Удар одной или несколькими группами с общим временем подхода. Возвращает число операций. */
export function launchStrike(S, side, o) {
  const s = S.s, D = s.sd[side], foe = 1 - side, st = D.st, rf = o.rf ?? 1, r = (a, b) => Math.round(S.rr(a, b) * rf);
  const th = THEMES[o.theme] || {}, skill = o.skill ?? .8;
  let cand = [];
  for (const q of s.sites) {
    if (q.s !== foe || (!q.kn && !o.scr) || (q.kn && q.kh < 4 && q.kt)) continue;
    const code = S.e.regions[q.reg - 1].code, F = S.e.frontKm[q.reg - 1];
    if (o.t && !o.t.includes(q.t)) continue;
    if (o.reg && !o.reg.includes(code)) continue;
    let v = SITE[q.t].val * (th[q.t] || 1) * (F > 900 ? th.deep || 1 : 1) * (.45 + .55 * q.kh / 100) * (q.kh < 65 && q.kh > 5 ? 1.35 : 1);
    v /= 1 + F / (th.deep ? 6000 : 1100);
    if (skill > .6) { let d = 0; for (const u of s.units) if (u.s === foe && u.kn && s.t - u.kn < 40 * H && UNIT[u.k].rng && dist(u.kx, u.ky, q.x, q.y) < Math.min(UNIT[u.k].rng, 50)) d += { L: 1.4, M: 1.2, S: .6, G: .3 }[UNIT[u.k].role]; v /= 1 + d * .3 * skill; }
    if (S.s.raids.some(R => R.st === 'go' && R.s === side && R.tg === q.id)) v *= .3;
    cand.push([v * S.rr(1.15 - skill * .5, 1.15 + (1.2 - skill)), q]);
  }
  if (!o.t && !o.reg) for (const u of s.units) if (u.s === foe && u.kn && s.t - u.kn < 5 * H) { const U = UNIT[u.k]; cand.push([{ L: 5, M: 3.4, S: 2, G: .8, R: 3, E: 2 }[U.role] * (th.units || .8) * S.rr(.5, 1.1), u]); }
  // сценарная волна должна долететь до конца операции: дальние цели берутся, только если других нет
  if (o.scr && s.opt.hours) { const m = o.mix || { uav: 1 }, k = m.uav || m.decoy ? 'uav' : m.jet ? 'jet' : 'cruise', B = S.bases(side, k), lim = (s.opt.hours - S.hour - .7) / 1.22 * AIR[k].v, near = cand.filter(c => B.some(b => dist(b.x, b.y, c[1].x, c[1].y) < lim)); if (near.length) cand = near; }
  cand.sort((a, b) => b[0] - a[0]);
  if (!cand.length) return 0;
  let G; // состав групп
  if (o.mix) G = Array.from({ length: o.n || 1 }, () => ({ ...o.mix }));
  else if (o.size === 'small') G = [{ uav: r(4, 9), decoy: r(0, 4), jet: S.r() < .25 ? r(1, 3) : 0, cruise: S.r() < .2 ? 2 : 0 }];
  else if (o.size === 'mid') G = Array.from({ length: S.r() < .45 ? 2 : 1 }, (_, i, a) => ({ uav: r(7, 13), decoy: r(2, 6), jet: S.r() < .4 ? r(1, 3) : 0, cruise: r(2, 6), ball: S.r() < .35 ? r(1, 2) : 0 }));
  else G = Array.from({ length: 3 + (S.r() < .5 ? 1 : 0) }, () => ({ uav: r(7, 12), decoy: r(3, 6), jet: r(0, 3), cruise: r(3, 7), ball: S.r() < .55 ? r(1, 3) : 0 }));
  // планы считаются по одному за шаг (см. runJob), общее время подхода — по самой дальней цели
  const left = { ...st }, jobs = [];
  let used = 0, slow = 0;
  for (const mix of G) {
    if (used >= cand.length) break;
    if (o.scr) for (const k of ARM_KEYS) if ((mix[k] | 0) > left[k]) { st[k] += mix[k] - left[k]; left[k] = mix[k]; }
    for (const k of ARM_KEYS) { mix[k] = Math.max(0, Math.min(mix[k] | 0, left[k])); left[k] -= mix[k]; }
    const tg = cand.slice(used, used + 3).map(c => c[1]); used += 3;
    const v = mix.uav || mix.decoy ? AIR.uav.v : mix.jet ? AIR.jet.v : AIR.cruise.v;
    for (const k of ARM_KEYS) if (mix[k]) for (const q of tg.slice(0, 1)) { const b = S.bases(side, k === 'recon' ? 'uav' : k).reduce((m, b) => Math.min(m, dist(b.x, b.y, q.x, q.y)), 4000); slow = Math.max(slow, Math.min(b, 3200) / v * 60 * 1.22 + 6); }
    jobs.push({ s: side, tg: tg.map(q => q.id), mix, style: o.style || (S.r() < .75 * skill + .15 ? 'evade' : S.r() < .5 ? 'wide' : 'direct'), seed: Math.floor(S.r() * 1e6) });
  }
  jobs.forEach((j, i) => { j.at = s.t + Math.round(slow + 10) * 12; j.cheap = i > 0 || !!o.scr; s.jobs.push(j); });
  return jobs.length;
}
/** Один шаг планирования: подбирает исполнимый состав удара по первой доступной цели группы. */
export function runJob(S, j) {
  for (const id of j.tg) {
    const mix = { ...j.mix };
    for (const k of ARM_KEYS) mix[k] = Math.min(mix[k] | 0, S.s.sd[j.s].st[k]);
    for (let i = 0; i < 5; i++) {
      if (!ARM_KEYS.some(k => mix[k] > 0 && k !== 'decoy')) break;
      const r = S.cmd({ k: 'raid', s: j.s, tg: id, mix, style: j.style, seed: j.seed, at: j.at, ai: 1, cheap: j.cheap });
      if (r.ok) return;
      if (!r.k) break;
      mix[r.k] = r.max && r.max < mix[r.k] ? r.max : 0;
    }
  }
}
void clamp;

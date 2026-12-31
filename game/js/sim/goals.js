// Условия победы, цели миссий и сценарные действия.
import { SITE, SIDES, low } from './catalog.js';
import { launchStrike } from './ai.js';
import { fireEvent } from './events.js';
import { newStorm, placeIn } from './gen.js';

const H = 720;
/** Состояние задачи: {cur, need, ok, fail}. Проценты сравниваются округлёнными: засчитывается то, что видит игрок. */
export function goalState(S, g, side) {
  const s = S.s, K = s.sd[side].k, E = s.sd[1 - side].k;
  const kills = Object.values(K.kill).reduce((a, b) => a + b, 0) - K.kill.decoy;
  switch (g.k) {
    case 'pot': { const v = Math.round(S.pot(side)); return { cur: v, need: g.v, ok: v >= g.v, pct: 1 }; }
    case 'energy': { const v = Math.round(S.energy(side)); return { cur: v, need: g.v, ok: v >= g.v, pct: 1 }; }
    case 'kill': { const v = g.cls ? K.kill[g.cls] : kills; return { cur: v, need: g.v, ok: v >= g.v, once: 1 }; }
    case 'rate': { const n = kills + K.leak, v = n ? Math.round(kills / n * 100) : 100; return { cur: v, need: g.v, ok: v >= g.v, pct: 1 }; }
    case 'det': return { cur: K.det, need: g.v, ok: K.det >= g.v, once: 1 };
    case 'hits': return { cur: K.hits, need: g.v, ok: K.hits >= g.v, once: 1 };
    case 'foe': { const v = Math.round(S.pot(1 - side)); return { cur: v, need: g.v, ok: v <= g.v, pct: 1, less: 1, once: 1 }; }
    case 'crit': { const l = s.sites.filter(q => q.s !== side && (!g.t || q.t === g.t)), v = l.filter(q => q.hp < 35).length; return { cur: v, need: g.v, ok: v >= g.v, once: 1 }; }
    case 'keep': { const l = s.sites.filter(q => q.s === side && (!g.t || q.t === g.t) && (!g.reg || g.reg.includes(S.e.regions[q.reg - 1].code))), v = l.filter(q => q.hp >= 35).length; return { cur: v, need: Math.min(g.v, l.length), ok: v >= Math.min(g.v, l.length) }; }
    case 'lost': return { cur: K.lostU, need: g.v, ok: K.lostU <= g.v, less: 1, fail: K.lostU > g.v };
    case 'cov': return { cur: K.cov, need: g.v, ok: K.cov >= g.v, once: 1 };
    case 'train': return { cur: K.trains, need: g.v, ok: K.trains >= g.v, once: 1 };
    case 'raids': return { cur: K.raids, need: g.v, ok: K.raids >= g.v, once: 1 };
  }
  return { cur: 0, need: 0, ok: true, e: E };
}

export function checkGoals(S) {
  const s = S.s, P = [S.pot(0), S.pot(1)];
  if (s.over || s.opt.sb) return;
  const end = (win, why) => { s.over = { win, why, t: s.t, pot: P.map(p => Math.round(p)) }; S.fx.push({ k: 'over', vis: 3, win }); for (const q of [0, 1]) S.log(q, 'm', 3, win === q ? `Победа. ${why}` : win < 0 ? `Ничья. ${why}` : `Поражение. ${why}`); };
  for (const q of [0, 1]) if (P[q] < s.opt.lim) return end(1 - q, `Оперативный потенциал ${SIDES[q].gen} упал ниже ${s.opt.lim}%.`);
  const me = s.me, due = (s.opt.hours || 0) * H, late = due && s.t >= due;
  if (s.obj.length) {
    let all = s.obj.some(g => g.main), instant = true;
    for (const g of s.obj) {
      const q = goalState(S, g, me);
      if (q.once && q.ok && !g.done) { g.done = 1; S.log(me, 'm', 1, `Задача выполнена: ${g.m}`); S.fx.push({ k: 'goal', s: me, vis: 1 << me }); }
      if (q.fail && !g.fail) { g.fail = 1; S.log(me, 'm', 3, `Задача провалена: ${g.m}`); if (g.main) return end(1 - me, `Провалена главная задача: ${low(g.m)}.`); }
      if (g.main) { if (!(g.done || q.ok)) all = false; if (!q.once) instant = false; }
    }
    if (all && instant && S.hour > 1) return end(me, 'Все главные задачи выполнены.');
    // последняя волна отражена: операцию можно закончить раньше срока
    if (all && s.opt.early && S.hour > s.opt.early && !s.raids.some(R => R.st !== 'end' && R.s !== me) && !s.air.some(a => a.s === 1 - me && !a.w)) return end(me, 'Все волны отражены, главные задачи выполнены.');
    if (late) {
      if (all) return end(me, 'Все главные задачи выполнены.');
      // вылетевшие до срока группы ещё могут закрыть оставшиеся задачи: исход решают они, но не дольше трёх часов
      const fly = q => s.raids.some(R => R.st !== 'end' && R.s === q && R.t0 < due), can = g => g.done || goalState(S, g, me).ok || (g.k === 'kill' ? fly(1 - me) : ['hits', 'crit', 'foe'].includes(g.k) && fly(me));
      if (s.t < due + 3 * H && s.obj.every(g => !g.main || can(g))) { if (!s.opt.tail) { s.opt.tail = 1; S.log(me, 'm', 2, 'Срок операции вышел. Исход решат группы, которые уже в воздухе.'); } return; }
      return end(1 - me, 'Время вышло, главные задачи не выполнены.');
    }
  } else if (late) {
    const d = P[0] - P[1];
    if (Math.abs(d) < 1.5) return end(-1, `Время вышло, разрыв потенциалов слишком мал: ${P[0].toFixed(0)}% и ${P[1].toFixed(0)}%.`);
    end(d > 0 ? 0 : 1, `Время вышло, перевес по оперативному потенциалу: ${Math.max(...P).toFixed(0)}% против ${Math.min(...P).toFixed(0)}%.`);
  }
}

/** Сценарные действия: h — час срабатывания, every — повтор, till — до какого часа. */
export function runScript(S) {
  const s = S.s;
  for (const q of s.scr) {
    if (q.dn || S.hour < q.h) continue;
    if (q.every && (!q.till || q.h + q.every <= q.till)) q.h += q.every; else q.dn = 1;
    if (q.k === 'raid') launchStrike(S, q.s, { ...q, scr: 1 });
    else if (q.k === 'msg') { S.log(q.s ?? s.me, 'm', 1, q.m); S.fx.push({ k: 'msg', s: q.s ?? s.me, m: q.m, n: q.n || 'Штаб', vis: 1 << (q.s ?? s.me) }); }
    else if (q.k === 'res') { const D = s.sd[q.s]; for (const k of ['budget', 'ammo', 'cp', 'sp']) if (q[k]) D[k] += q[k]; if (q.st) for (const k in q.st) D.st[k] += q.st[k]; if (q.m) S.log(q.s, 'm', 1, q.m); }
    else if (q.k === 'event') fireEvent(S, q.s, q.ev);
    else if (q.k === 'storm') { const w = newStorm(S.e, s, () => S.r(), false), r = S.e.regions.find(r => r.code === q.reg); if (r) { w.x = r.lx; w.y = r.ly; } w.pw = q.pw || .85; s.wx.push(w); }
    else if (q.k === 'covert') { // скрытая площадка противника: в заданных регионах или где угодно в тылу
      const R = S.e.regions.filter(r => r.side !== q.s && (q.reg ? q.reg.includes(r.code) : S.e.frontKm[r.id - 1] > 250) && !s.cov.some(c => c.reg === r.id)), g = R[Math.floor(S.r() * R.length)];
      if (g) { const p = placeIn(S.e, s, g.id, () => S.r(), 20, 14, 40), c = { id: s.id++, s: q.s, reg: g.id, cid: p.cid, x: p.x, y: p.y, nm: 'Тень', rdy: s.t + 6 * H, n: 8, t0: s.t, per: 1 }; s.cov.push(c); S.obj.set(c.id, c); }
    }
    else if (q.k === 'dark') { for (const o of s.sites) if (o.s === q.s && o.t === 'radar' && (q.reg ? q.reg.includes(S.e.regions[o.reg - 1].code) : S.r() < q.p)) { o.hp = Math.min(o.hp, q.hp ?? 20); } }
  }
}
void SITE;

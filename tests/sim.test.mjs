// Тесты ядра: node --test "tests/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadEnv } from './load.mjs';
import { newState } from '../game/js/sim/gen.js';
import { Sim, HOUR, level } from '../game/js/sim/sim.js';
import { UNIT, WING, SITE, SITE_COUNT, SITE_KEYS, START_UNITS, START_WINGS, AIR, ARMS } from '../game/js/sim/catalog.js';
import * as M from '../game/js/sim/math.js';
import { goalState } from '../game/js/sim/goals.js';
import { create, missions, SCENARIOS } from '../game/js/game/modes.js';

const env = await loadEnv();
const run = (S, n) => { for (let i = 0; i < n && !S.s.over; i++) { S.step(); S.fx.length = 0; } };
const mk = o => new Sim(env, newState(env, { seed: 11, ctl: ['ai', 'ai'], ...o }));

test('математика совпадает со стандартной с точностью 1e-6', () => {
  for (let x = -30; x < 30; x += .173) { assert.ok(Math.abs(M.sin(x) - Math.sin(x)) < 1e-6); assert.ok(Math.abs(M.cos(x) - Math.cos(x)) < 1e-6); }
  for (let i = 0; i < 400; i++) { const y = Math.sin(i * 7.1), x = Math.cos(i * 3.3); assert.ok(Math.abs(M.atan2(y, x) - Math.atan2(y, x)) < 1e-5); }
});

test('карта: все регионы обеих сторон интерактивны и заполнены', () => {
  assert.equal(env.regions.filter(r => r.side === 0).length, 27);
  assert.equal(env.regions.filter(r => r.side === 1).length, 83);
  for (const r of env.regions) assert.ok(env.regCities[r.id - 1].length >= 5, `${r.code}: мало населённых пунктов`);
  const s = newState(env, { seed: 3 });
  for (const r of env.regions) assert.ok(s.sites.some(q => q.reg === r.id), `${r.code}: нет игровых объектов`);
});

test('стороны симметричны: одинаковые наборы объектов, ролей техники и средств', () => {
  const s = newState(env, { seed: 9 });
  for (const t of SITE_KEYS) for (const side of [0, 1]) assert.equal(s.sites.filter(q => q.s === side && q.t === t).length, SITE_COUNT[t]);
  const roles = side => { const r = {}; for (const k in START_UNITS[side]) { const q = UNIT[k]; assert.equal(q.side, side); r[q.role] = (r[q.role] || 0) + START_UNITS[side][k]; } return r; };
  assert.deepEqual(roles(0), roles(1));
  const wings = side => Object.keys(START_WINGS[side]).map(k => WING[k].role + START_WINGS[side][k]).sort();
  assert.deepEqual(wings(0), wings(1));
  for (const role of ['L', 'M', 'S', 'G', 'R', 'E']) assert.equal(Object.values(UNIT).filter(u => u.side === 0 && u.role === role).length, Object.values(UNIT).filter(u => u.side === 1 && u.role === role).length);
  // средние характеристики ролей отличаются не больше чем на 8%
  for (const role of ['L', 'M', 'S', 'G']) for (const f of ['rng', 'cost', 'ready']) {
    const avg = side => { const l = Object.values(UNIT).filter(u => u.side === side && u.role === role); return l.reduce((a, u) => a + u[f], 0) / l.length; };
    assert.ok(Math.abs(avg(0) / avg(1) - 1) < .08, `${role}.${f}: ${avg(0)} и ${avg(1)}`);
  }
  assert.equal(s.sites.filter(q => q.s === 0 && q.kn).length, s.sites.filter(q => q.s === 1 && q.kn).length);
  for (const k in ARMS) assert.equal(ARMS[k].names.length, 2);
});

test('объекты стоят на своей территории и на суше', () => {
  const s = newState(env, { seed: 21 });
  for (const q of s.sites) { assert.equal(env.side(q.x, q.y), q.s); assert.equal(env.isWater(q.x, q.y), false); }
  for (const u of s.units) assert.equal(env.side(u.x, u.y), u.s);
});

test('симуляция детерминирована, сохранение не меняет ход партии', () => {
  const a = mk(), b = mk();
  run(a, 7 * HOUR); run(b, 3 * HOUR + 77);
  const c = new Sim(env, JSON.parse(JSON.stringify(b.s)));
  run(c, a.s.t - c.s.t);
  assert.equal(JSON.stringify(c.s), JSON.stringify(a.s));
});

test('бой идёт с обеих сторон: обнаружение, перехват, попадания, ремонт', () => {
  const S = mk({ seed: 5 });
  run(S, 20 * HOUR);
  for (const D of S.s.sd) {
    const kills = Object.values(D.k.kill).reduce((x, y) => x + y, 0);
    assert.ok(D.k.det > 40 && kills > 25, `обнаружено ${D.k.det}, сбито ${kills}`);
    assert.ok(D.k.raids > 3); assert.ok(D.hist.length > 20); assert.ok(D.log.length > 20);
    assert.ok(D.budget >= 0 && D.ammo >= 0 && D.cp >= 0 && D.sp >= 0);
  }
  assert.ok(S.pot(0) > 60 && S.pot(1) > 60);
  for (const a of S.s.air) assert.ok(Number.isFinite(a.x) && Number.isFinite(a.y));
});

test('команды игрока одинаково работают за обе стороны', () => {
  for (const me of [0, 1]) {
    const S = new Sim(env, newState(env, { seed: 4, ctl: me ? ['ai', 'me'] : ['me', 'ai'], me, opt: { ev: 0 } })), s = S.s, D = s.sd[me];
    Object.assign(D, { budget: 5000, sp: 400, cp: 60 });
    const c = o => S.cmd({ s: me, ...o }), city = env.regCities[(me ? 40 : 5)][0], x = city.x + 200, y = city.y + 120;
    for (const role of ['L', 'M', 'S', 'G', 'R', 'E']) { const k = Object.keys(UNIT).find(k => UNIT[k].side === me && UNIT[k].role === role); assert.deepEqual(c({ k: 'buy', key: k, x, y }), { ok: 1 }); }
    assert.ok(c({ k: 'buy', key: Object.keys(UNIT).find(k => UNIT[k].side !== me), x, y }).err, 'чужая техника недоступна');
    const af = s.sites.find(q => q.s === me && q.t === 'airfield' && s.wings.filter(w => w.b === q.id).length < 2);
    for (const k of Object.keys(WING).filter(k => WING[k].side === me).slice(0, 1)) assert.deepEqual(c({ k: 'buyWing', key: k, b: af.id }), { ok: 1 });
    const u = s.units.find(u => u.s === me && UNIT[u.k].rng);
    assert.deepEqual(c({ k: 'mode', id: u.id, m: 1 }), { ok: 1 }); assert.equal(u.md, 1);
    const p = s.sites.find(q => q.s === me && q.id !== u.id && M.dist(q.x, q.y, u.x, u.y) > 30);
    assert.deepEqual(c({ k: 'move', id: u.id, x: p.x + 90, y: p.y + 60 }), { ok: 1 }); assert.equal(u.st, 'move');
    const foe = s.sites.filter(q => q.s !== me && q.kn).sort((a, b) => env.frontKm[a.reg - 1] - env.frontKm[b.reg - 1]);
    const r = foe.slice(0, 12).map(q => c({ k: 'raid', tg: q.id, mix: { uav: 6, decoy: 2 }, style: 'evade' })).find(r => r.ok);
    assert.ok(r, 'удар не удалось спланировать');
    assert.deepEqual(c({ k: 'recon', x: foe[2].x, y: foe[2].y }), { ok: 1 });
    assert.deepEqual(c({ k: 'covert', reg: foe[foe.length - 1].reg }), { ok: 1 });
    const near = role => s.sites.find(q => q.id === s.wings.find(w => w.s === me && WING[w.k].role === role).b), F = near('F'), W = near('W');
    assert.deepEqual(c({ k: 'fly', m: 'cap', x: F.x + 300, y: F.y }), { ok: 1 });
    assert.deepEqual(c({ k: 'fly', m: 'orb', x: W.x + 300, y: W.y }), { ok: 1 });
    assert.deepEqual(c({ k: 'region', reg: p.reg, act: 'wa' }), { ok: 1 });
    assert.ok(c({ k: 'region', reg: foe[0].reg, act: 'wa' }).err);
    p.hp = 20; assert.deepEqual(c({ k: 'emer', id: p.id }), { ok: 1 });
    assert.deepEqual(c({ k: 'pack', i: 0 }), { ok: 1 });
    const b0 = D.budget, a0 = D.ammo; assert.deepEqual(c({ k: 'ammo' }), { ok: 1 }); assert.ok(D.ammo > a0 && D.budget < b0, 'боекомплект не закуплен');
    run(S, 14 * HOUR);
    assert.ok(D.k.sent >= 6, 'удар не вылетел');
    assert.ok(s.units.filter(q => q.s === me).length > 46, 'техника не прибыла');
  }
});

test('ручной пуск: одинаков у обеих сторон, у каждого выстрела есть исход', () => {
  for (const me of [0, 1]) {
    const S = new Sim(env, newState(env, { seed: 9, ctl: me ? ['none', 'me'] : ['me', 'none'], me, opt: { ev: 0, sb: 1 } })), s = S.s, km = y => 40075 / 1048576 / Math.cosh(Math.PI * (1 - 2 * y / 1048576));
    for (const u of s.units) if (u.s === me) u.md = 2;                       // сами не стреляют
    const L = s.units.filter(u => u.s === me && UNIT[u.k].role === 'L').sort((a, b) => a.id - b.id); let u, t;
    find: for (u of L) for (const d of [58, 34, 20]) {
      S.cmd({ s: me, k: 'sbSpawn', air: 1, key: 'cruise', n: 1, x: u.x + (me ? -d : d) / km(u.y), y: u.y - d * .3 / km(u.y), f: 1 - me });
      for (let i = 0; i < 50; i++) { S.step(); t = s.tr[me].find(t => t.cl && t.st === 'l' && !S.noFire(u, t)); if (t) break find; }
      S.cmd({ s: me, k: 'sbClear' });
    }
    assert.ok(t, 'нет цели для пуска'); assert.equal(s.shots.length, 0, 'расчёт выстрелил сам при запрете огня'); S.fx.length = 0;
    const rd = u.rd; assert.ok(S.cmd({ s: 1 - me, k: 'fire', id: u.id, a: t.a, n: 1 }).err, 'чужой стороне доступен пуск'); assert.equal(u.rd, rd);
    assert.deepEqual(S.cmd({ s: me, k: 'fire', id: u.id, a: t.a, n: 2 }), { ok: 1 }); assert.equal(u.rd, rd - 2); assert.equal(s.shots.length, 2);
    const go = S.fx.filter(e => e.k === 'launch'); assert.equal(go.length, 2); for (const e of go) assert.ok(e.man && e.by === u.id && e.a === t.a && e.id !== undefined);
    assert.ok(S.cmd({ s: me, k: 'fire', id: u.id, a: 999999, n: 1 }).err, 'пуск по несуществующей цели');
    const ids = new Set(go.map(e => e.id)); let miss = 0; for (let i = 0; i < 90; i++) { S.step(); for (const e of S.fx) if (['kill', 'miss', 'self'].includes(e.k)) { ids.delete(e.id); miss += e.k === 'miss'; } S.fx.length = 0; }
    assert.equal(ids.size, 0, 'выстрел остался без исхода'); const log = s.sd[me].log.map(l => l.m); assert.equal(log.filter(m => m.startsWith(`${u.nm}: промах по ${t.c}`)).length, miss, 'промах при ручном пуске не записан'); if (miss < 2) assert.ok(log.some(m => m.includes(t.c) && m.includes('сбит')), 'поражение не записано');
  }
});

test('кампании и сценарии: задачи заданы для каждой стороны', () => {
  for (const me of [0, 1]) {
    const games = [...missions(me).map((_, i) => ({ mode: 'camp', side: me, idx: i })), ...SCENARIOS.map(scen => ({ mode: 'scen', side: me, scen }))];
    assert.equal(games.length, 13);
    for (const o of games) {
      const s = create(env, { ...o, seed: 5 }), S = new Sim(env, s), name = o.scen?.id || o.idx + 1;
      assert.equal(s.me, me); assert.ok(s.obj.some(g => g.main), `нет главной задачи: ${name}`);
      for (const g of s.obj) { assert.equal(typeof g.v, 'number', `значение задачи ${name}`); assert.doesNotMatch(g.m, /[{}]|undefined|NaN/); assert.ok(Number.isFinite(goalState(S, g, me).cur)); }
      run(S, 60); assert.equal(s.over, null, `партия ${name} закончилась на старте`);
    }
  }
});

test('срок операции: исход решают группы, вылетевшие до срока', () => {
  for (const side of [0, 1]) for (const need of [1, 900]) {
    const s = create(env, { mode: 'camp', side, idx: 0, seed: 5 }), S = new Sim(env, s), g = s.obj.find(g => g.k === 'kill'); Object.assign(s.sd[side].auto, { pvo: 1, air: 1, rep: 1, sup: 1 });
    while (!s.raids.some(R => R.s !== side)) S.step();
    s.scr = []; s.opt.early = 0; s.opt.hours = S.hour + .1; g.v = need; const due = s.opt.hours * HOUR;
    run(S, HOUR / 4); assert.equal(s.over, null, 'операция закончилась, хотя волна ещё летит'); assert.equal(s.opt.tail, 1);
    run(S, 4 * HOUR); assert.equal(s.over?.win, need === 1 ? side : 1 - side); assert.ok(s.over.t > due && s.over.t <= due + 3 * HOUR + 60);
  }
  // обе эти партии проигрывались без единого пропущенного беспилотника: волны не успевали долететь
  for (const seed of [1743818907, 1973304908]) { const s = create(env, { mode: 'camp', side: 1, idx: 0, seed }), S = new Sim(env, s); Object.assign(s.sd[1].auto, { pvo: 1, air: 1, rep: 1, sup: 1 }); run(S, 13 * HOUR); assert.equal(s.over?.win, 1); }
});

test('уровни состояния и победа при падении потенциала', () => {
  assert.deepEqual([0, 10, 50, 90].map(level), [0, 1, 2, 3]);
  for (const lose of [0, 1]) {
    const S = mk({ seed: 2 }); for (const q of S.s.sites) if (q.s === lose) q.hp = 6;
    run(S, 200); assert.equal(S.s.over?.win, 1 - lose);
  }
});
void SITE; void AIR;

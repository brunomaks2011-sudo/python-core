// Игровые события и пакеты поддержки. Набор одинаков для обеих сторон, отличаются только формулировки.
import { UNIT, WING, SITE, ARMS } from './catalog.js';
import { dist, kmU, sin, cos, PI } from './math.js';
import { pick, newStorm, exposure } from './gen.js';

const H = 720;
const own = (S, s) => S.e.regions.filter(r => r.side === s);
const anyReg = (S, s, w = () => 1) => pick(own(S, s), w, () => S.r());
const units = (S, s, f = () => true) => S.s.units.filter(u => u.s === s && f(u));

/** w — вес, mk — подготовка (null: событие сейчас невозможно), opts — варианты решения. */
export const EVENTS = {
  grid: { n: 'Сбой в энергосистеме', w: 10,
    mk: (S, s) => { const r = anyReg(S, s, r => S.s.reg[r.id - 1].blk > S.s.t ? 0 : 1); return { reg: r.id, m: `${r.ru}: перегрузка на подстанциях. Без вмешательства регион останется с дефицитом энергии на 10 часов.` }; },
    opts: [{ n: 'Выслать аварийную бригаду', c: { budget: 25 }, d: 'Последствий не будет' }, { n: 'Ввести плановые отключения', d: 'Энергия региона −45% на 10 ч', f: (S, c) => { S.s.reg[c.reg - 1].blk = S.s.t + 10 * H; S.refreshPower(); } }] },
  rail: { n: 'Повреждение железной дороги', w: 8,
    mk: (S, s) => { const l = S.s.trains.filter(q => q.s === s); if (!l.length) return null; const T = l[Math.floor(S.r() * l.length)], r = S.e.reg(T.x, T.y); return r ? { reg: r, a: T.id, m: `${S.regName(r)}: размыт участок пути, движение эшелонов под угрозой.` } : null; },
    opts: [{ n: 'Направить ремонтный поезд', c: { budget: 12, cp: 1 }, d: 'Задержка 1 час', f: (S, c) => stopTrains(S, c, 1, 1) }, { n: 'Ждать планового ремонта', d: 'Эшелоны региона стоят 6 часов', f: (S, c) => stopTrains(S, c, 6, 0) }] },
  leak: { n: 'Утечка координат', w: 8,
    mk: (S, s) => { const l = units(S, s, u => UNIT[u.k].rng && u.st !== 'move'); if (!l.length) return null; const u = l[Math.floor(S.r() * l.length)]; return { reg: u.reg, a: u.id, m: `Позиция подразделения ${u.nm} (${S.where(u.x, u.y)}) попала в открытые источники.` }; },
    opts: [{ n: 'Сменить позицию', c: { budget: 8 }, d: 'Подразделение временно свёрнуто, координаты устарели', f: (S, c) => { const u = S.obj.get(c.a); if (!u) return; const k = kmU(u.y), a = S.r() * 2 * PI, x = Math.round(u.x + sin(a) * 6 / k), y = Math.round(u.y - cos(a) * 6 / k); if (S.e.side(x, y) === u.s && !S.e.isWater(x, y)) S.cmd({ k: 'move', s: c.s, id: u.id, x, y, m: 'road' }); } },
      { n: 'Остаться на месте', d: 'Противник будет знать позицию', f: (S, c) => { const u = S.obj.get(c.a); if (u) S.spot(u); } }] },
  aid: { n: ['Партнёры ускорили поставку', 'Резерв открыл склады'], w: 9,
    mk: () => ({ m: 'Можно выбрать содержимое ближайшего рейса.' }),
    opts: [{ n: 'Боекомплект +90', f: (S, c) => { S.s.sd[c.s].ammo += 90; } }, { n: 'Бюджет +70', f: (S, c) => { S.s.sd[c.s].budget += 70; } }, { n: 'Средства поражения', d: '10 ударных БПЛА и 3 крылатые ракеты', f: (S, c) => { const q = S.s.sd[c.s].st; q.uav += 10; q.cruise += 3; } }] },
  fund: { n: ['Волонтёрский сбор закрыт', 'Народный сбор закрыт'], w: 7, mk: (S, s) => { const r = anyReg(S, s, r => S.e.pop[r.id - 1]); return { reg: r.id, m: `${r.ru}: жители собрали средства на оборону. Бюджет +45.` }; }, go: (S, c) => { S.s.sd[c.s].budget += 45; } },
  solar: { n: 'Геомагнитная буря', w: 4, mk: S => S.s.sd[0].mem.rdr > S.s.t ? null : { m: 'Дальность всех стационарных РЛС обеих сторон снижена на 25% на 6 часов.', both: 1 }, go: S => { for (const D of S.s.sd) D.mem.rdr = S.s.t + 6 * H; } },
  train: { n: 'Экипажи завершили подготовку', w: 7, mk: () => ({ m: 'Куда направить подготовленный личный состав?' }),
    opts: [{ n: 'В расчёты ЗРК', d: 'Опыт всех подразделений +2', f: (S, c) => { for (const u of units(S, c.s)) u.xp += 2; } }, { n: 'В эскадрильи', d: '+1 самолёт в каждую истребительную эскадрилью', f: (S, c) => { for (const w of S.s.wings) if (w.s === c.s && WING[w.k].role === 'F' && w.n < WING[w.k].size) { w.n++; w.rdy++; } } }, { n: 'В штабы', d: 'Командные очки +6', f: (S, c) => { S.s.sd[c.s].cp += 6; } }] },
  defect: { n: 'Брак на производстве', w: 6, mk: (S, s) => { const l = S.s.sites.filter(q => q.s === s && q.t === 'factory' && q.hp > 30); if (!l.length) return null; const q = l[Math.floor(S.r() * l.length)]; return { reg: q.reg, a: q.id, m: `${S.siteName(q)} (${S.where(q.x, q.y)}): партия изделий не прошла проверку.` }; },
    opts: [{ n: 'Остановить линию', c: { budget: 15 }, d: 'Склады не пострадают' }, { n: 'Списать партию', d: `Минус 6 ударных БПЛА и 2 ракеты`, f: (S, c) => { const q = S.s.sd[c.s].st; q.uav = Math.max(0, q.uav - 6); q.cruise = Math.max(0, q.cruise - 2); } }] },
  sat: { n: 'Получены спутниковые снимки', w: 7, mk: (S, s) => ({ m: 'Уточнены координаты и состояние объектов противника.', s }), go: (S, c) => { const l = S.s.sites.filter(q => q.s !== c.s); let n = 0; for (const q of l.filter(q => !q.kn)) { if (n >= 3) break; n++; q.kn = 1; q.kh = q.hp; q.kt = S.s.t; S.log(c.s, 'd', 1, `Спутник: обнаружен ${S.siteName(q)} · ${S.where(q.x, q.y)}`, q.x, q.y, q.id); } for (const q of l) if (q.kn && S.r() < .45) { q.kh = q.hp; q.kt = S.s.t; } } },
  fire: { n: 'Природные пожары', w: 6, mk: (S, s) => { const r = anyReg(S, s, r => r.km2 / (1 + S.e.pop[r.id - 1] / 1e6)); return { reg: r.id, m: `${r.ru}: огонь приближается к линиям связи и дорогам.` }; },
    opts: [{ n: 'Направить авиацию и МЧС', c: { budget: 18 }, d: 'Последствий не будет' }, { n: 'Локализовать силами региона', d: 'Инфраструктура региона −20%', f: (S, c) => { const g = S.s.reg[c.reg - 1]; g.inf = Math.max(0, g.inf - 20); S.regEv(c.reg, 'Ущерб от природных пожаров', 1); } }] },
  flood: { n: 'Паводок', w: 5, mk: (S, s) => { const r = anyReg(S, s); return { reg: r.id, m: `${r.ru}: подъём воды угрожает мостам и подстанциям.` }; },
    opts: [{ n: 'Инженерные работы', c: { budget: 16, cp: 1 }, d: 'Последствий не будет' }, { n: 'Только эвакуация техники', d: 'Инфраструктура региона −24%', f: (S, c) => { const g = S.s.reg[c.reg - 1]; g.inf = Math.max(0, g.inf - 24); S.regEv(c.reg, 'Ущерб от паводка', 1); } }] },
  spy: { n: 'Подозрительная активность', w: 8, mk: (S, s) => { const q = S.s.cov.filter(c => c.s !== s), r = q.length && S.r() < .6 ? S.e.regions[q[Math.floor(S.r() * q.length)].reg - 1] : anyReg(S, s, r => S.e.frontKm[r.id - 1] > 200 ? 2 : 1); return { reg: r.id, m: `${r.ru}: замечены фургоны без опознавательных знаков. Возможно, готовится скрытая пусковая площадка.` }; },
    opts: [{ n: 'Проверить регион', c: { cp: 1, budget: 6 }, d: 'Контрразведка в регионе на 18 ч', f: (S, c) => { S.s.reg[c.reg - 1].ci = S.s.t + 18 * H; } }, { n: 'Оставить без внимания', d: 'Риск на усмотрение командования' }] },
  intel: { n: 'Радиоперехват', w: 9, mk: (S, s) => { const R = S.s.raids.find(r => r.s !== s && r.st === 'go' && r.w.some(w => !w.dn)); if (!R) return null; const o = S.obj.get(R.tg); return { reg: o?.reg, m: `Противник готовит удар в направлении: ${S.regName(S.e.reg(R.x, R.y))}. Ожидаемое число целей — около ${Math.round(R.n * (.8 + S.r() * .4))}.` }; }, go: () => {} },
  crew: { n: 'Инженерный батальон', w: 4, mk: (S, s) => S.s.sd[s].crews >= 12 ? null : { m: 'Сформирована дополнительная ремонтная бригада, нужна техника.' },
    opts: [{ n: 'Оснастить бригаду', c: { budget: 45 }, d: 'Ремонтных бригад +1', f: (S, c) => { S.s.sd[c.s].crews++; } }, { n: 'Распределить людей по штабам', d: 'Командные очки +2', f: (S, c) => { S.s.sd[c.s].cp += 2; } }] },
  peak: { n: 'Пик энергопотребления', w: 5, mk: (S, s) => ({ m: 'Погода резко изменилась, сети работают на пределе.', s }),
    opts: [{ n: 'Закупить электроэнергию', c: { budget: 24 }, d: 'Последствий не будет' }, { n: 'Ограничить промышленность', d: 'Производство за 5 часов будет потеряно', f: (S, c) => { const D = S.s.sd[c.s]; for (const k in D.pp) D.pp[k] = Math.max(-8, D.pp[k] - 4); } }] },
  sound: { n: 'Акустические датчики', w: 6, mk: (S, s) => ({ m: 'Инженеры предлагают развернуть сеть микрофонов в приграничных регионах.', s }),
    opts: [{ n: 'Развернуть сеть', c: { budget: 20 }, d: 'Наблюдение +80% в шести ближайших к границе регионах на 24 ч', f: (S, c) => { own(S, c.s).sort((a, b) => S.e.frontKm[a.id - 1] - S.e.frontKm[b.id - 1]).slice(0, 6).forEach(r => { S.s.reg[r.id - 1].wa = S.s.t + 24 * H; }); } }, { n: 'Отложить', d: 'Без изменений' }] },
  media: { n: 'Съёмка работы ПВО', w: 5, mk: (S, s) => { const l = units(S, s, u => UNIT[u.k].rng > 30); if (!l.length) return null; const u = l[Math.floor(S.r() * l.length)]; return { reg: u.reg, a: u.id, m: `Ролик с работой ${UNIT[u.k].n} набирает просмотры. На кадрах видны ориентиры.` }; },
    opts: [{ n: 'Удалить ролик', c: { cp: 1 }, d: 'Позиция останется скрытой' }, { n: 'Использовать в информационной работе', d: 'Особый ресурс +14, но позиция вскрыта', f: (S, c) => { S.s.sd[c.s].sp += 14; const u = S.obj.get(c.a); if (u) S.spot(u); } }] },
  front: { n: 'Грозовой фронт', w: 6, mk: (S, s) => { const r = anyReg(S, s, r => r.km2); return { reg: r.id, m: `${r.ru}: сформировался мощный грозовой фронт. РЛС и авиация работают хуже.` }; }, go: (S, c) => { const r = S.e.regions[c.reg - 1], w = newStorm(S.e, S.s, () => S.r(), false); w.x = r.lx; w.y = r.ly; w.pw = .85; S.s.wx.push(w); if (S.s.wx.length > 8) S.s.wx.shift(); } },
};

function stopTrains(S, c, h) { for (const T of S.s.trains) if (T.s === c.s && (T.id === c.a || S.e.reg(T.x, T.y) === c.reg)) T.stop = S.s.t + h * H; S.regEv(c.reg, `Движение поездов остановлено на ${h} ч`, 1); }
export const evName = (c) => { const n = EVENTS[c.ev].n; return Array.isArray(n) ? n[c.s] : n; };
export const choiceDefault = c => EVENTS[c.ev].opts.findLastIndex(o => !o.c);

export function eventsHour(S) {
  for (const s of [0, 1]) if (S.r() < .13 * (S.s.opt.ev === 2 ? 2 : 1)) {
    const keys = Object.keys(EVENTS), D = S.s.sd[s];
    const k = pick(keys, k => EVENTS[k].w * (D.mem.le === k ? .1 : 1), () => S.r());
    fireEvent(S, s, k);
  }
}
export function fireEvent(S, s, k) {
  const E = EVENTS[k], q = E.mk(S, s);
  if (!q) return null;
  S.s.sd[s].mem.le = k;
  const c = { id: S.s.id++, ev: k, s, reg: q.reg || 0, a: q.a || 0, m: q.m, t0: S.s.t, t1: S.s.t + 3 * H };
  const R = c.reg && S.e.regions[c.reg - 1], u = c.a && S.obj.get(c.a), x = u?.x ?? R?.lx, y = u?.y ?? R?.ly;
  if (x !== undefined) { c.x = Math.round(x); c.y = Math.round(y); }
  if (c.reg) S.regEv(c.reg, evName(c), 1);
  if (!E.opts) {
    S.log(s, 'v', 1, `${evName(c)}. ${c.m}`, c.x, c.y);
    if (q.both) S.log(1 - s, 'v', 1, `${evName(c)}. ${c.m}`);
    E.go(S, c);
    S.fx.push({ k: 'event', s, id: c.id, vis: q.both ? 3 : 1 << s });
    return c;
  }
  S.s.ch.push(c);
  if (S.s.ctl[s] === 'ai') { applyChoice(S, c, aiPick(S, c)); return c; }
  S.log(s, 'v', 2, `${evName(c)}: требуется решение`, c.x, c.y);
  S.fx.push({ k: 'choice', s, id: c.id, vis: 1 << s });
  return c;
}
export function aiPick(S, c) {
  const D = S.s.sd[c.s], o = EVENTS[c.ev].opts, ok = o.map((q, i) => i).filter(i => !o[i].c || Object.keys(o[i].c).every(k => D[k] > o[i].c[k] * 2.2));
  if (c.ev === 'aid') return D.ammo < 200 ? 0 : D.budget < 150 ? 1 : 2;
  return ok[0] ?? choiceDefault(c);
}
export function applyChoice(S, c, i) {
  const o = EVENTS[c.ev].opts[i];
  if (!o) return { err: 'Нет такого варианта' };
  if (o.c) { const e = S.pay(S.s.sd[c.s], o.c); if (e) return e; }
  S.s.ch = S.s.ch.filter(q => q.id !== c.id);
  o.f?.(S, c);
  if (S.s.ctl[c.s] !== 'ai') S.log(c.s, 'v', 0, `${evName(c)}: ${o.n.toLowerCase()}`, c.x, c.y);
  return null;
}

/** Пакеты поддержки: тратят особый ресурс стороны. */
export const PACKS = [
  { n: 'Боекомплект', d: 'Боекомплект +190', c: 55, f: (S, s) => { S.s.sd[s].ammo += 190; } },
  { n: 'Финансирование', d: 'Бюджет +170', c: 55, f: (S, s) => { S.s.sd[s].budget += 170; } },
  { n: 'Арсенал', d: '+22 ударных БПЛА, +7 крылатых, +2 баллистические ракеты', c: 60, f: (S, s) => { const q = S.s.sd[s].st; q.uav += 22; q.cruise += 7; q.ball += 2; } },
  { n: 'Ремонтный батальон', d: 'Три самых пострадавших объекта +30% состояния', c: 50, f: (S, s) => { S.s.sites.filter(q => q.s === s && q.hp < 95).sort((a, b) => SITE[b.t].val * (100 - b.hp) - SITE[a.t].val * (100 - a.hp)).slice(0, 3).forEach(q => { q.hp = Math.min(100, q.hp + 30); }); S.refreshPower(); } },
  { n: 'Группа ПВО', d: 'ЗРК средней дальности и зенитная установка у самых уязвимых объектов', c: 70, f: (S, s) => { for (const role of ['M', 'G']) { const k = Object.keys(UNIT).filter(k => UNIT[k].side === s && UNIT[k].role === role)[role === 'M' ? 1 : 0], q = weakest(S, s, role); const p = nearSite(S, q, role); S.s.ord.push({ id: S.s.id++, s, k: 'u', key: k, x: p[0], y: p[1], t0: S.s.t, t: S.s.t + 4 * H }); } } },
];
export function packFor(S, s, i) {
  const P = PACKS[i]; if (!P) return { err: 'Нет такого пакета' };
  const e = S.pay(S.s.sd[s], { sp: P.c }); if (e) return e;
  P.f(S, s); S.log(s, 'v', 1, `${s ? 'Стратегический резерв' : 'Пакет поддержки'}: ${P.n.toLowerCase()}`);
  return null;
}

const ROLEW = { L: 3, M: 2.2, S: 1.3, G: .8 };
/** Прикрытие точки своими ЗРК. */
export function protection(S, s, x, y, skip) {
  let p = 0;
  for (const u of S.s.units) {
    if (u.s !== s || u.id === skip) continue;
    const U = UNIT[u.k]; if (!U.rng) continue;
    const m = u.mv || u, r = U.role === 'L' ? 62 : U.rng * .95, d = dist(m.x, m.y, x, y);
    if (d < r) p += ROLEW[U.role] * (1 - .5 * d / r);
  }
  for (const o of S.s.ord) if (o.s === s && o.k === 'u') { const U = UNIT[o.key]; if (U.rng && dist(o.x, o.y, x, y) < U.rng) p += ROLEW[U.role]; }
  return p;
}
/** Самый уязвимый объект стороны с учётом ценности, угрозы и прикрытия. */
export function weakest(S, s, role, noise = .15) {
  let b = null, bs = -1;
  for (const q of S.s.sites) {
    if (q.s !== s || q.hp <= 0) continue;
    const g = S.s.reg[q.reg - 1], hot = g.hit && S.s.t - g.hit < 30 * H ? 1.6 : 1;
    const v = SITE[q.t].val * exposure(S.e, q) * hot / (1 + protection(S, s, q.x, q.y) * (role === 'G' || role === 'S' ? .55 : .8)) * (1 - noise + 2 * noise * S.r());
    if (v > bs) { bs = v; b = q; }
  }
  return b;
}
export function nearSite(S, q, role) {
  const k = kmU(q.y);
  for (let i = 0; i < 24; i++) {
    const a = S.r() * 2 * PI, d = ({ L: 12, M: 6, S: 4, G: 3, R: 14, E: 6 }[role] + S.r() * 6) / k, x = Math.round(q.x + sin(a) * d), y = Math.round(q.y - cos(a) * d);
    if (S.e.side(x, y) === q.s && !S.e.isWater(x, y)) return [x, y];
  }
  return [q.x + 60, q.y + 40];
}
void ARMS;

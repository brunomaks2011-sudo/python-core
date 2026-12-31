// Верхняя, левая и нижняя панели, оповещения. Функции возвращают HTML по текущему состоянию.
import { esc, num, dur, bar, hpCls, dots, plural } from './dom.js';
import { svg } from './icons.js';
import { thumb, photo } from './art.js';
import { SIDES, SITE, SITE_KEYS, UNIT, ROLE, WING, ARMS, ARM_KEYS, AIR, CAT, AMMO_BUY, HELPER_KEEP } from '../sim/catalog.js';
import { level, hhmm, course, HOUR, MIN } from '../sim/sim.js';
import { EVENTS, evName, PACKS } from '../sim/events.js';
import { SPEEDS, speedName } from '../game/session.js';

export const H = HOUR;
const RES_I = { budget: 'budget', ammo: 'ammo', cp: 'cp', sp: 'sp' };
export const resName = (k, side) => ({ budget: 'Бюджет', ammo: 'Боезапас', cp: 'Ком. очки', sp: SIDES[side].spShort }[k]);
/** Цена в виде значков; то, чего не хватает, — красным. */
export function cost(c, D, free) {
  if (free) return '<span class="cost"><span>бесплатно</span></span>';
  const l = Object.entries(c).filter(([k, v]) => v && RES_I[k]);
  return `<span class="cost">${l.length ? l.map(([k, v]) => `<span class="${D && D[k] < v ? 'no' : ''}" title="${{ budget: 'Бюджет', ammo: 'Боекомплект', cp: 'Командные очки', sp: 'Особый ресурс' }[k]}">${svg(RES_I[k])}${num(v)}</span>`).join('') : '<span>без затрат</span>'}</span>`;
}
export const can = (c, D, free) => free || Object.entries(c).every(([k, v]) => !v || D[k] === undefined || D[k] >= v);
export const kills = K => Object.values(K.kill).reduce((a, b) => a + b, 0) - K.kill.decoy;
export const rate = K => { const n = kills(K) + K.leak; return n ? kills(K) / n * 100 : 100; };
const MON = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
export const dateOf = (s, t = s.t) => { const d = new Date((s.t0 + 10800 + t * 5) * 1000); return `${d.getUTCDate()} ${MON[d.getUTCMonth()]}`; };
export const dayN = (s, t = s.t) => Math.floor((s.t0 + 10800 + t * 5) / 86400) - Math.floor((s.t0 + 10800) / 86400) + 1;
export const siteState = (S, q) => {
  const t = S.s.t, L = level(q.hp);
  if (L === 0) return ['Уничтожен', 'x']; if (q.boost > t) return ['Аварийный ремонт', 'info']; if (L === 1) return ['Выведен из строя', 'bad', 'Не работает'];
  if (!q.on) return ['Выключен', 'x']; if (q.t === 'radar' && S.s.reg[q.reg - 1].pw < 40) return ['Без сети, 65%', 'warn'];
  if (L === 2) return ['Повреждён', 'warn']; if (q.cool > t && ['missile', 'uav'].includes(q.t)) return ['Перезаряжается', 'warn']; return ['Работает', 'ok'];
};
export const unitState = (S, u) => {
  const t = S.s.t, U = UNIT[u.k];
  if (u.st === 'move') return ['В пути', 'info']; if (u.st === 'dep') return [`Развёртывание ${dur((u.u - t) / H)}`, 'info']; if (u.st === 'rel') return [`Перезарядка ${dur((u.u - t) / H)}`, 'warn'];
  if (!u.on) return ['Выключено', 'x']; if (U.rng && !u.rd) return ['Нет ракет', 'bad']; if (u.hp < 35) return ['Критическое', 'bad']; if (u.md === 2) return ['Огонь запрещён', 'warn'];
  return ['Готово', 'ok'];
};

/** Знак стороны в верхней строке: нашитый шеврон у Украины, металлический значок у России. */
export const crest = side => side
  ? '<svg viewBox="0 0 50 50" aria-hidden="true"><defs><radialGradient id="bm" cx=".36" cy=".26" r=".95"><stop offset="0" stop-color="#f6eac0"/><stop offset=".42" stop-color="#b99c55"/><stop offset="1" stop-color="#57451a"/></radialGradient><clipPath id="bc"><circle cx="25" cy="25" r="17.500"/></clipPath></defs><circle cx="25" cy="25" r="24" fill="url(#bm)"/><circle cx="25" cy="25" r="19.800" fill="#3b2f12"/><g clip-path="url(#bc)"><path d="M0 0h50v19.200H0z" fill="#f1f0ea"/><path d="M0 19.200h50v11.600H0z" fill="#2a4fa8"/><path d="M0 30.800h50V50H0z" fill="#c62e22"/><ellipse cx="20" cy="11" rx="19" ry="11" fill="#fff" fill-opacity=".24"/></g></svg>'
  : '<svg viewBox="0 0 42 31" aria-hidden="true"><defs><pattern id="wv" width="2.400" height="2.400" patternUnits="userSpaceOnUse"><path d="M0 0h1.200v1.200H0zM1.200 1.200h1.200v1.200H1.200z" fill="#000" fill-opacity=".14"/></pattern></defs><rect x=".5" y=".5" width="41" height="30" rx="2" fill="#23261c"/><path d="M3 3h36v12.500H3z" fill="#2c73c9"/><path d="M3 15.500h36V28H3z" fill="#f4c82a"/><path d="M3 3h36v25H3z" fill="url(#wv)"/><rect x="1.700" y="1.700" width="38.600" height="27.600" rx="1.200" fill="none" stroke="#f0ecd8" stroke-opacity=".62" stroke-width=".9" stroke-dasharray="2.300 1.400"/></svg>';

const facts = A => { const S = A.S, s = S.s, t = s.tr[A.me], hot = t.filter(q => q.st === 'l' && q.cl).length; return { S, s, D: s.sd[A.me], p0: S.pot(A.me), p1: S.pot(1 - A.me), hot, more: t.length - hot, r: rate(s.sd[A.me].k), en: S.energy(A.me), left: s.opt.hours ? s.opt.hours - S.hour : 0 }; };
const note = (A, f) => A.duo ? (A.duo.left > 0 ? `ход: ${Math.floor(A.duo.left / 60)}:${String(Math.floor(A.duo.left % 60)).padStart(2, '0')}` : 'смена хода') : f.left > 0 ? `осталось ${dur(f.left)}` : f.s.opt.hours ? 'срок вышел' : f.S.isNight() ? 'ночь' : 'светлое время';
const brand = A => `<div class="brand"><span class="patch">${crest(A.me)}</span><div><h1>AIR DEFENSE COMMAND</h1><p>${A.me ? SIDES[1].forceS : SIDES[0].force}</p></div></div>`;
const clock = (A, f) => `<div class="clock"><b class="num">${hhmm(f.s)}</b><span><i>${dateOf(f.s)}, день ${dayN(f.s)}</i><br>${note(A, f)}</span></div>`;
function speed(A) {
  const ses = A.ses;
  return `<div class="speed" role="group" aria-label="Время"><button class="pz ${ses.paused ? 'on' : ''}" data-do="pause" title="${ses.paused ? 'Продолжить' : 'Пауза'} (пробел)" aria-label="${ses.paused ? 'Продолжить' : 'Пауза'}">${svg(ses.paused ? 'play' : 'pause')}</button>${SPEEDS.map(v => `<button class="sp ${!ses.paused && ses.speed === v && !ses.skip ? 'on' : ''}" data-do="speed" data-v="${v}" title="Скорость ${speedName(v)}" aria-label="Скорость ${speedName(v)}">${speedName(v)}</button>`).join('')}${ses.net ? '' : `<button class="ff ${ses.skip ? 'on' : ''}" data-do="ff" title="Перемотать до ближайшего важного события (F)" aria-label="Перемотать до события">${svg('ff')}</button>`}</div>`;
}
const tools = A => `<div class="tools">${A.S.s.opt.sb ? `<button class="d swap" data-do="swap" title="Сменить сторону: играть за ${A.me ? 'Украину' : 'Россию'}" aria-label="Сменить сторону: играть за ${A.me ? 'Украину' : 'Россию'}">${svg('swap')}${crest(1 - A.me)}<span>Сменить сторону</span></button>` : ''}<button class="ib d" data-do="dlg" data-n="stats" title="Статистика" aria-label="Статистика">${svg('chart')}</button><button class="ib d" data-do="mute" title="Звук" aria-label="${A.cfg.mute ? 'Включить звук' : 'Выключить звук'}">${svg(A.cfg.mute ? 'mute' : 'sound')}</button><button class="ib" data-do="dlg" data-n="menu" title="Меню (Esc)" aria-label="Меню">${svg('menu')}</button></div>`;
const seen = f => `${f.hot}${f.more > 0 ? `<span class="mut"> +${f.more}</span>` : ''}`;

export function topHtml(A) { const f = facts(A); return A.me ? topRu(A, f) : topUa(A, f); }
function topUa(A, f) {
  return `${brand(A)}${clock(A, f)}${speed(A)}
  <div class="stats"><button class="stat duel" data-do="dlg" data-n="stats" title="Оперативный потенциал: свой и противника. Открыть статистику"><small><span>Наш потенциал</span><span>Противник</span></small><span class="row"><b class="num ${f.p0 < 60 ? 'warn' : ''}">${f.p0.toFixed(0)}%</b><span class="tug">${bar(f.p0)}${bar(f.p1)}</span><b class="num">${f.p1.toFixed(0)}%</b></span></button>
  <button class="stat opt opt3" data-do="dlg" data-n="stats"><small>Перехват</small><b class="num ${f.r < 60 ? 'warn' : ''}">${f.r.toFixed(0)}%</b></button><button class="stat opt2 opt" data-do="mapmode" data-v="${A.view.mapMode === 'power' ? 'std' : 'power'}" title="Показать энергоснабжение на карте"><small>Энергия</small><b class="num ${f.en < 60 ? 'bad' : f.en < 85 ? 'warn' : ''}">${f.en.toFixed(0)}%</b></button>
  <button class="stat opt" data-do="overview"><small>Цели в воздухе</small><b class="num ${f.hot ? 'warn' : ''}">${seen(f)}</b></button></div>${tools(A)}`;
}
/** Шкала стрелочного прибора: деления через 5%, красный сектор до порога поражения. */
const face = lim => {
  const P = (v, r) => { const t = (-48 + .96 * v - 90) * Math.PI / 180; return `${(58 + r * Math.cos(t)).toFixed(1)} ${(63 + r * Math.sin(t)).toFixed(1)}`; };
  return `<svg viewBox="0 0 116 50" aria-hidden="true"><path d="M${P(0, 45)}A45 45 0 0 1 ${P(100, 45)}" fill="none" stroke="#23261f" stroke-width="1.200"/>${lim ? `<path d="M${P(0, 48.500)}A48.500 48.500 0 0 1 ${P(lim, 48.500)}" fill="none" stroke="#c8281e" stroke-width="4"/>` : ''}<path d="${Array.from({ length: 21 }, (_, i) => `M${P(i * 5, 45)}L${P(i * 5, i % 5 ? 49 : 53)}`).join('')}" stroke="#23261f" stroke-width="1.100"/>${[0, 50, 100].map(v => { const [x, y] = P(v, 35.500).split(' '); return `<text x="${x}" y="${+y + 4}">${v}</text>`; }).join('')}</svg>`;
};
const gauge = (v, lim, n, tip) => `<button class="ga" data-do="dlg" data-n="stats" title="${tip}"><span class="w">${face(lim)}<i class="nd" style="transform:rotate(${(-48 + .96 * Math.max(0, Math.min(100, v))).toFixed(1)}deg)"></i><i class="hub"></i></span><small>${n} <span class="num">${v.toFixed(0)}%</span></small></button>`;
function topRu(A, f) {
  const s = f.s, me = A.me, al = s.reg.reduce((m, g, i) => A.view.D.regions[i].side === me && g.al > m[0] ? [g.al, i + 1] : m, [0, 0]), ch = s.ch.some(c => c.s === me && EVENTS[c.ev].opts), go = al[0] ? `data-do="alarm" data-id="${al[1]}"` : 'data-do="threat"';
  const lamp = (n, on, act, tip) => `<button class="${on}" ${act} title="${tip}" aria-label="${n}: ${on ? 'горит' : 'не горит'}">${n}</button>`;
  return `${brand(A)}${clock(A, f)}${speed(A)}
  <div class="gauges">${gauge(f.p0, s.opt.lim, 'Наш потенциал', 'Оперативный потенциал своей стороны. Открыть статистику')}${gauge(f.p1, s.opt.lim, 'Противник', 'Оперативный потенциал противника. Открыть статистику')}</div>
  <div class="ann" role="group" aria-label="Световое табло">${lamp('ТРЕВОГА', al[0] ? 'on bl' : '', go, 'Воздушная тревога: показать регион')}${lamp('РАКЕТЫ', al[0] >= 2 ? 'on' : '', go, 'Ракетная опасность')}${lamp('БАЛЛИСТИКА', al[0] === 3 ? 'on bl' : '', go, 'Баллистическая угроза')}${lamp('ЭНЕРГИЯ', f.en < 70 ? 'on y' : '', `data-do="mapmode" data-v="${A.view.mapMode === 'power' ? 'std' : 'power'}"`, 'Энергоснабжение ниже 70%: показать на карте')}${lamp('БОЕЗАПАС', !s.opt.free && f.D.ammo < 60 ? 'on y' : '', 'data-do="tabL" data-v="res"', 'Боекомплект на исходе: открыть ресурсы')}${lamp('РЕШЕНИЕ', ch ? 'on g' : '', ch ? 'data-do="chMin"' : 'data-do="tabD" data-v="note"', 'Событие ждёт решения штаба')}</div>
  <div class="stats"><button class="stat opt" data-do="overview"><small>Цели</small><b class="num">${f.hot}</b></button></div>${tools(A)}`;
}

// ───────────────────────── левая панель ─────────────────────────
export function resHtml(A) {
  const S = A.S, D = S.s.sd[A.me], I = S.income(A.me), f = S.s.opt.free;
  const c = (k, v, i) => `<button data-do="tabL" data-v="res" class="${!f && v < { budget: 40, ammo: 60, cp: 3, sp: 0 }[k] ? 'low' : ''}" title="${{ budget: 'Бюджет: закупки, ремонт и строительство', ammo: 'Боекомплект: перезарядка ЗРК и истребителей', cp: 'Командные очки: удары, действия в регионах', sp: SIDES[A.me].sp + ': пакеты поддержки и лучшая техника' }[k]}"><small>${resName(k, A.me)}</small><b class="num">${num(Math.floor(v))}</b><i class="num">+${i < 10 ? i.toFixed(1).replace('.', ',') : num(i)}/ч</i></button>`;
  let h = c('budget', D.budget, I.budget) + c('ammo', D.ammo, I.ammo) + c('cp', D.cp, I.cp) + c('sp', D.sp, I.sp);
  if (A.me) { const q = facts(A); h += `<button class="w" data-do="overview" title="Цели на сопровождении"><small>Цели в воздухе</small><b class="num">${q.hot}</b></button><button class="w" data-do="dlg" data-n="stats" title="Доля перехваченных целей"><small>Перехват</small><b class="num ${q.r < 60 ? 'bad' : ''}">${q.r.toFixed(0)}%</b></button><button class="w" data-do="mapmode" data-v="${A.view.mapMode === 'power' ? 'std' : 'power'}" title="Показать энергоснабжение на карте"><small>Энергия</small><b class="num ${q.en < 60 ? 'bad' : ''}">${q.en.toFixed(0)}%</b></button>`; }
  return h;
}
export function tabsL(A) {
  const L = [['eq', 'Техника', 'rig'], ['obj', 'Объекты', 'site'], ['units', 'Войска', 'users'], ['res', 'Ресурсы', 'box']];
  return L.map(([k, n, i]) => `<button role="tab" aria-selected="${A.tabL === k}" data-do="tabL" data-v="${k}">${svg(i)}<span>${n}</span></button>`).join('');
}
export function leftHtml(A) { return { eq: eqTab, obj: objTab, units: unitsTab, res: resTab }[A.tabL](A); }

function eqTab(A) {
  const S = A.S, s = S.s, me = A.me, D = s.sd[me], free = s.opt.free, own = {}, ord = {};
  for (const u of s.units) if (u.s === me) own[u.k] = (own[u.k] || 0) + 1; for (const w of s.wings) if (w.s === me) own[w.k] = (own[w.k] || 0) + 1; for (const o of s.ord) if (o.s === me) ord[o.key] = (ord[o.key] || 0) + 1;
  const sel = A.sel?.t === 'kind' ? A.sel.key : '';
  const row = (k, U, line, c, go) => { const ok = can(c, D, free); return `<div class="eq ${sel === k ? 'sel' : ''}" data-k="${k}"><button class="m" data-do="kind" data-key="${k}">${thumb(k, me)}<span class="t"><b>${U.n}</b><span>${line}</span>${cost(c, D, free)}<span>${own[k] ? `в строю ${own[k]}` : 'нет в строю'}${ord[k] ? `, <span class="info" style="display:inline">в пути ${ord[k]}</span>` : ''}</span></span></button><button class="go" data-do="${go}" data-key="${k}" ${ok ? '' : 'disabled'} title="${ok ? 'Развернуть на карте' : 'Не хватает ресурсов'}" aria-label="Развернуть ${U.n}">${svg('plus')}</button></div>`; };
  let h = '';
  for (const r of 'LMSGRE') { const l = Object.values(UNIT).filter(u => u.side === me && u.role === r); h += `<h3 class="grp">${ROLE[r].n}<span>${l.reduce((m, u) => m + (own[u.key] || 0), 0)} в строю</span></h3>` + l.map(u => row(u.key, u, u.rng ? `${u.rng} км, ${u.ch} ${plural(u.ch, 'канал', 'канала', 'каналов')}` : u.ew ? `подавление ${u.ew} км` : `обзор ${u.det} км`, { budget: u.cost, sp: u.sp }, 'deploy')).join(''); }
  const W = Object.values(WING).filter(w => w.side === me);
  h += `<h3 class="grp">Эскадрильи<span>на аэродромы</span></h3>` + W.map(w => row(w.key, w, w.kind === 'fighter' ? `${w.size} машин, перехват ${w.reach} км` : w.kind === 'strike' ? `${w.size} машин, по ${w.load} ракеты` : `обзор ${w.det} км`, { budget: w.cost, sp: w.sp }, 'kind')).join('');
  h += `<h3 class="grp">Беспилотники и ракеты<span>на складах</span></h3>` + ARM_KEYS.map(k => `<div class="eq ${sel === k ? 'sel' : ''}" data-k="${k}"><button class="m" data-do="kind" data-key="${k}">${thumb(k, me)}<span class="t"><b>${ARMS[k].names[me]}</b><span>${AIR[k].n}, ${AIR[k].v} км/ч</span><span>${free ? 'без ограничений' : `готово ${D.st[k]}`}, приоритет ${D.prod[k]}</span></span></button><button class="go" data-do="${k === 'recon' ? 'recon' : 'raid'}" data-key="${k}" title="${k === 'recon' ? 'Отправить на разведку' : 'Спланировать удар'}" aria-label="${k === 'recon' ? 'Отправить на разведку' : 'Спланировать удар'}">${svg(k === 'recon' ? 'eye' : 'target')}</button></div>`).join('');
  return h;
}

const ic = (icon, cls) => `<span class="ic ${cls}">${svg(icon)}</span>`;
function objTab(A) {
  const S = A.S, s = S.s, me = A.me, foe = A.objSide === 1, tp = A.objType || '';
  const l = s.sites.filter(q => (foe ? q.s !== me && (q.kn || A.view.O.reveal) : q.s === me) && (!tp || q.t === tp));
  const all = s.sites.filter(q => foe ? q.s !== me && q.kn : q.s === me), cnt = t => { const a = all.filter(q => q.t === t); return `${a.filter(q => (foe ? q.kh : q.hp) >= 35).length}/${a.length}`; };
  const pr = q => foe ? -SITE[q.t].val * 10 - q.kh / 100 : (q.hp < 99 ? -1000 + q.hp : 0) - SITE[q.t].val;
  l.sort((a, b) => pr(a) - pr(b) || a.id - b.id);
  const ops = [['', `Все типы (${all.length})`], ...SITE_KEYS.map(t => [t, `${t === 'radar' ? 'РЛС' : SITE[t].n} (${cnt(t)})`])];
  let h = `<div class="sec stack"><div class="seg" role="group" aria-label="Чьи объекты"><button data-do="objSide" data-v="0" aria-pressed="${!foe}">Свои</button><button data-do="objSide" data-v="1" aria-pressed="${foe}">Противник, известные</button></div><select data-in="objType" aria-label="Тип объекта">${ops.map(([v, n]) => `<option value="${v}" ${v === tp ? 'selected' : ''}>${n}</option>`).join('')}</select>${foe ? `<button class="btn" data-do="recon" style="width:100%">${svg('eye')}Отправить разведчик</button>` : ''}</div>`;
  h += l.slice(0, 130).map(q => { const hp = foe ? q.kh : q.hp, st = foe ? [['Уничтожен', 'x'], ['Не работает', 'bad'], ['Повреждён', 'warn'], ['Действует', 'ok']][level(hp)] : siteState(S, q);
    return `<button class="it ${A.sel?.id === q.id ? 'sel' : ''}" data-k="q${q.id}" data-do="sel" data-t="site" data-id="${q.id}" data-go="1">${thumb(q.t, q.s, 1, hp <= 0 ? 'x' : '')}<div><b>${SITE[q.t].s} «${q.nm}»</b><span class="sub">${A.spot(q)}</span></div><div class="r"><span class="${st[1]}">${st[2] || st[0]}</span>${bar(hp, hpCls(hp))}</div></button>`; }).join('') || `<p class="empty">Объектов этого типа пока не обнаружено. Отправьте разведывательный БПЛА: он вскроет цели вдоль маршрута.</p>`;
  if (!foe) h += `<h3 class="grp">Построить новый объект<span>2 ком. очка</span></h3>` + SITE_KEYS.map(t => { const c = { budget: Math.round(170 * SITE[t].cost), cp: 2 }; return `<button class="it" data-k="b${t}" data-do="build" data-key="${t}" ${can(c, s.sd[me], s.opt.free) ? '' : 'disabled'}>${thumb(t, me, 1)}<div><b>${SITE[t].n}</b><span class="sub">${SITE[t].info}</span></div><div class="r">${cost(c, s.sd[me], s.opt.free)}</div></button>`; }).join('');
  return h;
}

function unitsTab(A) {
  const S = A.S, s = S.s, me = A.me, U = s.units.filter(u => u.s === me), f = A.uFilt || '';
  const bad = u => u.st !== 'ok' || !u.on || u.hp < 70 || (UNIT[u.k].ready && u.rd < UNIT[u.k].ready * .4);
  const md = U.filter(u => UNIT[u.k].rng), all = m => md.length && md.every(u => u.md === m);
  let h = `<div class="sec stack"><select data-in="uFilt" aria-label="Фильтр подразделений">${[['', `Все подразделения (${U.length})`], ['bad', `Требуют внимания (${U.filter(bad).length})`], ...Object.entries(ROLE).map(([k, r]) => [k, `${r.s} (${U.filter(u => UNIT[u.k].role === k).length})`])].map(([v, n]) => `<option value="${v}" ${f === v ? 'selected' : ''}>${n}</option>`).join('')}</select><div class="fld"><span>Режим огня для всех ЗРК</span><div class="seg">${['Свободно', 'Экономно', 'Молчать'].map((n, i) => `<button data-do="cmd" data-c='{"k":"modeAll","m":${i}}' aria-pressed="${all(i)}">${n}</button>`).join('')}</div></div></div>`;
  const L = U.filter(u => !f || (f === 'bad' ? bad(u) : UNIT[u.k].role === f)).sort((a, b) => 'LMSGRE'.indexOf(UNIT[a.k].role) - 'LMSGRE'.indexOf(UNIT[b.k].role) || a.id - b.id);
  let r0 = '';
  for (const u of L) {
    const K = UNIT[u.k], st = unitState(S, u);
    if (K.role !== r0) { r0 = K.role; h += `<h3 class="grp" data-k="g${r0}">${ROLE[r0].s}<span>${L.filter(q => UNIT[q.k].role === r0).length}</span></h3>`; }
    h += `<button class="it ${A.sel?.id === u.id ? 'sel' : ''}" data-k="u${u.id}" data-do="sel" data-t="unit" data-id="${u.id}" data-go="1">${thumb(u.k, me, 0, u.on ? '' : 'x')}<div><b>${u.nm}</b><span class="sub">${A.spot(u)}</span></div><div class="r"><span class="${st[1]}">${st[0]}</span>${K.ready ? `<span class="num">${u.rd}/${K.ready}</span>` : bar(u.hp, hpCls(u.hp))}</div></button>`;
  }
  if (!L.length) h += `<p class="empty">Подходящих подразделений нет.</p>`;
  if (!f) {
    const W = s.wings.filter(w => w.s === me), F = s.air.filter(a => a.s === me && a.w), O = s.ord.filter(o => o.s === me), T = s.trains.filter(q => q.s === me);
    h += `<h3 class="grp" data-k="gw">Авиация<span>${W.reduce((m, w) => m + w.rdy, 0)} готовы к вылету</span></h3>` + W.map(w => { const b = S.obj.get(w.b), n = F.filter(a => a.w === w.id).reduce((m, a) => m + a.n, 0); return `<button class="it" data-k="w${w.id}" data-do="sel" data-t="site" data-id="${w.b}" data-go="1">${thumb(w.k, me, 0, w.rdy ? '' : 'x')}<div><b>${w.nm}</b><span class="sub">Аэродром «${b?.nm}»</span></div><div class="r"><span class="${w.rdy ? 'ok' : 'warn'}">${w.rdy} из ${w.n} готовы</span>${n ? `<span class="info">${n} в воздухе</span>` : ''}</div></button>`; }).join('');
    if (O.length) h += `<h3 class="grp" data-k="go">В доставке<span>${O.length}</span></h3>` + O.map(o => { const K = UNIT[o.key] || WING[o.key]; return `<div class="it" data-k="o${o.id}">${thumb(o.key, me, 0, 'x')}<div><b>${K.n}</b><span class="sub">${S.where(o.x, o.y)}, через ${dur((o.t - s.t) / H)}</span></div><div class="r"><button class="ib" data-do="cmd" data-c='{"k":"cancel","id":${o.id}}' title="Отменить, вернуть 80%" aria-label="Отменить доставку">${svg('close')}</button></div></div>`; }).join('');
    if (T.length) h += `<h3 class="grp" data-k="gt">Эшелоны<span>${T.length}</span></h3>` + T.map(q => `<button class="it" data-k="t${q.id}" data-do="focus" data-x="${q.x | 0}" data-y="${q.y | 0}">${ic('train', '')}<div><b>${q.c === 'ammo' ? 'Боекомплект' : 'Материалы'} +${q.v}</b><span class="sub">${S.where(S.obj.get(q.a)?.x || q.x, S.obj.get(q.a)?.y || q.y)} → ${S.where(S.obj.get(q.b)?.x || q.x, S.obj.get(q.b)?.y || q.y)}</span></div><div class="r"><span class="${q.stop > s.t ? 'warn' : 'info'}">${q.stop > s.t ? 'стоит' : 'в пути'}</span></div></button>`).join('');
  }
  return h;
}

export const AUTO = [['air', 'Перехват авиацией', 'Штаб сам поднимает истребители и ДРЛО'], ['sup', 'Снабжение', 'Эшелоны, пакеты поддержки и закупка боекомплекта'], ['rep', 'Ремонт', 'Бригады сами выбирают самые важные объекты'], ['pvo', 'Расстановка ПВО', `Помощник переставляет ЗРК и закупает новые, когда бюджет выше ${HELPER_KEEP}`], ['strike', 'Ударные операции', 'Помощник планирует удары сам'], ['ci', 'Контрразведка', 'Постоянный поиск скрытых площадок']];
/** Кнопка срочной закупки: в «Ресурсах» и в сводке, когда боезапас на исходе. */
export const ammoBtn = D => `<button class="btn" style="width:100%;margin-top:12px" data-do="cmd" data-c='{"k":"ammo"}' data-ok="Боекомплект закуплен" ${can(AMMO_BUY.cost, D) ? '' : 'disabled'}>${svg('ammo')}Закупить боекомплект +${AMMO_BUY.n} ${cost(AMMO_BUY.cost, D)}</button>`;
function resTab(A) {
  const S = A.S, s = S.s, me = A.me, D = s.sd[me], I = S.income(me), free = s.opt.free, W = ARM_KEYS.reduce((m, k) => m + D.prod[k], 0) || 1, f = v => v.toFixed(1).replace('.', ',');
  const fac = s.sites.filter(q => q.s === me && q.t === 'factory'), reg = I.reg * 100;
  return `<div class="sec"><h3>Поступления в час</h3><dl class="kv num"><dt>Бюджет</dt><dd>+${f(I.budget)}</dd><dt>Боекомплект</dt><dd>+${f(I.ammo)}</dd><dt>Командные очки</dt><dd>+${f(I.cp)}</dd><dt>${SIDES[me].sp}</dt><dd>+${f(I.sp)}</dd><dt>Вклад регионов</dt><dd class="${reg < 75 ? 'warn' : ''}">${reg.toFixed(0)}% от полного</dd><dt>Заводы в работе</dt><dd>${fac.filter(q => q.hp >= 35).length} из ${fac.length}</dd></dl>${free ? '' : ammoBtn(D)}</div>
  <div class="sec"><h3>Производство <span>мощность ${f(I.pp)}/ч</span></h3>${ARM_KEYS.map(k => { const p = I.pp * D.prod[k] / W / (ARMS[k].pp * (1 - .08 * S.up(me, 'str'))); return `<div class="mini-it"><span>${ARMS[k].names[me]}<small>${D.prod[k] ? `1 шт. за ${dur(1 / p)}` : 'не выпускается'}</small></span><b class="num">${free ? '∞' : D.st[k]}</b><span class="r row"><button class="ib" data-do="prod" data-key="${k}" data-v="-1" ${D.prod[k] ? '' : 'disabled'} aria-label="Меньше: ${ARMS[k].names[me]}">${svg('minus')}</button><span class="pips">${dots(D.prod[k], 5)}</span><button class="ib" data-do="prod" data-key="${k}" data-v="1" ${D.prod[k] < 5 ? '' : 'disabled'} aria-label="Больше: ${ARMS[k].names[me]}">${svg('plus')}</button></span></div>`; }).join('')}</div>
  <div class="sec"><h3>Ремонтные бригады <span>${D.crews} из 14</span></h3><p class="note">Занято ${s.sites.filter(q => q.s === me && q.cr).reduce((m, q) => m + q.cr, 0)}. Повреждённых объектов: ${s.sites.filter(q => q.s === me && q.hp < 99).length}.</p><button class="btn" style="width:100%;margin-top:9px" data-do="cmd" data-c='{"k":"crew"}' ${can({ budget: 90, cp: 2 }, D, free) && D.crews < 14 ? '' : 'disabled'}>${svg('wrench')}Сформировать бригаду ${cost({ budget: 90, cp: 2 }, D, free)}</button></div>
  <div class="sec"><h3>${SIDES[me].sp} <span>накоплено ${num(D.sp)}</span></h3>${PACKS.map((p, i) => `<button class="mini-it" data-do="cmd" data-c='{"k":"pack","i":${i}}' ${free || D.sp >= p.c ? '' : 'disabled'}><span>${p.n}<small>${p.d}</small></span>${cost({ sp: p.c }, D, free)}</button>`).join('')}</div>
  <h3 class="grp">Автоматика штаба</h3>${AUTO.map(([k, n, d]) => `<button class="sw" role="switch" aria-checked="${!!D.auto[k]}" data-do="cmd" data-c='{"k":"auto","key":"${k}","v":${D.auto[k] ? 0 : 1}}'><i></i><span><b>${n}</b><small>${d}</small></span></button>`).join('')}`;
}

// ───────────────────────── нижняя панель ─────────────────────────
export const DTABS = [['log', 'Журнал<span class="w"> событий</span>'], ['note', 'Уведомления'], ['hist', 'История<span class="w"> обнаружений</span>'], ['sys', 'Системные<span class="w"> сообщения</span>']];
export function tabsD(A) { const n = A.unread; return DTABS.map(([k, t]) => `<button role="tab" aria-selected="${A.tabD === k}" data-do="tabD" data-v="${k}">${t}${k === 'note' && n ? `<em>${n}</em>` : ''}</button>`).join(''); }
const RESN = { k: ['сбит', 'ok'], n: ['подавлен РЭБ', 'ok'], i: ['поразил цель', 'bad'], m: ['ушёл', 'mut'], g: ['ложная отметка', 'mut'], l: ['потерян', 'warn'] };
export const trackName = (S, t, side) => !t.cl ? 'Неизвестный объект' : t.cl === 1 ? CAT[AIR[t.k]?.cat] || 'Воздушная цель' : t.k === 'strike' || t.k === 'fighter' || t.k === 'awacs' ? AIR[t.k].n : S.armName(1 - side, t.k);
export function dockHtml(A) {
  const S = A.S, s = S.s, D = s.sd[A.me], T = A.tabD;
  if (T === 'hist') {
    const live = s.tr[A.me].slice().reverse(), old = D.hist.slice(-90).reverse();
    if (!live.length && !old.length) return `<p class="empty">Контактов ещё не было. Здесь появится каждый обнаруженный объект: время, район, класс и исход.</p>`;
    const row = (t, at, code, nm, cls, res, d) => `<tr data-k="h${t.c}" ${at}><td>${code}<small>${hhmm(s, t.t0)}</small></td><td>${nm}<small>${S.regName(t.rg) || 'над морем'}</small></td><td class="${cls}">${res}<small>${dur(d / H)}</small></td></tr>`;
    return `<table class="hist num"><thead><tr><th>Код</th><th>Объект и район</th><th>Исход</th></tr></thead><tbody>${live.slice(0, 60).map(t => row(t, `data-do="sel" data-t="track" data-id="${t.a}" data-go="1"`, `<b>${t.c}</b>`, trackName(S, t, A.me), t.st === 'x' ? 'warn' : 'info', t.st === 'x' ? 'потерян' : 'в воздухе', s.t - t.t0)).join('')}${old.map(t => row(t, `data-do="focus" data-x="${t.x}" data-y="${t.y}"`, t.c, t.cl ? trackName(S, t, A.me) : 'Не опознан', RESN[t.r]?.[1] || '', RESN[t.r]?.[0] || '', t.t1 - t.t0)).join('')}</tbody></table>`;
  }
  const f = { log: q => 'deh'.includes(q.c), note: q => q.v >= 2 || q.c === 'v' || q.c === 'm', sys: q => q.c === 's' }[T];
  const l = []; for (let i = D.log.length - 1; i >= 0 && l.length < 80; i--) if (f(D.log[i])) l.push(D.log[i]);
  if (!l.length) return `<p class="empty">${{ log: 'Пока тихо. Обнаружения, перехваты и попадания появятся здесь.', note: 'Важных уведомлений нет.', sys: 'Сообщений снабжения и связи пока нет.' }[T]}</p>`;
  return l.map((q, i) => { const c = `ln v${q.v} ${q.c === 'e' && !q.v ? 'good' : ''}`, b = `<time>${hhmm(s, q.t)}</time><span>${esc(q.m)}</span>`; return q.x === undefined ? `<div class="${c}" data-k="${q.t}-${q.m.length}-${i}">${b}</div>` : `<button class="${c}" data-k="${q.t}-${q.m.length}-${i}" data-do="${q.id && S.obj.has(q.id) ? 'sel' : 'focus'}" data-t="${S.obj.get(q.id)?.k && UNIT[S.obj.get(q.id).k] ? 'unit' : 'site'}" data-id="${q.id || 0}" data-go="1" data-x="${q.x}" data-y="${q.y}">${b}</button>`; }).join('');
}

// ───────────────────────── оповещения ─────────────────────────
export function centerHtml(A) {
  const S = A.S, s = S.s, me = A.me, on = s.reg.map((g, i) => [g.al, i + 1]).filter(q => q[0] && A.view.D.regions[q[1] - 1].side === me).sort((a, b) => b[0] - a[0]);
  let h = '';
  if (on.length) {
    const L = on[0][0], n = on.filter(q => q[0] === L), nm = n.slice(0, 3).map(q => A.view.D.regions[q[1] - 1].ru.replace(' область', '').replace('Республика ', '')).join(', ');
    h += `<button class="alarm ${L === 1 ? 'l1' : ''}" data-k="alarm" data-do="alarm" data-id="${n[0][1]}">${svg('bell')}<div>${L === 3 ? 'Баллистическая угроза' : L === 2 ? 'Ракетная опасность' : 'Воздушная тревога'}<br><span>${nm}${on.length > 3 ? ` и ещё ${on.length - Math.min(3, n.length)}` : ''}</span></div></button>`;
  }
  if (A.netEnd) h += `<section class="card" data-k="nend"><header>${svg('users')}${esc(A.netEnd)}</header><p>Партию можно закончить против компьютера: он примет командование стороной соперника.</p><div class="opts"><button data-do="netAi"><b>Продолжить против ИИ</b></button><button data-do="home"><b>В главное меню</b></button></div></section>`;
  else if (A.netWait) h += toast({ c: 'warn', id: 'nwait', h: A.netWait, m: 'Партия продолжится, как только связь восстановится.' });
  if (A.brief) h += `<section class="card" data-k="brief">${photo(me ? 's400' : 'patriot', me)}<header>${svg('flag')}${esc(A.brief.h)}</header><p>${esc(A.brief.m)}</p><div class="go1"><button class="btn pri" data-do="go">${svg('play')}Начать</button><small>Пробел ставит и снимает паузу</small></div></section>`;
  const chs = s.ch.filter(c => c.s === me && EVENTS[c.ev].opts).sort((a, b) => a.t1 - b.t1);
  for (const c of chs.slice(0, 1)) {
    const E = EVENTS[c.ev], D = s.sd[me];
    h += `<section class="card${A.chMin ? ' min' : ''}" data-k="ch${c.id}">${evPhoto(c.ev, me)}<header>${svg('bell')}${evName(c)}<span class="num">${dur((c.t1 - s.t) / H)}</span><button class="ib" data-do="chMin" aria-expanded="${!A.chMin}" title="${A.chMin ? 'Развернуть решение' : 'Свернуть решение'}" aria-label="${A.chMin ? 'Развернуть решение' : 'Свернуть решение'}">${svg(A.chMin ? 'down' : 'up')}</button></header>`;
    if (!A.chMin) h += `<p>${esc(c.m)}</p><div class="opts">${E.opts.map((o, i) => `<button data-do="choice" data-id="${c.id}" data-i="${i}" ${can(o.c || {}, D, s.opt.free) ? '' : 'disabled'}><b>${o.n}</b>${o.c ? cost(o.c, D, s.opt.free) : ''}<small>${o.d || ''}</small></button>`).join('')}</div>${chs.length > 1 ? `<p class="more">Ждут решения: ещё ${chs.length - 1}</p>` : ''}`;
    h += '</section>';
  }
  return h + A.toasts.map(toast).join('');
}
/** Снимок к событию штаба. */
const EVP = { grid: ['power', 1], rail: ['hub', 1], leak: ['hq', 1], aid: ['depot', 1], fund: [['mvg', 'mog']], solar: ['radar', 1], train: [['patriot', 's400']], defect: ['factory', 1], sat: ['recon'], fire: ['power', 1], flood: ['hub', 1], spy: ['covert', 1], intel: ['hq', 1], crew: ['factory', 1], peak: ['power', 1], sound: [['trml', 'nebo']], media: ['missile', 1], front: ['radar', 1] };
const evPhoto = (ev, me) => { const p = EVP[ev]; return p ? photo(Array.isArray(p[0]) ? p[0][me] : p[0], me, p[1]) : ''; };
/** Короткое сообщение поверх карты. */
export const toast = t => `<div class="toast ${t.c}" data-k="t${t.id}" role="status">${svg({ good: 'check', bad: 'bell', warn: 'bell' }[t.c] || 'list')}<div>${t.h ? `<b>${esc(t.h)}</b>` : ''}${esc(t.m)}</div></div>`;
export function navHtml(A) {
  const n = A.S.s.tr[A.me].filter(t => t.st === 'l' && t.cl).length, on = A.sheet;
  return [['left', 'eq', 'rig', 'Техника'], ['left', 'obj', 'site', 'Объекты'], ['left', 'units', 'users', 'Войска'], ['dock', '', 'list', 'Журнал', A.unread], ['right', '', 'eye', 'Обстановка', n]].map(([p, t, i, m, b]) => `<button data-do="sheet" data-p="${p}" data-v="${t}" class="${on === p && (!t || A.tabL === t) ? 'on' : ''}">${svg(i)}<span>${m}</span>${b ? `<em>${b > 99 ? '99' : b}</em>` : ''}</button>`).join('');
}
export { course, MIN };

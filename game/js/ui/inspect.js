// Правая панель: сведения, характеристики, состояние и действия для выбранного объекта; планирование ударов.
import { esc, num, dur, bar, hpCls, plural } from './dom.js';
import { svg } from './icons.js';
import { thumb, photo } from './art.js';
import { cost, can, siteState, unitState, trackName, ammoBtn, H } from './hud.js';
import { SIDES, SITE, UNIT, ROLE, WING, ARMS, ARM_KEYS, AIR, CAT } from '../sim/catalog.js';
import { REGION_ACTS, RADAR_SITE, UPS, hhmm, course, level } from '../sim/sim.js';
import { goalState } from '../sim/goals.js';
import { protection } from '../sim/events.js';
import { dist } from '../sim/math.js';
import { sandHtml } from './extras.js';
import { fireTrack, fireUnit } from './fire.js';

const J = o => esc(JSON.stringify(o));
/** Шапка карточки: снимок, имя, состояние. */
const head = (t, sub, chips = '', x = true, pic = '') => `${pic ? `<div class="pic-l">${pic}</div>` : ''}<header class="hd"><h2>${t}</h2>${sub ? `<p class="sub">${sub}</p>` : ''}${chips ? `<div class="chips">${chips}</div>` : ''}${x ? `<button class="ib x" data-do="unsel" title="Закрыть (Esc)" aria-label="Закрыть">${svg('close')}</button>` : ''}</header>`;
const chip = (t, c) => `<span class="chip ${c}">${t}</span>`;
const sideChip = s => chip(SIDES[s].name, `s${s}`);
const kv = l => `<dl class="kv">${l.filter(Boolean).map(([a, b, c]) => `<dt>${a}</dt><dd class="num ${c || ''}">${b}</dd>`).join('')}</dl>`;
const meter = (n, v, t, c) => `<div class="meter"><span>${n}</span><b class="num">${t ?? `${Math.round(v)}%`}</b>${bar(v, c ?? hpCls(v))}</div>`;
const btn = (icon, t, o = {}) => `<button class="btn ${o.c || ''}" data-do="${o.do || 'cmd'}" ${o.cmd ? `data-c="${J(o.cmd)}"` : ''} ${Object.entries(o.d || {}).map(([k, v]) => `data-${k}="${esc(v)}"`).join(' ')} ${o.off ? 'disabled' : ''} ${o.tip ? `title="${esc(o.tip)}"` : ''}>${icon ? svg(icon) : ''}<span>${t}</span></button>`;
const lvl = xp => xp >= 60 ? 'Элитный' : xp >= 30 ? 'Опытный' : xp >= 12 ? 'Подготовленный' : 'Новый';
const PKN = [['a_uav', 'БПЛА'], ['a_jet', 'Реактивные БПЛА'], ['a_cruise', 'Крылатые ракеты'], ['a_ball', 'Баллистические'], ['a_strike', 'Самолёты']];
const pkHtml = pk => `<div class="pk">${pk.map((v, i) => `<div>${svg(PKN[i][0])}<span>${PKN[i][1]}</span>${bar(v * 100, v >= .6 ? 'ok' : v >= .3 ? 'warn' : 'bad')}<b class="num">${Math.round(v * 100)}</b></div>`).join('')}</div>`;

export function rightHtml(A) {
  if (A.panel === 'raid') return raidHtml(A);
  const q = A.sel;
  if (q) { const h = { site, unit, track, air, city, region, cov, kind }[q.t]?.(A, q); if (h) return h; if (q.t !== 'kind') A.sel = null; }
  return overview(A);
}

// ── обстановка ──
const DANG = { ball: 9, cruise: 6, jet: 4, strike: 5, uav: 2, decoy: 1, recon: 3, fighter: 3, awacs: 2 };
function overview(A) {
  const S = A.S, s = S.s, me = A.me, tr = s.tr[me].filter(t => t.st === 'l').sort((a, b) => (b.pr - a.pr) || (DANG[b.k] || 0) - (DANG[a.k] || 0) || b.q - a.q), R = s.raids.filter(r => r.s === me && r.st !== 'end'), C = s.cov.filter(c => c.s === me);
  let h = head('Обстановка', s.name ? esc(s.name) : '', '', false);
  if (s.obj.length && s.me === me) h += `<section class="sec"><h3>Задачи операции</h3>${s.obj.map(g => { const q = goalState(S, g, me), ok = g.done || q.ok, p = q.less ? (q.k === 'lost' || g.k === 'lost' ? 100 - q.cur / Math.max(1, q.need + 1) * 100 : (100 - q.cur) / Math.max(1, 100 - q.need) * 100) : q.need ? q.cur / q.need * 100 : 100; return `<div class="goal"><span class="${g.fail ? 'bad' : ok ? 'ok' : g.main ? 'warn' : 'mut'}">${svg(g.fail ? 'close' : ok ? 'check' : g.main ? 'cp' : 'flag')}</span><span>${esc(g.m)}</span><b class="num">${q.cur}${q.pct ? '%' : ''}${g.done ? '' : ` / ${q.need}${q.pct ? '%' : ''}`}</b>${bar(p, ok ? 'ok' : g.main ? 'warn' : '')}</div>`; }).join('')}<p class="note" style="margin-top:9px;display:flex;align-items:center;gap:7px">${svg('cp', 'warn')}<span>Задачи со звездой обязательны для победы.</span></p></section>`;
  else if (!s.opt.sb && s.opt.lim) h += `<section class="sec"><h3>Условие победы</h3><p class="note">Опустите потенциал противника ниже ${s.opt.lim}% или удержите перевес к концу партии${s.opt.hours ? ` (${dur(s.opt.hours - S.hour)})` : ''}. Потенциал складывается из состояния всех объектов на карте.</p></section>`;
  if (!s.opt.free && s.sd[me].ammo < 60) h += `<section class="sec"><h3>Боезапас на исходе</h3><p class="note">ЗРК перестанут перезаряжаться. Закупите боекомплект, запросите пакет поддержки или отправьте эшелон из региона с узлом снабжения.</p>${ammoBtn(s.sd[me])}</section>`;
  if (s.opt.sb) h += sandHtml(A);
  if (A.steps) h += A.steps;
  h += `<section class="sec"><h3>Воздушные цели <span>${tr.length ? `${tr.length} на сопровождении` : 'небо чистое'}</span></h3>${tr.slice(0, 9).map(t => `<button class="mini-it" data-k="t${t.a}" data-do="sel" data-t="track" data-id="${t.a}" data-go="1">${svg(t.cl ? (AIR[t.k] || AIR.uav).icon : 'a_unk', t.pr ? 'warn' : '')}<span><b>${t.c}</b> ${trackName(S, t, me)}<small>${S.regName(t.rg)}, ${course(t.h).split(/\s/)[1]} ${Math.round(t.sp / 10) * 10} км/ч</small></span><span class="r">${t.as ? '<span class="ok">в работе</span>' : ''}</span></button>`).join('') || `<p class="note">Радары не наблюдают целей. Используйте паузу между налётами: проверьте прикрытие, пополните боекомплект, разведайте объекты противника.</p>`}</section>`;
  h += `<section class="sec"><h3>Свои операции <span>${R.length || ''}</span></h3>${R.map(r => `<div class="mini-it" data-k="r${r.id}">${svg('target')}<span>«${r.nm}»<small>${S.where(r.x, r.y)}, удар в ${hhmm(s, r.tot)}, запущено ${r.ln} из ${r.n}</small></span><button class="ib" data-do="focus" data-x="${r.x}" data-y="${r.y}" title="Показать цель" aria-label="Показать цель">${svg('eye')}</button>${r.w.some(w => !w.dn) ? `<button class="ib" data-do="cmd" data-c="${J({ k: 'abort', id: r.id })}" title="Отменить незапущенные волны" aria-label="Отменить">${svg('close')}</button>` : ''}</div>`).join('')}<div class="acts" style="margin-top:${R.length ? 9 : 0}px">${btn('target', 'Спланировать удар', { do: 'raid', c: 'pri wide' })}${btn('search', 'Разведка', { do: 'recon' })}${btn('a_fighter', 'Дежурство в воздухе', { do: 'cap' })}</div></section>`;
  if (C.length) h += `<section class="sec"><h3>Скрытые площадки <span>${C.length} из 4</span></h3>${C.map(c => `<button class="mini-it" data-do="sel" data-t="cov" data-id="${c.id}" data-go="1">${thumb('covert', me, 1)}<span>«${c.nm}»<small>${S.regName(c.reg)}</small></span><span class="r ${c.rdy <= s.t ? 'ok' : ''}">${c.rdy <= s.t ? 'готова' : dur((c.rdy - s.t) / H)}</span></button>`).join('')}</section>`;
  return h;
}

// ── объекты ──
function site(A, sel) {
  const S = A.S, s = S.s, q = S.obj.get(sel.id); if (!q || !SITE[q.t]) return '';
  const T = SITE[q.t], own = q.s === A.me || A.view.O.reveal, D = s.sd[A.me], free = s.opt.free, t = s.t;
  if (!own && !q.kn) return '';
  const st = own ? siteState(S, q) : [['Уничтожен', 'x'], ['Выведен из строя', 'bad'], ['Повреждён', 'warn'], ['Действует', 'ok']][level(q.kh)];
  let h = head(`${T.n} «${q.nm}»`, `${A.spot(q)}`, sideChip(q.s) + chip(st[0], st[1]), true, photo(q.t, q.s, 1));
  const g = s.reg[q.reg - 1];
  h += `<section class="sec">${meter('Состояние', own ? q.hp : q.kh)}${own ? meter('Электроснабжение региона', g.pw) : ''}<p class="note" style="margin-top:10px">${T.info}</p></section>`;
  if (own) {
    const pr = protection(S, q.s, q.x, q.y), near = s.units.filter(u => u.s === q.s && UNIT[u.k].rng && dist(u.x, u.y, q.x, q.y) < Math.min(62, UNIT[u.k].rng)), L = [['Вклад в потенциал', `${T.val} ${plural(T.val, 'балл', 'балла', 'баллов')}`], ['Прикрытие ПВО', near.length ? `${near.length} ${plural(near.length, 'расчёт', 'расчёта', 'расчётов')}` : 'нет', pr < .6 ? 'bad' : pr < 2 ? 'warn' : 'ok'], ['Известен противнику', q.kn ? 'да' : 'нет', q.kn ? 'warn' : 'ok']];
    if (q.cr) L.push(['Ремонт', `${q.cr} бриг.`, 'info']);
    if (q.t === 'radar') { const m = S.siteMul(q); L.push(['Дальность, большая высота', `${Math.round(RADAR_SITE.det * m)} км`], ['Дальность, малая высота', `${Math.round(S.siteCover(q).low.reduce((a, b) => a + b, 0) / 48 * m)} км`]); }
    if (q.t === 'power') L.push(['Питает регионы', String(S.pwr.filter(l => l.some(([o, w]) => o === q && w > .2)).length)]);
    if (q.t === 'factory') { const h1 = Math.max(0, Math.min(1, (q.hp - 5) / 75)) * (.4 + .6 * g.pw / 100); L.push(['Бюджет', `+${(.3 * h1).toFixed(2).replace('.', ',')}/ч`], ['Боекомплект', `+${(.33 * h1).toFixed(2).replace('.', ',')}/ч`]); }
    if (['missile', 'uav'].includes(q.t)) L.push(['Готовность к пуску', q.cool > t ? `через ${dur((q.cool - t) / H)}` : 'сейчас', q.cool > t ? 'warn' : 'ok']);
    h += `<section class="sec"><h3>Характеристики</h3>${kv(L)}</section>`;
    if (q.t === 'airfield') {
      const W = s.wings.filter(w => w.b === q.id), F = s.air.filter(a => a.w && W.some(w => w.id === a.w));
      h += `<section class="sec"><h3>Эскадрильи <span>${W.length} из 4</span></h3>${W.map(w => { const K = WING[w.k], sv = w.svc.reduce((m, x) => m + x.n, 0), nx = w.svc.length ? Math.min(...w.svc.map(x => x.t)) : 0; return `<div class="mini-it" data-k="w${w.id}">${thumb(w.k, q.s)}<span>${w.nm}<small>${K.n}: готовы ${w.rdy} из ${w.n}${sv ? `, на обслуживании ${sv} (${dur((nx - t) / H)})` : ''}</small></span>${K.kind !== 'strike' ? `<button class="ib" data-do="cap" data-id="${w.id}" data-m="${K.kind === 'awacs' ? 'orb' : 'cap'}" title="${K.kind === 'awacs' ? 'Отправить на дальнее обнаружение' : 'Отправить на дежурство в воздухе'}" aria-label="Вылет" ${w.rdy ? '' : 'disabled'}>${svg('route')}</button>` : `<button class="ib" data-do="raid" data-key="cruise" title="Ракетный удар" aria-label="Ракетный удар" ${w.rdy ? '' : 'disabled'}>${svg('target')}</button>`}<button class="ib" data-do="rebase" data-id="${w.id}" title="Перебазировать" aria-label="Перебазировать">${svg('move')}</button></div>`; }).join('') || '<p class="note">Аэродром пуст. Закажите эскадрилью на вкладке «Техника».</p>'}${F.map(a => `<button class="mini-it" data-k="f${a.id}" data-do="sel" data-t="air" data-id="${a.id}" data-go="1">${thumb(a.wk, q.s)}<span>В воздухе: ${WING[a.wk].n} ×${a.n}<small>${FM[a.m] || ''}</small></span></button>`).join('')}</section>`;
    }
    if (q.s === A.me) h += `<section class="sec"><h3>Действия</h3><div class="acts">${btn('wrench', `Аварийный ремонт ${cost({ budget: 28, cp: 2 }, D, free)}`, { cmd: { k: 'emer', id: q.id }, off: q.hp >= 100 || q.boost > t || !can({ budget: 28, cp: 2 }, D, free), c: q.hp < 70 ? 'pri wide' : 'wide', tip: '+8% сразу, затем втрое быстрее 4 часа' })}${btn('up', q.rp ? 'Снять приоритет' : 'Приоритет ремонта', { cmd: { k: 'rep', id: q.id }, off: q.hp >= 100, c: q.rp ? 'on' : '' })}${q.t === 'radar' ? btn('energy', q.on ? 'Выключить' : 'Включить', { cmd: { k: 'power', id: q.id }, tip: 'Выключенная РЛС не обнаруживает и не выдаёт себя' }) : btn('eye', 'Показать', { do: 'focus', d: { x: q.x, y: q.y, z: 9 } })}${btn('plus', 'Усилить прикрытие', { do: 'cover', d: { id: q.id }, c: 'wide' })}${sb(A, q)}</div></section>`;
  } else {
    h += `<section class="sec"><h3>Разведданные</h3>${kv([['Последнее подтверждение', q.kt ? `${dur((t - q.kt) / H)} назад` : 'до начала операции'], ['Ценность', `${T.val} ${plural(T.val, 'балл', 'балла', 'баллов')} потенциала`], ['Стойкость', T.hard > 1.2 ? 'высокая' : T.hard < 1 ? 'низкая' : 'средняя'], ['До линии соприкосновения', `${num(S.e.frontKm[q.reg - 1])} км`]])}</section>
    <section class="sec"><h3>Действия</h3><div class="acts">${btn('target', 'Спланировать удар', { do: 'raid', d: { id: q.id }, c: 'pri wide' })}${btn('search', 'Разведать', { do: 'reconAt', d: { x: q.x, y: q.y }, off: !free && D.st.recon < 1 })}${btn('eye', 'Показать', { do: 'focus', d: { x: q.x, y: q.y, z: 8 } })}${sb(A, q)}</div></section>`;
  }
  return h + events(A, q.reg);
}
const sb = (A, q) => A.S.s.opt.sb ? btn('minus', 'Урон 30%', { cmd: { k: 'sbHp', id: q.id, v: -30 }, c: 'dng' }) + btn('plus', 'Починить', { cmd: { k: 'sbHp', id: q.id, v: 100 } }) : '';
/** Снимок цели: у опознанного самолёта — его тип, иначе класс. */
const airPhoto = (S, t, foe) => { const a = S.air.get(t.a); return photo(a?.w && t.cl === 2 && a.wk ? a.wk : ['strike', 'fighter', 'awacs'].includes(t.k) ? (foe ? { strike: 'su34', fighter: 'su35', awacs: 'a50' } : { strike: 'su24', fighter: 'mig29', awacs: 'saab' })[t.k] : t.k in AIR ? t.k : 'uav', foe); };
const FM = { cap: 'дежурство', orb: 'дальнее обнаружение', int: 'перехват', str: 'выход на рубеж пуска', rtb: 'возвращение' };
function events(A, reg) {
  const l = reg ? A.S.s.reg[reg - 1].ev : [];
  return `<section class="sec"><h3>События в регионе</h3>${l.length ? l.slice().reverse().map(e => `<div class="ln v${e.v}" style="padding:3px 0"><time>${hhmm(A.S.s, e.t)}</time><span>${esc(e.m)}</span></div>`).join('') : '<p class="note">Событий не было.</p>'}</section>`;
}

// ── подразделения ──
function unit(A, sel) {
  const S = A.S, s = S.s, u = S.obj.get(sel.id), U = u && UNIT[u.k]; if (!U) return '';
  const own = u.s === A.me || A.view.O.reveal, t = s.t;
  if (!own && !u.kn) return '';
  if (!own) return head(U.full, `Последнее место: ${S.where(u.kx, u.ky)}, ${S.regName(S.e.reg(u.kx, u.ky))}`, sideChip(u.s) + chip(`данные ${dur((t - u.kn) / H)} назад`, 'warn'), true, photo(u.k, u.s)) + `<section class="sec"><h3>Характеристики</h3>${specs(U)}</section>${U.pk ? `<section class="sec"><h3>Вероятность поражения, %</h3>${pkHtml(U.pk)}</section>` : ''}<section class="sec"><h3>Действия</h3><div class="acts">${btn('target', 'Удар по позиции', { do: 'raid', d: { id: u.id }, c: 'pri wide' })}${btn('search', 'Разведать район', { do: 'reconAt', d: { x: u.kx, y: u.ky } })}${btn('eye', 'Показать', { do: 'focus', d: { x: u.kx, y: u.ky, z: 8 } })}</div><p class="note" style="margin-top:9px">Подразделение могло сменить позицию: точность данных падает со временем.</p></section>`;
  const st = unitState(S, u), mine = u.s === A.me, mv = u.mv;
  let h = head(u.nm, `${U.full}<br>${A.spot(u)}`, sideChip(u.s) + chip(st[0], st[1]), true, photo(u.k, u.s));
  h += `<section class="sec">${U.ready ? meter(U.role === 'G' ? 'Боезапас' : 'Ракеты на пусковых', u.rd / U.ready * 100, `${u.rd} из ${U.ready}`, u.rd < U.ready * .3 ? 'bad' : u.rd < U.ready * .6 ? 'warn' : 'ok') : ''}${meter('Состояние техники', u.hp)}${mv ? meter('Марш', S.pathOf(u).len ? mv.d / S.pathOf(u).len * 100 : 0, `${{ road: 'автоколонна', rail: 'эшелон', air: 'транспортная авиация' }[mv.m]}, ${num(Math.max(0, S.pathOf(u).len - mv.d))} км`, 'info') : ''}</section>`;
  if (mine) {
    h += fireUnit(A, u) + `<section class="sec"><h3>Действия</h3>${U.rng ? `<div class="seg" style="margin-bottom:8px" role="group" aria-label="Режим огня">${['Свободно', 'Экономно', 'Молчать'].map((n, i) => `<button data-do="cmd" data-c="${J({ k: 'mode', id: u.id, m: i })}" aria-pressed="${u.md === i}" title="${['Огонь по всем целям', 'Только по важным целям, без имитаторов', 'Не стрелять и не выдавать позицию'][i]}">${n}</button>`).join('')}</div>` : ''}<div class="acts">${u.st === 'move' ? btn('close', 'Остановить марш', { cmd: { k: 'stop', id: u.id }, c: 'wide' }) : btn('move', 'Переместить', { do: 'mv', d: { id: u.id }, c: 'pri wide' })}${U.ready ? btn('ammo', 'Перезарядить', { cmd: { k: 'reload', id: u.id }, off: u.st !== 'ok' || u.rd >= U.ready }) : ''}${!U.rng || U.det ? btn('energy', u.on ? 'Выключить' : 'Включить', { cmd: { k: 'power', id: u.id } }) : ''}${btn('eye', 'Показать', { do: 'focus', d: { x: u.x | 0, y: u.y | 0, z: 9 } })}${btn('down2', 'В резерв', { do: 'ask', d: { q: `Вывести ${u.nm} в резерв? Вернётся ${Math.round(U.cost * .45 * u.hp / 100)} ед. бюджета.`, ok: 'Вывести в резерв', c: JSON.stringify({ k: 'disband', id: u.id }) }, c: 'dng' })}${sb(A, u)}</div></section>`;
  }
  h += `<section class="sec"><h3>Характеристики</h3>${specs(U)}${kv([['Сбито целей', u.kl], ['Подготовка', lvl(u.xp)], ['Позиция раскрыта', u.kn && t - u.kn < 40 * H ? 'да' : 'нет', u.kn && t - u.kn < 40 * H ? 'warn' : 'ok']]).replace('class="kv"', 'class="kv" style="margin-top:5px"')}</section>`;
  if (U.pk) h += `<section class="sec"><h3>Вероятность поражения, %</h3>${pkHtml(U.pk)}</section>`;
  return h;
}
const specs = U => kv([U.rng && ['Дальность поражения', `${U.rng} км`], U.det && ['Дальность обзора', `${U.det} км`], U.ew && ['Радиус подавления', `${U.ew} км`], U.ch && ['Целевых каналов', U.ch], U.ready && ['Боекомплект', `${U.ready}`], U.rel && ['Перезарядка', `${U.rel} мин`], ['Развёртывание', `${U.dep} мин`], ['Скорость марша', `${U.spd} км/ч`]]);

function kind(A, sel) {
  const k = sel.key, S = A.S, s = S.s, me = A.me, D = s.sd[me], free = s.opt.free, U = UNIT[k] || WING[k];
  if (ARMS[k]) {
    const a = AIR[k];
    return head(ARMS[k].names[me] + (ARMS[k].alt ? ` / ${ARMS[k].alt[me]}` : ''), a.n, sideChip(me) + chip(free ? 'Без ограничений' : `Готово ${D.st[k]}`, D.st[k] || free ? 'ok' : 'bad'), true, photo(k, me)) + `<section class="sec"><h3>Характеристики</h3>${kv([['Скорость', `${num(a.v)} км/ч`], ['Дальность', `${num(a.range)} км`], ['Высота полёта', a.alt === 3 ? 'баллистическая' : a.alt ? 'средняя' : 'предельно малая'], a.dmg && ['Урон', `${a.dmg}%`], a.acc && ['Точность', `${Math.round(a.acc * 100)}%`], ['Трудоёмкость', `${String(ARMS[k].pp).replace('.', ',')} ед.`]])}</section><section class="sec"><p class="note">${{ uav: 'Дешёвое массовое средство. Летит низко и долго, маршрут строится в обход известной ПВО. Уязвим для огневых групп и РЭБ.', decoy: 'Почти не наносит урона, но выглядит на экране как ударный БПЛА и отвлекает ракеты ПВО. Идёт на 7 минут впереди основной волны.', jet: 'Быстрее обычного БПЛА в 2,5 раза, огневые группы с ним почти не справляются.', cruise: 'Точный удар по защищённым объектам. Пускается с ракетных баз и ударных самолётов.', ball: 'Подлетает за считанные минуты, перехватывают её только лучшие комплексы. Дальность ограничена 900 км.', recon: 'Вскрывает объекты и позиции вдоль маршрута и над заданным районом.' }[k]}</p></section><section class="sec"><div class="acts">${k === 'recon' ? btn('search', 'Отправить на разведку', { do: 'recon', c: 'pri wide' }) : btn('target', 'Спланировать удар', { do: 'raid', d: { key: k }, c: 'pri wide' })}</div></section>`;
  }
  if (!U) return '';
  const w = !!WING[k], c = { budget: U.cost, sp: U.sp }, ok = can(c, D, free), n = (w ? s.wings : s.units).filter(u => u.s === me && u.k === k);
  let h = head(U.n, w ? { fighter: 'Истребительная авиация', strike: 'Ударная авиация', awacs: 'Дальнее радиолокационное обнаружение' }[U.kind] : ROLE[U.role].n, sideChip(me) + chip(ok ? 'Доступно к заказу' : 'Не хватает ресурсов', ok ? 'ok' : 'bad'), true, photo(k, me));
  h += `<section class="sec"><h3>Характеристики</h3>${w ? kv([['Самолётов в эскадрилье', U.size], U.aam && ['Ракет на самолёт', U.aam], U.load && ['Крылатых ракет на самолёт', U.load], U.det && ['Дальность обзора', `${U.det} км`], U.reach && ['Дальность пуска', `${U.reach} км`], ['Время в воздухе', `${U.end} мин`], ['Скорость', `${num(AIR[U.kind].v)} км/ч`]]) : specs(U)}</section>${U.pk ? `<section class="sec"><h3>Вероятность поражения, %</h3>${pkHtml(U.pk)}</section>` : ''}`;
  h += `<section class="sec"><h3>Заказ</h3>${kv([['Стоимость', cost(c, D, free)], ['Доставка', free ? '1 мин' : `от ${dur(U.eta * (1 - .1 * S.up(me, 'log')))}`], ['В строю', n.length], ['В пути', s.ord.filter(o => o.s === me && o.key === k).length]])}`;
  if (w) {
    const B = s.sites.filter(q => q.s === me && q.t === 'airfield').map(q => ({ q, n: s.wings.filter(x => x.b === q.id).length + s.ord.filter(o => o.b === q.id).length })).sort((a, b) => S.e.frontKm[a.q.reg - 1] - S.e.frontKm[b.q.reg - 1]);
    h += `</section><section class="sec"><h3>Выберите аэродром базирования</h3>${B.map(({ q, n }) => `<button class="mini-it" data-do="cmd" data-c="${J({ k: 'buyWing', key: k, b: q.id })}" data-ok="Эскадрилья заказана" ${ok && n < 4 && q.hp >= 35 ? '' : 'disabled'}>${thumb('airfield', me, 1)}<span>«${q.nm}»<small>${A.city(q.cid)}, ${num(S.e.frontKm[q.reg - 1])} км до фронта</small></span><span class="r">${q.hp < 35 ? '<span class="bad">разрушен</span>' : `${n} из 4`}</span></button>`).join('')}</section>`;
  } else h += `<div class="acts" style="margin-top:11px">${btn('plus', 'Развернуть на карте', { do: 'deploy', d: { key: k }, c: 'pri wide', off: !ok })}</div></section>`;
  if (n.length && !w) h += `<section class="sec"><h3>В строю</h3>${n.map(u => `<button class="mini-it" data-do="sel" data-t="unit" data-id="${u.id}" data-go="1">${thumb(u.k, me)}<span>${u.nm}<small>${A.city(u.cid)}</small></span><span class="r ${unitState(S, u)[1]}">${unitState(S, u)[0]}</span></button>`).join('')}</section>`;
  return h;
}

// ── контакты и свои самолёты ──
function track(A, sel) {
  if (A.view.O.reveal) return air(A, sel);
  const S = A.S, s = S.s, t = S.trk[A.me].get(sel.id);
  if (!t) { const o = s.sd[A.me].hist.findLast(q => q.c === sel.c); return o ? head(sel.c, 'Сопровождение завершено', chip({ k: 'Цель сбита', n: 'Подавлена РЭБ', i: 'Достигла цели', m: 'Ушла', g: 'Ложная отметка', l: 'Контакт потерян' }[o.r] || '', o.r === 'k' || o.r === 'n' ? 'ok' : o.r === 'i' ? 'bad' : 'x')) + `<section class="sec">${kv([['Обнаружена', hhmm(s, o.t0)], ['Завершено', hhmm(s, o.t1)], ['Район', S.regName(o.rg)]])}</section>` : ''; }
  sel.c = t.c;
  const a = AIR[t.k] || AIR.uav, lost = t.st === 'x', as = t.as && (S.obj.get(t.as) || S.air.get(t.as)), src = S.obj.get(t.src);
  const nr = s.sites.filter(q => q.s === A.me && q.hp > 0).map(q => { const dx = q.x - t.x, dy = q.y - t.y, d = Math.hypot(dx, dy) || 1, v = Math.hypot(t.vx, t.vy) || 1, c = (dx * t.vx + dy * t.vy) / d / v; return { q, d: dist(q.x, q.y, t.x, t.y), c }; }).filter(o => o.c > .93 && o.d < 420).sort((x, y) => x.d - y.d)[0];
  return head(`${t.c}: ${trackName(S, t, A.me)}`, S.regName(t.rg), chip(lost ? 'Контакт потерян' : t.cl === 2 ? 'Опознан' : t.cl ? 'Класс определён' : 'Не опознан', lost ? 'bad' : t.cl === 2 ? 'ok' : 'warn') + (t.pr ? chip('Приоритет', 'warn') : ''), true, t.cl ? airPhoto(S, t, 1 - A.me) : '')
    + `<section class="sec">${meter('Точность сопровождения', t.q, null, t.q > 55 ? 'ok' : t.q > 24 ? 'warn' : 'bad')}</section>${fireTrack(A, t)}<section class="sec"><h3>Параметры</h3>${kv([['Скорость', lost ? 'нет данных' : `${num(Math.round(t.sp / 10) * 10)} км/ч`], ['Курс', course(t.h)], ['Высота', !t.cl ? 'уточняется' : a.alt === 3 ? 'баллистическая' : a.h > 2000 ? `${(a.h / 1000).toFixed(1).replace('.', ',')} км` : `${a.h} м`], ['На сопровождении', dur((s.t - t.t0) / H)], ['Источник', src ? (src.t ? `РЛС «${src.nm}»` : src.nm || 'авиация') : 'посты наблюдения'], lost && ['Радиус поиска', `${Math.round(t.u)} км`, 'warn'], ['Назначено', as ? (as.nm || WING[as.wk]?.n || '') : 'автоматически'], nr && t.cl && ['Вероятная цель', `${SITE[nr.q.t].s} «${nr.q.nm}», ${dur(nr.d / Math.max(80, t.sp))}`, 'warn']])}</section>
    <section class="sec"><h3>Действия</h3><div class="acts">${btn('cp', t.pr ? 'Снять приоритет' : 'Приоритетная цель', { cmd: { k: 'prio', a: t.a }, c: t.pr ? 'on wide' : 'wide' })}${btn('target', 'Назначить ЗРК', { cmd: { k: 'assign', a: t.a }, off: lost, tip: 'Лучший комплекс, в зону которого войдёт цель' })}${btn('a_fighter', 'Поднять перехват', { cmd: { k: 'fly', m: 'int', a: t.a, n: 2 }, off: lost })}${btn('eye', 'Показать', { do: 'focus', d: { x: t.x | 0, y: t.y | 0, z: 8 } })}</div></section>`;
}
function air(A, sel) {
  const S = A.S, s = S.s, a = S.air.get(sel.id); if (!a) return '';
  const C = AIR[a.k] || AIR.stray, W = a.w && WING[a.wk], mine = a.s === A.me;
  return head(W ? `${W.n}${a.n > 1 ? ` ×${a.n}` : ''}` : a.s < 0 ? 'Неопознанный объект' : S.armName(a.s, a.k), W ? `${S.obj.get(a.w)?.nm || ''}, ${FM[a.m] || ''}` : C.n, (a.s >= 0 ? sideChip(a.s) : '') + chip(a.nav ? 'Навигация подавлена' : 'В полёте', a.nav ? 'warn' : 'info'), true, photo(W ? a.wk : a.k in AIR ? a.k : 'stray', Math.max(0, a.s))) + (S.trk[A.me].has(a.id) ? fireTrack(A, S.trk[A.me].get(a.id)) : '') + `<section class="sec"><h3>Параметры</h3>${kv([['Скорость', `${num(a.sp)} км/ч`], ['Курс', course(a.h)], ['Район', S.regName(S.e.reg(a.x, a.y))], W && W.aam && ['Ракеты', a.aam], W && ['Топливо', dur((a.end - s.t) / H), a.end - s.t < 150 ? 'warn' : ''], W?.det && ['Обзор', `${W.det} км`], !W && a.tg && mine && ['Цель', (() => { const o = S.obj.get(a.tg); return o ? (o.t ? S.siteName(o) : UNIT[o.k]?.n) : ''; })()]])}</section>${W && mine && a.k !== 'strike' ? `<section class="sec"><h3>Действия</h3><div class="acts">${btn('route', 'Сместить зону', { do: 'vec', d: { id: a.id }, c: 'pri wide' })}${btn('home', 'На базу', { cmd: { k: 'rtb', id: a.id }, off: a.m === 'rtb' })}${btn('eye', 'Показать', { do: 'focus', d: { x: a.x | 0, y: a.y | 0, z: 8 } })}</div></section>` : ''}`;
}
function cov(A, sel) {
  const S = A.S, q = S.obj.get(sel.id), t = S.s.t; if (!q || q.rdy === undefined) return '';
  const ok = q.rdy <= t;
  return head(`Скрытая площадка «${q.nm}»`, `${A.spot(q)}`, sideChip(q.s) + chip(ok ? 'Готова к пуску' : 'Подготовка', ok ? 'ok' : 'info'), true, photo('covert', q.s, 1)) + `<section class="sec"><h3>Характеристики</h3>${kv([['Ударных БПЛА', q.n], ['Радиус действия', '1000 км'], !ok && ['До готовности', dur((q.rdy - t) / H)]])}<p class="note" style="margin-top:9px">Площадка участвует в любом ударе БПЛА, если цель в радиусе. Контрразведка противника может её найти, особенно после пуска.</p></section>${q.s === A.me ? `<section class="sec"><div class="acts">${btn('target', 'Спланировать удар', { do: 'raid', d: { key: 'uav' }, c: 'pri wide', off: !ok })}</div></section>` : ''}`;
}

// ── города и регионы ──
const pwT = v => v >= 85 ? 'полное' : v >= 60 ? 'перебои' : v >= 30 ? 'дефицит' : 'обесточен';
function status(g, t) { return g.al ? [{ 1: 'Воздушная тревога', 2: 'Ракетная опасность', 3: 'Баллистическая угроза' }[g.al], g.al > 1 ? 'bad' : 'warn'] : g.hit && t - g.hit < 6 * H ? ['Ликвидация последствий', 'warn'] : g.pw < 40 ? ['Обесточен', 'bad'] : ['Штатный режим', 'ok']; }
const siteRow = (A, q) => { const own = q.s === A.me || A.view.O.reveal, hp = own ? q.hp : q.kh; return `<button class="mini-it" data-k="s${q.id}" data-do="sel" data-t="site" data-id="${q.id}" data-go="1">${thumb(q.t, q.s, 1, hp <= 0 ? 'x' : '')}<span>${SITE[q.t].s} «${q.nm}»<small>${A.city(q.cid)}</small></span><span class="r ${hpCls(hp)}">${Math.round(hp)}%</span></button>`; };
const unitRow = (A, u) => { const own = u.s === A.me || A.view.O.reveal; return `<button class="mini-it" data-k="u${u.id}" data-do="sel" data-t="unit" data-id="${u.id}" data-go="1">${thumb(u.k, u.s)}<span>${own ? u.nm : UNIT[u.k].n}<small>${ROLE[UNIT[u.k].role].n}</small></span><span class="r ${own ? unitState(A.S, u)[1] : ''}">${own ? unitState(A.S, u)[0] : 'по данным разведки'}</span></button>`; };
function city(A, sel) {
  const S = A.S, s = S.s, c = S.e.cityById.get(sel.id); if (!c) return '';
  const R = S.e.regions[c.reg - 1], g = s.reg[c.reg - 1], own = R.side === A.me, st = status(g, s.t), rev = A.view.O.reveal, D = s.sd[A.me], free = s.opt.free;
  const near = s.sites.filter(q => (q.s === A.me || q.kn || rev) && dist(q.x, q.y, c.x, c.y) < 45).sort((a, b) => dist(a.x, a.y, c.x, c.y) - dist(b.x, b.y, c.x, c.y)), U = s.units.filter(u => (u.s === A.me || rev) ? dist(u.x, u.y, c.x, c.y) < Math.max(20, Math.min(62, UNIT[u.k].rng || UNIT[u.k].ew || 40)) : u.kn && dist(u.kx, u.ky, c.x, c.y) < 45);
  let rd = 0; if (own || rev) for (const q of s.sites) if (q.t === 'radar' && q.s === R.side) { const m = S.siteMul(q); if (m && dist(q.x, q.y, c.x, c.y) < S.siteCover(q).low[S.e.ray(q.x, q.y, c.x, c.y)] * m) rd++; }
  const p = own || rev ? protection(S, R.side, c.x, c.y) : 0;
  return head(A.view.L.name(c), `${c.cap ? 'Административный центр, ' : ''}${R.ru}`, sideChip(R.side) + chip(st[0], st[1])) + `<section class="sec"><h3>Сведения</h3>${kv([['Население', c.pop ? `${num(c.pop)}` : 'нет данных'], ['До линии соприкосновения', `${num(S.e.toFront(c.x, c.y))} км`], (own || rev) && ['Прикрытие ПВО', p < .6 ? 'слабое' : p < 2.2 ? 'среднее' : 'надёжное', p < .6 ? 'bad' : p < 2.2 ? 'warn' : 'ok'], (own || rev) && ['Видят РЛС на малой высоте', rd ? `${rd}` : 'нет', rd ? 'ok' : 'bad'], ['Электроснабжение', `${pwT(g.pw)}, ${Math.round(g.pw)}%`, hpCls(g.pw)]])}</section>
  <section class="sec"><h3>Объекты рядом <span>до 45 км</span></h3>${near.map(q => siteRow(A, q)).join('') || `<p class="note">${own ? 'Игровых объектов рядом нет.' : 'Объекты не обнаружены. Возможно, стоит провести разведку.'}</p>`}</section>
  <section class="sec"><h3>${own ? 'Прикрывают' : 'Замеченные подразделения'}</h3>${U.map(u => unitRow(A, u)).join('') || `<p class="note">${own ? 'Ни один комплекс не прикрывает город.' : 'Нет данных.'}</p>`}</section>
  <section class="sec"><h3>Действия</h3><div class="acts">${own ? btn('plus', 'Развернуть технику', { do: 'tabL', d: { v: 'eq' }, c: 'pri wide' }) + btn('a_fighter', 'Дежурство здесь', { cmd: { k: 'fly', m: 'cap', x: c.x, y: c.y, n: 2 } }) : btn('search', 'Разведать город', { do: 'reconAt', d: { x: c.x, y: c.y }, c: 'pri wide', off: !free && D.st.recon < 1 }) + btn('target', 'Удар рядом', { do: 'raid', d: { near: c.id } })}${btn('layers', 'Карточка региона', { do: 'sel', d: { t: 'region', id: c.reg } })}${btn('eye', 'Показать', { do: 'focus', d: { x: c.x, y: c.y, z: 9 }, c: 'wide' })}</div></section>${events(A, c.reg)}`;
}
function region(A, sel) {
  const S = A.S, s = S.s, R = S.e.regions[sel.id - 1]; if (!R) return '';
  const g = s.reg[R.id - 1], own = R.side === A.me, rev = A.view.O.reveal, st = status(g, s.t), Q = s.sites.filter(q => q.reg === R.id && (q.s === A.me || q.kn || rev)), U = s.units.filter(u => (u.s === A.me || rev) ? u.reg === R.id : u.kn && S.e.reg(u.kx, u.ky) === R.id), D = s.sd[A.me], free = s.opt.free, sky = own || rev ? S.sky(R.id) : null, T = s.trains.filter(q => (q.s === A.me || rev) && S.e.reg(q.x, q.y) === R.id).length;
  const act = { ci: g.ci, wa: g.wa, bl: g.bl, aid: g.pr };
  return head(A.view.L.regName(R), `Центр: ${R.capRu}`, sideChip(R.side) + chip(st[0], st[1])) + `<section class="sec">${sky === null ? '' : meter('Контроль неба', sky)}${own || rev ? meter('Энергоснабжение', g.pw) + meter('Инфраструктура', g.inf) : `<p class="note">Территория противника. Состояние инфраструктуры оценивается по результатам разведки.</p>${meter('Энергоснабжение, оценка', g.pw)}`}</section>
  <section class="sec"><h3>Сведения</h3>${kv([['Контролирует', SIDES[R.side].name], ['Население', `${(S.e.pop[R.id - 1] / 1e6).toFixed(2).replace('.', ',')} млн`], ['Площадь', `${num(R.km2 / 1000)} тыс. км²`], ['До линии соприкосновения', `${num(S.e.frontKm[R.id - 1])} км`], (own || rev) && ['Доля в экономике', `${(Math.sqrt(S.e.pop[R.id - 1] + 2e5) / S.e.regions.reduce((m, r) => m + (r.side === R.side ? Math.sqrt(S.e.pop[r.id - 1] + 2e5) : 0), 0) * 100).toFixed(1).replace('.', ',')}%`], (own || rev) && ['Эшелонов на путях', T]])}</section>
  ${own ? `<section class="sec"><h3>Действия в регионе</h3>${Object.entries(REGION_ACTS).map(([k, a]) => { const on = act[k] > s.t; return `<button class="mini-it" data-do="cmd" data-c="${J({ k: 'region', reg: R.id, act: k })}" data-ok="${a.n}" ${on || !can(a.cost, D, free) ? 'disabled' : ''}>${svg({ ci: 'search', wa: 'eye', bl: 'mute', aid: 'wrench', train: 'train' }[k])}<span>${a.n}<small>${on ? `действует ещё ${dur((act[k] - s.t) / H)}` : a.d}</small></span>${cost(a.cost, D, free)}</button>`; }).join('')}</section>` : `<section class="sec"><h3>Действия</h3><div class="acts">${btn('flag', `Скрытая площадка ${cost({ budget: 55, cp: 4 }, D, free)}`, { cmd: { k: 'covert', reg: R.id }, c: 'pri wide', off: !can({ budget: 55, cp: 4 }, D, free), tip: 'Готовится 7–12 часов, нужно 6 БПЛА. Работает даже в самом далёком тылу.' })}${btn('search', 'Разведать', { do: 'reconAt', d: { x: R.lx | 0, y: R.ly | 0 }, off: !free && D.st.recon < 1 })}${btn('target', 'Удар по региону', { do: 'raid', d: { reg: R.id } })}</div></section>`}
  <section class="sec"><h3>Игровые объекты <span>${Q.length || ''}</span></h3>${Q.map(q => siteRow(A, q)).join('') || `<p class="note">${own ? 'Объектов нет. Их можно построить на вкладке «Объекты».' : 'Пока ничего не обнаружено.'}</p>`}</section>
  <section class="sec"><h3>Подразделения <span>${U.length || ''}</span></h3>${U.map(u => unitRow(A, u)).join('') || '<p class="note">Подразделений нет.</p>'}</section>${events(A, R.id)}`;
}

// ── планирование удара ──
function raidHtml(A) {
  const S = A.S, s = S.s, r = A.raid, D = s.sd[A.me], free = s.opt.free, o = S.obj.get(r.tg), P = r.plan, tot = ARM_KEYS.reduce((m, k) => m + (r.mix[k] | 0), 0), cp = 1 + Math.floor(tot / 14);
  const name = o ? (o.t ? S.siteName(o) : UNIT[o.k].full) : 'Цель не выбрана', where = o ? `${S.where(o.t ? o.x : o.kx, o.t ? o.y : o.ky)}, ${S.regName(S.e.reg(o.t ? o.x : o.kx, o.t ? o.y : o.ky))}` : 'Нажмите на объект противника на карте или выберите из списка ниже';
  let h = head('Планирование удара', `${name}<br>${where}`) + '';
  if (!o) {
    const L = s.sites.filter(q => q.s !== A.me && q.kn && q.kh > 5 && (!r.reg || q.reg === r.reg)).map(q => ({ q, d: r.near ? dist(q.x, q.y, r.near.x, r.near.y) : S.e.frontKm[q.reg - 1] - SITE[q.t].val * 60 })).sort((a, b) => a.d - b.d).slice(0, 40);
    return h + `<section class="sec"><h3>Известные цели</h3>${L.map(({ q }) => `<button class="mini-it" data-do="raidTg" data-id="${q.id}">${thumb(q.t, q.s, 1)}<span>${S.siteName(q)}<small>${A.spot(q)}</small></span><span class="r ${hpCls(q.kh)}">${Math.round(q.kh)}%</span></button>`).join('') || '<p class="note">В этом районе объекты не разведаны. Сначала отправьте разведывательный БПЛА.</p>'}</section>`;
  }
  const X = o.t ? o.x : o.kx, Y = o.t ? o.y : o.ky, can1 = k => S.bases(A.me, k).some(b => dist(b.x, b.y, X, Y) < Math.min(AIR[k].range, b.max || 1e9) * .97), RG = Object.fromEntries(ARM_KEYS.map(k => [k, k !== 'recon' && can1(k)])), far = !Object.values(RG).some(Boolean), rg = S.e.reg(X, Y);
  if (far) h += `<section class="sec"><p class="note warn">Цель вне досягаемости с ваших баз. Подготовьте скрытую площадку в этом или соседнем регионе: с неё БПЛА достанут цель в тылу.</p><div class="acts">${btn('flag', 'Открыть регион', { do: 'sel', d: { t: 'region', id: rg, go: 1 }, c: 'pri wide' })}</div></section>`;
  h += `<section class="sec"><h3>Состав <span>${tot} ${plural(tot, 'средство', 'средства', 'средств')}</span></h3>${ARM_KEYS.filter(k => k !== 'recon').map(k => { const b = S.bases(A.me, k).reduce((m, x) => m + x.cap, 0), mx = Math.min(free ? 60 : D.st[k], b, 60); return `<label class="fld" style="gap:0;margin-top:5px"><span>${ARMS[k].names[A.me]}<b class="num">${RG[k] ? `${r.mix[k] | 0} из ${mx}` : 'не достаёт'}</b></span><input type="range" min="0" max="${mx}" step="1" value="${Math.min(r.mix[k] | 0, mx)}" data-in="mix" data-key="${k}" ${mx && RG[k] ? '' : 'disabled'} aria-label="${ARMS[k].names[A.me]}"></label>`; }).join('')}<div class="acts" style="margin-top:9px">${btn('', 'Рой', { do: 'mixSet', d: { v: 'swarm' } })}${btn('', 'Ракетный', { do: 'mixSet', d: { v: 'missile' } })}${btn('', 'Комбинированный', { do: 'mixSet', d: { v: 'combo' }, c: 'wide' })}</div></section>
  <section class="sec"><h3>Маршрут</h3><div class="seg">${[['evade', 'В обход ПВО'], ['wide', 'Веером'], ['direct', 'Прямо']].map(([k, n]) => `<button data-do="raidSt" data-v="${k}" aria-pressed="${r.style === k}">${n}</button>`).join('')}</div><div class="seg" style="margin-top:8px"><button data-do="raidSync" data-v="1" aria-pressed="${r.sync !== 0}" title="Волны стартуют в разное время и подходят вместе">Одновременный подход</button><button data-do="raidSync" data-v="0" aria-pressed="${r.sync === 0}">Немедленный пуск</button></div></section>`;
  if (far) { /* уже объяснено выше */ } else if (P?.err) h += `<section class="sec"><p class="note ${tot ? 'bad' : ''}">${esc(P.err)}</p></section>`;
  else if (P) {
    const rk = Math.min(100, Math.round(P.risk / 6));
    h += `<section class="sec"><h3>Расчёт</h3>${kv([['Время до удара', dur((P.min + 6) / 60)], ['Удар в', hhmm(s, s.t + (P.min + 6) * 12)], ['Самый длинный маршрут', `${num(Math.max(...P.w.map(w => w.km)))} км`], ['Известная ПВО на пути', rk < 12 ? 'почти нет' : rk < 35 ? 'умеренная' : rk < 65 ? 'плотная' : 'очень плотная', rk < 35 ? 'ok' : rk < 65 ? 'warn' : 'bad'], ['Ожидаемый урон без потерь', `${Math.min(100, Math.round(ARM_KEYS.reduce((m, k) => m + (r.mix[k] | 0) * (AIR[k].dmg || 0) * (AIR[k].acc || 0), 0) / (o.t ? SITE[o.t].hard : 1) * (1 + .05 * S.up(A.me, 'str'))))}%`]])}${P.w.map(w => { const b = S.obj.get(w.b); return `<div class="mini-it">${thumb(w.k, A.me)}<span>${S.armName(A.me, w.k, w.air)} ×${w.n}<small>${w.cov ? 'скрытая площадка' : 'база'} «${b?.nm}», ${num(w.km)} км, ${dur(w.min / 60)}</small></span></div>`; }).join('')}</section>`;
  }
  return h + `<section class="sec"><div class="acts">${btn('target', `Начать операцию ${cost({ cp }, D, free)}`, { do: 'raidGo', c: 'pri wide', off: !P || !!P.err || !can({ cp }, D, free) })}${btn('left', 'Другая цель', { do: 'raidTg', d: { id: 0 } })}${btn('eye', 'Показать путь', { do: 'raidFit', off: !P || !!P.err })}</div></section>`;
}
export { UPS, CAT };

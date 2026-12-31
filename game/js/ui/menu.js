// Главное меню: выбор режима и стороны, кампании, сценарии и их редактор, игра вдвоём.
import { esc, plural, dur } from './dom.js';
import { svg } from './icons.js';
import { thumb, photo } from './art.js';
import { SIDES, DIFF, UNIT, WING, SITE_COUNT, START_UNITS, START_WINGS } from '../sim/catalog.js';
import { UPS } from '../sim/sim.js';
import { MODES, missions, CAMP_N, upCost, SCENARIOS, GOAL_N, THEME_N, SIZE_N, goalText } from '../game/modes.js';

const b = (icon, t, o, d = {}, c = '', off = false) => `<button class="btn ${c}" data-do="${o}" ${Object.entries(d).map(([k, v]) => `data-${k}="${esc(v)}"`).join(' ')} ${off ? 'disabled' : ''}>${icon ? svg(icon) : ''}${t}</button>`;
const seg = (cur, name, list) => `<div class="seg" role="group">${list.map(([v, n]) => `<button data-do="mset" data-k2="${name}" data-v="${v}" aria-pressed="${String(cur) === String(v)}">${n}</button>`).join('')}</div>`;
const fld = (n, body, r = '', c = '') => `<div class="fld ${c}"><span>${n}${r ? `<b>${r}</b>` : ''}</span>${body}</div>`;
const sw = (cur, name, n, d) => `<button class="sw" style="border:0;padding:4px 0" role="switch" aria-checked="${!!cur}" data-do="mset" data-k2="${name}" data-v="${cur ? 0 : 1}"><i></i><span><b>${n}</b><small>${d}</small></span></button>`;
const crumb = (t, to = 'home') => `<div class="crumb"><button class="ib" data-do="scr" data-v="${to}" aria-label="Назад" title="Назад">${svg('left')}</button><h2>${t}</h2></div>`;
export const stars = (n, m = 3) => `<span class="stars" aria-label="${n} из ${m}">${Array.from({ length: m }, (_, i) => svg('cp', i < n ? 'on' : '')).join('')}</span>`;

/** Заставка — ночной пуск выбранной стороны; на экранах настройки она приглушена. */
export function menuHtml(A) {
  const f = { setup, camp, scen, edit, duo }[A.m.scr], a = f ? (['setup', 'camp', 'duo'].includes(A.m.scr) ? A.m.side : A.m.art) : A.m.art;
  return `<div class="art ${f ? 'dim' : ''}" data-side="${a}" aria-hidden="true"><i></i><i></i></div><div class="mm ${f ? `inner s-${A.m.scr}` : 'home'}">${(f || home)(A)}</div>`;
}

/** Кнопки claude.ai: доступ к странице, комментарии, кто сейчас здесь. Вне claude.ai эти элементы пустые. */
const PLAT = '<span class="plat" data-k="plat" data-keep><claude-share></claude-share><claude-comment></claude-comment><claude-people></claude-people></span>';
// тег сам показывает и скрывает вложенную кнопку, поэтому перерисовка его не трогает
const GIVE = `<claude-share class="give" data-k="give" data-keep hidden><button class="btn">${svg('users')}Дать доступ сопернику</button></claude-share>`;
function home(A) {
  const c = A.cont, C = A.camp, done = i => Object.keys(C[i].done).length, op = i => `${CAMP_N} операций с развитием командования${done(i) ? `, пройдено ${done(i)}` : ''}.`;
  const L = [['camp0', 'Кампания за Украину', op(0), 0], ['camp1', 'Кампания за Россию', op(1), 1], ...['ai', 'free', 'sandbox', 'scen', 'duo'].map(k => [k, MODES[k].n, MODES[k].d])];
  if (c) L.unshift(['cont', 'Продолжить', `${esc(c.gname || c.name)}. ${SIDES[c.side].name}, ${c.date} ${c.time}, потенциал ${c.pot}%.`, c.side]);
  const cur = L.find(q => q[0] === A.m.hov) || L.find(q => q[3] === A.m.art) || L[0]; // без наведения отмечена кампания той стороны, что на заставке
  const row = ([k, n, d, i]) => `<button class="mode ${k === cur[0] ? 'cur' : ''}" ${k === 'cont' ? `data-do="loadKey" data-key="${esc(c.key)}"` : `data-do="mode" data-v="${k}"`} data-hov="${k}" ${i === undefined ? '' : `data-art="${i}"`}><b>${n}</b><small>${d}</small></button>`;
  return `<h1 class="logo"><span>AIR</span> <span>DEFENSE</span> <span>COMMAND</span></h1><p class="lead">Командуйте противовоздушной обороной одной из двух равных сторон на карте от Карпат до Камчатки.</p>
  <nav class="modes" aria-label="Режимы игры">${L.map(row).join('')}</nav><p class="hint" aria-hidden="true">${cur[2]}</p>
  <div class="mline">${b('', 'Загрузить', 'dlg', { n: 'load' })}${b('', 'Настройки', 'dlg', { n: 'cfg' })}${b('', 'Как играть', 'dlg', { n: 'help' })}${PLAT}</div>
  <p class="fine">Сценарий вымышленный: характеристики техники, места объектов и события придуманы ради баланса, военные объекты на карте не соответствуют реальным.</p>`;
}
/** Карточка стороны: настоящая техника, численность и особый ресурс. */
export function sideCard(i, on, o = {}) {
  const S = SIDES[i], show = i ? ['s300v4', 'buk3', 'pantsir', 'su35'] : ['iris', 'nasams', 'gepard', 'f16'], u = Object.values(START_UNITS[i]).reduce((a, q) => a + q, 0), w = Object.values(START_WINGS[i]).reduce((a, q) => a + q, 0), n = Object.values(SITE_COUNT).reduce((a, q) => a + q, 0), N = k => (UNIT[k] || WING[k]).n;
  return `<button class="side" data-do="mset" data-k2="side" data-v="${i}" aria-pressed="${on}" ${o.off ? 'disabled' : ''}>${photo(i ? 's400' : 'patriot', i)}<span class="tick">${svg('check')}</span><span class="in"><h3>${S.name}</h3><p>${S.force}</p><span class="show">${show.map(k => `<span>${thumb(k, i)}${N(k)}</span>`).join('')}</span><span class="fx"><b>${n}</b> объектов в ${i ? 'регионах от Калининграда до Чукотки' : 'областях от Закарпатья до Луганщины'}</span><span class="fx"><b>${u}</b> ${plural(u, 'подразделение', 'подразделения', 'подразделений')} ПВО, <b>${w}</b> ${plural(w, 'эскадрилья', 'эскадрильи', 'эскадрилий')}, ${S.sp.toLowerCase()}</span></span></button>`;
}
const sides = (m, o) => `<div class="sides" role="group" aria-label="Выбор стороны">${[0, 1].map(i => sideCard(i, m.side === i, o)).join('')}</div>`;
const startBtn = (m, t = 'Начать игру', a = 'start') => `<div class="start"><button class="btn pri" data-do="${a}">${svg('play')}${t} за ${m.side ? 'Россию' : 'Украину'}</button></div>`;

function setup(A) {
  const m = A.m, k = m.mode;
  let f = '';
  if (k === 'ai') f = fld('Противник', seg(m.diff, 'diff', DIFF.map((d, i) => [i, d.n])), DIFF[m.diff].d, 'w2') + fld('Длительность партии', seg(m.hours, 'hours', [[48, '2 суток'], [96, '4 суток'], [168, '7 суток']])) + fld('Порог поражения', seg(m.lim, 'lim', [[45, '45%'], [55, '55%'], [65, '65%']])) + sw(m.asst, 'asst', 'Помощник по расстановке', 'Закупает и переставляет ЗРК за вас') + sw(m.ev, 'ev', 'Игровые события', 'Сбои, решения штаба, погода');
  if (k === 'free') f = fld('Активность противника', seg(m.raid, 'raid', [[0, 'Нет'], [.6, 'Низкая'], [1, 'Обычная'], [1.5, 'Высокая']]), '', 'w2') + fld('Мастерство противника', seg(m.diff, 'diff', DIFF.map((d, i) => [i, d.n])), '', 'w2') + fld('Начало', seg(m.start, 'start', [[7, 'Утро'], [13, 'День'], [21, 'Ночь']])) + sw(m.asst, 'asst', 'Помощник по расстановке', 'Закупает и переставляет ЗРК за вас') + sw(m.ev, 'ev', 'Игровые события', 'Сбои, решения штаба, погода');
  if (k === 'sandbox') f = fld('Противник', seg(m.raid, 'raid', [[0, 'Только защищается'], [1, 'Наносит удары']])) + fld('Начало', seg(m.start, 'start', [[7, 'Утро'], [13, 'День'], [21, 'Ночь']])) + sw(m.ev, 'ev', 'Игровые события', 'Сбои, решения штаба, погода');
  return crumb(MODES[k].n) + sides(m) + `<div class="setup">${f}</div>` + startBtn(m);
}

// ── кампания ──
/** Снимки к операциям: техника, на которой держится задача. */
const OPS = ['patriot power* nasams mvg trml uav* sampt f16', 's400 power* pantsir mog nebo uav* s300v4 su35'].map((l, i) => l.split(' ').map(k => k.endsWith('*') ? [k.slice(0, -1), i, 1] : [k, i]));
function camp(A) {
  const m = A.m, C = A.camp[m.side], L = missions(m.side, m.diff), open = Math.min(CAMP_N, Object.keys(C.done).length), q = L[m.idx], S = SIDES[m.side], tot = Object.values(C.done).reduce((a, x) => a + x, 0), pts = tot - Object.values(C.up).reduce((a, l) => a + l * (l + 1) / 2, 0), mx = [...Array(open)].every((_, i) => C.done[i]) ? open : open;
  return crumb(`Кампания за ${m.side ? 'Россию' : 'Украину'}`) + `<div class="camp"><div class="box"><h3>Операции <span>${tot} из ${CAMP_N * 3} ${svg('cp', 'on')}</span></h3>${L.map(x => { const lock = x.i > mx; return `<button class="ms" data-do="mset" data-k2="idx" data-v="${x.i}" aria-pressed="${m.idx === x.i}" ${lock ? 'disabled' : ''}><span class="n">${lock ? svg('lock') : thumb(...OPS[m.side][x.i % 8])}</span><span><b>${x.n}</b><small>${x.p}</small></span>${C.done[x.i] ? stars(C.done[x.i]) : '<span></span>'}</button>`; }).join('')}</div>
  <div class="stack"><div class="box op">${photo(...OPS[m.side][m.idx % 8])}<div class="sec"><h2>${q.n}</h2><p class="dim">${q.p}. ${dur(q.hours)}, начало в ${String(q.start).padStart(2, '0')}:00.</p><p class="txt">${q.b}</p><div>${q.obj.map(g => `<div class="goal"><span class="${g.main ? 'warn' : 'mut'}">${svg(g.main ? 'cp' : 'flag')}</span><span>${g.m}</span><span class="mut">${g.main ? 'главная' : 'звезда'}</span></div>`).join('')}</div>${fld('Сложность', seg(m.diff, 'diff', DIFF.map((d, i) => [i, d.n])))}<div class="start"><button class="btn pri" data-do="startCamp">${svg('play')}Начать операцию</button></div></div></div>
  <div class="box"><h3>Развитие командования <span>${pts} ${plural(pts, 'очко', 'очка', 'очков')}</span></h3><div class="ups">${Object.entries(UPS).map(([k, u]) => { const l = C.up[k], c = upCost(l); return `<div class="up"><b>${u.n[m.side]} ${stars(l)}</b>${l < 3 ? `<button class="btn" data-do="up" data-key="${k}" ${pts >= c ? '' : 'disabled'}>${c} ${plural(c, 'очко', 'очка', 'очков')}</button>` : '<span class="ok">максимум</span>'}<small>${u.d} за уровень</small></div>`; }).join('')}</div><p class="note" style="padding:4px 16px 14px">Очки дают звёзды: победа и две дополнительные задачи в каждой операции. ${S.hq} учитывает улучшения во всех следующих операциях.</p></div></div></div>`;
}

// ── сценарии ──
/** Снимок к сценарию: у готовых свой, у остальных — по теме первой волны. */
const SCN = { b1: ['uav', 1], b2: ['power', 0, 1], b3: ['hub', 0, 1], b4: ['cruise', 1], b5: ['su34', 1], power: ['power', 0, 1], blind: ['radar', 0, 1], air: ['airfield', 0, 1], supply: ['depot', 0, 1] };
function scenCard(A, q, own) {
  const play = i => b('play', `За ${i ? 'Россию' : 'Украину'}`, 'startScen', { id: q.id, s: i });
  return `<div class="box" data-k="${esc(q.id)}">${photo(...(SCN[q.id] || SCN[q.waves[0]?.theme] || ['jet', 0]))}<b>${esc(q.name)}</b><p>${esc(q.desc) || 'Без описания.'}</p><small class="mut">${dur(q.hours)}, ${DIFF[q.diff].n.toLowerCase()} противник${q.snap ? ', своя расстановка' : q.waves.length ? `, ${q.waves.length}&nbsp;${plural(q.waves.length, 'волна', 'волны', 'волн')}` : ''}${q.goals.length ? `, ${q.goals.length}&nbsp;${plural(q.goals.length, 'задача', 'задачи', 'задач')}` : ''}</small><div class="row">${play(0)}${play(1)}</div>${own ? `<div class="row">${q.snap ? '' : b('edit', 'Изменить', 'edScen', { id: q.id })}${b('copy', 'Код', 'shScen', { id: q.id })}${b('trash', 'Удалить', 'rmScen', { id: q.id }, 'dng')}</div>` : `<div class="row">${b('copy', 'Взять за основу', 'cpScen', { id: q.id })}</div>`}</div>`;
}
function scen(A) {
  return crumb('Сценарии') + `<div class="mline" style="margin:0 0 16px">${b('plus', 'Создать сценарий', 'newScen', {}, 'pri')}</div>${A.scens.length ? `<h3 class="cap top">Мои сценарии</h3><div class="scn">${A.scens.map(q => scenCard(A, q, 1)).join('')}</div>` : ''}<h3 class="cap top">Готовые сценарии</h3><div class="scn">${SCENARIOS.map(q => scenCard(A, q, 0)).join('')}</div>
  <div class="box" style="margin-top:18px;padding:14px 15px"><div class="fld"><span>Код сценария от другого игрока</span><textarea id="sc-code" placeholder="Вставьте код" aria-label="Код сценария"></textarea></div><div class="row" style="margin-top:9px">${b('down2', 'Добавить по коду', 'imScen')}</div></div>`;
}
const inp = (n, v, path, o = {}) => `<label class="fld"><span>${n}</span><input type="${o.t || 'number'}" ${o.t === 'text' ? `maxlength="${o.max || 60}"` : `min="${o.min ?? 0}" max="${o.max ?? 999}" step="${o.step || 1}" inputmode="decimal"`} value="${esc(v)}" data-in="ed" data-p="${path}"></label>`;
/** Значение вне списка (из готового или присланного сценария) добавляется отдельной строкой, чтобы не подменить его первым вариантом. */
const known = (l, v, path) => l.some(([k]) => String(k) === String(v)) ? l : [...l, [v, path.endsWith('every') ? `каждые ${v} ч` : `×${v}`]];
const sel = (n, v, path, l) => `<label class="fld"><span>${n}</span><select data-in="ed" data-p="${path}">${known(l, v, path).map(([k, t]) => `<option value="${esc(k)}" ${String(k) === String(v) ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`;
function edit(A) {
  const q = A.ed, R = i => `<div class="box" style="padding:14px 15px"><b class="cap">${i ? 'Противник' : 'Сторона игрока'}</b><div class="grid2" style="gap:10px;margin-top:9px">${inp('Бюджет', q.res[i].budget, `res.${i}.budget`, { max: 5000, step: 10 })}${inp('Боекомплект', q.res[i].ammo, `res.${i}.ammo`, { max: 3000, step: 10 })}${inp('Командные очки', q.res[i].cp, `res.${i}.cp`, { max: 60 })}${inp('Особый ресурс', q.res[i].sp, `res.${i}.sp`, { max: 400, step: 5 })}${sel('Численность войск', q.force[i], `force.${i}`, [[.5, 'половина'], [.75, 'три четверти'], [1, 'обычная'], [1.35, 'усиленная'], [1.8, 'почти двойная']])}${sel('Запас БПЛА и ракет', q.arms[i], `arms.${i}`, [[0, 'пусто'], [.5, 'половина'], [1, 'обычный'], [1.8, 'увеличенный'], [2.6, 'огромный']])}</div></div>`;
  return crumb('Редактор сценария', 'scen') + `<div class="box" style="padding:15px"><div class="grid2">${inp('Название', q.name, 'name', { t: 'text' })}${inp('Описание для брифинга', q.desc, 'desc', { t: 'text', max: 400 })}</div><div class="setup" style="border:0;padding:0;background:none">${inp('Начало, час', q.start, 'start', { max: 23 })}${inp('Длительность, часов', q.hours, 'hours', { min: 4, max: 240 })}${inp('Порог поражения, %', q.lim, 'lim', { max: 90 })}${sel('Мастерство противника', q.diff, 'diff', DIFF.map((d, i) => [i, d.n]))}${sel('Собственные удары противника', q.raid, 'raid', [[0, 'нет'], [.5, 'редкие'], [1, 'обычные'], [1.5, 'частые'], [2.2, 'непрерывные']])}${sel('Игровые события', q.ev, 'ev', [[0, 'нет'], [1, 'обычно'], [2, 'часто']])}${sel('Погода', q.wx, 'wx', [[1, 'грозовые фронты'], [0, 'ясно']])}${sel('Скрытых площадок у каждой стороны', q.covert || 0, 'covert', [[0, 'нет'], [1, '1'], [2, '2'], [3, '3']])}</div></div>
  <div class="grid2" style="margin-top:12px">${R(0)}${R(1)}</div>
  <div class="box" style="margin-top:12px;padding:14px 15px"><b class="cap">Волны ударов</b>${q.waves.map((w, i) => `<div class="wave" data-k="w${i}">${inp('Час', w.h, `waves.${i}.h`, { max: 240, step: .5 })}${sel('Кто бьёт', w.by, `waves.${i}.by`, [['foe', 'противник'], ['me', 'игрок']])}${sel('Размер', w.size, `waves.${i}.size`, Object.entries(SIZE_N))}${sel('Цели', w.theme, `waves.${i}.theme`, Object.entries(THEME_N))}${sel('Повтор', w.every || 0, `waves.${i}.every`, [[0, 'один раз'], [2, 'каждые 2 ч'], [4, 'каждые 4 ч'], [6, 'каждые 6 ч'], [12, 'каждые 12 ч'], [24, 'раз в сутки']])}<button class="ib" data-do="edRm" data-p="waves" data-i="${i}" aria-label="Удалить волну" title="Удалить волну">${svg('trash')}</button></div>`).join('') || '<p class="note" style="margin-top:7px">Волн нет: удары наносит только компьютерный командующий.</p>'}<div class="row" style="margin-top:9px">${b('plus', 'Добавить волну', 'edAdd', { p: 'waves' })}</div></div>
  <div class="box" style="margin-top:12px;padding:14px 15px"><b class="cap">Задачи игрока</b>${q.goals.map((g, i) => `<div class="wave gl" data-k="g${i}">${sel('Задача', g.k, `goals.${i}.k`, Object.entries(GOAL_N))}${inp('Значение', g.v, `goals.${i}.v`, { max: 2000 })}${sel('Важность', g.main || 0, `goals.${i}.main`, [[1, 'главная'], [0, 'дополнительная']])}<button class="ib" data-do="edRm" data-p="goals" data-i="${i}" aria-label="Удалить задачу" title="Удалить задачу">${svg('trash')}</button></div>`).join('')}<p class="note" style="margin-top:7px">${q.goals.length ? q.goals.map(goalText).join('. ') + '.' : 'Без задач победа определяется по оперативному потенциалу.'}</p><div class="row" style="margin-top:9px">${b('plus', 'Добавить задачу', 'edAdd', { p: 'goals' })}</div></div>
  <div class="start">${b('save', 'Сохранить сценарий', 'edSave', {}, 'pri')}${b('play', 'Проверить за Украину', 'edPlay', { s: 0 })}${b('play', 'Проверить за Россию', 'edPlay', { s: 1 })}</div>`;
}

// ── два игрока ──
function duo(A) {
  const m = A.m, N = A.net;
  let h = crumb('Два игрока') + `<div class="seg" style="max-width:460px;margin-bottom:14px" role="group">${[['seat', 'За одним экраном'], ['net', 'По сети']].map(([k, n]) => `<button data-do="mset" data-k2="duo" data-v="${k}" aria-pressed="${m.duo === k}">${n}</button>`).join('')}</div>`;
  const opt = fld('Длительность партии', seg(m.hours, 'hours', [[48, '2 суток'], [96, '4 суток'], [168, '7 суток']])) + fld('Порог поражения', seg(m.lim, 'lim', [[45, '45%'], [55, '55%'], [65, '65%']])) + sw(m.ev, 'ev', 'Игровые события', 'Сбои, решения штаба, погода');
  if (m.duo === 'seat') return h + `<p class="say">Игроки командуют по очереди. Когда время хода выходит, игра встаёт на паузу, а экран закрывается до передачи устройства. Вне своего хода сторону ведёт её штаб по заданным настройкам. Выберите, кто начинает.</p>` + sides(m) + `<div class="setup">${fld('Длина хода', seg(m.turn, 'turn', [[60, '1 мин'], [120, '2 мин'], [180, '3 мин'], [300, '5 мин']]))}${opt}</div>` + startBtn(m, 'Начать партию', 'startSeat');
  if (N && !N.ses) return h + `<div class="box" style="padding:22px;max-width:560px"><h3 class="cap">${N.st === 'wait' ? 'Ждём второго игрока' : 'Подключаемся'}</h3><p class="code">${esc(N.code)}</p><p class="dim" style="line-height:1.45">${N.st === 'wait' ? `Передайте этот код сопернику: на экране «Два игрока, по сети» он вводит его и нажимает «Присоединиться». Вы играете за ${m.side ? 'Россию' : 'Украину'}.` : 'Если соединение не появилось за полминуты, проверьте код и то, что у соперника открыта та же игра.'}</p><p class="mut" style="margin-top:9px">Связь: ${esc(N.kind)}</p><div class="row" style="margin-top:14px">${b('close', 'Отменить', 'netStop')}</div></div>`;
  return h + (A.netKinds?.length === 0 ? '<p class="warn">Здесь нет доступного канала связи. Запустите игру через main.py в общей сети или играйте за одним экраном.</p>' : '') + sides(m) + `<div class="setup">${opt}</div><div class="start"><button class="btn pri" data-do="netHost">${svg('users')}Создать партию</button><span class="dim">или</span><label class="fld" style="width:150px"><span class="sr">Код партии</span><input type="text" id="net-code" maxlength="6" placeholder="Код партии" autocomplete="off" style="text-transform:uppercase"></label>${b('right', 'Присоединиться', 'netJoin')}</div><p class="note" style="margin-top:12px;max-width:46em">${esc(A.netHint || '')}</p>${A.netKinds?.[0] === 'через claude.ai' ? GIVE : ''}`;
}

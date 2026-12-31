// Пульт пуска в карточке цели и в карточке своего комплекса: кого, чем и сколькими ракетами.
// У Украины пуск удержанием клавиши, у России красная кнопка под откидной крышкой.
import { esc, clamp, plural, low, kmTxt as km } from './dom.js';
import { svg } from './icons.js';
import { thumb } from './art.js';
import { audio } from './audio.js';
import { trackName } from './hud.js';
import { UNIT, AIR } from '../sim/catalog.js';
import { dist } from '../sim/math.js';

export const HOLD = 600;
const DANG = { ball: 9, cruise: 6, jet: 4, strike: 5, uav: 2, decoy: 1, recon: 3, fighter: 3, awacs: 2 };
const NEVER = 'Не поражает такие цели';
/** Причины, из-за которых не стреляет сам комплекс, а не выбранная цель. */
const SELF = ['Перезаряжается', 'Не развёрнут', 'Выключен', 'Повреждён', 'Нет готовых ракет'];
/** Вероятность поражения одной ракетой: та же, что возьмёт расчёт при пуске. */
const chance = (S, u, t, a, d) => clamp(S.odds(u, a, d) * (.6 + .4 * Math.min(1, t.q / 90)), .01, .97);

/** Состояние пульта: выбранные комплекс и цель, число ракет, удержание, крышка. */
export const newCon = () => ({ key: '', ord: [], tOrd: 0, u: 0, a: 0, n: 1, hold: 0, open: 0, shut: 0, hit: 0, hint: 0, go: null });

/** Порядок строк держится несколько секунд, чтобы список не прыгал под рукой. */
function order(C, key, l, id, best) {
  const now = performance.now();
  if (C.key !== key) { C.key = key; C.u = C.a = 0; C.n = 1; C.ord = []; drop(C); }
  if (!C.ord.length || now - C.tOrd > 8000 && !C.hold && !C.open) { C.ord = l.slice().sort(best).map(id); C.tOrd = now; }
  const at = o => { const i = C.ord.indexOf(id(o)); return i < 0 ? 999 : i; }; return l.sort((a, b) => at(a) - at(b) || id(a) - id(b));
}
const drop = C => { C.hold = C.open = C.shut = C.hit = 0; C.go = null; };

const row = (o, sel, pic, name, line, d) => `<button class="gun ${sel ? 'sel' : ''} ${o.no ? 'off' : ''}" role="radio" aria-checked="${!!sel}" data-k="g${d.id}" data-do="${d.do}" data-id="${d.id}">${pic}<span><b>${name}</b><small>${line}</small></span><em class="num">${o.no ? '' : o.pk && !o.un ? `${Math.round(o.pk * 100)}%` : '?'}</em></button>`;

/** Свои комплексы для выбранной цели. */
export function fireTrack(A, t) {
  const S = A.S, a = t.st === 'l' && S.air.get(t.a) || t, C = A.con; if (t.dead || a.s === A.me) return '';
  const l = S.s.units.filter(u => u.s === A.me && UNIT[u.k].rng).map(u => { const d = dist(u.x, u.y, a.x, a.y), no = t.st === 'l' ? S.noFire(u, t) : 'Контакт потерян'; return { u, d, no, un: !t.cl, pk: no ? 0 : chance(S, u, t, a, d) }; }).filter(o => (o.no !== NEVER || !t.cl) && (!o.no || o.d < UNIT[o.u.k].rng * 1.7 + 25));
  order(C, `t${t.a}`, l, o => o.u.id, (x, y) => !!x.no - !!y.no || (x.no ? (x.d > UNIT[x.u.k].rng) - (y.d > UNIT[y.u.k].rng) || x.d - y.d : y.pk - x.pk));
  const ok = l.filter(o => !o.no), top = ok.slice(0, 4), list = [...top, ...l.filter(o => o.no).slice(0, Math.max(1, 3 - top.length))].sort((x, y) => l.indexOf(x) - l.indexOf(y));   // строк почти всегда поровну: кнопка не уезжает из-под руки
  const cur = list.find(o => o.u.id === C.u) || ok[0] || list[0], U = cur && UNIT[cur.u.k]; if (cur) A.cam.warm([cur.u.k]);
  const air = S.s.shots.filter(q => q.a === t.a && q.s === A.me), near = air.reduce((m, q) => Math.min(m, dist(q.x, q.y, a.x, a.y)), 1e9);
  const fly = !air.length ? '' : air.every(q => q.f === 'g') ? 'огонь ведётся' : `${air.length === 1 ? 'ракета в полёте' : `${air.length} ${plural(air.length, 'ракета', 'ракеты', 'ракет')} в полёте`}${A.cam.i?.a.id === t.a ? '' : `, ${km(near)}\u00a0км`}`, head = q => `<h3>Пуск по цели <span class="${fly ? 'fly' : ''}">${fly || q}</span></h3>`;
  if (!cur) return `<section class="sec fire-s">${head('')}<p class="note">Рядом нет своих комплексов, которые достанут эту цель. Поднимите перехват или передвиньте ЗРК на её маршрут.</p></section>`;
  return `<section class="sec fire-s">${head(ok.length ? 'вероятность' : '')}<div role="radiogroup" aria-label="Чем стрелять">${list.map(o => { const V = UNIT[o.u.k]; return row(o, o === cur, thumb(o.u.k, o.u.s), esc(o.u.nm), o.no ? `${o.no}, ${km(o.d)}\u00a0км` : `${km(o.d)}\u00a0км, ${V.role === 'G' ? 'боезапас' : 'ракет'} ${o.u.rd} из ${V.ready}`, { do: 'conU', id: o.u.id }); }).join('')}</div>${trigger(A, cur.u, t, cur.no, U)}</section>`;
}

/** Цели для своего комплекса. */
export function fireUnit(A, u) {
  const S = A.S, U = UNIT[u.k], C = A.con; if (!U.rng) return '';
  const l = S.s.tr[A.me].filter(t => t.st === 'l' && !t.dead).map(t => { const a = S.air.get(t.a), d = a ? dist(u.x, u.y, a.x, a.y) : 1e9, no = a ? S.noFire(u, t) : 'Цель потеряна'; return { t, a, d, no, un: !t.cl, pk: a && !no ? chance(S, u, t, a, d) : 0 }; }).filter(o => o.a && o.d <= U.rng && (o.no !== NEVER || !o.t.cl));
  order(C, `u${u.id}`, l, o => o.t.a, (x, y) => !!x.no - !!y.no || (DANG[y.t.cl ? y.t.k : ''] || 1.5) - (DANG[x.t.cl ? x.t.k : ''] || 1.5) || y.pk - x.pk);
  if (!l.length) return `<section class="sec fire-s"><h3>Пуск</h3><p class="note">В зоне поражения сейчас нет целей.</p></section>`;
  const own = l.every(o => SELF.includes(o.no)) ? l[0].no : ''; if (own) return `<section class="sec fire-s"><h3>Пуск</h3><p class="note warn">${{ 'Перезаряжается': 'Идёт перезарядка, пуск невозможен.', 'Не развёрнут': 'Комплекс не развёрнут, пуск невозможен.', 'Выключен': 'Комплекс выключен. Включите его, чтобы стрелять.', 'Повреждён': 'Техника повреждена, пуск невозможен.', 'Нет готовых ракет': 'Готовых ракет нет, нужна перезарядка.' }[own]} В зоне ${l.length} ${plural(l.length, 'цель', 'цели', 'целей')}.</p></section>`;
  const list = l.slice(0, 5), cur = list.find(o => o.t.a === C.a) || list.find(o => !o.no) || list[0]; A.cam.warm([u.k]);
  return `<section class="sec fire-s"><h3>Пуск <span>вероятность</span></h3><div role="radiogroup" aria-label="По какой цели">${list.map(o => row(o, o === cur, `<span class="ic">${svg(o.t.cl ? AIR[o.t.k]?.icon || 'a_unk' : 'a_unk')}</span>`, `${o.t.c}, ${esc(low(trackName(S, o.t, A.me)))}`, o.no ? `${o.no}, ${km(o.d)}\u00a0км` : `${km(o.d)}\u00a0км`, { do: 'conA', id: o.t.a })).join('')}</div>${trigger(A, u, cur.t, cur.no, U)}</section>`;
}

function trigger(A, u, t, no, U) {
  const C = A.con, gun = U.role === 'G', two = !gun && u.rd > 1, n = two ? C.n : 1; C.go = no ? null : { id: u.id, a: t.a, n }; if (no) C.hold = 0;
  const what = gun ? 'Огонь' : 'Пуск', aim = `${what}: ${u.nm} по цели ${t.c}`, seg = two ? `<div class="seg" role="group" aria-label="Сколько ракет">${[1, 2].map(i => `<button data-do="conN" data-v="${i}" aria-pressed="${n === i}">${i === 1 ? 'Одна ракета' : 'Две ракеты'}</button>`).join('')}</div>` : '';
  if (!A.me) return `<div class="trig">${seg}<button class="fire ${C.hold ? 'hold' : ''} ${C.hit ? 'hit' : ''} ${C.hint ? 'hint' : ''}" id="fire" data-fire="hold" data-do="fire" ${no && !C.hit ? 'disabled' : ''} aria-label="${esc(aim)}" title="${no ? esc(no) : 'Удерживайте клавишу, чтобы произвести пуск'}"><i></i><b>${C.hit ? gun ? 'Огонь открыт' : 'Пуск произведён' : what}</b><small>${C.hit ? '' : no ? no.toLowerCase() : 'удерживайте'}</small></button></div>`;
  const st = C.hit ? 'hit' : C.open ? 'open' : C.shut ? 'shut' : '';
  return `<div class="trig"><div class="plate"><button class="guard ${st}" id="fire" data-do="guard" ${no && !C.hit ? 'disabled' : ''} aria-label="${esc(C.open ? aim : `Откинуть крышку. ${aim}`)}" title="${no ? esc(no) : C.open ? what : 'Откинуть крышку'}"></button><div><b>${C.hit ? gun ? 'Огонь открыт' : 'Пуск произведён' : what}</b><p>${C.hit ? '' : no ? esc(no) : C.open ? 'Нажмите красную кнопку' : 'Откиньте крышку'}</p>${seg}</div></div></div>`;
}

/** Ведёт удержание клавиши, крышку кнопки и подсказку. */
export class Trigger {
  constructor(A) {
    this.A = A; const C = () => A.con, off = () => { const c = C(); if (!c.hold) return; if (performance.now() - c.hold < 260) c.hint = performance.now(); c.hold = 0; A.dirty = true; audio.stop('arm'); };
    document.addEventListener('pointerdown', e => { const b = e.target.closest?.('[data-fire="hold"]'); if (!b || b.disabled || e.button > 0) return; const c = C(); c.hold = performance.now(); c.hint = 0; A.dirty = true; audio.play('arm', A.me); });
    for (const n of ['pointerup', 'pointercancel', 'blur']) addEventListener(n, off);
    document.addEventListener('contextmenu', e => { if (e.target.closest?.('[data-fire]')) e.preventDefault(); });
  }
  tick(now) {
    const A = this.A, c = A.con, end = (k, ms) => { if (c[k] && now - c[k] > ms) { c[k] = 0; A.dirty = true; return 1; } return 0; };
    if (c.hold && now - c.hold >= HOLD) { c.hold = 0; this.fire(); }
    if (end('hit', 950) && A.me) c.shut = now; if (end('open', 7000)) c.shut = now; end('shut', 260); end('hint', 1300);
  }
  /** Крышка: первое нажатие открывает, второе производит пуск. */
  guard() { const c = this.A.con; if (c.hit) return; if (!c.open) { c.open = performance.now(); c.shut = 0; audio.play('latch', 1); } else this.fire(); }
  fire() {
    const A = this.A, c = A.con, g = c.go; if (!g) { audio.play('no'); return; }
    c.open = c.hold = c.hint = 0; if (A.me) audio.play('press'); const r = A.cmd({ k: 'fire', ...g }); if (!r.err) { c.hit = performance.now(); A.step('fire'); } A.dirty = true;
  }
}

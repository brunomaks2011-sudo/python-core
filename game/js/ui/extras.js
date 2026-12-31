// Слои карты, подсказки, песочница, первые шаги, строка размещения.
import { esc, num, dur } from './dom.js';
import { svg } from './icons.js';
import { SIDES, SITE, SITE_KEYS, UNIT, ROLE, WING, ARM_KEYS, AIR } from '../sim/catalog.js';
import { siteState, unitState, trackName } from './hud.js';
import { MAP_MODES } from './view.js';

const sw = (on, a, n, d = '') => `<button class="sw" role="switch" aria-checked="${!!on}" ${a}><i></i><span><b>${n}</b>${d ? `<small>${d}</small>` : ''}</span></button>`;

export function ctlHtml(A) {
  const b = (i, t, d, on, x = '') => `<button class="ib ${on ? 'on' : ''}" data-do="${d}" ${x} title="${t}" aria-label="${t}">${svg(i)}</button>`;
  return `<div class="stack">${b('plus', 'Приблизить', 'zoom', 0, 'data-v="1"')}${b('minus', 'Отдалить', 'zoom', 0, 'data-v="-1"')}</div>${b('full', 'Вся карта (M)', 'whole')}${b('home', 'Своя территория', 'front')}${b('layers', 'Слои и режимы карты (L)', 'layers', A.layersOn)}${b('search', 'Найти город, регион или объект', 'find', A.findOn)}`;
}

export function layersHtml(A) {
  const V = A.view, L = V.E.layers, Z = V.zones, O = V.O.show, T = V.L.on;
  const t = (g, k, n, on) => sw(on, `data-do="layer" data-g="${g}" data-key="${k}"`, n);
  return `<h3 class="grp">Режим карты</h3><div style="padding:2px 14px 12px;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px">${Object.entries(MAP_MODES).map(([k, n]) => `<button class="btn ${V.mapMode === k ? 'on' : ''}" style="padding:6px 4px;font-size:14.5px;justify-content:center;text-align:center" data-do="mapmode" data-v="${k}" aria-pressed="${V.mapMode === k}">${n}</button>`).join('')}</div>
  <h3 class="grp">Зоны</h3>${t('z', 'own', 'Своё обнаружение', Z.own)}${t('z', 'sam', 'Своя зона поражения', Z.sam)}${t('z', 'foe', 'Известная ПВО противника', Z.foe)}${t('z', 'foeR', 'Известные РЛС противника', Z.foeR)}
  <h3 class="grp">Обстановка</h3>${t('o', 'sites', 'Объекты', O.sites)}${t('o', 'units', 'Подразделения', O.units)}${t('o', 'trails', 'Следы целей', O.trails)}${t('o', 'routes', 'Маршруты ударов', O.routes)}${t('o', 'trains', 'Эшелоны', O.trains)}${t('e', 'weather', 'Погода и помехи', L.weather)}
  <h3 class="grp">Местность</h3>${t('l', 'cities', 'Города', T.cities)}${t('l', 'regions', 'Названия регионов', T.regions)}${t('e', 'borders', 'Границы регионов', L.borders)}${t('e', 'roads', 'Дороги', L.roads)}${t('e', 'rails', 'Железные дороги', L.rails)}${t('e', 'rivers', 'Реки', L.rivers)}${t('e', 'night', 'День и ночь', L.night)}${t('l', 'grid', 'Координатная сетка', T.grid)}`;
}

/** Поиск по карте: города, регионы, свои и известные объекты. */
export function findHtml(A) {
  const q = (A.findQ || '').trim().toLowerCase().replace(/ё/g, 'е'), S = A.S, out = [];
  const N = s => String(s || '').toLowerCase().replace(/ё/g, 'е');
  if (q.length > 1) {
    for (const r of A.view.D.regions) if (N(r.ru).includes(q) || N(r.uk).includes(q)) out.push([N(r.ru).startsWith(q) ? 0 : 2, 'region', r.id, 'flag', A.view.L.regName(r), SIDES[r.side].name]);
    for (const c of A.view.D.cities) if (c.reg && (N(c.ru).startsWith(q) || N(c.loc).startsWith(q))) out.push([1 - Math.min(.9, Math.log10((c.pop || 1) + 1) / 8), 'city', c.id, 'home', A.view.L.name(c), A.reg(c.reg)]);
    if (S) for (const o of S.s.sites) if ((o.s === A.me || o.kn) && N(o.nm).includes(q)) out.push([1.5, 'site', o.id, SITE[o.t].icon, `${SITE[o.t].s} «${o.nm}»`, `${A.city(o.cid)}, ${SIDES[o.s].name}`]);
    if (S) for (const o of S.s.units) if (o.s === A.me && N(o.nm).includes(q)) out.push([1.7, 'unit', o.id, ROLE[UNIT[o.k].role].icon, o.nm, A.city(o.cid)]);
  }
  out.sort((a, b) => a[0] - b[0]);
  return `<div style="padding:12px"><label><span class="sr">Поиск</span><input type="text" id="find" data-in="find" value="${esc(A.findQ || '')}" placeholder="Город, регион, объект" autocomplete="off"></label></div>${out.slice(0, 14).map(o => `<button class="it" data-do="found" data-t="${o[1]}" data-id="${o[2]}"><span class="ic">${svg(o[3])}</span><div><b>${esc(o[4])}</b><span class="sub">${esc(o[5])}</span></div></button>`).join('') || (q.length > 1 ? '<p class="empty">Ничего не найдено.</p>' : `<p class="empty">На карте ${num(A.view.D.cities.length)} населённых пунктов и ${A.view.D.regions.length} регионов.</p>`)}`;
}

export function tipHtml(A, h) {
  const S = A.S, rev = A.view.O.reveal;
  if (h.t === 'city') { const c = S.e.cityById.get(h.id), g = S.s.reg[c.reg - 1]; return `<b>${esc(A.view.L.name(c))}</b><span>${c.pop ? `${num(c.pop)} жителей` : A.reg(c.reg)}</span>${g.al && (A.view.D.regions[c.reg - 1].side === A.me || rev) ? '<span class="warn">Воздушная тревога</span>' : ''}`; }
  if (h.t === 'region') return A.view.cam.z < 6.4 ? `<b>${esc(A.view.L.regName(A.view.D.regions[h.id - 1]))}</b>` : '';
  if (h.t === 'track') { const t = S.trk[A.me].get(h.id); return t ? `<b>${t.c}: ${trackName(S, t, A.me)}</b><span>${t.st === 'x' ? 'Контакт потерян, идёт поиск' : `${Math.round(t.sp / 10) * 10} км/ч, точность ${Math.round(t.q)}%`}</span>` : ''; }
  if (h.t === 'air') { const a = S.air.get(h.id); return a ? `<b>${a.w ? WING[a.wk].n : S.armName(Math.max(0, a.s), a.k)}</b><span>${num(a.sp)} км/ч</span>` : ''; }
  const o = S.obj.get(h.id); if (!o) return '';
  const own = o.s === A.me || rev;
  if (h.t === 'site') { const st = own ? siteState(S, o) : null; return `<b>${SITE[o.t].s} «${esc(o.nm)}»</b><span>${own ? `<span class="${st[1]}" style="display:inline">${st[0]}</span>, ${Math.round(o.hp)}%` : `${SIDES[o.s].name}, по разведке ${Math.round(o.kh)}%`}</span>`; }
  if (h.t === 'unit') { const U = UNIT[o.k], st = own ? unitState(S, o) : null; return `<b>${own ? esc(o.nm) : U.n}</b><span>${own ? `<span class="${st[1]}" style="display:inline">${st[0]}</span>${U.ready ? `, ракет ${o.rd} из ${U.ready}` : ''}` : `${ROLE[U.role].s}, данные ${dur((S.s.t - o.kn) / 720)} назад`}</span>`; }
  if (h.t === 'cov') return `<b>Скрытая площадка «${esc(o.nm)}»</b><span>${o.rdy <= S.s.t ? 'готова' : 'готовится'}</span>`;
  return '';
}

export function placeHtml(A, m, err) {
  return `<div style="flex:1;min-width:0"><b>${m.title}</b><span class="${err || (m.set && !m.ok) ? 'bad' : ''}">${esc(err || (m.set ? m.txt : '') || m.help || 'Нажмите нужное место на карте. Esc отменяет.')}</span></div>${m.set ? `<button class="btn pri" data-do="placeOk" ${m.ok ? '' : 'disabled'}>${svg('check')}Подтвердить</button>` : ''}<button class="btn" data-do="placeNo">${m.keep ? 'Готово' : 'Отмена'}</button>`;
}

// ── первые шаги ──
export const STEPS = [
  ['sel', 'Нажмите на любой ЗРК, радар или регион', 'info'], ['buy', 'Разверните новый комплекс: вкладка «Техника», затем место на карте', 'eq'],
  ['fire', 'Сбейте цель вручную: нажмите на неё на карте и произведите пуск', 'fire'],
  ['recon', 'Отправьте разведывательный БПЛА на территорию противника', 'recon'], ['raid', 'Спланируйте удар по разведанному объекту', 'raid'], ['region', 'Откройте свой регион и выберите действие', 'region'],
];
export function stepsHtml(A) {
  const d = A.cfg.steps || {}; if (d.off || STEPS.every(q => d[q[0]])) return '';
  return `<section class="sec"><h3>Первые шаги <button class="mut" data-do="stepsOff" style="min-height:24px;font:400 14px var(--ui)">Скрыть</button></h3>${STEPS.map(([k, n, go]) => `<button class="mini-it" data-do="step" data-v="${go}" data-key="${k}">${svg(d[k] ? 'check' : 'right', d[k] ? 'ok' : '')}<span class="${d[k] ? 'mut' : ''}">${n}</span></button>`).join('')}</section>`;
}

// ── песочница ──
export function sandHtml(A) {
  const s = A.S.s, b = A.sb, opt = (l, v) => l.map(([k, n]) => `<option value="${k}" ${String(k) === String(v) ? 'selected' : ''}>${n}</option>`).join(''), foe = 1 - A.me;
  return `<section class="sec stack"><h3>Песочница <span>ресурсы не ограничены</span></h3>
  <div class="acts">${`<button class="btn wide" data-do="swap">${svg('users')}<span>Играть за ${foe ? 'Россию' : 'Украину'}</span></button>`}</div>
  <div style="margin:14px calc(var(--pad) * -1) 0">${sw(A.view.O.reveal, 'data-do="reveal"', 'Видеть обе стороны')}${sw(s.ctl[foe] === 'ai', 'data-do="sbAi"', 'Компьютерный противник', 'Наносит удары и управляет обороной')}</div>
  <div class="grid2" style="gap:8px;grid-template-columns:2.4fr 1fr"><label class="fld"><span>Цели</span><select data-in="sbKey">${opt(ARM_KEYS.filter(k => k !== 'recon').map(k => [k, k === 'ball' ? 'Баллистическая' : AIR[k].n]), b.key)}</select></label><label class="fld"><span>Сколько</span><select data-in="sbN">${opt([[1, 1], [4, 4], [8, 8], [16, 16], [30, 30]], b.n)}</select></label></div>
  <div class="seg" role="group" aria-label="Чьи цели"><button data-do="sbF" data-v="${foe}" aria-pressed="${b.f === foe}">Против нас</button><button data-do="sbF" data-v="${A.me}" aria-pressed="${b.f === A.me}">Против них</button></div>
  <button class="btn pri" style="width:100%" data-do="sbAir">${svg('target')}Указать, откуда запускать</button>
  <label class="fld"><span>Поставить на территории противника</span><select data-in="sbPut"><optgroup label="Объекты">${opt(SITE_KEYS.map(k => [k, SITE[k].n]), b.put)}</optgroup><optgroup label="Техника">${opt(Object.values(UNIT).filter(u => u.side === foe).map(u => [u.key, u.n]), b.put)}</optgroup></select></label>
  <div class="acts"><button class="btn" data-do="sbPlace">${svg('plus')}<span>Поставить</span></button><button class="btn" data-do="sbStorm">${svg('storm')}<span>Гроза</span></button><button class="btn" data-do="cmd" data-c='{"k":"sbClear"}'>${svg('trash')}<span>Очистить небо</span></button><button class="btn" data-do="cmd" data-c='{"k":"sbRes"}' data-ok="Склады пополнены">${svg('ammo')}<span>Пополнить</span></button></div></section>`;
}

// Окно наблюдения: рамка вокруг картинки, правила показа, темп времени при ручном пуске.
// Саму картинку рисует map/launchcam.js на холсте эффектов ровно под прозрачным окном рамки.
import { $, esc, morph, low, kmTxt as km } from './dom.js';
import { svg } from './icons.js';
import { audio } from './audio.js';
import { trackName } from './hud.js';
import { UNIT } from '../sim/catalog.js';
import { dist } from '../sim/math.js';
import { SIZE } from '../map/launchcam.js';

const GAP = 12000, RANK = { L: 4, M: 3, S: 2, G: 1 };

/** Прицельная марка: у Украины угловые скобки по размеру цели, у России круглая сетка с делениями. */
const mark = [
  k => { const w = Math.min(70, k * 86), h = Math.min(39, w * .60), a = 8, f = v => v.toFixed(1); return `<path d="M${f(80 - w)} ${f(45 - h + a)}V${f(45 - h)}H${f(80 - w + a)}M${f(80 + w - a)} ${f(45 - h)}H${f(80 + w)}V${f(45 - h + a)}M${f(80 + w)} ${f(45 + h - a)}V${f(45 + h)}H${f(80 + w - a)}M${f(80 - w + a)} ${f(45 + h)}H${f(80 - w)}V${f(45 + h - a)}"/><path d="M80 38v4M80 48v4M73 45h4M83 45h4"/>`; },
  () => `<circle cx="80" cy="45" r="33"/><path d="${Array.from({ length: 24 }, (_, i) => { const a = i * Math.PI / 12, c = Math.cos(a), s = Math.sin(a), l = i % 6 ? i % 2 ? 34.6 : 36 : 38; return `M${(80 + 33 * c).toFixed(1)} ${(45 + 33 * s).toFixed(1)}L${(80 + l * c).toFixed(1)} ${(45 + l * s).toFixed(1)}`; }).join('')}M80 12v24M80 54v24M47 45h24M89 45h24${[53, 59, 65, 95, 101, 107].map(x => `M${x} 43.400v3.200`).join('')}${[18, 24, 30, 60, 66, 72].map(y => `M78.400 ${y}h3.200`).join('')}"/><circle cx="80" cy="45" r=".7"/>`,
];
/** Что происходит сейчас: слова и цвет. */
function phase(c) {
  if (c.ph < 3) return c.gun ? ['Огонь', '', 0] : c.free ? ['В полёте', '', 1] : ['Пуск', '', 0];
  if (c.th < 0) return [c.gun ? 'Огонь' : 'Наведение', '', 1];
  return { k: ['Цель поражена', 'ok', 2], m: ['Промах', 'bad', 2], o: ['Цель сбил другой расчёт', 'ok', 2], s: ['Цель потеряна', 'warn', 2] }[c.res] || ['', '', 2];
}

export class CamWin {
  constructor(A) {
    this.A = A; this.F = A.view.F; this.win = this.F.win; this.el = $('#cam'); this.cand = []; this.late = []; this.pend = null; this.i = null; this.tEnd = -GAP; this.tP = 0; this.sig = ''; this.lastKey = ''; this.down = new Set(); this.tWarm = 0; this.warmed = '';
    this.win.onEnd = () => this.end(); this.win.onCue = (n, k) => { if (n) audio.play(n, A.me, k); };
    addEventListener('resize', () => this.place());
  }
  /** all — показывать и автоматические пуски, mine — только ручные, off — не показывать. */
  get mode() { return this.A.cfg.cam || (innerWidth <= 760 ? 'mine' : 'all'); }

  begin() { this.cand = []; this.late = []; this.pend = null; this.i = null; this.down.clear(); this.tEnd = performance.now() - GAP + 2500; this.warmed = ''; this.tWarm = performance.now() + 3000; }
  close() { this.pend = null; if (this.win.on) for (const n of ['roar', 'burst', 'hit']) audio.stop(n, 260); this.win.close(); this.end(); }
  /** Заранее загружает снимки: своей техники в начале партии и выбранного комплекса, когда открыт пульт. */
  warm(keys) { const k = keys.join(); if (k === this.warmed || this.mode === 'off') return; this.warmed = k; this.win.warm(keys); }

  // ── события партии ──
  /** Пуск. g — громкость с учётом того, видно ли место на карте. */
  launch(e, g) {
    const S = this.A.S, u = S.obj.get(e.by), a = S.air.get(e.a), q = S.s.shots.find(q => q.id === e.id), gun = e.f === 'g';
    if (e.f === 'a' || !u || !a || !q || !UNIT[u.k]) { audio.play('launch', this.A.me, g * .6); return; }
    const same = [this.pend, this.win.on && !this.win.on.res ? this.i : null, ...this.cand].find(c => c && c.u === u && c.a === a);
    if (same) { same.ids.push(e.id); same.miss *= 1 - q.pk; if (same === this.i) this.win.add(e.id); return; }
    const t = S.trk[u.s].get(a.id); this.cand.push({ key: u.k, u, a, ids: [e.id], res: [], man: !!e.man, gun, g, v: q.v, miss: 1 - q.pk, code: t?.c || '', nm: t ? trackName(S, t, u.s) : '' });
  }
  /** Исход выстрела; wait — на сколько миллисекунд картинка на карте отстаёт от расчёта. */
  outcome(e, wait) {
    if (e.k === 'kill') { this.down.add(e.ac); if (this.down.size > 60) this.down.delete(this.down.values().next().value); }
    if (e.id === undefined) return; this.late.push([performance.now() + Math.max(0, wait - 340), e.id, e.k === 'kill' ? 'k' : e.k === 'miss' ? 'm' : 's']);
  }

  // ── каждый кадр ──
  tick(now) {
    const w = this.win, A = this.A; if (!A.ses) return; w.speed = A.ses.speed * A.ses.slow;
    if (this.cand.length) this.choose(now);
    while (this.late.length && this.late[0][0] <= now) { const [, id, r] = this.late.shift(); this.result(id, r); }
    if (this.tWarm && now > this.tWarm) { this.tWarm = 0; if (this.mode === 'all') { const n = {}; for (const u of A.S.s.units) if (u.s === A.me && UNIT[u.k].rng) n[u.k] = (n[u.k] || 0) + 1; this.warm(Object.keys(n).sort((a, b) => RANK[UNIT[b].role] - RANK[UNIT[a].role] || n[b] - n[a]).slice(0, 6)); } }
    if (!w.on) return; if (!this.F.ready) { this.close(); return; }
    const s = phase(w.on)[0] + A.ses.paused; if (s !== this.sig || now - this.tP > 200) { this.sig = s; this.tP = now; this.paint(); }
  }
  result(id, r) {
    const c = [this.pend, this.i].find(c => c?.ids.includes(id)); if (!c) return; if (r === 's' && this.down.has(c.a.id)) r = 'o';
    if (c === this.pend) c.res.push([id, r]); else this.win.result(id, r);
  }
  /** Из пусков одного мгновения показывает самый важный: ручной, затем дальний комплекс, не тот же тип, что в прошлый раз. */
  choose(now) {
    const A = this.A, l = this.cand, m = this.mode; this.cand = []; let c = null;
    if (m !== 'off' && !document.hidden && $('#cover').hidden) {
      c = l.findLast(c => c.man);
      if (!c && m === 'all' && !this.pend && !this.win.on && !A.dlg && !A.view.mode && A.ses.speed <= 2 && now - this.tEnd > GAP) c = l.sort((a, b) => this.rank(b) - this.rank(a))[0];
    }
    for (const q of l) if (q !== c) audio.play(q.gun ? 'gun' : 'launch', A.me, q.g);
    if (c) this.show(c);
  }
  rank(c) { return RANK[UNIT[c.key].role] - (c.key === this.lastKey ? 2.5 : 0); }

  async show(c) {
    const A = this.A, ses = A.ses; this.pend = c; this.lastKey = c.key; const slow = c.man && !ses.net;
    if (slow) { c.held = ses.paused || !!(this.i && this.i.held); ses.paused = false; ses.slow = .02; if (innerWidth <= 760) A.openSheet(''); }
    const ok = await this.win.open({ key: c.key, u: c.u, a: c.a, id: c.ids[0] }); if (this.pend !== c) return; this.pend = null;
    if (!ok || A.ses !== ses) { audio.play(c.gun ? 'gun' : 'launch', A.me, c.g); this.i = c; this.end(); return; }
    // время идёт так, чтобы ракета на карте долетела вместе с картинкой в окне
    if (slow) { const d = dist(c.u.x, c.u.y, c.a.x, c.a.y), o = this.win.on, T = o.gun ? 3.9 : o.up && !o.hot ? 5.6 : 4.7; ses.slow = Math.min(1, Math.max(.015, d / c.v / 60 / ses.speed / T)); }
    for (const id of c.ids.slice(1)) this.win.add(id); for (const [id, r] of c.res) this.win.result(id, r);
    this.i = c; this.el.hidden = false; this.paint(); this.place(); if (slow) this.clear(c);
  }
  /** При ручном пуске и цель, и комплекс должны быть видны на карте рядом с окном. */
  clear(c) {
    const V = this.A.view.cam, e = this.el, al = $('#center .alarm'), pad = V.pad, p = { ...pad, t: Math.max(pad.t, al?.offsetHeight ? al.getBoundingClientRect().bottom - 20 : 0) }, x0 = e.offsetLeft, y0 = e.offsetTop, x1 = x0 + e.offsetWidth, y1 = y0 + e.offsetHeight, P = [c.u, c.a].map(o => [V.sx(o.x), V.sy(o.y)]), m = 34;
    if (P.every(([x, y]) => x > p.l + m && x < V.w - p.r - m && y > p.t + m && y < V.h - p.b - m && !(x > x0 - m && x < x1 + m && y > y0 - m && y < y1 + m))) return;
    const R = (innerWidth <= 760 ? [{ l: 0, r: 0, t: y1, b: 66 }] : [{ ...p, b: V.h - y0 }, { ...p, l: x1 }]).map(q => ({ q, w: V.w - q.l - q.r - m * 2.6, h: V.h - q.t - q.b - m * 2.6 })), W = Math.abs(P[0][0] - P[1][0]) + 1, H = Math.abs(P[0][1] - P[1][1]) + 1;
    const k = r => Math.min(r.w / W, r.h / H), b = R.sort((a, b) => k(b) - k(a))[0]; if (b.w < 60 || b.h < 60) return; V.pad = b.q; V.flyTo((c.u.x + c.a.x) / 2, (c.u.y + c.a.y) / 2, Math.min(V.z, V.z + Math.log2(k(b))), 620); V.pad = pad;
  }
  /** Окно закрылось: само, крестиком или вместе с партией. */
  end() {
    const c = this.i, ses = this.A.ses; this.el.hidden = true; delete $('#app').dataset.cam; this.i = null; this.tEnd = performance.now(); this.A.dirty = true;
    if (!ses || this.pend) return; if (ses.slow !== 1) { ses.slow = 1; if (c?.held && !ses.net) ses.paused = true; }
  }

  // ── рамка ──
  big() { this.A.cfg.camBig = this.A.cfg.camBig ? 0 : 1; this.A.saveCfg(); this.paint(); this.place(); }
  place() {
    const e = this.el; if (e.hidden) return; const v = e.querySelector('.cam-v'); if (!v) return;
    this.win.rect = { x: e.offsetLeft + v.offsetLeft - 1, y: e.offsetTop + v.offsetTop - 1, w: v.offsetWidth + 2, h: v.offsetHeight + 2 };
    // в невысоком окне тревога и сообщения накрыли бы заголовок: 2 — встают справа, 3 — справа нет места
    const app = $('#app'), r = e.offsetLeft + e.offsetWidth; delete app.dataset.cam; const tight = innerWidth > 760 && e.offsetTop < $('#center').offsetTop + 78; app.dataset.cam = !tight ? 1 : $('#ctl').offsetLeft - r > 236 ? 2 : 3; app.style.setProperty('--cr', `${r}px`);
  }
  paint() {
    const c = this.win.on, i = this.i, A = this.A; if (!c || !i) return; const [t, cls, step] = phase(c), run = c.th < 0, d = run && c.km ? km(c.km) : '', pk = Math.round((1 - i.miss) * 100);
    this.el.classList.toggle('big', !!A.cfg.camBig);
    const sight = c.ph === 3 ? `<svg viewBox="0 0 160 90" preserveAspectRatio="none" aria-hidden="true">${mark[A.me](SIZE[c.kind] || .45)}</svg>` : '', note = A.ses.paused ? 'время стоит' : i.man && !A.ses.net && A.ses.slow < .95 ? 'время замедлено' : '';
    const top = `<div class="cam-bg"></div><header class="cam-h"><b>${esc(i.u.nm)}</b><span>${i.code ? `по цели ${i.code}${i.nm ? `<i>, ${esc(low(i.nm))}</i>` : ''}` : ''}</span><button class="ib" data-do="camBig" title="${A.cfg.camBig ? 'Уменьшить' : 'Увеличить'}" aria-label="${A.cfg.camBig ? 'Уменьшить' : 'Увеличить'} окно">${svg(A.cfg.camBig ? 'minus' : 'full')}</button><button class="ib" data-do="camOff" title="Закрыть" aria-label="Закрыть окно наблюдения">${svg('close')}</button></header><div class="cam-v ${c.ph === 3 ? 'eye' : ''}">${sight}${note ? `<small>${note}</small>` : ''}</div>`;
    morph(this.el, top + (A.me
      ? `<div class="cam-f"><div class="ann" role="status" aria-label="${t}"><span class="${step === 0 ? 'on y' : ''}">${c.gun ? 'ОГОНЬ' : 'ПУСК'}</span><span class="${step === 1 ? 'on y' : ''}">НАВЕДЕНИЕ</span><span class="${step === 2 ? c.res === 'k' || c.res === 'o' ? 'on g' : 'on' : ''}">${{ m: 'ПРОМАХ', s: 'ЦЕЛЬ УШЛА', o: 'ЦЕЛЬ СБИТА' }[c.res && step === 2 ? c.res : 'k'] || 'ПОРАЖЕНА'}</span></div><dl><div><dd class="led">${d || '—'}</dd><dt>до цели, км</dt></div><div><dd class="led">${pk}</dd><dt>вероятность, %</dt></div></dl></div>`
      : `<div class="cam-f"><strong class="${cls}" role="status">${t}</strong><dl>${d ? `<div><dt>До цели</dt><dd class="num">${d} км</dd></div>` : ''}<div><dt>Вероятность</dt><dd class="num">${pk}%</dd></div></dl></div>`));
  }
}

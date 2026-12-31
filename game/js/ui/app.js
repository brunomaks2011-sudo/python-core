// Приложение: загрузка, игровой цикл, отрисовка панелей, события партии, сохранения.
import { $, $$, esc, morph, wire, clamp } from './dom.js';
import { store, unpack } from './store.js';
import { audio } from './audio.js';
import { MapView } from './view.js';
import { topHtml, resHtml, tabsL, leftHtml, tabsD, dockHtml, centerHtml, navHtml, dateOf, toast } from './hud.js';
import { rightHtml } from './inspect.js';
import { DLG } from './dialogs.js';
import { menuHtml } from './menu.js';
import { ctlHtml, layersHtml, findHtml, tipHtml, placeHtml, stepsHtml } from './extras.js';
import { wireCharts } from './chart.js';
import { ACT, INP } from './actions.js';
import { CamWin } from './camwin.js';
import { Trigger, newCon } from './fire.js';
import { Env } from '../sim/env.js';
import { Router } from '../sim/route.js';
import { SIDES } from '../sim/catalog.js';
import { Sim, hhmm } from '../sim/sim.js';
import { goalState } from '../sim/goals.js';
import { EVENTS } from '../sim/events.js';
import { Session, SPEEDS } from '../game/session.js';
import { create, missions, cleanScenario } from '../game/modes.js';
import { Net, findLink, scrub } from '../game/net.js';
import { fx, fy } from '../map/data.js';

const CFG = { lang: 'loc', vol: .5, mute: 0, q: 'auto', lab: '1', pauseEv: 1, pauseBall: 0, slow: 1, confirm: 1, cam: '', camBig: 0, steps: {} };
const SAVE_V = 1;

export class App {
  constructor(base) {
    this.base = base; this.cfg = { ...CFG }; this.camp = [0, 1].map(() => ({ done: {}, up: { det: 0, pk: 0, log: 0, str: 0 } })); this.scens = [];
    this.ses = null; this.toasts = []; this.tid = 1; this.dlg = null; this.sheet = ''; this.unread = 0; this.brief = null;
    this.tabL = 'eq'; this.tabD = 'log'; this.objSide = 0; this.objType = ''; this.uFilt = ''; this.sel = null; this.panel = ''; this.raid = null;
    this.sb = { key: 'uav', n: 4, f: 1, put: 'radar' }; this.con = newCon(); this.layersOn = false; this.findOn = false; this.saves = []; this.cont = null;
    this.m = { scr: 'home', mode: 'ai', side: 0, diff: 1, hours: 96, lim: 55, ev: 1, asst: 0, raid: 1, start: 7, idx: 0, duo: 'seat', turn: 120, art: 0, hov: '' };
    this.net = null; this.last = 0; this.tUi = 0; this.tSave = 0; this.frame = this.frame.bind(this);
  }
  get S() { return this.ses?.sim; }
  get me() { return this.ses?.me ?? 0; }
  get duo() { return this.ses?.duo || null; }
  get playing() { return !!this.ses; }
  city(id) { const c = this.S.e.cityById.get(id); return c ? this.view.L.name(c) : ''; }
  /** «Город, область»; у городов-регионов название не повторяется. */
  spot(q) { const c = this.city(q.cid), r = this.reg(q.reg); return c && r && c !== r ? `${c}, ${r}` : c || r; }
  reg(id) { const r = this.view.D.regions[id - 1]; return r ? this.view.L.regName(r).replace(' область', ' обл.').replace('Республика ', '').replace(' автономный округ', ' АО') : ''; }
  storeKind() { return store.kind === 'память' ? 'Хранилище браузера недоступно: сохранения пропадут после закрытия страницы. Перенесите партию кодом.' : 'Сохранения лежат в этом браузере.'; }

  // ───────────── загрузка ─────────────
  async boot() {
    const bar = $('#boot .bar i'), txt = $("#boot .load > p:last-child"), prog = (p, t) => { bar.style.width = `${Math.round(p * 100)}%`; if (t) txt.textContent = t; };
    this.view = new MapView(this.base);
    const saved = this.readStore();
    await this.view.init(prog); this.cam = new CamWin(this); this.trig = new Trigger(this);
    await saved; this.applyCfg();
    this.env = new Env(this.view.D); this.env.router = new Router(this.env); this.env.router.init?.();
    this.env.sideNames = SIDES.map(s => s.name);
    prog(.95, 'Расстановка сил'); await new Promise(r => setTimeout(r));
    wire(document.body, (a, d, e, n) => this.act(a, d, e, n)); this.bind();
    this.veil = 0; for (const n of ['pointerdown', 'keydown']) document.addEventListener(n, () => { this.veil = 0; }, true);
    const hot = window.claude?.hot, d = await Promise.race([new Promise(r => hot?.ready ? hot.ready(r) : r(hot?.data)), new Promise(r => setTimeout(r, 1200))]);
    if (d?.game) { try { this.load(d.game); } catch { this.home(); } } else this.home();
    hot?.snapshot?.(() => this.playing && !this.ses.net ? { game: this.record('save:auto', '') } : {});
    prog(1); $('#boot').hidden = true;
    requestAnimationFrame(this.frame);
  }
  async readStore() {
    const [cfg, camp, scens] = await Promise.all(['cfg', 'camp', 'scens'].map(k => store.get(k).catch(() => null)));
    if (cfg) this.cfg = { ...CFG, ...cfg };
    if (Array.isArray(camp) && camp.length === 2) this.camp = camp.map(c => ({ done: c.done || {}, up: { det: 0, pk: 0, log: 0, str: 0, ...c.up } }));
    if (Array.isArray(scens)) this.scens = scens.map(q => ({ ...cleanScenario(q), ...(q.snap ? { snap: q.snap } : {}), id: String(q.id) }));
    await this.listSaves();
  }
  applyCfg() {
    const c = this.cfg, V = this.view; V.L.setLang(c.lang); V.labK = +c.lab || 1; V.w = 0; V.resize();
    V.autoQ = c.q === 'auto'; V.setQ(c.q === 'auto' ? 1 : +c.q || 1); audio.set(c.vol, !!c.mute);
  }
  saveCfg() { store.set('cfg', this.cfg); }
  saveCamp() { store.set('camp', this.camp); }

  bind() {
    const V = this.view;
    V.on.pick = t => this.pick(t); V.on.hover = (t, x, y) => this.hover(t, x, y); V.on.moved = () => { if (!$('#tip').hidden) $('#tip').hidden = true; };
    V.on.place = (m, err) => { const p = $('#place'); if (!m) { p.hidden = true; this.setSheetForPlace(false); return; } p.hidden = false; morph(p, placeHtml(this, m, err)); if (err) audio.play('no'); };
    addEventListener('resize', () => { this.pads(); this.dirty = true; }); $('#menu').addEventListener('scroll', () => this.more(), { passive: true });
    // активная строка меню и картинка за ней
    const hov = e => { const t = e.target.closest?.('#menu [data-hov]'), m = this.m; if (!t || t.dataset.hov === m.hov) return; m.hov = t.dataset.hov; if (t.dataset.art) m.art = +t.dataset.art; this.dirty = true; };
    addEventListener('pointerover', hov); addEventListener('focusin', hov);
    const wake = () => audio.init(); addEventListener('pointerdown', wake); addEventListener('keydown', wake);
    addEventListener('keydown', e => this.key(e));
    // после щелчка мышью кнопка не удерживает фокус, иначе пробел нажмёт её ещё раз вместо паузы
    addEventListener('click', e => { const b = e.target.closest?.('button'); if (b && e.detail > 0 && !b.closest('dialog,#menu')) b.blur(); }, true);
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.autosave(); this.last = performance.now(); });
    addEventListener('pagehide', () => this.autosave());
    const d = $('#dlg'); d.addEventListener('close', () => this.closed()); d.addEventListener('cancel', e => { if (this.dlg?.n === 'over') e.preventDefault(); }); d.addEventListener('click', e => { if (e.target === d && this.dlg?.n !== 'over') d.close(); });
  }

  // ───────────── цикл ─────────────
  frame(now) {
    requestAnimationFrame(this.frame);
    const dt = clamp(now - this.last, 1, 250); this.last = now;
    if (this.ses) { this.trig.tick(now); this.ses.tick(dt); this.cam.tick(now); }
    if (this.playing && $('#cover').hidden) {
      const idle = !this.ses?.running && !this.view.cam.anim && !this.view.O.fx.length && !this.view.F.hot && !this.view.mode && this.view.E.dirty === false && !this.view.busyNow;
      if (!idle || (this.fn = (this.fn || 0) + 1) % 3 === 0) this.view.frame(now, dt, this.ses?.alpha ?? 1, !!this.ses?.running);
    }
    if (this.veil && now >= this.veil) { this.veil = 0; this.dirty = true; }
    if (now - this.tUi > 220 || this.dirty) { this.tUi = now; this.dirty = false; this.ui(now); }
    if (this.playing && this.ses.running && now - this.tSave > 120000) { if (this.tSave) this.autosave(); this.tSave = now; }
  }
  ui(now = performance.now()) {
    if (this.dlg?.live && this.S) this.paintDlg();
    if (!this.playing) { morph($('#menu'), menuHtml(this)); this.more(); morph($('#center'), this.toastsOnly(now)); return; }
    this.toasts = this.toasts.filter(t => t.till > now);
    const L = $('#left'), narrow = innerWidth <= 1130, mob = innerWidth <= 760, veil = now < this.veil;   // исход выстрела уже посчитан, но ракета на экране ещё не долетела: итог в панелях подождёт
    if (!veil) morph($('#top'), topHtml(this));
    if (!narrow || L.classList.contains('open')) { morph($('#res'), resHtml(this)); morph($('#ltabs'), tabsL(this)); morph($('#lbody'), leftHtml(this)); }
    if (!veil && (!mob || this.sheet === 'right')) { this.steps = stepsHtml(this); morph($('#rbody'), rightHtml(this)); }
    if (!veil && (!mob || this.sheet === 'dock')) { morph($('#dtabs'), tabsD(this)); morph($('#dbody'), dockHtml(this)); }
    morph($('#center'), centerHtml(this)); morph($('#ctl'), ctlHtml(this));
    if (mob) morph($('#nav'), navHtml(this));
    const p = $('#layers'); p.hidden = !(this.layersOn || this.findOn); if (this.layersOn) morph(p, layersHtml(this)); else if (this.findOn) morph(p, findHtml(this));
  }
  /** Под закреплённой кнопкой начала ещё есть что прокручивать: ей нужна подложка. */
  more() { const m = $('#menu'); m.toggleAttribute('data-more', m.scrollHeight - m.clientHeight - m.scrollTop > 40); }
  toastsOnly(now) { this.toasts = this.toasts.filter(t => t.till > now); return this.toasts.map(toast).join(''); }
  toast(m, c = '', h = '', ms = 4600) { if (this.toasts.some(t => t.m === m && t.h === h)) return; this.toasts.push({ id: this.tid++, m, c, h, till: performance.now() + ms }); if (this.toasts.length > 3) this.toasts.shift(); this.dirty = true; }

  // ───────────── партия ─────────────
  /** Новая партия по настройкам режима. */
  start(o) {
    o = { ...o, seed: o.seed ?? Math.floor(Math.random() * 4294967295) >>> 0 };
    const s = o.snap ? JSON.parse(o.snap) : create(this.env, o); if (o.snap) { s.me = o.side; s.seed = o.seed; }
    if (o.snap) { const foe = 1 - o.side; s.ctl[o.side] = 'me'; if (s.ctl[foe] === 'me') s.ctl[foe] = 'ai'; }
    this.opts = o; this.begin(new Session(this.env, s, { view: o.side ?? s.me, duo: o.turn ? { len: o.turn, left: o.turn, n: 1 } : null }));
    this.brief = this.briefing(o, s);
  }
  briefing(o, s) {
    const f = SIDES[this.me].hq;
    if (o.mode === 'camp') { const c = missions(o.side)[o.idx]; return { h: `Операция «${c.n}»`, m: c.b }; }
    if (o.mode === 'scen') return { h: s.name, m: o.scen?.desc || 'Сценарий загружен.' };
    if (o.mode === 'sandbox') return { h: 'Песочница', m: 'Ресурсы не ограничены. Справа можно запустить любые цели, поставить технику противника, вызвать грозу и сменить сторону.' };
    if (o.mode === 'duo') return this.duo ? { h: `Ход: ${SIDES[this.me].name}`, m: `На ход отведено ${Math.round(this.duo.len / 60)} мин игры. Пока стоит пауза, можно спокойно планировать: время хода не идёт.` } : null;
    return { h: f, m: o.mode === 'free' ? 'Время стоит на паузе. Осмотрите позиции, затем начните.' : `Время стоит на паузе. Осмотрите позиции: у каждой стороны одинаковое число объектов и подразделений. Победа — потенциал противника ниже ${s.opt.lim}%.` };
  }
  begin(ses, restored) {
    if (this.net && this.net.st !== 'play') this.netStop(1); this.ses = ses;
    Object.assign(this, { sel: null, panel: '', raid: null, unread: 0, sheet: '', toasts: [], brief: null, over: null, netEnd: '', layersOn: false, findOn: false, tSave: 0, wasRun: false });
    this.sb.f = 1 - ses.me;
    ses.onFx = (l, sk) => this.onFx(l, sk); ses.onSkip = w => { if (w) this.toast(w); this.dirty = true; }; ses.onTurn = () => this.turnEnd();
    this.look(); $('#menu').hidden = true; $('#cover').hidden = true;
    for (const id of ['top', 'left', 'right', 'dock', 'ctl', 'nav', 'lbtn', 'jbtn', 'bezel']) $(`#${id}`).hidden = false;
    this.con = newCon(); this.cam.begin(); this.pads(); this.front(0); this.dirty = true; this.ui(); this.view.bindMini($('#mini'));
    if (restored && ses.s.over) this.finish();
  }
  /** Настраивает вид под сторону: цвета, карта, выбор. */
  look() {
    const V = this.view, me = this.me; document.body.dataset.side = me; document.body.className = me ? 'ru' : 'ua'; V.drift = 0;
    const rev = V.O.reveal && this.ses.s.opt.sb; V.setGame(this.S, me); V.O.reveal = !!rev; V.zDirty = true; V.sig = '';
    this.sel = null; this.panel = ''; this.raid = null; this.unread = 0;
  }
  front(ms = 900) {
    const b = this.me ? [27.3, 41.2, 63, 61] : [22, 44.2, 40.4, 52.5];
    this.view.cam.fitBox([fx(b[0]), fy(b[3]), fx(b[2]), fy(b[1])], ms, 24);
  }
  pads() {
    const p = this.view.cam.pad, cs = getComputedStyle(document.body), v = k => parseFloat(cs.getPropertyValue(k)) || 0;
    if (!this.playing) Object.assign(p, { l: 0, r: 0, t: 0, b: 0 });
    else { const sh = innerWidth <= 760 && this.sheet ? $(`#${this.sheet}`).offsetHeight : 0; Object.assign(p, { l: v('--lw'), r: v('--rw'), t: v('--top'), b: v('--dh') + sh }); }
  }

  home() {
    if (this.playing) this.autosave();
    if (this.net) this.netStop(this.net.st !== 'play'); this.cam.close();
    delete document.body.dataset.side; document.body.className = ''; this.ses = null; this.m.hov = ''; this.toasts = []; this.m.scr = 'home'; this.sheet = '';
    for (const id of ['top', 'left', 'right', 'dock', 'ctl', 'nav', 'lbtn', 'jbtn', 'bezel', 'place', 'layers', 'tip', 'cover']) $(`#${id}`).hidden = true;
    for (const e of $$('.pane.open')) e.classList.remove('open');
    $('#menu').hidden = false; $('#menu').scrollTop = 0; this.pads(); this.listSaves(); this.dirty = true;
  }

  // ───────────── события партии ─────────────
  onFx(list, skip) {
    const me = this.me, V = this.view, rev = V.O.reveal, ses = this.ses, c = V.cam, wait = 1000 / 12 / (ses.speed * ses.slow); let hush = 0;
    for (const e of list) {
      if (!(e.vis & 1 << me) && !rev) continue;
      const near = e.x === undefined ? 1 : Math.abs(c.sx(e.x) - c.w / 2) < c.w / 2 && Math.abs(c.sy(e.y) - c.h / 2) < c.h / 2 ? 1 : .22;
      if (!skip && e.k !== 'log') { V.O.push(e); V.F.push(e, Math.min(1400, wait)); }
      const snd = (n, g = 1) => { if (!skip && hush < 5) { hush++; audio.play(n, me, g * near * (ses.speed > 4 ? .6 : 1), Math.min(1.4, wait / 1000)); } };
      switch (e.k) {
        case 'log':
          if (e.s !== me) break;
          if (e.v >= 2 || e.c === 'v') this.unread += this.tabD === 'note' ? 0 : 1;
          if (e.v >= 3 && e.c !== 'm') this.toast(e.m, 'bad'); else if (e.c === 's' && e.v === 1 && /итог|Операция «.*» заверш/i.test(e.m)) this.toast(e.m, 'good');
          break;
        case 'contact': snd('contact', .8); break;
        case 'launch': if (!skip) this.cam.launch(e, .8 * near * (ses.speed > 4 ? .6 : 1)); break;
        case 'kill': snd('kill');   // дальше общее для всех исходов
        case 'miss': case 'self': this.cam.outcome(e, Math.min(1400, wait)); if (!skip && wait > 260 && e.id !== undefined) this.veil = performance.now() + Math.min(1400, wait); break;
        case 'impact': if (e.hit) { snd('boom'); if (e.s === me) ses.stopSkip('Попадание по объекту'); } break;
        case 'alarm': {
          if (e.s !== me) break; const L = ses.s.reg[e.id - 1].al, now = performance.now();
          if (now - (this.tAl || -9e9) > 9000 || L === 3) { this.tAl = now; snd(L === 3 ? 'ballistic' : 'alarm'); }
          ses.stopSkip('Объявлена тревога');
          if (this.cfg.slow && !ses.net && !skip && ses.speed > 2 && L >= 1) { ses.speed = 2; this.dirty = true; }
          if (L === 3 && this.cfg.pauseBall && !ses.net) ses.setPaused(true);
          break;
        }
        case 'clear': if (e.s === me && !ses.s.reg.some((g, i) => g.al && V.D.regions[i].side === me)) snd('clear'); break;
        case 'event': case 'choice': {
          if (e.s !== me) break; snd('event'); const q = ses.s.ch.find(q => q.id === e.id);
          if (e.k === 'choice' && q && EVENTS[q.ev]?.opts) { ses.stopSkip('Нужно решение'); if (this.cfg.pauseEv && !ses.net) ses.setPaused(true); }
          break;
        }
        case 'goal': snd('ok'); ses.stopSkip(''); break;
        case 'msg': this.toast(e.m, 'warn', e.n || 'Штаб', 11000); snd('event'); break;
        case 'raidend': ses.stopSkip('Операция завершена'); break;
        case 'over': this.finish(); break;
      }
    }
    if (list.length) this.dirty = this.dirty || list.some(e => e.k !== 'log' && e.k !== 'contact');
  }
  finish() {
    const s = this.ses.s, me = this.me; if (this.over || s.over.win === undefined) return;
    this.over = { stars: 0, gain: 0 }; const win = s.over.win === me;
    if (s.mode === 'camp' && win && s.me === me) {
      const C = this.camp[me], n = 1 + s.obj.filter(g => { const q = goalState(this.S, g, me); return !g.main && !g.fail && (g.done || q.ok); }).length, stars = Math.min(3, n), was = C.done[s.camp] || 0;
      this.over = { stars, gain: Math.max(0, stars - was) }; if (stars > was) { C.done[s.camp] = stars; this.saveCamp(); }
    }
    if (!this.ses.net) this.ses.paused = true; store.del('save:auto').then(() => store.del('meta:save:auto')).then(() => this.listSaves());
    setTimeout(() => { audio.play(win ? 'win' : 'lose'); this.open('over', this.over); }, 900);
  }
  turnEnd() {
    const nx = 1 - this.me, c = $('#cover'); this.cam.close(); audio.play('event');
    morph(c, `<div><h2>Ход стороны ${SIDES[nx].name}</h2><p>Время хода вышло. Передайте управление: экран с обстановкой закрыт, чтобы соперник не увидел ваши силы.</p><button class="btn pri big" data-do="turn">Я ${nx ? 'за Россию' : 'за Украину'}, начать ход</button></div>`);
    c.hidden = false; $('#menu').hidden = true;
  }

  // ───────────── выбор на карте ─────────────
  pick(t) {
    if (!this.playing) return;
    if (this.panel === 'raid' && t && (t.t === 'site' || t.t === 'unit')) { const o = this.S.obj.get(t.id); if (o && o.s !== this.me) { this.act('raidTg', { id: t.id }); return; } }
    this.select(t);
  }
  select(t, go) {
    this.sel = t; if (this.panel === 'raid') { this.panel = ''; this.raid = null; this.view.O.preview = null; }
    const O = this.view.O, E = this.view.E; O.sel = t && ['site', 'unit', 'cov', 'track', 'air'].includes(t.t) ? { t: t.t, id: t.id } : null;
    E.selected = t?.t === 'region' ? t.id : t?.t === 'city' ? this.S.e.cityById.get(t.id).reg : 0; E.dirty = true;
    if (t) { audio.play('click'); if (['site', 'unit', 'region', 'city'].includes(t.t)) this.step('sel'); if (innerWidth <= 760) { this.openSheet('right'); if (!go) this.keep(t); } $('#right').querySelector('.scroll').scrollTop = 0; }
    if (go && t) this.flyTo(t);
    this.dirty = true;
  }
  /** Где выбранный объект на карте; чужая техника — там, где её видели последний раз. */
  spotOf(t) {
    const S = this.S, o = t.t === 'city' ? S.e.cityById.get(t.id) : t.t === 'track' ? S.trk[this.me].get(t.id) || S.air.get(t.id) : t.t === 'air' ? S.air.get(t.id) : S.obj.get(t.id); if (!o) return null;
    const f = t.t === 'unit' && o.s !== this.me && !this.view.O.reveal; return [f ? o.kx : o.x, f ? o.ky : o.y];
  }
  flyTo(t) {
    const V = this.view; if (t.t === 'region') { V.region(t.id); return; }
    const p = this.spotOf(t); if (p) V.focus(...p, Math.max(V.cam.z, t.t === 'city' ? 7.6 : 7.2));
  }
  /** Телефон: лист снизу не закрывает выбранное, карта сдвигается, если объект оказался под ним или под тревогой. */
  keep(t) {
    const p = t.t !== 'region' && this.spotOf(t), c = this.view.cam, pad = c.pad, al = $('#center .alarm'); if (!p) return;
    const top = Math.max(pad.t, al?.offsetHeight ? al.getBoundingClientRect().bottom : 0), y = c.sy(p[1]), x = c.sx(p[0]); if (y > top + 26 && y < c.h - pad.b - 26 && x > 26 && x < c.w - 70) return;
    c.pad = { ...pad, t: top }; this.view.focus(...p, c.z, 420); c.pad = pad;
  }
  hover(t, x, y) {
    const e = $('#tip'); if (!t || !this.playing) { e.hidden = true; return; }
    const h = tipHtml(this, t); if (!h) { e.hidden = true; return; }
    morph(e, h); e.hidden = false; const w = e.offsetWidth, hh = e.offsetHeight; e.style.transform = `translate(${Math.round(x + 16 + w > innerWidth ? x - w - 12 : x + 16)}px,${Math.round(y + 18 + hh > innerHeight ? y - hh - 10 : y + 18)}px)`;
  }
  openSheet(p) {
    const cur = this.sheet; this.sheet = p; $('#app').dataset.sheet = p || ''; for (const id of ['left', 'right', 'dock']) $(`#${id}`).classList.toggle('open', id === p);
    if (cur !== p) { this.pads(); this.dirty = true; if (p === 'dock') this.unread = this.tabD === 'note' ? 0 : this.unread; }
  }
  setSheetForPlace(on) { if (innerWidth <= 760 && on) this.openSheet(''); if (innerWidth <= 1130 && on) $('#left').classList.remove('open'); }
  /** Режим указания точки на карте. */
  place(m) { this.cam.close(); this.setSheetForPlace(true); this.view.start(m); this.dirty = true; }
  step(k) { const s = this.cfg.steps ||= {}; if (s[k]) return; s[k] = 1; this.saveCfg(); }

  // ───────────── команды ─────────────
  act(a, d, e, n) { const typed = e?.type === 'input' || e?.type === 'change', f = typed ? INP[a] || ACT[a] : ACT[a] || INP[a]; if (!f) { console.warn('нет действия', a); return; } f(this, d, e, n); this.dirty = true; }
  cmd(c, ok) {
    const r = this.ses.cmd(c);
    if (r.err) { this.toast(r.err, 'bad'); audio.play('no'); } else { audio.play('click'); if (ok) this.toast(ok, 'good', '', 3000); if (['buy', 'buyWing'].includes(c.k)) this.step('buy'); if (['recon', 'raid', 'region'].includes(c.k)) this.step(c.k); }
    this.view.zDirty = true; this.dirty = true; return r;
  }
  key(e) {
    if (e.ctrlKey || e.metaKey || e.altKey || e.target.closest?.('input:not([type=range]),textarea,select')) { if (e.key === 'Escape') e.target.blur?.(); return; }
    if (this.dlg || !this.playing || !$('#cover').hidden) return;
    const k = e.key, c = e.code, on = f => { e.preventDefault(); f(); this.dirty = true; };
    if (c === 'Space' && !e.target.closest?.('button')) on(() => this.act('pause', {}));
    else if (/^[0-5]$/.test(k)) on(() => this.act('speed', { v: SPEEDS[k] }));
    else if (c === 'KeyF') on(() => this.act('ff', {})); else if (c === 'KeyM') on(() => this.act('whole', {})); else if (c === 'KeyL') on(() => this.act('layers', {})); else if (c === 'KeyT') on(() => this.act('threat', {}));
    else if (k === '+' || k === '=') on(() => this.act('zoom', { v: 1 })); else if (k === '-') on(() => this.act('zoom', { v: -1 }));
    else if (k === 'Escape') on(() => this.esc());
  }
  esc() {
    if (this.view.mode) return this.view.endMode(); if (this.layersOn || this.findOn) { this.layersOn = this.findOn = false; return; }
    if (this.panel || this.sel) return this.act('unsel', {}); if (this.sheet) return this.openSheet(''); this.open('menu');
  }

  // ───────────── окна ─────────────
  open(n, o = {}) {
    const d = $('#dlg'), first = !this.dlg; this.dlg = { n, o, live: n === 'stats' };
    if (first && this.playing && !this.ses.net && n !== 'over') { this.wasRun = !this.ses.paused; this.ses.paused = true; }
    if (n === 'save' || n === 'load') this.listSaves().then(() => this.paintDlg());
    this.paintDlg(); if (!d.open) { d.showModal(); if (n !== 'ask') d.focus(); } d.querySelector('.body')?.scrollTo(0, 0); audio.play('click');
  }
  paintDlg() { if (!this.dlg) return; const d = $('#dlg'), [c, h] = DLG[this.dlg.n](this, this.dlg.o); if (d.className !== c) d.className = c; morph(d, h); wireCharts(d); }
  closed() { if ($('#dlg').open) return; const o = this.dlg; this.dlg = null; if (o && this.wasRun && this.playing && !this.ses.s.over) this.ses.paused = false; this.wasRun = false; this.dirty = true; }
  close() { const d = $('#dlg'); if (d.open) d.close(); }
  ask(q, ok, fn) { this.open('ask', { q, ok, fn }); }

  // ───────────── сохранения ─────────────
  saveName() { const s = this.ses.s; return `${s.name}, ${dateOf(s)} ${hhmm(s)}`; }
  record(key, name) {
    const s = this.ses.s, me = this.me;
    return { v: SAVE_V, state: JSON.stringify(s), opts: this.opts, duo: this.duo, speed: this.ses.speed, cam: [this.view.cam.x, this.view.cam.y, this.view.cam.z].map(Math.round), meta: { key, name: name || this.saveName(), gname: s.name, side: me, mode: s.mode, date: dateOf(s), time: hhmm(s), pot: Math.round(this.S.pot(me)), at: Date.now() } };
  }
  async saveTo(key, name) { const r = this.record(key, name), ok = await store.set(key, r); await store.set(`meta:${key}`, r.meta); await this.listSaves(); this.toast(ok ? 'Игра сохранена' : 'Хранилище браузера недоступно, партия сохранена только до закрытия страницы', ok ? 'good' : 'warn'); }
  autosave() { if (!this.playing || this.ses.net || this.ses.s.over || !this.ses.s.t) return; const r = this.record('save:auto', 'Автосохранение'); store.set('save:auto', r).then(() => store.set('meta:save:auto', r.meta)); }
  async listSaves() {
    const k = await store.keys('meta:save:').catch(() => []), l = (await Promise.all(k.map(q => store.get(q).catch(() => null)))).filter(q => q && q.key && SIDES[q.side]);
    this.saves = l.sort((a, b) => b.at - a.at); this.cont = this.saves[0] || null; this.dirty = true;
  }
  /** Загружает запись; foreign — получена от другого человека, строки очищаются. */
  load(r, foreign) {
    let s = typeof r.state === 'string' ? JSON.parse(r.state) : r.state;
    if (!s || !Array.isArray(s.sites) || !Array.isArray(s.sd) || !Array.isArray(s.reg) || s.reg.length !== this.view.D.regions.length) throw new Error('Сохранение повреждено или создано другой версией игры');
    if (foreign) s = scrub(s);
    const me = r.meta?.side === 1 ? 1 : 0, ses = new Session(this.env, s, { view: me, duo: r.duo ? { len: +r.duo.len || 120, left: +r.duo.left || 0, n: 1 } : null });
    this.opts = r.opts || { mode: s.mode, side: s.me }; ses.speed = SPEEDS.includes(r.speed) ? r.speed : 1;
    this.close(); if (this.playing) this.ses = null; this.begin(ses, 1);
    if (!s.over) this.brief = { h: s.name, m: `Партия загружена: ${dateOf(s)}, ${hhmm(s)}. Время стоит на паузе.` };
  }
  async loadKey(key) { const r = await store.get(key).catch(() => null); if (!r) { this.toast('Сохранение не найдено', 'bad'); this.listSaves(); return; } try { this.load(r); } catch (e) { this.toast(e.message, 'bad'); } }
  async importCode(code) { try { const r = await unpack(code, 'ADC1'); this.load({ ...r, meta: { side: r.meta?.side } }, 1); this.toast('Партия загружена из кода', 'good'); } catch (e) { this.toast(e instanceof SyntaxError || /распозн/.test(e.message) ? 'Код не распознан. Скопируйте его целиком.' : e.message, 'bad'); } }
  async copy(text, ok) {
    try { await navigator.clipboard.writeText(text); this.toast(ok, 'good'); } catch { this.open('code', { t: 'Скопируйте код', text }); }
  }
  async file(name, text) {
    const D = window.claude?.use ? await Promise.race([window.claude.use('downloads').catch(() => null), new Promise(r => setTimeout(() => r(null), 4000))]) : null;
    if (D) { try { await D.save({ filename: name, data: new Blob([text], { type: 'text/plain' }) }); } catch { this.toast('Файл не сохранён', 'warn'); } return; }
    if (window.claude?.use) { this.copy(text, 'Файлы здесь недоступны, поэтому код скопирован'); return; }
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 9000);
  }

  // ───────────── игра по сети ─────────────
  async probeNet() {
    if (this.mkLink) return; this.netHint = 'Проверяем каналы связи…'; const mk = this.mkLink = await findLink(); this.netKinds = mk ? [mk().kind] : [];
    this.netHint = !mk ? '' : { 'через claude.ai': 'Соперник открывает эту же страницу на claude.ai. Владелец страницы должен дать ему доступ с правом участия, иначе его команды не дойдут.', 'локальная сеть': 'Соперник открывает адрес этого компьютера, который показал main.py, и вводит код партии.' }[this.netKinds[0]] || 'Сейчас доступна только связь между вкладками одного браузера. Для игры с другого устройства запустите main.py с ключом --lan или откройте игру на claude.ai.';
    this.dirty = true;
  }
  async connect(code, h) {
    this.netStop(1); await this.probeNet(); if (!this.mkLink) { this.toast('Нет доступного канала связи', 'bad'); return; }
    const num = (v, a, b, d) => Number.isFinite(+v) ? Math.min(b, Math.max(a, +v)) : d;
    const n = this.net = new Net({
      link: this.mkLink(), code, host: !!h, side: h?.side ?? 0, cfg: h?.cfg,
      make: c => create(this.env, { mode: 'duo', side: c.side === 1 ? 1 : 0, seed: num(c.seed, 0, 4294967295, 1), hours: num(c.hours, 4, 240, 96), lim: num(c.lim, 0, 90, 55), ev: c.ev ? 1 : 0 }),
      begin: (state, side) => { const ses = new Session(this.env, state, { view: side }); ses.net = n; n.ses = ses; ses.paused = false; this.opts = { mode: 'duo', side }; this.netEnd = ''; this.begin(ses); this.toast(`Партия началась. Вы командуете за ${side ? 'Россию' : 'Украину'}.`, 'good', 'Соперник на связи', 7000); },
      swap: state => { this.ses.sim = new Sim(this.env, state); const c = this.view.cam, k = [c.x, c.y, c.z]; this.look(); c.flyTo(k[0], k[1], k[2], 0); },
      info: t => { if ((this.netWait || '') !== (t || '')) { this.netWait = t || ''; this.dirty = true; } },
      end: t => { this.netWait = ''; if (this.playing) { this.netEnd = t; this.ses.paused = true; } else { this.toast(t, 'warn'); this.net = null; } this.dirty = true; }, err: t => { this.toast(t, 'bad'); this.dirty = true; },
    });
    this.dirty = true;
    try { await n.open(); } catch { this.netStop(1); this.toast('Не удалось открыть канал связи', 'bad'); }
  }
  netStop(silent) { const n = this.net; this.net = null; if (n) n.close(silent); this.netWait = ''; }
}

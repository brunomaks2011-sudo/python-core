// Действия кнопок (data-do) и полей (data-in). Каждая функция: (A — приложение, d — параметры, e — событие, n — узел).
import { $, dur, plural, num } from './dom.js';
import { store, pack, unpack } from './store.js';
import { audio } from './audio.js';
import { can } from './hud.js';
import { UNIT, WING, SITE, ROLE, ARM_KEYS, AIR, SIDES } from '../sim/catalog.js';
import { snap, RADAR_SITE } from '../sim/sim.js';
import { dist } from '../sim/math.js';
import { SPEEDS } from '../game/session.js';
import { SCENARIOS, blankScenario, cleanScenario, upCost, CAMP_N } from '../game/modes.js';
import { newCode, cleanCode } from '../game/net.js';

const N = v => +v || 0, DANG = { ball: 9, cruise: 6, jet: 4, strike: 5, uav: 2, decoy: 1, recon: 3, fighter: 3, awacs: 2 };
/** Сколько своих объектов окажется в зоне комплекса. */
const covers = (A, x, y, r) => A.S.s.sites.filter(q => q.s === A.me && q.hp > 0 && dist(q.x, q.y, x, y) < Math.min(62, r)).length;

// ───────────── удары ─────────────
const avail = (A, k) => Math.min(A.S.s.opt.free ? 60 : A.S.s.sd[A.me].st[k], A.S.bases(A.me, k).reduce((m, b) => m + b.cap, 0));
const MIX = { swarm: { uav: 12, decoy: 6, jet: 2 }, missile: { cruise: 6, decoy: 4, ball: 2 }, combo: { uav: 8, decoy: 4, cruise: 4 } };
function plan(A) {
  const r = A.raid; if (!r || !r.tg) { if (A.view) A.view.O.preview = null; return; }
  r.plan = A.S.planRaid(A.me, r.tg, r.mix, r.style, r.seed, true); A.view.O.preview = r.plan.err ? null : r.plan; A.dirty = true;
}
function preset(A, v) {
  const r = A.raid, m = MIX[v]; r.mix = {}; for (const k of ARM_KEYS) if (m[k]) r.mix[k] = Math.min(m[k], avail(A, k));
  if (!ARM_KEYS.some(k => r.mix[k])) for (const k of ARM_KEYS) if (k !== 'recon' && k !== 'decoy') { const n = Math.min(6, avail(A, k)); if (n) { r.mix[k] = n; break; } }
  for (let i = 0; i < 8; i++) { plan(A); const p = r.plan; if (!p?.err || !p.k) break; r.mix[p.k] = p.max && p.max < r.mix[p.k] ? p.max : 0; }
}

export const ACT = {
  // ── время ──
  pause(A) { if (A.ses.s.over) return; A.brief = null; A.ses.setPaused(!A.ses.paused); audio.play('click'); },
  go(A) { A.brief = null; A.ses.setPaused(false); A.ses.played ||= 1; },
  speed(A, d) {
    if (A.ses.s.over) return; A.brief = null; A.ses.setSpeed(SPEEDS[Math.max(0, SPEEDS.indexOf(N(d.v)))]);
  },
  ff(A) { if (A.ses.s.over || A.ses.net) return; A.brief = null; if (A.ses.skip) A.ses.stopSkip(''); else A.ses.fast(); },
  // ── вид ──
  zoom(A, d) { const c = A.view.cam; A.view.drift = 0; c.zoomAt((c.pad.l + c.w - c.pad.r) / 2, (c.pad.t + c.h - c.pad.b) / 2, N(d.v) * .9); },
  whole(A) { A.view.whole(); }, front(A) { A.front(); },
  layers(A) { A.layersOn = !A.layersOn; A.findOn = false; },
  find(A) { A.findOn = !A.findOn; A.layersOn = false; if (A.findOn) { A.ui(); $('#find')?.focus(); } },
  found(A, d) { A.findOn = false; A.select({ t: d.t, id: N(d.id) }, 1); },
  mapmode(A, d) { A.view.mapMode = d.v; A.view.t.style = 0; if (d.v !== 'std' && !A.layersOn) A.toast({ sky: 'Карта показывает контроль неба: зелёный — надёжно, красный — слабо', power: 'Карта показывает энергоснабжение: зелёный — полное, красный — нет сети', infra: 'Карта показывает состояние инфраструктуры регионов' }[d.v]); },
  layer(A, d) { const V = A.view, o = { z: V.zones, o: V.O.show, l: V.L.on, e: V.E.layers }[d.g]; o[d.key] = !o[d.key]; if (d.g === 'l') V.L.key = ''; V.zDirty = true; V.sig = ''; V.t.sun = 0; V.E.dirty = true; },
  focus(A, d) { A.view.focus(N(d.x), N(d.y), d.z ? N(d.z) : Math.max(7.4, A.view.cam.z)); if (innerWidth <= 760) A.openSheet(''); },
  alarm(A, d) { A.select({ t: 'region', id: N(d.id) }, 1); },
  threat(A) { const t = A.S.s.tr[A.me].filter(t => t.st === 'l' && t.cl).sort((a, b) => (DANG[b.k] || 0) - (DANG[a.k] || 0) || b.t0 - a.t0)[0]; if (t) A.select({ t: 'track', id: t.a }, 1); else A.toast('Воздушных целей нет'); },
  // ── панели ──
  tabL(A, d) { A.tabL = d.v; if (innerWidth <= 1130) { if (innerWidth <= 760) A.openSheet('left'); else $('#left').classList.add('open'); } $('#lbody').scrollTop = 0; },
  tabD(A, d) { A.tabD = d.v; if (d.v === 'note') A.unread = 0; $('#dbody').scrollTop = 0; },
  drawer() { $('#left').classList.toggle('open'); },
  log(A) { if ($('#dock').classList.toggle('open') && A.tabD === 'note') A.unread = 0; },
  sheet(A, d) { const same = A.sheet === d.p && (!d.v || A.tabL === d.v); if (d.v) A.tabL = d.v; if (d.p === 'right' && !same) { A.sel = null; A.panel = ''; } A.openSheet(same ? '' : d.p); },
  objSide(A, d) { A.objSide = N(d.v); },
  overview(A) { A.act('unsel', {}); if (innerWidth <= 760) A.openSheet('right'); },
  sel(A, d) { A.select({ t: d.t, id: N(d.id) }, d.go); },
  kind(A, d) { A.sel = { t: 'kind', key: d.key }; A.panel = ''; A.view.O.sel = null; A.view.O.preview = null; audio.play('click'); if (innerWidth <= 760) A.openSheet('right'); $('#rbody').scrollTop = 0; },
  unsel(A) { const was = A.panel; A.select(null); if (!was && innerWidth <= 760) A.openSheet(''); },
  cmd(A, d) { A.cmd(JSON.parse(d.c), d.ok); },
  // ── пульт пуска и окно наблюдения ──
  conU(A, d) { const c = A.con; c.u = N(d.id); c.open = c.hold = 0; audio.play('click'); }, conA(A, d) { const c = A.con; c.a = N(d.id); c.open = c.hold = 0; audio.play('click'); }, conN(A, d) { A.con.n = N(d.v); audio.play('click'); },
  fire(A, d, e) { if (!e?.detail) A.trig.fire(); },   // мышью и пальцем клавишу удерживают, с клавиатуры пуск сразу
  guard(A) { A.trig.guard(); }, camBig(A) { A.cam.big(); }, camOff(A) { A.cam.close(); },
  prod(A, d) { const D = A.S.s.sd[A.me]; A.cmd({ k: 'prod', w: { [d.key]: Math.max(0, Math.min(5, D.prod[d.key] + N(d.v))) } }); },
  choice(A, d) { const r = A.cmd({ k: 'choice', id: N(d.id), i: N(d.i) }); if (!r.err && A.cfg.pauseEv && !A.ses.net && !A.brief && A.ses.played) A.ses.paused = false; },
  chMin(A) { A.chMin = !A.chMin; },
  mute(A) { A.cfg.mute = A.cfg.mute ? 0 : 1; A.saveCfg(); audio.set(A.cfg.vol, !!A.cfg.mute); },
  step(A, d) {
    const s = A.S.s, me = A.me, near = (l, f = () => 1) => l.filter(f).sort((a, b) => dist(a.x, a.y, A.view.cam.x, A.view.cam.y) - dist(b.x, b.y, A.view.cam.x, A.view.cam.y))[0];
    if (d.v === 'info') { const u = near(s.units, u => u.s === me && UNIT[u.k].role === 'L'); if (u) A.select({ t: 'unit', id: u.id }, 1); }
    if (d.v === 'eq') ACT.tabL(A, { v: 'eq' }); if (d.v === 'recon') ACT.recon(A); if (d.v === 'raid') ACT.raid(A, {}); if (d.v === 'fire') ACT.threat(A);
    if (d.v === 'region') { const r = near(A.view.D.regions.map(r => ({ ...r, x: r.lx, y: r.ly })), r => r.side === me); A.select({ t: 'region', id: r.id }, 1); }
  },
  stepsOff(A) { (A.cfg.steps ||= {}).off = 1; A.saveCfg(); },

  // ── размещение на карте ──
  placeOk(A) { A.view.commit(); }, placeNo(A) { A.view.endMode(); },
  deploy(A, d) {
    const S = A.S, me = A.me, U = UNIT[d.key], free = S.s.opt.free; if (!U) return;
    A.place({ title: `Развернуть: ${U.n}`, key: d.key, icon: ROLE[U.role].icon, rng: U.rng || U.ew, det: U.det,
      test: (x, y) => { const p = snap(S, x, y, me); if (!p) return { ok: false, txt: 'Только своя территория, на суше' }; const n = covers(A, p[0], p[1], U.rng || U.ew || U.det || 40); return { ok: true, x: p[0], y: p[1], txt: `${S.where(p[0], p[1])}. Доставка ${free ? '1 мин' : dur(S.etaOf(me, d.key, p[0], p[1]))}${U.rng || U.ew ? `, прикроет ${n} ${plural(n, 'объект', 'объекта', 'объектов')}` : ''}` }; },
      done: (x, y) => { A.cmd({ k: 'buy', key: d.key, x: Math.round(x), y: Math.round(y) }, `${U.n}: заказ принят`); return !!free && can({}, {}, 1); }, keep: !!free });
  },
  build(A, d) {
    const S = A.S, me = A.me, T = SITE[d.key];
    A.place({ title: `Построить: ${T.n}`, key: d.key, icon: T.icon, det: d.key === 'radar' ? RADAR_SITE.det : 0, test: (x, y) => { const p = snap(S, x, y, me); if (!p) return { ok: false, txt: 'Только своя территория, на суше' }; const c = S.s.sites.some(q => dist(q.x, q.y, p[0], p[1]) < 12); return { ok: !c, x: p[0], y: p[1], txt: c ? 'Слишком близко к другому объекту' : `${S.where(p[0], p[1])}, ${A.reg(S.e.reg(p[0], p[1]))}` }; }, done: (x, y) => { A.cmd({ k: 'build', t: d.key, x: Math.round(x), y: Math.round(y) }, 'Строительство начато'); } });
  },
  mv(A, d) {
    const S = A.S, me = A.me, u = S.obj.get(N(d.id)), U = UNIT[u?.k]; if (!U) return;
    A.place({ title: `Переместить: ${u.nm}`, key: u.k, icon: ROLE[U.role].icon, rng: U.rng || U.ew, det: U.det, from: { x: u.x, y: u.y },
      test: (x, y) => { const p = snap(S, x, y, me); if (!p) return { ok: false, txt: 'Только своя территория, на суше' }; const l = dist(u.x, u.y, p[0], p[1]), rail = l > 260; return { ok: l > 1.5, x: p[0], y: p[1], txt: `${num(l)} км, ${rail ? 'по железной дороге' : 'своим ходом'}, около ${dur(l * 1.25 / (rail ? 55 : U.spd) + U.dep * 1.5 / 60)}` }; },
      done: (x, y) => { A.cmd({ k: 'move', id: u.id, x: Math.round(x), y: Math.round(y) }, 'Марш начат'); } });
  },
  recon(A) {
    const S = A.S, me = A.me; if (!S.s.opt.free && S.s.sd[me].st.recon < 1) { A.toast('Нет готовых разведывательных БПЛА. Повысьте приоритет их производства.', 'bad'); return; }
    const B = S.bases(me, 'recon');
    A.place({ title: 'Разведка района', icon: 'eye', det: AIR.recon.see || 55, help: 'Нажмите район на территории противника. Аппарат вскроет объекты вдоль маршрута.', test: (x, y) => { if (S.e.side(x, y) !== 1 - me) return { ok: false, txt: 'Нужна территория противника' }; const l = Math.min(...B.map(b => dist(b.x, b.y, x, y))); return l > 1250 ? { ok: false, txt: 'Дальше 1250 км от баз БПЛА' } : { ok: true, txt: `${S.where(x, y)}, ${num(l)} км от базы` }; }, done: (x, y) => { A.cmd({ k: 'recon', x: Math.round(x), y: Math.round(y) }, 'Разведчик в пути'); } });
  },
  reconAt(A, d) { A.cmd({ k: 'recon', x: N(d.x), y: N(d.y) }, 'Разведчик в пути'); },
  cap(A, d) {
    const S = A.S, me = A.me, orb = d.m === 'orb';
    A.place({ title: orb ? 'Зона дальнего обнаружения' : 'Зона дежурства истребителей', icon: orb ? 'awacs' : 'fighter', det: orb ? 300 : 90, help: 'Нажмите точку над своей территорией или морем.', test: (x, y) => S.e.side(x, y) === 1 - me ? { ok: false, txt: 'Нельзя над территорией противника' } : { ok: true, txt: S.where(x, y) }, done: (x, y) => { A.cmd({ k: 'fly', m: orb ? 'orb' : 'cap', x: Math.round(x), y: Math.round(y), ...(d.id ? { id: N(d.id) } : {}) }, 'Вылет разрешён'); } });
  },
  vec(A, d) { const S = A.S, a = S.air.get(N(d.id)); if (!a) return; A.place({ title: 'Новая зона дежурства', icon: a.k, det: 60, from: { x: a.x, y: a.y }, test: (x, y) => S.e.side(x, y) === 1 - A.me ? { ok: false, txt: 'Нельзя над территорией противника' } : { ok: true, txt: S.where(x, y) }, done: (x, y) => { A.cmd({ k: 'vector', id: a.id, x: Math.round(x), y: Math.round(y) }, 'Экипаж меняет зону'); } }); },
  rebase(A, d) {
    const S = A.S, w = S.obj.get(N(d.id)), o = S.obj.get(w?.b); if (!o) return;
    const best = (x, y) => S.s.sites.filter(q => q.s === A.me && q.t === 'airfield' && q.id !== o.id).sort((a, b) => dist(a.x, a.y, x, y) - dist(b.x, b.y, x, y))[0];
    A.place({ title: `Перебазировать: ${w.nm}`, icon: WING[w.k].kind, from: { x: o.x, y: o.y }, help: 'Нажмите рядом с аэродромом назначения. Перелёт стоит 1 командное очко и 6 бюджета.', test: (x, y) => { const q = best(x, y), n = q ? S.s.wings.filter(z => z.b === q.id).length : 9; return !q ? { ok: false, txt: 'Нет другого аэродрома' } : { ok: q.hp >= 35 && n < 4, x: q.x, y: q.y, txt: `«${q.nm}»: ${q.hp < 35 ? 'разрушен' : n >= 4 ? 'нет стоянок' : `${n} из 4 стоянок занято`}` }; }, done: (x, y) => { A.cmd({ k: 'rebase', id: w.id, b: best(x, y).id }, 'Перебазирование начато'); } });
  },
  cover(A, d) { const q = A.S.obj.get(N(d.id)); if (!q) return; A.view.focus(q.x, q.y, 8.2); ACT.tabL(A, { v: 'eq' }); A.toast('Выберите комплекс в списке «Техника» и укажите место рядом с объектом'); },

  // ── удары ──
  raid(A, d) {
    const S = A.S; A.sel = null; A.view.O.sel = null; A.panel = 'raid';
    A.raid = { tg: N(d.id), mix: {}, style: 'evade', sync: 1, seed: S.s.t % 9973 + 1, reg: N(d.reg), near: d.near ? S.e.cityById.get(N(d.near)) : null, plan: null, want: d.key };
    if (A.raid.tg) preset(A, 'combo'); if (innerWidth <= 760) A.openSheet('right'); else if (!A.raid.tg) A.view.zones.foe = true; $('#rbody').scrollTop = 0; audio.play('click');
  },
  raidTg(A, d) { const r = A.raid; r.tg = N(d.id); r.plan = null; A.view.O.preview = null; if (r.tg) { preset(A, r.want === 'cruise' || r.want === 'ball' ? 'missile' : r.want === 'uav' || r.want === 'jet' || r.want === 'decoy' ? 'swarm' : 'combo'); const o = A.S.obj.get(r.tg); if (o && innerWidth > 760) ACT.raidFit(A); } $('#rbody').scrollTop = 0; },
  mixSet(A, d) { preset(A, d.v); }, raidSt(A, d) { A.raid.style = d.v; plan(A); }, raidSync(A, d) { A.raid.sync = N(d.v); },
  raidFit(A) { const p = A.raid?.plan; if (!p || p.err) return; let b = [1e9, 1e9, -1e9, -1e9]; for (const w of p.w) for (let i = 0; i < w.r.length; i += 2) b = [Math.min(b[0], w.r[i]), Math.min(b[1], w.r[i + 1]), Math.max(b[2], w.r[i]), Math.max(b[3], w.r[i + 1])]; A.view.cam.fitBox(b, 900, 90); },
  raidGo(A) { const r = A.raid, c = A.cmd({ k: 'raid', tg: r.tg, mix: r.mix, style: r.style, seed: r.seed, sync: r.sync }, 'Операция началась'); if (!c.err) { A.view.O.preview = null; A.panel = ''; A.raid = null; } else plan(A); },

  // ── песочница ──
  swap(A) { const s = A.ses.s; if (!s.opt.sb) return; const o = A.me, n = 1 - o, ai = s.ctl[n]; s.ctl[n] = 'me'; s.ctl[o] = ai === 'me' ? 'ai' : ai; s.me = n; A.ses.me = n; A.sb.f = o; A.look(); A.pads(); A.front(); A.view.bindMini($('#mini')); A.toast(`Теперь вы командуете за ${n ? 'Россию' : 'Украину'}`, 'good'); },
  reveal(A) { const O = A.view.O; O.reveal = !O.reveal; O.lay = {}; A.view.zDirty = true; A.view.sig = ''; A.view.t.style = 0; },
  sbAi(A) { const s = A.ses.s, f = 1 - A.me; s.ctl[f] = s.ctl[f] === 'ai' ? 'off' : 'ai'; },
  sbF(A, d) { A.sb.f = N(d.v); },
  sbAir(A) { const b = A.sb; A.place({ title: `Запуск: ${AIR[b.key].n} ×${b.n}`, icon: 'target', keep: 1, help: 'Нажмите точку старта: цели пойдут к ближайшим объектам другой стороны.', test: () => ({ ok: true, txt: `${b.n} ${plural(b.n, 'цель', 'цели', 'целей')}` }), done: (x, y) => { A.cmd({ k: 'sbSpawn', air: 1, key: b.key, f: b.f, n: b.n, x: Math.round(x), y: Math.round(y) }); return true; } }); },
  sbPlace(A) { const S = A.S, k = A.sb.put, f = 1 - A.me, U = UNIT[k], T = SITE[k]; A.place({ title: `Поставить: ${U ? U.n : T.n}`, key: k, icon: U ? ROLE[U.role].icon : T.icon, rng: U?.rng || U?.ew, det: U?.det, keep: 1, help: 'Нажмите место на территории противника.', test: (x, y) => S.e.side(x, y) === f ? { ok: true, txt: S.where(x, y) } : { ok: false, txt: 'Нужна территория противника' }, done: (x, y) => { A.cmd({ k: 'sbSpawn', key: k, f, x: Math.round(x), y: Math.round(y) }); return true; } }); },
  sbStorm(A) { A.place({ title: 'Грозовой фронт', icon: 'storm', det: 160, test: () => ({ ok: true, txt: 'Гроза снижает дальность РЛС и закрывает аэродромы' }), done: (x, y) => { A.cmd({ k: 'sbStorm', x: Math.round(x), y: Math.round(y) }); } }); },
  async sb2scn(A) {
    const s = JSON.parse(JSON.stringify(A.ses.s)); s.air = []; s.shots = []; s.tr = [[], []]; s.raids = []; s.over = undefined; delete s.over; s.opt = { ...s.opt, sb: 0, free: 0, lim: 40, hours: Math.ceil(s.t / 720) + 72, raid: 1 }; s.mode = 'scen'; s.sd.forEach(D => { D.budget = Math.min(D.budget, 600); D.ammo = Math.min(D.ammo, 700); D.cp = Math.min(D.cp, 24); D.sp = Math.min(D.sp, 80); for (const k in D.st) D.st[k] = Math.min(D.st[k], 60); });
    const q = { ...cleanScenario({ name: `Расстановка из песочницы ${A.scens.length + 1}`, desc: 'Сценарий начинается с расстановки, сохранённой в песочнице.', hours: 72 }), id: `s${Date.now().toString(36)}`, snap: JSON.stringify(s), goals: [], waves: [] };
    A.scens.unshift(q); await store.set('scens', A.scens); A.close(); A.toast('Сценарий сохранён: главное меню, «Сценарии»', 'good');
  },

  // ── окна и сохранения ──
  dlg(A, d) { if (d.n === 'over') return; A.open(d.n); }, close(A) { if (A.dlg?.n === 'stats' && A.ses?.s.over && A.over) { A.open('over', A.over); return; } A.close(); },
  ask(A, d) { A.ask(d.q, d.ok, () => { A.close(); A.cmd(JSON.parse(d.c)); if (A.sel?.t === 'unit' && !A.S.obj.has(A.sel.id)) A.select(null); }); if (!A.cfg.confirm && /disband/.test(d.c)) ACT.askOk(A); },
  askOk(A) { const f = A.dlg?.o?.fn; if (f) f(); },
  set(A, d) { A.cfg[d.k2] = /^-?\d+$/.test(d.v) && d.k2 !== 'q' && d.k2 !== 'lab' ? N(d.v) : d.v; A.saveCfg(); A.applyCfg(); A.paintDlg(); },
  saveNew(A) { const v = $('#svn')?.value.trim().slice(0, 48); A.saveTo(`save:${Date.now().toString(36)}`, v).then(() => A.close()); },
  saveTo(A, d) { const m = A.saves.find(q => q.key === d.key); A.saveTo(d.key, $('#svn')?.value.trim().slice(0, 48) || m?.name).then(() => A.close()); },
  loadKey(A, d) { A.loadKey(d.key); },
  async delSave(A, d) { await store.del(d.key); await store.del(`meta:${d.key}`); await A.listSaves(); A.paintDlg(); A.toast('Сохранение удалено'); },
  async expCopy(A) { const r = A.record('x', ''); A.copy(await pack({ ...r, cam: undefined }), 'Код партии скопирован'); },
  async expFile(A) { const r = A.record('x', ''); A.file(`air-defense-${r.meta.date.replace(' ', '-')}.txt`, await pack({ ...r, cam: undefined })); },
  impCode(A) { A.importCode($('#imp')?.value || ''); },
  copyBox() { const t = $('#codebox'); t?.focus(); t?.select(); try { document.execCommand('copy'); } catch { /* выделено — можно скопировать вручную */ } },
  restart(A) { A.close(); const o = { ...A.opts }; delete o.seed; if (o.mode === 'duo' && !o.turn) { A.home(); return; } if (o.mode === 'camp') o.up = { ...A.camp[o.side].up }; A.ses = null; A.start(o); },
  home(A) { A.close(); A.home(); }, campBack(A) { const me = A.me; A.close(); A.home(); A.m.side = me; A.m.scr = 'camp'; A.m.idx = Math.min(CAMP_N - 1, Object.keys(A.camp[me].done).length); },

  // ── главное меню ──
  scr(A, d) { if (A.net) A.netStop(); A.m.scr = d.v; $('#menu').scrollTop = 0; },
  mode(A, d) {
    const m = A.m; $('#menu').scrollTop = 0; audio.play('click');
    if (d.v === 'camp0' || d.v === 'camp1') { m.side = d.v === 'camp1' ? 1 : 0; m.scr = 'camp'; m.idx = Math.min(CAMP_N - 1, Object.keys(A.camp[m.side].done).length); return; }
    if (d.v === 'scen') { m.scr = 'scen'; return; }
    if (d.v === 'duo') { m.scr = 'duo'; m.hours = m.hours || 96; A.probeNet(); return; }
    m.mode = d.v; m.raid = d.v === 'sandbox' ? 0 : 1; m.scr = 'setup';
  },
  mset(A, d) { const v = d.v; A.m[d.k2] = d.k2 === 'duo' ? v : +v; audio.play('click'); },
  start(A) { const m = A.m, o = { mode: m.mode, side: m.side, diff: m.diff, ev: m.ev, asst: m.asst }; if (m.mode === 'ai') Object.assign(o, { hours: m.hours, lim: m.lim }); else Object.assign(o, { raid: m.raid, start: m.start }); if (m.mode === 'sandbox') o.diff = 1; A.start(o); },
  startCamp(A) { const m = A.m; A.start({ mode: 'camp', side: m.side, idx: m.idx, diff: m.diff, up: { ...A.camp[m.side].up } }); },
  up(A, d) { const C = A.camp[A.m.side], l = C.up[d.key], p = Object.values(C.done).reduce((a, x) => a + x, 0) - Object.values(C.up).reduce((a, q) => a + q * (q + 1) / 2, 0); if (l < 3 && p >= upCost(l)) { C.up[d.key]++; A.saveCamp(); audio.play('ok'); } },
  startSeat(A) { const m = A.m; A.start({ mode: 'duo', side: m.side, hours: m.hours, lim: m.lim, ev: m.ev, turn: m.turn }); },
  turn(A) { const s = A.ses; $('#cover').hidden = true; s.me = 1 - s.me; s.duo.left = s.duo.len; s.duo.n++; A.look(); A.pads(); A.front(0); A.view.bindMini($('#mini')); A.brief = { h: `Ход: ${SIDES[s.me].name}`, m: 'Осмотрите журнал и карту, затем продолжайте. Пока стоит пауза, время хода не идёт.' }; },

  // ── сценарии ──
  startScen(A, d) { const q = [...SCENARIOS, ...A.scens].find(q => q.id === d.id); if (!q) return; const side = N(d.s); A.start(q.snap ? { mode: 'scen', side, snap: q.snap, scen: { name: q.name, desc: q.desc } } : { mode: 'scen', side, scen: { ...cleanScenario(q) } }); },
  newScen(A) { A.ed = blankScenario(); A.edId = ''; A.m.scr = 'edit'; $('#menu').scrollTop = 0; },
  edScen(A, d) { const q = A.scens.find(q => q.id === d.id); if (!q) return; A.ed = JSON.parse(JSON.stringify(q)); A.edId = q.id; A.m.scr = 'edit'; $('#menu').scrollTop = 0; },
  cpScen(A, d) { const q = SCENARIOS.find(q => q.id === d.id); A.ed = { ...cleanScenario(q), name: `${q.name} (копия)` }; A.edId = ''; A.m.scr = 'edit'; $('#menu').scrollTop = 0; },
  rmScen(A, d) { const q = A.scens.find(q => q.id === d.id); if (q) A.ask(`Удалить сценарий «${q.name}»?`, 'Удалить', () => { A.scens = A.scens.filter(z => z !== q); store.set('scens', A.scens); A.close(); }); },
  async shScen(A, d) { const q = A.scens.find(q => q.id === d.id); if (!q) return; A.copy(await pack({ ...cleanScenario(q), ...(q.snap ? { snap: q.snap } : {}) }, 'ADS1'), 'Код сценария скопирован'); },
  async imScen(A) {
    try { const r = await unpack($('#sc-code').value, 'ADS1'), q = { ...cleanScenario(r), id: `s${Date.now().toString(36)}` }; if (typeof r.snap === 'string') { const { scrub } = await import('../game/net.js'), s = scrub(JSON.parse(r.snap)); if (!Array.isArray(s.sites) || s.reg?.length !== A.view.D.regions.length) throw 0; q.snap = JSON.stringify(s); } A.scens.unshift(q); await store.set('scens', A.scens); $('#sc-code').value = ''; A.toast(`Сценарий «${q.name}» добавлен`, 'good'); } catch { A.toast('Код сценария не распознан', 'bad'); }
  },
  edAdd(A, d) { if (d.p === 'waves') A.ed.waves.push({ h: 1 + A.ed.waves.length * 4, by: 'foe', size: 'mid', theme: '' }); else A.ed.goals.push({ k: 'kill', v: 40, main: A.ed.goals.length ? 0 : 1 }); },
  edRm(A, d) { A.ed[d.p].splice(N(d.i), 1); },
  async edSave(A) { const q = { ...cleanScenario(A.ed), id: A.edId || `s${Date.now().toString(36)}` }, i = A.scens.findIndex(z => z.id === q.id); if (i >= 0) A.scens[i] = q; else A.scens.unshift(q); A.edId = q.id; await store.set('scens', A.scens); A.m.scr = 'scen'; $('#menu').scrollTop = 0; A.toast(`Сценарий «${q.name}» сохранён`, 'good'); },
  edPlay(A, d) { A.start({ mode: 'scen', side: N(d.s), scen: cleanScenario(A.ed) }); },

  // ── игра по сети ──
  netHost(A) { const m = A.m; A.connect(newCode(), { side: m.side, cfg: { seed: Math.floor(Math.random() * 4294967295) >>> 0, side: m.side, hours: m.hours, lim: m.lim, ev: m.ev } }); },
  netJoin(A) { const c = cleanCode($('#net-code')?.value); if (c.length < 4) { A.toast('Введите код партии', 'bad'); return; } A.connect(c, null); },
  netStop(A) { A.netStop(); },
  netAi(A) { const s = A.ses.s; s.ctl[1 - A.me] = 'ai'; s.me = A.me; for (const k of ['air', 'rep', 'sup', 'pvo', 'strike', 'ci']) s.sd[1 - A.me].auto[k] = 1; A.ses.net = null; A.netStop(1); A.netEnd = ''; A.ses.paused = true; A.opts = { mode: 'ai', side: A.me }; A.toast('Противником теперь управляет компьютер', 'good'); },
};

export const INP = {
  objType(A, d) { A.objType = d.value; }, uFilt(A, d) { A.uFilt = d.value; },
  find(A, d) { A.findQ = d.value; },
  mix(A, d) { if (!A.raid) return; A.raid.mix[d.key] = N(d.value); A.dirty = true; clearTimeout(A.tPlan); A.tPlan = setTimeout(() => plan(A), d.final ? 0 : 140); },
  vol(A, d) { A.cfg.vol = Math.max(0, Math.min(1, +d.value)); audio.set(A.cfg.vol, !!A.cfg.mute); if (d.final) { A.saveCfg(); audio.play('ok'); } A.paintDlg(); },
  impFile(A, d, e, n) { const f = n.files?.[0]; if (!d.final || !f) return; if (f.size > 4e6) { A.toast('Файл слишком большой', 'bad'); return; } f.text().then(t => A.importCode(t)); n.value = ''; },
  sbKey(A, d) { A.sb.key = d.value; }, sbN(A, d) { A.sb.n = N(d.value); }, sbPut(A, d) { A.sb.put = d.value; },
  ed(A, d) {
    const p = d.p.split('.'); let o = A.ed; for (let i = 0; i < p.length - 1; i++) o = o[p[i]]; const k = p[p.length - 1], t = ['name', 'desc', 'by', 'size', 'theme', 'k'].includes(k);
    if (['__proto__', 'constructor', 'prototype'].includes(k)) return;
    if (t) o[k] = d.value; else if (d.value !== '' && Number.isFinite(+d.value)) o[k] = +d.value;
    if (p[0] === 'waves' && k === 'every') { if (!o.every) { delete o.every; delete o.till; } else o.till = A.ed.hours; }
    if (p[0] === 'waves') delete o.mix;
    if (p[0] === 'goals' && k === 'k' && d.final) o.v = { pot: 75, foe: 80, energy: 75, kill: 40, rate: 75, hits: 10, crit: 3, lost: 4, train: 5, cov: 1, raids: 5, det: 60 }[o.k] ?? 1;
  },
};

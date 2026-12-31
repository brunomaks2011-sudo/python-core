// Вид карты: движок, подписи, обстановка, управление мышью/касанием/клавиатурой, мини-карта, зоны.
import { $, clamp } from './dom.js';
import { loadMapData, fx, kmPerUnit, W } from '../map/data.js';
import { Camera } from '../map/camera.js';
import { MapEngine } from '../map/engine.js';
import { Labels } from '../map/labels.js';
import { Overlay, PAL } from '../map/overlay.js';
import { Fx } from '../map/fx.js';
import { UNIT, WING } from '../sim/catalog.js';
import { RADAR_SITE, level } from '../sim/sim.js';

export const MAP_MODES = { std: 'Обычная', sky: 'Контроль неба', power: 'Энергоснабжение', infra: 'Инфраструктура' };
const mixc = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const RED = [.86, .22, .16], YEL = [.92, .70, .22], GRN = [.25, .66, .42], BLU = [.20, .52, .92];

export class MapView {
  constructor(base) {
    this.base = base; this.gl = $('#gl'); this.ov = $('#ov'); this.mini = null;
    this.g = this.ov.getContext('2d'); this.mode = null; this.sim = null; this.me = 0;
    this.on = { pick() {}, hover() {}, place() {}, moved() {} };
    this.zones = { own: true, sam: true, foe: true, foeR: false }; this.mapMode = 'std';
    this.t = { cover: 0, style: 0, mini: 0, sun: 0 }; this.ft = []; this.autoQ = true;
    this.reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  }
  async init(progress) {
    this.D = await loadMapData(this.base, p => progress(p * .55, 'Карта местности'));
    this.cam = new Camera(this.D.box);
    this.E = new MapEngine(this.gl, this.D, this.cam, this.base);
    await this.E.loadBase(p => progress(.55 + p * .3, 'Спутниковая подложка'));
    await Promise.all(['700 15px "Exo 2"', '650 13px "Exo 2"', 'italic 600 12px "Exo 2"'].map(f => document.fonts.load(f, 'Київ Москва Abc 09').catch(() => {})));
    this.L = new Labels(this.D); this.O = new Overlay(this.cam); this.O.load(this.base); this.F = new Fx($('#fx'), this.cam); this.F.load(this.base).catch(e => console.warn('эффекты недоступны', e));
    this.resize(); this.input();
    new ResizeObserver(() => this.resize()).observe(this.ov.parentElement);
    progress(.9, 'Оперативная обстановка');
  }
  resize() {
    const r = this.ov.parentElement.getBoundingClientRect(), w = Math.max(1, Math.round(r.width)), h = Math.max(1, Math.round(r.height)), dpr = Math.min(2, window.devicePixelRatio || 1);
    if (w === this.w && h === this.h && dpr === this.dpr) return;
    this.w = w; this.h = h;
    if (dpr !== this.dpr) { this.dpr = dpr; this.L.reset(dpr); this.O.reset(dpr); }
    this.ov.width = Math.round(w * dpr); this.ov.height = Math.round(h * dpr);
    this.L.scale = (w < 700 ? 1.06 : 1) * (this.labK || 1); this.L.reset(dpr);
    this.cam.resize(w, h); this.E.resize(w, h, dpr); this.F.resize(w, h, dpr); this.on.moved();
  }
  setGame(sim, me) { this.sim = sim; this.me = me; this.E.coverColors = me ? ['#8fe6cc', '#ff8573', '#5fb0ff', '#a9ccff'] : ['#7fe0d0', '#5fb0ff', '#ff6a55', '#ffb066']; this.O.setGame(sim, me); this.F.setGame(sim, me); this.mode = null; this.t = { cover: 0, style: 0, mini: 0, sun: 0 }; this.E.regionStyle.clear(); this.E.selected = 0; this.E.setCover([]); this.E.dirty = true; }
  get s() { return this.sim?.s; }

  // ── кадр ──
  frame(now, dt, alpha, live) {
    const E = this.E, c = this.cam, g = this.g;
    this.keysMove(dt);
    if (this.drift) { c.tx += this.drift * dt; c.x = c.tx; c.clamp(); if (Math.abs(c.tx - c.x) > .5) this.drift *= -1; }
    const moved = c.step(dt);
    if (moved) { E.dirty = true; this.on.moved(); }
    if (this.sim) this.refresh(now, live);
    const q0 = performance.now();
    E.render(now);
    const q1 = performance.now();
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0); g.clearRect(0, 0, this.w, this.h);
    const O = this.O;
    O.sun = E.layers.night ? E.sun : null;
    if (this.sim) { O.now = now; O.a = alpha; O.layout(now); }
    const ob = O.obstacles();
    if (this.L.on.cities || this.L.on.regions || this.L.on.water || this.L.on.grid) this.L.draw(g, c, now, dt, ob, null);
    O.obst = ob.concat(this.L.boxes(c));
    O.draw(g, now, dt, alpha); this.effects(now, dt, alpha, live);
    this.quality(q1 - q0, performance.now() - q1, dt);
    if (now - this.t.mini > (moved ? 60 : 450)) { this.t.mini = now; this.drawMini(); }
  }
  /** Слой эффектов; на паузе ракеты замирают, а пожары продолжают гореть. */
  effects(now, dt, alpha, live) {
    const F = this.F, m = this.gl.parentElement; if (!F.ready) return; F.sun = this.E.sun; F.nightOn = this.E.layers.night; F.reveal = this.O.reveal; if (this.sim) F.update(now, Math.min(dt, 60), alpha, live, dt); F.render(); if (now - (this.tL || 0) > (F.fx.length ? 36 : 95)) { this.tL = now; this.E.setLights(F.lights()); }
    const k = F.shake * F.shake * 5; if (k > .05) { m.style.transform = `translate(${(Math.sin(now * .09) * k).toFixed(2)}px,${(Math.cos(now * .117) * k).toFixed(2)}px)`; this.shook = 1; } else if (this.shook) { m.style.transform = ''; this.shook = 0; }
  }
  /** Если устройство не успевает — снижаем разрешение подложки. */
  quality(gl, ov, dt) {
    if (!this.autoQ || document.hidden) return;
    this.ft.push(dt); if (this.ft.length < 50) return;
    const m = this.ft.slice().sort((a, b) => a - b)[30]; this.ft.length = 0;
    const q = this.E.quality;
    if (m > 42 && q > .5) this.setQ(Math.max(.5, q - .2)); else if (m > 34 && q > .7) this.setQ(q - .15);
  }
  setQ(q) { this.E.quality = q; this.E.resize(this.w, this.h, this.dpr); this.F.q = q; this.F.level = q > .8 ? 1 : q > .6 ? .7 : .45; this.F.resize(this.w, this.h, this.dpr); }

  refresh(now, live) {
    const s = this.s, E = this.E;
    if (now - this.t.sun > 400) {
      this.t.sun = now;
      const utc = (s.t0 / 3600 + s.t / 720) % 24; let lon = (12 - utc) * 15; if (lon < -20) lon += 360;
      E.sun = { x: (lon + 180) / 360 * W, dec: .17 }; E.dirty = true;
      const p = new Uint8Array(256).fill(255); s.reg.forEach((r, i) => { p[i + 1] = Math.round(clamp(r.pw, 0, 100) * 2.55); }); E.setPower(p);
      this.O.wx = this.E.layers.weather; E.clouds = this.E.layers.weather ? s.wx.map(w => ({ kind: 0, x: w.x, y: w.y, rx: w.rx, ry: w.ry, rot: w.rot, pow: w.pw, seed: w.seed * 9 })) : [];
      if (this.zones.sam) for (const u of s.units) if (UNIT[u.k].ew && u.st === 'ok' && u.on && (u.s === this.me || u.kn || this.O.reveal)) { const own = u.s === this.me || this.O.reveal, x = own ? u.x : u.kx, y = own ? u.y : u.ky, r = UNIT[u.k].ew / kmPerUnit(y); E.clouds.push({ kind: 1, x, y, rx: r, ry: r * .8, rot: .3, pow: .8, seed: u.id }); }
    }
    if (now - this.t.cover > (live ? 900 : 2500) || this.zDirty) { this.t.cover = now; this.zDirty = false; this.cover(); }
    if (now - this.t.style > 500) { this.t.style = now; this.style(now); }
  }
  cover() {
    const S = this.sim, s = this.s, out = [], me = this.me, Z = this.zones, both = this.O.reveal;
    const sig = [];
    const fan = (x, y, arr, m, ch) => { const k = m / kmPerUnit(y); out.push({ x, y, ch, r: typeof arr === 'number' ? arr * k : Float32Array.from(arr, v => v * k) }); };
    if (this.E.layers.cover) {
      for (const q of s.sites) if (q.t === 'radar') {
        const own = q.s === me || both;
        if (own && Z.own) { const m = S.siteMul(q); if (m) { fan(q.x, q.y, S.siteCover(q).low, m, 0); sig.push(q.id, m.toFixed(2)); } }
        else if (!own && Z.foeR && q.kn && q.kh > 12) { fan(q.x, q.y, S.siteCover(q).low, 1, 3); sig.push(q.id); }
      }
      for (const u of s.units) {
        const U = UNIT[u.k], own = u.s === me || both;
        if (own) {
          if (u.st === 'move' || !u.on) continue;
          if (Z.own && U.role === 'R') { fan(u.x, u.y, S.unitCover(u).low, 1, 0); sig.push(u.id, u.x); }
          if (Z.sam && U.rng) { const r = U.role === 'L' ? 62 : U.rng; fan(u.x, u.y, U.role === 'G' ? r : Float32Array.from(S.unitCover(u).low, v => Math.min(v, r)), 1, 1); sig.push(u.id, u.x, u.rd > 0); }
        } else if (Z.foe && U.rng && u.kn && s.t - u.kn < 40 * 720) { fan(u.kx, u.ky, U.role === 'L' ? 62 : U.rng, 1, 2); sig.push(u.id, u.kx); }
      }
      if (Z.own) for (const a of s.air) if (a.w && (a.s === me || both) && WING[a.wk].low) { fan(a.x, a.y, WING[a.wk].low, 1, 0); sig.push(a.id, a.x | 0); }
    }
    const k = sig.join(); if (k === this.sig) return; this.sig = k; this.E.setCover(out);
  }
  style(now) {
    const S = this.sim, s = this.s, E = this.E, M = this.mapMode, st = new Map();
    for (const R of this.D.regions) {
      const g = s.reg[R.id - 1]; let f = null, h = 0;
      if (M === 'sky') { const v = R.side === this.me || this.O.reveal ? S.sky(R.id) : -1; f = v < 0 ? [...(PAL[R.side].rgb.split(',').map(q => q / 255)), .10] : [...(v < 50 ? mixc(RED, YEL, v / 50) : mixc(YEL, GRN, (v - 50) / 50)), .42]; }
      else if (M === 'power' || M === 'infra') { const v = M === 'power' ? g.pw : g.inf; f = [...(v < 50 ? mixc(RED, YEL, v / 50) : mixc(YEL, GRN, (v - 50) / 50)), .40]; }
      else f = [...(R.side ? [.9, .36, .28] : BLU), .055];
      if (g.al && (R.side === this.me || this.O.reveal) && M !== 'power' && M !== 'infra') { f = g.al === 3 ? [1, .16, .10, .28] : g.al === 2 ? [1, .34, .12, .22] : [1, .62, .16, .15]; h = 1; }
      st.set(R.id, { fill: f, hatch: h });
    }
    const k = [...st.values()].map(q => q.fill.map(v => v.toFixed(2)).join() + q.hatch).join(';');
    if (k !== this.stK) { this.stK = k; E.regionStyle = st; E.dirty = true; }
  }

  // ── мини-карта ──
  drawMini() {
    const cv = this.mini; if (!cv || !cv.isConnected || !cv.clientWidth) return;
    const r = this.dpr, w = cv.clientWidth, h = cv.clientHeight, g = cv.getContext('2d'), b = this.D.box;
    if (cv.width !== Math.round(w * r) || cv.height !== Math.round(h * r)) { cv.width = Math.round(w * r); cv.height = Math.round(h * r); this.miniBase = null; }
    const k = Math.min(w / (b.x1 - b.x0), h / (b.y1 - b.y0)), ox = (w - (b.x1 - b.x0) * k) / 2 - b.x0 * k, oy = (h - (b.y1 - b.y0) * k) / 2 - b.y0 * k; this.mk = { k, ox, oy };
    if (!this.miniBase) {
      const m = this.miniBase = document.createElement('canvas'); m.width = cv.width; m.height = cv.height; const q = m.getContext('2d'); q.scale(r, r); q.fillStyle = '#16211f'; q.fillRect(0, 0, w, h);
      const T = this.D.tiles, ts = T.ts; q.globalAlpha = .82; try { q.drawImage(this.E.overviewBitmap, T.x0 * ts * k + ox, T.y0 * ts * k + oy, (T.x1 - T.x0) * ts * k, (T.y1 - T.y0) * ts * k); } catch { /* подложка ещё не готова */ }
      q.globalAlpha = 1; q.lineWidth = .7; q.strokeStyle = 'rgba(236,240,220,.5)'; q.beginPath();
      for (const a of this.D.arcs) if (a.k === 1 || a.k === 4) { const p = a.p; for (let i = 0; i < p.length; i += 8) q[i ? 'lineTo' : 'moveTo'](p[i] * k + ox, p[i + 1] * k + oy); } q.stroke();
    }
    g.setTransform(1, 0, 0, 1, 0, 0); g.drawImage(this.miniBase, 0, 0); g.setTransform(r, 0, 0, r, 0, 0);
    if (this.sim) {
      const s = this.s, both = this.O.reveal;
      s.reg.forEach((q, i) => { const R = this.D.regions[i]; if (q.al && (R.side === this.me || both)) { g.fillStyle = q.al > 1 ? 'rgba(255,70,40,.75)' : 'rgba(255,176,60,.6)'; g.beginPath(); g.arc(R.lx * k + ox, R.ly * k + oy, 3.4, 0, 7); g.fill(); } });
      for (const q of s.sites) { if (!(q.s === this.me || q.kn || both)) continue; const hp = q.s === this.me || both ? q.hp : q.kh; g.fillStyle = level(hp) === 0 ? '#6d756e' : PAL[q.s].main; g.fillRect(q.x * k + ox - .9, q.y * k + oy - .9, 1.8, 1.8); }
      g.fillStyle = '#ffe08a'; const l = both ? s.air : s.tr[this.me]; for (const t of l) g.fillRect(t.x * k + ox - 1.3, t.y * k + oy - 1.3, 2.6, 2.6);
    }
    const v = this.cam.view(), p = this.cam.pad, sc = this.cam.scale, x0 = (v.x0 + p.l / sc) * k + ox, y0 = (v.y0 + p.t / sc) * k + oy, x1 = (v.x1 - p.r / sc) * k + ox, y1 = (v.y1 - p.b / sc) * k + oy;
    g.strokeStyle = 'rgba(8,12,12,.8)'; g.lineWidth = 3; g.strokeRect(x0, y0, x1 - x0, y1 - y0); g.strokeStyle = '#f4f7e6'; g.lineWidth = 1.3; g.strokeRect(x0, y0, x1 - x0, y1 - y0);
  }
  bindMini(cv) {
    if (this.mini === cv) return; this.mini = cv; this.miniBase = null;
    const go = (e, ms) => { const r = cv.getBoundingClientRect(), x = (e.clientX - r.left - this.mk.ox) / this.mk.k, y = (e.clientY - r.top - this.mk.oy) / this.mk.k; this.cam.flyTo(x, y, this.cam.z, ms); };
    cv.addEventListener('pointerdown', e => { if (!this.mk) return; cv.setPointerCapture(e.pointerId); this.md = 1; go(e, 260); });
    cv.addEventListener('pointermove', e => { if (this.md) go(e, 0); });
    for (const t of ['pointerup', 'pointercancel']) cv.addEventListener(t, () => { this.md = 0; });
  }

  // ── управление ──
  input() {
    const cv = this.ov, P = new Map(); let d0 = 0, moved = false, down = null, hist = [], lastTap = 0, long = 0;
    const pos = e => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    cv.addEventListener('pointerdown', e => {
      if (e.button > 0) return; document.activeElement?.blur?.();
      try { cv.setPointerCapture(e.pointerId); } catch { /* */ }
      const p = pos(e); P.set(e.pointerId, p); this.cam.vx = this.cam.vy = 0; this.drift = 0;
      if (P.size === 1) { down = p; moved = false; hist = [[performance.now(), ...p]]; }
      if (P.size === 2) { const [a, b] = [...P.values()]; d0 = Math.hypot(a[0] - b[0], a[1] - b[1]); moved = true; }
    });
    cv.addEventListener('pointermove', e => {
      const p = pos(e), o = P.get(e.pointerId);
      if (!o) { this.cursor(p[0], p[1], e.pointerType); return; }
      if (P.size === 1) {
        if (!moved && Math.hypot(p[0] - down[0], p[1] - down[1]) > (e.pointerType === 'touch' ? 9 : 5)) { moved = true; cv.classList.add('drag'); this.on.hover(null); }
        if (moved) { this.cam.pan(p[0] - o[0], p[1] - o[1]); this.E.dirty = true; hist.push([performance.now(), ...p]); if (hist.length > 6) hist.shift(); }
        P.set(e.pointerId, p);
      } else if (P.size === 2) {
        P.set(e.pointerId, p); const [a, b] = [...P.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, cx = (a[0] + b[0]) / 2, cy = (a[1] + b[1]) / 2;
        this.cam.pan((p[0] - o[0]) / 2, (p[1] - o[1]) / 2); this.cam.zoomAt(cx, cy, Math.log2(d / (d0 || d)), true); d0 = d; this.E.dirty = true; this.on.moved();
      }
    });
    const up = e => {
      if (!P.has(e.pointerId)) return; P.delete(e.pointerId); cv.classList.remove('drag');
      if (P.size) { const q = [...P.values()][0]; hist = [[performance.now(), ...q]]; return; }
      if (moved) { const n = performance.now(), h = hist.find(q => n - q[0] < 110), l = hist[hist.length - 1]; if (h && l && l[0] - h[0] > 12 && !this.reduce) this.cam.fling((l[1] - h[1]) / (l[0] - h[0]), (l[2] - h[2]) / (l[0] - h[0])); return; }
      if (e.type === 'pointercancel') return;
      const p = pos(e), n = performance.now(), touch = e.pointerType === 'touch';
      if (n - lastTap < 280 && !this.mode && Math.hypot(p[0] - long[0], p[1] - long[1]) < 24) { this.cam.zoomAt(p[0], p[1], 1); lastTap = 0; return; }
      lastTap = n; long = p; this.tap(p[0], p[1], touch);
    };
    cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
    cv.addEventListener('pointerleave', () => { if (!P.size) this.on.hover(null); });
    cv.addEventListener('wheel', e => { e.preventDefault(); const p = pos(e), k = e.deltaMode === 1 ? 24 : e.deltaMode === 2 ? 300 : 1; this.drift = 0; this.cam.zoomAt(p[0], p[1], clamp(-e.deltaY * k * (e.ctrlKey ? .011 : .0024), -1.2, 1.2)); }, { passive: false });
    cv.addEventListener('contextmenu', e => { e.preventDefault(); if (this.mode) this.endMode(); });
    this.keys = new Set();
    addEventListener('keydown', e => { if (e.target.closest?.('input,textarea,select') || e.ctrlKey || e.metaKey || e.altKey) return; if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key) && !e.target.closest?.('[role=tablist],dialog')) { this.keys.add(e.key); e.preventDefault(); } if (['KeyA', 'KeyD', 'KeyW', 'KeyS'].includes(e.code)) this.keys.add(e.code); });
    addEventListener('keyup', e => { this.keys.delete(e.key); this.keys.delete(e.code); }); addEventListener('blur', () => this.keys.clear());
  }
  keysMove(dt) {
    const K = this.keys; if (!K?.size) return; const v = dt * .75;
    const x = (K.has('ArrowRight') || K.has('KeyD') ? 1 : 0) - (K.has('ArrowLeft') || K.has('KeyA') ? 1 : 0), y = (K.has('ArrowDown') || K.has('KeyS') ? 1 : 0) - (K.has('ArrowUp') || K.has('KeyW') ? 1 : 0);
    if (x || y) { this.cam.pan(-x * v, -y * v); this.E.dirty = true; this.on.moved(); }
  }
  /** Что находится под точкой экрана. */
  at(sx, sy, touch) {
    const h = this.O.hit(sx, sy, touch); if (h) return h;
    const c = this.L.on.cities && this.L.hit(this.cam, sx, sy); if (c && c.reg) return { t: 'city', id: c.id };
    const r = this.D.regionAt(this.cam.wx(sx), this.cam.wy(sy)); return r ? { t: 'region', id: r.id } : null;
  }
  tap(sx, sy, touch) {
    const x = this.cam.wx(sx), y = this.cam.wy(sy);
    if (this.mode) { this.aim(x, y); if (touch) { this.mode.set = true; this.on.place(this.mode); } else this.commit(); return; }
    this.on.pick(this.at(sx, sy, touch), x, y);
  }
  cursor(sx, sy, type) {
    if (type === 'touch') return;
    if (this.mode) { this.aim(this.cam.wx(sx), this.cam.wy(sy)); this.ov.style.cursor = 'crosshair'; return; }
    const n = performance.now(); if (n - (this.hv || 0) < 50) return; this.hv = n;
    const h = this.at(sx, sy); const rg = h?.t === 'region' ? h.id : h?.t === 'city' ? 0 : 0;
    if (this.E.hover !== rg) { this.E.hover = rg; this.E.dirty = true; }
    this.ov.style.cursor = h && h.t !== 'region' ? 'pointer' : 'grab'; this.on.hover(h, sx, sy);
  }
  // ── режим указания точки: {icon, rng, det, from, title, test(x,y)→{ok,txt}, done(x,y)→bool оставить} ──
  start(m) { this.mode = m; this.O.ghost = { icon: m.icon, key: m.key, rng: m.rng, det: m.det, from: m.from, ok: false }; this.on.hover(null); this.on.place(m); this.ov.style.cursor = 'crosshair'; }
  aim(x, y) { const m = this.mode, q = m.test ? m.test(x, y) : { ok: true }; Object.assign(this.O.ghost, { x: q.x ?? x, y: q.y ?? y, ok: q.ok, txt: q.txt }); m.x = x; m.y = y; m.ok = q.ok; m.txt = q.txt; }
  commit() { const m = this.mode; if (!m || m.x === undefined) return; if (!m.ok) { this.on.place(m, m.txt || 'Здесь нельзя'); return; } if (!m.done(m.x, m.y)) this.endMode(); else { m.set = false; this.on.place(m); } }
  endMode() { this.mode = null; this.O.ghost = null; this.ov.style.cursor = ''; this.on.place(null); }

  focus(x, y, z, ms = 850) { this.drift = 0; this.cam.flyTo(x, y, z ?? Math.max(this.cam.z, 7), this.reduce ? 0 : ms); }
  whole(ms = 900) { const b = this.D.box; this.drift = 0; this.cam.fitBox([b.x0, b.y0, b.x1, b.y1], this.reduce ? 0 : ms, 0); }
  region(id, ms = 900) { const b = this.D.regions[id - 1].b; this.drift = 0; this.cam.fitBox(b, this.reduce ? 0 : ms, 110); }
  lon(x) { return fx(x); }
}

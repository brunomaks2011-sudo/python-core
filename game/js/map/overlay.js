// Слой обстановки поверх карты: объекты, подразделения, контакты, ракеты, взрывы.
import { path2d, SHAPE } from '../ui/icons.js';
import { artKey, unitCell, topCell, CW, CH, COLS, TW, TCOLS } from '../ui/art.js';
import { SITE, UNIT, WING, AIR, ROLE } from '../sim/catalog.js';
import { RADAR_SITE, level } from '../sim/sim.js';
import { kmPerUnit, W } from './data.js';
import { FONT } from './labels.js';

const TAU = Math.PI * 2, HOUR = 720;
const ORDER = { hq: 9, airfield: 8, missile: 7, power: 6, factory: 6, radar: 5, uav: 5, depot: 4, hub: 4 };
export const PAL = {
  0: { line: '#9fd6ff', main: '#3b9bff', deep: '#0b1b36', edge: '#5f87b4', seg: '#2f97ff', rgb: '86,176,255' },
  1: { line: '#ffb0a2', main: '#ff5a48', deep: '#33100c', edge: '#b0604f', seg: '#ff5038', rgb: '255,104,84' },
};
const TAGN = { uav: 'БПЛА', decoy: 'имитатор', jet: 'реакт.', cruise: 'КР', ball: 'БР', recon: 'разведка' };
const AMBER = '#ffc861', GREY = '#9aa196', UNK = '#ffe08a', MINT = '#c4ecda', HALO = 'rgba(9,14,9,.62)';
/** С какого масштаба вместо знаков видна сама техника и ширина её снимка. */
const BODY = 8.25, bodyW = z => z < BODY ? 0 : z < 9 ? 68 : z < 9.8 ? 88 : z < 10.5 ? 108 : 128, topW = z => z < 7.4 ? 0 : z < 8.4 ? 34 : z < 9.4 ? 46 : z < 10.2 ? 60 : 76;
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export class Overlay {
  constructor(cam) {
    this.cam = cam; this.S = null; this.me = 0; this.reveal = false; this.dpr = 1;
    this.spr = new Map(); this.tw = new Map(); this.obst = []; this.items = []; this.lay = {}; this.fx = []; this.sel = null; this.hover = null;
    this.ghost = null; this.preview = null; this.sheet = null; this.tops = null; this.sun = null; this.show = { sites: true, units: true, foe: true, trails: true, trains: true, labels: true, routes: true };
    this.reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  }
  setGame(S, me) { this.S = S; this.me = me; this.lay = {}; this.fx = []; this.sel = this.hover = this.ghost = this.preview = null; }
  reset(dpr) { this.dpr = dpr; this.spr.clear(); this.lay = {}; }
  /** Листы с видами техники; до их загрузки карта показывает условные знаки. */
  load(base) { for (const [k, f] of [['sheet', 'units'], ['tops', 'top']]) { const i = new Image(); i.onload = () => { this[k] = i; this.lay = {}; }; i.src = `${base}art/${f}.webp`; } }
  /** 0 — день, 1 — ночь в точке карты. */
  dark(x, y) { const q = this.sun; if (!q) return 0; const m = Math.PI * (1 - 2 * y / W), s = Math.tanh(m), c = 1 / Math.cosh(m), e = s * Math.sin(q.dec) + c * Math.cos(q.dec) * Math.cos((x - q.x) / W * TAU); return 1 - smooth(-.12, .10, e); }

  sprite(key, w, h, f) {
    let c = this.spr.get(key);
    if (c) return c;
    const cv = document.createElement('canvas'), r = this.dpr;
    cv.width = Math.ceil(w * r); cv.height = Math.ceil(h * r);
    const g = cv.getContext('2d'); g.scale(r, r); f(g, w, h);
    c = { cv, w, h }; this.spr.set(key, c);
    if (this.spr.size > 900) this.spr.delete(this.spr.keys().next().value);
    return c;
  }
  put(g, s, x, y) { g.drawImage(s.cv, Math.round((x - s.w / 2) * this.dpr) / this.dpr, Math.round((y - s.h / 2) * this.dpr) / this.dpr, s.w, s.h); }
  glow(col, r = 32) {
    return this.sprite(`g${col}`, r * 2, r * 2, (g, w) => { const q = g.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2); q.addColorStop(0, `rgba(${col},1)`); q.addColorStop(.25, `rgba(${col},.55)`); q.addColorStop(.6, `rgba(${col},.14)`); q.addColorStop(1, `rgba(${col},0)`); g.fillStyle = q; g.fillRect(0, 0, w, w); });
  }

  // ── знаки ──
  /** Тонкий условный знак без плашки: контур с мягкой тёмной подложкой. Чужой — в ромбе. */
  mark(icon, sz, col, foe, off, dead) {
    return this.sprite(`m${icon}${col}${sz}${foe ? 1 : 0}${off ? 1 : 0}${dead ? 1 : 0}`, sz * (foe ? 1.5 : 1) + 8, sz * (foe ? 1.5 : 1) + 8, (g, w) => {
      const m = w / 2, k = sz * (foe ? .82 : 1) / 24; g.lineJoin = g.lineCap = 'round';
      if (foe) { const d = sz * .74; g.beginPath(); g.moveTo(m, m - d); g.lineTo(m + d, m); g.lineTo(m, m + d); g.lineTo(m - d, m); g.closePath(); g.fillStyle = 'rgba(12,16,12,.34)'; g.fill(); g.strokeStyle = HALO; g.lineWidth = 3; g.stroke(); g.strokeStyle = col; g.lineWidth = 1.15; g.stroke(); }
      const p = path2d(icon); g.save(); g.translate(m - 12 * k, m - 12 * k); g.scale(k, k);
      g.strokeStyle = HALO; g.lineWidth = 3.9 / k; g.stroke(p); g.globalAlpha = off ? .5 : 1; g.strokeStyle = col; g.lineWidth = Math.max(1.3, sz * .062) / k; g.stroke(p); g.restore();
      if (dead) { const h = sz * .46; for (const [c, l] of [[HALO, 4.4], ['#f0604c', 2]]) { g.strokeStyle = c; g.lineWidth = l; g.beginPath(); g.moveTo(m - h, m - h); g.lineTo(m + h, m + h); g.moveTo(m + h, m - h); g.lineTo(m - h, m + h); g.stroke(); } }
    });
  }
  /** Снимок техники или объекта: day/night/dead — днём, ночью и после разрушения. */
  body(key, w, mode) {
    const i = unitCell(key), h = Math.round(w * CH / CW);
    return this.sprite(`b${key}${w}${mode}`, w, h, g => {
      g.imageSmoothingQuality = 'high'; g.drawImage(this.sheet, (i % COLS) * CW, Math.floor(i / COLS) * CH, CW, CH, 0, 0, w, h);
      if (mode) { g.globalCompositeOperation = 'source-atop'; g.fillStyle = mode === 'dead' ? 'rgba(18,15,12,.70)' : 'rgba(12,22,42,.44)'; g.fillRect(0, 0, w, h); }
    });
  }
  /** Аппарат сверху с тонкой каймой цвета стороны. */
  plan(key, w, col) {
    const i = topCell(key), e = 1.5, s = w + 6;
    return this.sprite(`t${key}${w}${col}`, s, s, g => {
      const cell = q => q.drawImage(this.tops, (i % TCOLS) * TW, Math.floor(i / TCOLS) * TW, TW, TW, 3, 3, w, w), r = this.dpr;
      const mk = document.createElement('canvas'); mk.width = mk.height = Math.ceil(s * r); const q = mk.getContext('2d'); q.scale(r, r); q.imageSmoothingQuality = 'high'; cell(q); q.globalCompositeOperation = 'source-in'; q.fillStyle = col; q.fillRect(0, 0, s, s);
      for (let a = 0; a < 8; a++) g.drawImage(mk, Math.cos(a * TAU / 8) * e, Math.sin(a * TAU / 8) * e, s, s);
      g.imageSmoothingQuality = 'high'; cell(g);
    });
  }
  /** Полоса силы над подразделением: тёмная коробка с яркими делениями. */
  plate(u, big, foe) {
    const U = UNIT[u.k], n = U.role === 'L' ? 5 : U.role === 'M' ? 4 : 3, P = PAL[u.s];
    const fill = U.ready ? Math.max(u.rd > 0 ? 1 : 0, Math.round(n * u.rd / U.ready * (.4 + .6 * u.hp / 100))) : Math.max(1, Math.round(n * u.hp / 100));
    const st = foe ? 'x' : u.st === 'ok' ? (u.md === 2 || !u.on ? 'h' : 'o') : u.st === 'rel' ? 'r' : 'm', lit = foe ? n : fill, bl = u.hp < 50 && !foe ? 1 : 0;
    const w = big ? 36 : 20, h = big ? 10 : 6.5;
    return this.sprite(`p${n}${lit}${u.s}${st}${big ? 1 : 0}${bl}`, w + 6, h + 6, g => {
      g.translate(3, 3); g.fillStyle = 'rgba(0,0,0,.34)'; g.fillRect(-1.5, -1, w + 3, h + 3);
      g.fillStyle = P.deep; g.fillRect(0, 0, w, h); g.strokeStyle = bl ? AMBER : P.edge; g.lineWidth = 1; g.strokeRect(.5, .5, w - 1, h - 1);
      const m = big ? 3 : 1.7, gp = big ? 1.8 : 1, sw = (w - 2 * m - gp * (n - 1)) / n, y = big ? 3 : 2, sh = h - 2 * y;
      for (let i = 0; i < n; i++) { const on = i < lit; g.fillStyle = on ? (st === 'r' ? AMBER : st === 'h' || st === 'm' ? '#93a3ab' : P.seg) : 'rgba(255,255,255,.10)'; g.fillRect(m + i * (sw + gp), y, sw, sh); if (on && big) { g.fillStyle = 'rgba(255,255,255,.30)'; g.fillRect(m + i * (sw + gp), y, sw, 1.2); } }
    });
  }
  airSprite(kind, col, sz) {
    return this.sprite(`a${kind}${col}${sz}`, sz + 6, sz + 6, (g, w) => {
      const k = sz / 24, p = path2d(kind); g.translate((w - sz) / 2, (w - sz) / 2); g.scale(k, k); g.lineJoin = 'round';
      g.strokeStyle = 'rgba(8,10,10,.8)'; g.lineWidth = 3.4; g.stroke(p); g.fillStyle = col; g.fill(p);
      if (kind === 'a_unk') { g.fillStyle = '#231a05'; g.font = `800 13px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('?', 12, 12.8); }
    });
  }

  // ── видимость ──
  seen(o) { return o.s === this.me || this.reveal || !!o.kn; }
  unitPos(u) { return u.s === this.me || this.reveal ? [u.x, u.y] : [u.kx, u.ky]; }
  get z() { return this.cam.z; }

  /** Раскладка значков без наложений. Зависит только от масштаба, поэтому не «дрожит» при перемещении. */
  layout(now) {
    const S = this.S, z = this.z, L = this.lay, t = S.s.t;
    if (L.z !== undefined && Math.abs(L.z - z) < .03 && now - L.at < 480 && L.n === S.s.units.length + S.s.sites.length * 1000 && L.sel === (this.sel?.id || 0)) return;
    const s = this.cam.scale, G = 40, bins = new Map(), out = [];
    this.lay = { z, at: now, n: S.s.units.length + S.s.sites.length * 1000, sel: this.sel?.id || 0 };
    const test = (x0, y0, x1, y1) => {
      for (let i = Math.floor(x0 / G); i <= Math.floor(x1 / G); i++) for (let j = Math.floor(y0 / G); j <= Math.floor(y1 / G); j++) { const l = bins.get(i * 65536 + j); if (l) for (const r of l) if (x0 < r[2] && x1 > r[0] && y0 < r[3] && y1 > r[1]) return false; }
      return true;
    };
    const take = (x0, y0, x1, y1) => { const r = [x0, y0, x1, y1]; for (let i = Math.floor(x0 / G); i <= Math.floor(x1 / G); i++) for (let j = Math.floor(y0 / G); j <= Math.floor(y1 / G); j++) { const k = i * 65536 + j, l = bins.get(k); if (l) l.push(r); else bins.set(k, [r]); } };
    const sz = z < 5 ? 16 : z < 6.3 ? 19 : z < 7.8 ? 22 : 25, rich = z >= 6.8, tries = z < 6.2 ? 1 : 9, bw = this.sheet ? bodyW(z) : 0;
    const all = [];
    if (this.show.sites) for (const q of S.s.sites) if (this.seen(q) && (q.s === this.me || this.show.foe)) all.push({ t: 'site', o: q, x: q.x, y: q.y, p: ORDER[q.t] + (this.sel?.id === q.id ? 100 : 0) + (q.s === this.me ? .5 : 0) });
    if (this.show.units) for (const u of S.s.units) {
      const own = u.s === this.me || this.reveal;
      if (!own && (!u.kn || t - u.kn > 40 * HOUR || !this.show.foe)) continue;
      const [x, y] = this.unitPos(u); all.push({ t: 'unit', o: u, x, y, p: { L: 8.7, M: 6.6, S: 5.2, G: 3.6, R: 5.6, E: 5.4 }[UNIT[u.k].role] + (this.sel?.id === u.id ? 100 : 0) });
    }
    for (const c of S.s.cov) if (c.s === this.me || this.reveal) all.push({ t: 'cov', o: c, x: c.x, y: c.y, p: 9 });
    all.sort((a, b) => b.p - a.p || a.o.id - b.o.id);
    for (const q of all) {
      const X = q.x * s, Y = q.y * s;
      let w = sz, h = sz, my = 0;
      if (bw) { q.key = q.t === 'cov' ? 'covert' : artKey(q.o.k || q.o.t, q.o.s, q.t === 'site'); w = bw * .82; h = bw * .66 + (q.t === 'unit' ? 13 : 0) + 12; my = q.t === 'unit' ? 1 : 5; }
      else if (q.t === 'unit') { w = rich ? 37 : z < 5 ? 0 : 20; h = rich ? 44 : 7; my = rich ? -4 : 0; }
      if (z < 4.35 && q.t === 'site' && !['hq', 'airfield', 'missile'].includes(q.o.t) && q.p < 50) w = 0;
      if (q.t === 'unit' && z < 5 && q.p < 50) w = 0;
      q.m = 'dot'; q.dx = q.dy = 0;
      if (w) for (let i = 0; i < (q.p > 50 ? 9 : tries); i++) {
        const r = i ? (i < 5 ? 1 : 1.75) : 0, a = i * Math.PI / 2 + (i > 4 ? Math.PI / 4 : -Math.PI / 2), dx = r * Math.cos(a) * (w * .5 + sz * .62), dy = r * Math.sin(a) * (h * .5 + sz * .55), g = z < 6.3 ? 3 : 1.5;
        const x0 = X + dx - w / 2 - g, y0 = Y + dy + my - h / 2 - g;
        if (!test(x0, y0, x0 + w + 2 * g, y0 + h + 2 * g)) continue;
        take(x0, y0, x0 + w + 2 * g, y0 + h + 2 * g); q.m = 'full'; q.dx = dx; q.dy = dy; break;
      }
      q.w = w || 6; q.h = h; q.my = my; q.sz = sz; q.rich = rich; q.bw = bw;
      out.push(q);
    }
    this.items = out.reverse();
  }
  /** Прямоугольники, занятые значками (для подписей городов). */
  obstacles() {
    if (!this.S) return [];
    const c = this.cam, out = [];
    for (const q of this.items) if (q.m === 'full') { const x = c.sx(q.x) + q.dx, y = c.sy(q.y) + q.dy + q.my; if (x > -40 && y > -40 && x < c.w + 40 && y < c.h + 40) out.push([x - q.w / 2 - 1, y - q.h / 2 - 1, x + q.w / 2 + 1, y + q.h / 2 + 1]); }
    if (this.wx) for (const w of this.S.s.wx) if (Math.max(w.rx, w.ry) * c.scale >= 42) { const x = c.sx(w.x), y = c.sy(w.y); if (!this.out(x, y)) out.push([x - 34, y - 9, x + 28, y + 9]); }
    return out;
  }

  // ── кадр ──
  /** a — доля текущего такта симуляции (0..1) для плавного движения. */
  draw(g, now, dt, a) {
    const S = this.S;
    if (!S) return false;
    this.now = now; this.a = a;
    this.layout(now);
    if (this.wx) this.storms(g);
    if (this.show.routes) this.routes(g);
    this.selection(g);
    if (this.show.trains) this.trains(g);
    this.symbols(g);
    this.flying(g);
    this.effects(g, dt);
    this.ghostDraw(g);
    return this.fx.length > 0;
  }
  /** Подписи грозовых фронтов: облако рисует WebGL, значок и слово — здесь. */
  storms(g) {
    for (const w of this.S.s.wx) {
      const r = Math.max(w.rx, w.ry) * this.cam.scale; if (r < 42) continue;
      const x = Math.round(this.cam.sx(w.x)) - 26, y = Math.round(this.cam.sy(w.y)); if (this.out(x, y, 0)) continue;
      g.fillStyle = '#ffe9a8'; g.strokeStyle = 'rgba(8,13,12,.8)'; g.lineWidth = 2.4; g.lineJoin = 'round';
      g.beginPath(); g.moveTo(x + 3, y - 8); g.lineTo(x - 4, y + 1.5); g.lineTo(x, y + 1.5); g.lineTo(x - 2, y + 8); g.lineTo(x + 5.5, y - 2); g.lineTo(x + 1.2, y - 2); g.closePath(); g.stroke(); g.fill();
      this.tag(g, x + 10, y + .5, 'Гроза', '#e8eef2', 13);
    }
  }
  lerp(o) { const a = this.a; return o.ox === undefined ? [o.x, o.y] : [o.ox + (o.x - o.ox) * a, o.oy + (o.y - o.oy) * a]; }
  out(x, y, m = 40) { return x < -m || y < -m || x > this.cam.w + m || y > this.cam.h + m; }

  symbols(g) {
    const c = this.cam, t = this.S.s.t, z = this.z; this.names = [];
    for (const q of this.items) {
      let wx = q.x, wy = q.y;
      const o = q.o, foe = o.s !== this.me && !this.reveal;
      if (q.t === 'unit' && o.st === 'move' && !foe) [wx, wy] = this.lerp(o);
      const X = c.sx(wx), Y = c.sy(wy);
      if (this.out(X, Y, 60)) continue;
      const x = X + q.dx, y = Y + q.dy, P = PAL[o.s];
      if (q.m === 'dot') {
        const r = z < 4.35 ? 1.8 : 2.5, L = q.t === 'site' ? level(foe ? o.kh : o.hp) : 3;
        g.beginPath(); g.arc(X, Y, r + 1.1, 0, TAU); g.fillStyle = 'rgba(4,10,8,.66)'; g.fill(); g.beginPath(); g.arc(X, Y, r, 0, TAU);
        g.fillStyle = L === 0 ? '#7a8178' : foe ? P.main : L === 1 ? '#ff4030' : L === 2 ? AMBER : MINT; g.fill();
        continue;
      }
      const col = foe ? P.line : this.reveal ? P.line : MINT;
      if (Math.abs(q.dx) + Math.abs(q.dy) > 2) { g.strokeStyle = HALO; g.lineWidth = 2.6; g.beginPath(); g.moveTo(X, Y); g.lineTo(x, y); g.stroke(); g.globalAlpha = .75; g.strokeStyle = col; g.lineWidth = 1; g.stroke(); g.globalAlpha = 1; g.fillStyle = col; g.beginPath(); g.arc(X, Y, 1.9, 0, TAU); g.fill(); }
      const hp = foe && o.kh !== undefined ? o.kh : o.hp, L = q.t === 'site' ? level(hp) : 3, off = !foe && q.t === 'site' && (!o.on || (o.cool > t && o.t !== 'hq'));
      if (q.t === 'unit' && foe) g.globalAlpha = Math.max(.4, 1 - (t - o.kn) / (44 * HOUR));
      if (q.bw) { this.stand(g, q, x, y, col, foe, L, off, wx, wy); g.globalAlpha = 1; continue; }
      if (q.t === 'site') {
        this.put(g, this.mark(SITE[o.t].icon, q.sz, L ? col : GREY, foe, off, !L), x, y);
        if (hp < 99 && L && z > 5) this.health(g, x, y + q.sz * (foe ? .78 : .56) + 1, Math.max(18, q.sz), hp);
        if (!foe && o.cr && z > 6) this.wrench(g, x + q.sz * .58, y - q.sz * .5);
        if (!foe && o.t === 'radar' && o.on && L && z > 5.2) this.sweep(g, x, y, q.sz * .92, o.id, col);
      } else if (q.t === 'cov') { const rdy = o.rdy <= t; g.setLineDash(rdy ? [] : [3, 3]); g.strokeStyle = '#d3a8ff'; g.lineWidth = 1.3; g.beginPath(); g.arc(x, y, q.sz * .72, 0, TAU); g.stroke(); g.setLineDash([]); this.put(g, this.mark('covert', q.sz * .9, '#e4cbff', false, !rdy), x, y); }
      else if (q.rich) {
        const r = 17; g.fillStyle = foe ? `rgba(${P.rgb},.10)` : 'rgba(206,240,224,.09)'; g.strokeStyle = col; g.lineWidth = 1; g.beginPath(); if (foe) { g.moveTo(x, y + 4 - r * 1.16); g.lineTo(x + r * 1.16, y + 4); g.lineTo(x, y + 4 + r * 1.16); g.lineTo(x - r * 1.16, y + 4); g.closePath(); } else g.arc(x, y + 4, r, 0, TAU);
        g.fill(); const al = g.globalAlpha; g.globalAlpha = al * .5; g.stroke(); g.globalAlpha = al;
        this.put(g, this.mark(ROLE[UNIT[o.k].role].icon, 20, col, false, o.st === 'move' || o.st === 'dep' || !o.on), x, y + 5); this.put(g, this.plate(o, true, foe), x, y - 14);
        if (!foe && (o.st === 'rel' || o.st === 'dep' || o.st === 'move')) this.progress(g, x, y + 4, o, r);
      } else this.put(g, this.plate(o, false, foe), x, y);
      g.globalAlpha = 1;
    }
    if (this.names.length) this.nameTags(g);
  }
  /** Имена под техникой: по важности, снизу, сверху или сбоку — где свободно; чему места нет, то без подписи. */
  nameTags(g) {
    const put = [], hit = (a, b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1]; this.names.sort((a, b) => b.p - a.p);
    for (const q of this.names) {
      const w = this.textW(g, q.t, 12.5), b = q.b, m = (b[0] + b[2]) / 2, y = (b[1] + b[3]) / 2;
      const v = [[m - w / 2, b[3] + 1], [b[2] + 3, y - 7], [b[0] - 3 - w, y - 7], [m - w / 2, b[1] - 15]].map(([x, y]) => [x, y, x + w, y + 14]).find(r => !put.some(k => hit(r, k)) && !this.names.some(k => k !== q && hit(r, k.b)));
      if (v) { put.push(v); this.tag(g, v[0], v[1] + 7, q.t, q.c, 12.5); }
    }
  }
  /** Крупный масштаб: сама техника, под ней кольцо цвета стороны, сверху полоса силы, снизу имя. */
  stand(g, q, x, y, col, foe, L, off, wx, wy) {
    const o = q.o, w = q.bw, h = w * CH / CW, u = q.t === 'unit', P = PAL[o.s], n = this.dark(wx, wy), al = g.globalAlpha, by = y + (u ? 6 : 3), mv = u && !foe && o.st === 'move';
    if (u || foe) {
      g.beginPath(); if (u) { g.save(); g.translate(x, by + h * .15); g.scale(1, .5); g.arc(0, 0, w * .43, 0, TAU); g.restore(); } else { g.moveTo(x, by - h * .46); g.lineTo(x + w * .53, by + h * .02); g.lineTo(x, by + h * .5); g.lineTo(x - w * .53, by + h * .02); g.closePath(); }
      g.fillStyle = foe ? `rgba(${P.rgb},.13)` : 'rgba(206,240,224,.10)'; g.fill(); g.strokeStyle = HALO; g.lineWidth = 3; g.stroke(); g.strokeStyle = P.main; g.lineWidth = 1.4; g.setLineDash(!foe && !o.on ? [4, 4] : []); g.stroke(); g.setLineDash([]);
    }
    if (L && n < 1) this.put(g, this.body(q.key, w, ''), x, by); if (!L) this.put(g, this.body(q.key, w, 'dead'), x, by); else if (n > 0) { g.globalAlpha = al * n; this.put(g, this.body(q.key, w, 'night'), x, by); g.globalAlpha = al; }
    if (u) { this.put(g, this.plate(o, true, foe), x, by - h * .5 - 3); if (!foe && (o.st === 'rel' || o.st === 'dep' || mv)) this.progress(g, x + 28, by - h * .5 - 3, o, 6); }
    else { const hp = foe && o.kh !== undefined ? o.kh : o.hp; if (hp < 99 && L && q.t === 'site') this.health(g, x, by - h * .46, 34, hp); if (!foe && o.cr) this.wrench(g, x + w * .4, by - h * .4); }
    const nm = u ? (foe ? UNIT[o.k].n : o.nm) : q.t === 'cov' ? `«${o.nm}»` : `${SITE[o.t].s} «${o.nm}»`; this.names.push({ t: nm, c: foe ? P.line : '#eef2e2', p: q.p, b: [x - w * .36, by - h * (u ? .58 : .36), x + w * .36, by + h * (u ? .44 : .40)] });
  }
  health(g, x, y, w, hp) { const n = 6, k = Math.max(1, Math.round(n * hp / 100)), c = hp < 35 ? '#ff4a38' : hp < 70 ? AMBER : '#8fe0a4'; g.fillStyle = 'rgba(8,12,9,.82)'; g.fillRect(x - w / 2 - 1, y, w + 2, 5); g.fillStyle = c; const s = (w - n + 1) / n; for (let i = 0; i < k; i++) g.fillRect(x - w / 2 + i * (s + 1), y + 1, s, 3); }
  wrench(g, x, y) { this.put(g, this.sprite('wr', 18, 18, g => { g.beginPath(); g.arc(9, 9, 7.5, 0, TAU); g.fillStyle = '#1b2417'; g.fill(); g.strokeStyle = '#8fe0a4'; g.lineWidth = 1.2; g.stroke(); g.translate(4, 4); g.scale(10 / 24, 10 / 24); g.fillStyle = '#a9ecb9'; g.fill(path2d('wrench')); }), x, y); }
  progress(g, x, y, u, r = 17) {
    const s = this.S.s, U = UNIT[u.k]; let p;
    if (u.st === 'move') { const q = this.S.pathOf(u); p = q.len ? u.mv.d / q.len : 1; } else { const T = (u.st === 'rel' ? U.rel : U.dep) * 12; p = 1 - Math.min(1, Math.max(0, (u.u - s.t) / T)); }
    g.lineWidth = 4; g.strokeStyle = HALO; g.beginPath(); g.arc(x, y, r, 0, TAU); g.stroke(); g.strokeStyle = u.st === 'rel' ? AMBER : '#e8efe6'; g.lineWidth = 2.2; g.beginPath(); g.arc(x, y, r, -Math.PI / 2, -Math.PI / 2 + TAU * p); g.stroke();
  }
  sweep(g, x, y, r, id, col) {
    const an = this.reduce ? 0 : this.now / 1500 + id, al = g.globalAlpha; g.strokeStyle = col; g.lineWidth = 1; g.globalAlpha = al * .28; g.beginPath(); g.arc(x, y, r, 0, TAU); g.stroke(); g.globalAlpha = al * .9; g.lineWidth = 1.5; g.beginPath(); g.arc(x, y, r, an, an + .9); g.stroke(); g.globalAlpha = al;
  }

  trains(g) {
    const z = this.z, c = this.cam; if (z < 3.6) return;
    for (const T of this.S.s.trains) {
      if (T.s !== this.me && !this.reveal) continue;
      const [x0, y0] = this.lerp(T), x = c.sx(x0), y = c.sy(y0); if (this.out(x, y)) continue;
      const k = z < 5.5 ? .6 : z < 7.5 ? .8 : z < 9 ? 1.05 : 1.4, n = 4;
      g.save(); g.translate(x, y); g.rotate(T.h - Math.PI / 2); g.scale(k, k);
      g.fillStyle = HALO; g.beginPath(); g.roundRect(-20.5, -3.6, 35, 7.2, 2); g.fill();
      g.fillStyle = T.stop > this.S.s.t ? AMBER : T.s === this.me ? MINT : PAL[T.s].line; g.beginPath(); g.roundRect(5, -2.2, 8, 4.4, [.6, 2.2, 2.2, .6]); g.fill(); g.fillStyle = 'rgba(12,18,12,.8)'; g.fillRect(9.4, -1.4, 1.3, 2.8);
      for (let i = 0; i < n; i++) { g.fillStyle = T.c === 'ammo' ? '#a89a62' : i % 2 ? '#8b9378' : '#a3a78d'; g.fillRect(-19 + i * 6, -1.9, 5, 3.8); g.fillStyle = 'rgba(12,18,12,.35)'; g.fillRect(-19 + i * 6, -.25, 5, .5); }
      g.restore();
    }
  }

  // ── контакты и своя авиация ──
  /** Опознанный самолёт показываем его типом, остальное — видом средства. */
  topOf(t, side) { const a = this.S.air.get(t.a); return a?.wk || ({ strike: ['su24', 'su34'], fighter: ['mig29', 'su35'], awacs: ['saab', 'a50'] }[t.k] || [])[side] || t.k; }
  airKind(k, cl) { return !cl ? 'a_unk' : cl === 1 ? { uav: 'a_uav', cruise: 'a_cruise', ball: 'a_ball', air: 'a_fighter' }[AIR[k]?.cat] || 'a_unk' : (AIR[k] || AIR.uav).icon; }
  flying(g) {
    const S = this.S, c = this.cam, z = this.z, sz = z < 4.4 ? 9 : z < 6 ? 13 : z < 8 ? 17 : 22, foeS = 1 - this.me;
    const lab = this.show.labels && z > 5.6 && [], sel = this.sel, tw = this.tops ? topW(z) : 0; this.hits = [];
    // свои аппараты (в наблюдении — обе стороны)
    for (const a of S.s.air) {
      if (a.s !== this.me && !this.reveal) continue;
      const [wx, wy] = this.lerp(a), x = c.sx(wx), y = c.sy(wy); if (this.out(x, y)) continue;
      const P = PAL[a.s] || PAL[0], w = a.w ? sz * 1.12 : sz * .82, col = a.s < 0 ? '#c9d2c9' : a.w ? P.line : a.s === this.me ? P.main : P.main;
      if (this.show.trails && z > 4.2 && a.w) this.wake(g, x, y, a.h, w, P);
      const tk = tw && artKey(a.w ? a.wk : a.k, a.s); if (tk && topCell(tk) >= 0) this.turn(g, this.plan(tk, Math.round(tw * (a.w ? 1.15 : 1)), P.main), x, y, a.h); else this.turn(g, this.airSprite((AIR[a.k] || AIR.stray).icon, col, Math.round(w)), x, y, a.h);
      this.hits.push([x, y, 'air', a.id, a.w ? 2 : 0]);
      if (lab && a.w && z > 6) lab.push({ id: a.id, x, y, r: Math.max(w, tw) * .62, p: sel?.t === 'air' && sel.id === a.id ? 9 : 1.6, g: 0, l: [[`${WING[a.wk].n}${a.n > 1 ? ' ×' + a.n : ''}`, P.line, 12]] });
    }
    if (this.reveal) { if (lab) this.airLabels(g, lab); return; }
    const P = PAL[foeS];
    for (const t of S.s.tr[this.me]) {
      const [wx, wy] = this.lerp(t), x = c.sx(wx), y = c.sy(wy), lost = t.st === 'x'; if (this.out(x, y, 120)) continue;
      const col = !t.cl ? UNK : t.k === 'decoy' ? '#d8b48f' : lost ? '#b9a79c' : P.main;
      if (this.show.trails && z > 4 && t.tr.length > 3) {
        const p = t.tr, n = p.length / 2; g.lineWidth = z < 6 ? 1 : 1.5; g.lineCap = 'round';
        for (let i = Math.max(1, n - 22); i <= n; i++) { const q = i === n ? [wx, wy] : [p[2 * i], p[2 * i + 1]]; g.strokeStyle = !t.cl ? `rgba(255,224,138,${.05 + .5 * i / n})` : `rgba(${P.rgb},${.05 + .55 * (i - n + 22) / 22})`; g.beginPath(); g.moveTo(c.sx(p[2 * i - 2]), c.sy(p[2 * i - 1])); g.lineTo(c.sx(q[0]), c.sy(q[1])); g.stroke(); }
      }
      if (lost) { const r = Math.max(9, t.u / kmPerUnit(wy) * c.scale); g.setLineDash([4, 4]); g.strokeStyle = 'rgba(255,214,150,.65)'; g.fillStyle = 'rgba(255,214,150,.06)'; g.lineWidth = 1.2; g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill(); g.stroke(); g.setLineDash([]); }
      else if (z > 5 && t.cl) { const k = 26 * c.scale, vx = t.vx * k, vy = t.vy * k; g.strokeStyle = `rgba(${P.rgb},.8)`; g.lineWidth = 1.1; g.beginPath(); g.moveTo(x, y); g.lineTo(x + vx, y + vy); g.stroke(); }
      g.globalAlpha = lost ? .55 : 1;
      const tk = tw && t.cl === 2 && artKey(this.topOf(t, foeS), foeS); if (tk && topCell(tk) >= 0) this.turn(g, this.plan(tk, tw, col), x, y, t.h); else this.turn(g, this.airSprite(this.airKind(t.k, t.cl), col, sz), x, y, t.cl ? t.h : 0);
      g.globalAlpha = 1;
      if (t.pr) { g.strokeStyle = '#ffd34d'; g.lineWidth = 1.6; const r = sz * .85; for (let i = 0; i < 4; i++) { g.beginPath(); g.arc(x, y, r, i * Math.PI / 2 + .35, i * Math.PI / 2 + 1.2); g.stroke(); } }
      if (AIR[t.k]?.cat === 'ball' && !lost && !this.reduce) { const q = (this.now / 700) % 1; g.strokeStyle = `rgba(255,70,50,${1 - q})`; g.lineWidth = 2; g.beginPath(); g.arc(x, y, sz * (.6 + q * 1.4), 0, TAU); g.stroke(); }
      this.hits.push([x, y, 'track', t.a, 4]);
      if (lab) {
        const l = [[t.c, col, 12]]; if (z > 6.4) l.push([lost ? 'потерян' : `${t.cl ? TAGN[t.k] || 'самолёт' : 'неизв.'} ${Math.round(t.sp / 10) * 10}`, '#d9ded4', 10.5]);
        lab.push({ id: t.a, x, y, r: Math.max(sz, t.cl === 2 ? tw * .84 : 0) * .68, p: sel?.t === 'track' && sel.id === t.a ? 9 : t.pr ? 6 : lost ? .6 : { ball: 5, cruise: 4, jet: 3, strike: 3.5, recon: 2.6, decoy: 1 }[t.k] ?? 2, g: 1, l });
      }
    }
    if (lab) this.airLabels(g, lab);
  }
  /**
   * Подписи летящих объектов без наложений. Для каждой выбирается самое свободное из четырёх мест вокруг значка;
   * если места нет, объект добавляется к счётчику «+N» у ближайшей подписи своей группы.
   */
  airLabels(g, L) {
    const old = this.lbOld, now = this.lbOld = new Map(), put = [], hit = (a, b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
    const air = L.map(q => [q.x - q.r * .7, q.y - q.r * .7, q.x + q.r * .7, q.y + q.r * .7]);
    L.sort((a, b) => b.p - a.p + (old?.has(b.id) ? .5 : 0) - (old?.has(a.id) ? .5 : 0) || a.id - b.id);
    for (const q of L) {
      const w = Math.max(...q.l.map(l => this.textW(g, l[0], l[2]))) + 2, h = q.l.length > 1 ? 25 : 14, was = old?.get(q.id), o = q.r + 2;
      let best = null, bc = 1e9;
      [[q.x + o, q.y - h / 2], [q.x - o - w, q.y - h / 2], [q.x - w / 2, q.y - o - h], [q.x - w / 2, q.y + o]].forEach(([x, y], i) => {
        const b = [x - 1, y, x + w + 1, y + h]; if (put.some(p => hit(b, p.b))) return;
        let c = i * .4 - (was === i ? 1.6 : 0); for (const k of this.obst) if (hit(b, k)) c++; for (const k of air) if (hit(b, k)) c += .25;
        if (c < bc) { bc = c; best = { b, i }; }
      });
      let near = null, nd = 80; for (const p of put) if (p.q.g === q.g) { const d = Math.hypot(p.q.x - q.x, p.q.y - q.y); if (d < nd) { nd = d; near = p; } }
      if (best && (bc < 2.5 || q.p >= 4 || !near)) { put.push({ ...best, q, n: 0 }); now.set(q.id, best.i); } else if (near) near.n++;
    }
    for (const { b, i, q, n } of put) q.l.forEach(([t, col, s], k) => {
      const tw = this.textW(g, t, s), x = i === 1 ? b[2] - 1 - tw : i > 1 ? (b[0] + b[2] - tw) / 2 : b[0] + 1, y = b[1] + 7 + k * 12;
      this.tag(g, x, y, k === 0 && n ? `${t} +${n}` : t, col, s);
    });
  }
  textW(g, t, s) {
    const k = s + t; let w = this.tw.get(k); if (w === undefined) { g.font = `650 ${s}px ${FONT}`; w = g.measureText(t).width; if (this.tw.size > 900) this.tw.clear(); this.tw.set(k, w); }
    return w;
  }
  turn(g, s, x, y, h) { g.save(); g.translate(x, y); g.rotate(h || 0); g.drawImage(s.cv, -s.w / 2, -s.h / 2, s.w, s.h); g.restore(); }
  wake(g, x, y, h, w, P) { const l = w * 2.4, q = g.createLinearGradient(x, y, x - Math.sin(h) * l, y + Math.cos(h) * l); q.addColorStop(0, `rgba(${P.rgb},.55)`); q.addColorStop(1, `rgba(${P.rgb},0)`); g.strokeStyle = q; g.lineWidth = 1.6; g.beginPath(); g.moveTo(x, y); g.lineTo(x - Math.sin(h) * l, y + Math.cos(h) * l); g.stroke(); }
  tag(g, x, y, t, col, s = 12) { g.font = `650 ${s}px ${FONT}`; g.textBaseline = 'middle'; g.textAlign = 'left'; g.lineJoin = 'round'; g.strokeStyle = 'rgba(8,13,12,.85)'; g.lineWidth = 3; g.strokeText(t, x, y); g.fillStyle = col; g.fillText(t, x, y); }

  /** Кольцо у нового контакта; взрывы и пуски рисует слой эффектов. */
  push(e) { if (e.k === 'contact' && this.fx.length < 60) this.fx.push({ ...e, p: 0 }); }
  effects(g, dt) {
    const c = this.cam, z = this.z, B = z < 4.4 ? 11 : z < 6 ? 17 : z < 8 ? 26 : 38; this.fx = this.fx.filter(e => (e.p += dt / 1000) < 1);
    for (const e of this.fx) { const x = c.sx(e.x), y = c.sy(e.y), p = e.p; if (this.out(x, y, 80)) continue; g.globalAlpha = .85 * (1 - p); g.strokeStyle = UNK; g.lineWidth = 1.5; g.beginPath(); g.arc(x, y, B * (1.5 - p * 1.1), 0, TAU); g.stroke(); g.globalAlpha = 1; }
  }

  // ── выделение, маршруты, размещение ──
  circleKm(g, wx, wy, km, col, fill, dash) { const c = this.cam, r = km / kmPerUnit(wy) * c.scale; g.beginPath(); g.arc(c.sx(wx), c.sy(wy), r, 0, TAU); if (fill) { g.fillStyle = fill; g.fill(); } g.strokeStyle = col; g.lineWidth = 1.3; g.setLineDash(dash || []); g.stroke(); g.setLineDash([]); }
  fan(g, wx, wy, r, mul, col, fill) {
    const c = this.cam, k = c.scale / kmPerUnit(wy), n = r.length, x = c.sx(wx), y = c.sy(wy); g.beginPath();
    for (let i = 0; i < n; i++) { const an = i / n * TAU, q = r[i] * mul * k; g.lineTo(x + Math.sin(an) * q, y - Math.cos(an) * q); }
    g.closePath(); if (fill) { g.fillStyle = fill; g.fill(); } g.strokeStyle = col; g.lineWidth = 1.2; g.stroke();
  }
  selection(g) {
    const S = this.S, q = this.sel; if (!q) return;
    const c = this.cam; let x, y, P, bw = 21, bh = 21;
    if (q.t === 'site' || q.t === 'unit' || q.t === 'cov') {
      const o = S.obj.get(q.id); if (!o) return; P = PAL[o.s];
      const own = o.s === this.me || this.reveal, [wx, wy] = q.t === 'unit' ? (own ? (o.st === 'move' ? this.lerp(o) : [o.x, o.y]) : [o.kx, o.ky]) : [o.x, o.y]; x = c.sx(wx); y = c.sy(wy);
      if (q.t === 'unit') {
        const U = UNIT[o.k];
        if (o.mv && own) { const p = S.pathOf(o).p; this.poly(g, p, `rgba(${P.rgb},.8)`, 2, [7, 5]); this.cross(g, c.sx(o.mv.x), c.sy(o.mv.y), P.line); }
        if (U.rng) { this.circleKm(g, wx, wy, U.rng, `rgba(${P.rgb},.85)`, `rgba(${P.rgb},.07)`); if (own && o.st !== 'move') { const r = Float32Array.from(S.unitCover(o).low, v => Math.min(v, U.rng)); this.fan(g, wx, wy, r, 1, `rgba(${P.rgb},.55)`, `rgba(${P.rgb},.08)`); } }
        if (U.det) this.circleKm(g, wx, wy, U.det, `rgba(127,224,208,.5)`, null, [5, 6]);
        if (U.ew) this.circleKm(g, wx, wy, U.ew, 'rgba(190,160,255,.8)', 'rgba(150,120,255,.08)');
      } else if (q.t === 'site' && o.t === 'radar' && own) {
        const m = S.siteMul(o); if (m) { const C = S.siteCover(o); this.circleKm(g, wx, wy, RADAR_SITE.det * m, 'rgba(127,224,208,.55)', 'rgba(127,224,208,.03)', [6, 6]); this.fan(g, wx, wy, C.mid, m, 'rgba(127,224,208,.35)', 'rgba(127,224,208,.04)'); this.fan(g, wx, wy, C.low, m, 'rgba(127,224,208,.9)', 'rgba(127,224,208,.10)'); if (!this.reduce) { const an = this.now / 1400, R = RADAR_SITE.det * m / kmPerUnit(wy) * c.scale; const gr = g.createConicGradient(an - Math.PI / 2, x, y); gr.addColorStop(0, 'rgba(127,224,208,0)'); gr.addColorStop(.86, 'rgba(127,224,208,0)'); gr.addColorStop(1, 'rgba(127,224,208,.30)'); g.fillStyle = gr; g.beginPath(); g.arc(x, y, R, 0, TAU); g.fill(); } }
      }
      const it = this.items.find(i => i.o === o); if (it && it.m === 'full') { x += it.dx; y += it.dy + it.my; bw = Math.max(18, it.w / 2 + 6); bh = Math.max(18, it.h / 2 + 5); }
    } else if (q.t === 'track' || q.t === 'air') {
      const o = q.t === 'track' && !this.reveal ? S.trk[this.me].get(q.id) : S.air.get(q.id); if (!o) return; const [wx, wy] = this.lerp(o); x = c.sx(wx); y = c.sy(wy); P = PAL[q.t === 'track' ? 1 - this.me : Math.max(0, o.s)];
      if (q.t === 'air' && o.w && o.s === this.me && WING[o.wk].det) this.circleKm(g, wx, wy, WING[o.wk].det, 'rgba(127,224,208,.4)', null, [5, 6]);
      if (q.t === 'air' && o.r && !o.w) this.poly(g, [wx, wy, ...o.r.slice(2 * o.i)], `rgba(${P.rgb},.7)`, 1.5, [5, 5]);
      if (q.t === 'air' && o.w && o.tx !== undefined && o.m !== 'rtb') { this.poly(g, [wx, wy, o.tx, o.ty], `rgba(${P.rgb},.7)`, 1.5, [5, 5]); this.cross(g, c.sx(o.tx), c.sy(o.ty), P.line); }
      const as = q.t === 'track' && o.as && (S.obj.get(o.as) || S.air.get(o.as)); if (as) this.poly(g, [wx, wy, as.x, as.y], 'rgba(255,211,77,.7)', 1.3, [3, 5]);
    } else return;
    const l = 8; for (const [k, w] of [[HALO, 5], ['#fbfbe6', 2]]) { g.strokeStyle = k; g.lineWidth = w; g.lineCap = 'square'; g.beginPath(); for (const i of [-1, 1]) for (const j of [-1, 1]) { g.moveTo(x + i * bw, y + j * (bh - l)); g.lineTo(x + i * bw, y + j * bh); g.lineTo(x + i * (bw - l), y + j * bh); } g.stroke(); } g.lineCap = 'butt';
  }
  poly(g, p, col, w, dash) { const c = this.cam; g.beginPath(); for (let i = 0; i < p.length; i += 2) g.lineTo(c.sx(p[i]), c.sy(p[i + 1])); g.strokeStyle = 'rgba(5,10,10,.55)'; g.lineWidth = w + 2; g.stroke(); g.strokeStyle = col; g.lineWidth = w; g.setLineDash(dash || []); g.lineDashOffset = this.reduce ? 0 : -this.now / 60; g.stroke(); g.setLineDash([]); g.lineDashOffset = 0; }
  cross(g, x, y, col) { g.strokeStyle = 'rgba(5,10,10,.7)'; g.lineWidth = 4; for (let i = 0; i < 2; i++) { g.beginPath(); g.arc(x, y, 8, 0, TAU); g.moveTo(x - 13, y); g.lineTo(x - 4, y); g.moveTo(x + 4, y); g.lineTo(x + 13, y); g.moveTo(x, y - 13); g.lineTo(x, y - 4); g.moveTo(x, y + 4); g.lineTo(x, y + 13); g.stroke(); g.strokeStyle = col; g.lineWidth = 1.6; } }
  routes(g) {
    const s = this.S.s, P = PAL[this.me], c = this.cam;
    if (this.z > 3.4) for (const R of s.raids) {
      if (R.st === 'end' || R.s !== this.me || (R.ai && !this.S.s.sd[this.me].auto.strike && !this.reveal)) continue;
      for (const w of R.w) if (!w.dn) this.poly(g, w.r, `rgba(${P.rgb},.55)`, 1.3, [4, 6]);
      this.cross(g, c.sx(R.x), c.sy(R.y), '#ffd34d');
    }
    if (this.preview) { for (const w of this.preview.w) this.poly(g, w.r, w.k === 'ball' ? '#ffd34d' : `rgba(${P.rgb},.95)`, 2, [8, 5]); this.cross(g, c.sx(this.preview.x), c.sy(this.preview.y), '#ffd34d'); }
  }
  ghostDraw(g) {
    const q = this.ghost; if (!q || q.x === undefined) return;
    const c = this.cam, P = PAL[this.me], x = c.sx(q.x), y = c.sy(q.y), col = q.ok ? P.line : '#ff5545';
    if (q.rng) this.circleKm(g, q.x, q.y, q.rng, q.ok ? `rgba(${P.rgb},.9)` : 'rgba(255,85,69,.9)', q.ok ? `rgba(${P.rgb},.10)` : 'rgba(255,85,69,.08)');
    if (q.det) this.circleKm(g, q.x, q.y, q.det, 'rgba(127,224,208,.6)', null, [5, 6]);
    if (q.from) this.poly(g, [q.from[0], q.from[1], q.x, q.y], `rgba(${P.rgb},.8)`, 1.6, [6, 5]);
    const bw = this.sheet && q.key && unitCell(q.key) >= 0 ? Math.max(68, bodyW(this.z)) : 0;
    if (bw) { g.save(); g.translate(x, y + bw * .11); g.scale(1, .5); g.beginPath(); g.arc(0, 0, bw * .45, 0, TAU); g.restore(); g.strokeStyle = HALO; g.lineWidth = 4; g.stroke(); g.strokeStyle = col; g.lineWidth = 2; g.stroke(); g.globalAlpha = q.ok ? .92 : .5; this.put(g, this.body(q.key, bw, ''), x, y); g.globalAlpha = 1; if (q.txt) this.tag(g, x + bw * .5, y, q.txt, q.ok ? '#eef4e4' : '#ffb0a5', 13); return; }
    g.save(); g.translate(x, y); g.strokeStyle = 'rgba(5,10,10,.8)'; g.lineWidth = 4; g.beginPath(); g.arc(0, 0, 15, 0, TAU); g.stroke(); g.strokeStyle = col; g.lineWidth = 1.8; g.stroke();
    if (q.icon) { g.translate(-10, -10); g.scale(20 / 24, 20 / 24); g.lineJoin = g.lineCap = 'round'; g.strokeStyle = 'rgba(5,10,10,.8)'; g.lineWidth = 4.5; const p = path2d(q.icon); if (SHAPE[q.icon]) { g.fillStyle = col; g.fill(p); } else { g.stroke(p); g.strokeStyle = col; g.lineWidth = 1.9; g.stroke(p); } }
    g.restore();
    if (q.txt) this.tag(g, x + 21, y, q.txt, q.ok ? '#eef4e4' : '#ffb0a5', 12);
  }

  /** Что под курсором: контакты и самолёты важнее объектов. */
  hit(sx, sy, touch) {
    if (!this.S) return null;
    const c = this.cam, R = touch ? 26 : 15; let b = null, bd = 1e9;
    for (const [x, y, t, id, w] of this.hits || []) { const d = Math.hypot(sx - x, sy - y) - w; if (d < R && d < bd) { bd = d; b = { t, id }; } }
    if (b) return b;
    for (const q of this.items) {
      const x = c.sx(q.x) + (q.m === 'full' ? q.dx : 0), y = c.sy(q.y) + (q.m === 'full' ? q.dy + q.my : 0), w = (q.m === 'full' ? Math.max(q.w, 18) / 2 : 4) + (touch ? 9 : 3), h = (q.m === 'full' ? Math.max(q.h, 16) / 2 : 4) + (touch ? 9 : 3);
      const dx = Math.abs(sx - x), dy = Math.abs(sy - y); if (dx > w || dy > h) continue;
      const d = dx + dy - q.p * .2; if (d < bd) { bd = d; b = { t: q.t, id: q.o.id }; }
    }
    return b;
  }
}

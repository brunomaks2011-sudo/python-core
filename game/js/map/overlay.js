// Слой обстановки поверх карты: объекты, подразделения, контакты, ракеты, взрывы.
import { path2d, SHAPE } from '../ui/icons.js';
import { SITE, UNIT, WING, AIR, ROLE } from '../sim/catalog.js';
import { RADAR_SITE, level } from '../sim/sim.js';
import { kmPerUnit } from './data.js';
import { FONT } from './labels.js';

const TAU = Math.PI * 2, HOUR = 720;
const ORDER = { hq: 9, airfield: 8, missile: 7, power: 6, factory: 6, radar: 5, uav: 5, depot: 4, hub: 4 };
export const PAL = {
  0: { line: '#8fd0ff', main: '#3b9bff', deep: '#0c2142', seg: '#2f97ff', rgb: '86,176,255' },
  1: { line: '#ffa596', main: '#ff5a48', deep: '#3b110d', seg: '#ff5440', rgb: '255,104,84' },
};
const TAGN = { uav: 'БПЛА', decoy: 'имитатор', jet: 'реакт.', cruise: 'КР', ball: 'БР', recon: 'разведка' };
const AMBER = '#ffc861', GREY = '#8b958c', UNK = '#ffe08a';
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export class Overlay {
  constructor(cam) {
    this.cam = cam; this.S = null; this.me = 0; this.reveal = false; this.dpr = 1;
    this.spr = new Map(); this.tw = new Map(); this.obst = []; this.items = []; this.lay = {}; this.fx = []; this.sel = null; this.hover = null;
    this.ghost = null; this.preview = null; this.show = { sites: true, units: true, foe: true, trails: true, trains: true, labels: true, routes: true };
    this.reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  }
  setGame(S, me) { this.S = S; this.me = me; this.lay = {}; this.fx = []; this.sel = this.hover = this.ghost = this.preview = null; }
  reset(dpr) { this.dpr = dpr; this.spr.clear(); this.lay = {}; }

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
  siteSprite(q, sz, foe) {
    const hp = foe ? q.kh : q.hp, L = level(hp), P = PAL[q.s], off = !foe && (!q.on || (q.cool > this.S.s.t && q.t !== 'hq'));
    return this.sprite(`s${q.t}${q.s}${foe ? 1 : 0}${L}${sz}${off ? 1 : 0}`, sz + 8, sz + 8, (g, w) => {
      const m = w / 2, h = sz / 2, col = L === 0 ? GREY : P.line, edge = L === 0 ? '#5c655e' : L === 1 ? '#ff4030' : L === 2 ? AMBER : P.main;
      g.beginPath();
      if (foe) { const d = h * 1.28; g.moveTo(m, m - d); g.lineTo(m + d, m); g.lineTo(m, m + d); g.lineTo(m - d, m); g.closePath(); } else g.roundRect(m - h, m - h, sz, sz, sz * .2);
      g.fillStyle = L === 0 ? 'rgba(16,18,17,.72)' : foe ? `${P.deep}d8` : 'rgba(8,20,22,.74)'; g.fill();
      g.strokeStyle = 'rgba(0,0,0,.45)'; g.lineWidth = 2.6; g.stroke();
      g.strokeStyle = edge; g.lineWidth = L < 3 && L ? 1.5 : 1.1; g.globalAlpha = L === 3 ? .8 : 1; g.stroke(); g.globalAlpha = off ? .5 : 1;
      const k = sz * (foe ? .70 : .80) / 24; g.save(); g.translate(m - 12 * k, m - 12 * k); g.scale(k, k);
      g.strokeStyle = col; g.lineWidth = Math.max(1.5, 1.15 / k); g.lineJoin = g.lineCap = 'round'; g.stroke(path2d(SITE[q.t].icon)); g.restore();
      if (L === 0) { g.strokeStyle = '#e25a4a'; g.lineWidth = 1.8; g.beginPath(); g.moveTo(m - h * .7, m - h * .7); g.lineTo(m + h * .7, m + h * .7); g.moveTo(m + h * .7, m - h * .7); g.lineTo(m - h * .7, m + h * .7); g.stroke(); }
    });
  }
  /** Плашка подразделения: 3–5 сегментов, как на штабных картах. */
  plate(u, big, foe) {
    const U = UNIT[u.k], n = U.role === 'L' ? 5 : U.role === 'M' ? 4 : 3, P = PAL[u.s];
    const fill = U.ready ? Math.max(u.rd > 0 ? 1 : 0, Math.round(n * u.rd / U.ready * (.4 + .6 * u.hp / 100))) : Math.max(1, Math.round(n * u.hp / 100));
    const st = foe ? 'x' : u.st === 'ok' ? (u.md === 2 || !u.on ? 'h' : 'o') : u.st === 'rel' ? 'r' : 'm', lit = foe ? n : fill, bl = u.hp < 50 && !foe ? 1 : 0;
    const w = big ? 8 + n * 6 : 5 + n * 3.4, h = big ? 11 : 6.5;
    return this.sprite(`p${n}${lit}${u.s}${st}${big ? 1 : 0}${bl}`, w + 4, h + 4, g => {
      g.translate(2, 2);
      g.fillStyle = 'rgba(0,0,0,.4)'; g.fillRect(-1, 0, w + 2, h + 1.4);
      g.fillStyle = P.deep; g.fillRect(0, 0, w, h);
      g.strokeStyle = bl ? AMBER : P.line; g.lineWidth = 1; g.globalAlpha = .95; g.strokeRect(.5, .5, w - 1, h - 1); g.globalAlpha = 1;
      const sw = big ? 4.4 : 2.2, gp = (w - n * sw) / (n + 1);
      for (let i = 0; i < n; i++) { g.fillStyle = i < lit ? (st === 'r' ? AMBER : st === 'h' || st === 'm' ? '#8fa3ad' : P.seg) : 'rgba(255,255,255,.12)'; g.fillRect(gp + i * (sw + gp), big ? 3 : 2, sw, h - (big ? 6 : 4)); if (i < lit && st === 'o' && big) { g.fillStyle = 'rgba(255,255,255,.35)'; g.fillRect(gp + i * (sw + gp), 3, sw, 1.2); } }
    });
  }
  unitIcon(u, sz) {
    const P = PAL[u.s], dim = u.st === 'move' || u.st === 'dep' || !u.on;
    return this.sprite(`u${UNIT[u.k].role}${u.s}${sz}${dim ? 1 : 0}`, sz + 6, sz + 6, (g, w) => {
      const k = sz / 24, p = path2d(ROLE[UNIT[u.k].role].icon); g.translate((w - sz) / 2, (w - sz) / 2); g.scale(k, k); g.lineJoin = g.lineCap = 'round';
      g.strokeStyle = 'rgba(6,14,14,.72)'; g.lineWidth = 4.6; g.stroke(p); g.globalAlpha = dim ? .55 : 1; g.strokeStyle = P.line; g.lineWidth = 1.7; g.stroke(p);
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
    const sz = z < 5 ? 15 : z < 6.3 ? 18 : z < 7.8 ? 22 : 26, rich = z >= 7, tries = z < 6.2 ? 1 : 9;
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
      if (q.t === 'unit') { const n = { L: 5, M: 4 }[UNIT[q.o.k].role] || 3; w = rich ? 8 + n * 6 : z < 5 ? 0 : 5 + n * 3.4; h = rich ? 32 : 7; my = rich ? -4 : 0; }
      if (z < 4.35 && q.t === 'site' && !['hq', 'airfield', 'missile'].includes(q.o.t) && q.p < 50) w = 0;
      if (q.t === 'unit' && z < 5 && q.p < 50) w = 0;
      q.m = 'dot'; q.dx = q.dy = 0;
      if (w) for (let i = 0; i < (q.p > 50 ? 9 : tries); i++) {
        const r = i ? (i < 5 ? 1 : 1.75) : 0, a = i * Math.PI / 2 + (i > 4 ? Math.PI / 4 : -Math.PI / 2), dx = r * Math.cos(a) * (w * .5 + sz * .62), dy = r * Math.sin(a) * (h * .5 + sz * .55), g = z < 6.3 ? 3 : 1.5;
        const x0 = X + dx - w / 2 - g, y0 = Y + dy + my - h / 2 - g;
        if (!test(x0, y0, x0 + w + 2 * g, y0 + h + 2 * g)) continue;
        take(x0, y0, x0 + w + 2 * g, y0 + h + 2 * g); q.m = 'full'; q.dx = dx; q.dy = dy; break;
      }
      q.w = w || 6; q.h = h; q.my = my; q.sz = sz; q.rich = rich;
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
    if (this.z > 9.2) this.schematics(g);
    if (this.wx) this.storms(g);
    if (this.show.routes) this.routes(g);
    this.selection(g);
    if (this.show.trains) this.trains(g);
    this.symbols(g);
    this.flying(g);
    this.shots(g);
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
    const c = this.cam, t = this.S.s.t, z = this.z;
    for (const q of this.items) {
      let wx = q.x, wy = q.y;
      const o = q.o, foe = o.s !== this.me && !this.reveal;
      if (q.t === 'unit' && o.st === 'move' && !foe) [wx, wy] = this.lerp(o);
      const X = c.sx(wx), Y = c.sy(wy);
      if (this.out(X, Y, 60)) continue;
      const x = X + q.dx, y = Y + q.dy, P = PAL[o.s];
      if (q.m === 'dot') {
        const r = z < 4.35 ? 1.9 : 2.7, L = q.t === 'site' ? level(foe ? o.kh : o.hp) : 3;
        g.fillStyle = 'rgba(4,10,10,.7)'; g.fillRect(X - r - 1, Y - r - 1, 2 * r + 2, 2 * r + 2);
        g.fillStyle = L === 0 ? '#6c746d' : L === 1 ? '#ff4030' : L === 2 ? AMBER : q.t === 'unit' ? P.line : P.main; g.fillRect(X - r, Y - r, 2 * r, 2 * r);
        continue;
      }
      if (Math.abs(q.dx) + Math.abs(q.dy) > 2) { g.strokeStyle = `rgba(${P.rgb},.5)`; g.lineWidth = 1; g.beginPath(); g.moveTo(X, Y); g.lineTo(x, y); g.stroke(); g.fillStyle = P.line; g.fillRect(X - 1.5, Y - 1.5, 3, 3); }
      if (q.t === 'site') {
        if (o.fire > t && !(foe && !o.kt)) this.burn(g, x, y, q.sz, o.id);
        this.put(g, this.siteSprite(o, q.sz, foe), x, y);
        const hp = foe ? o.kh : o.hp;
        if (hp < 99 && hp > 0 && z > 5) { const w = q.sz; g.fillStyle = 'rgba(4,8,8,.75)'; g.fillRect(x - w / 2, y + q.sz / 2 + 2, w, 3.4); g.fillStyle = hp < 35 ? '#ff4a38' : hp < 70 ? AMBER : '#7ee0a0'; g.fillRect(x - w / 2 + .6, y + q.sz / 2 + 2.6, (w - 1.2) * hp / 100, 2.2); }
        if (!foe && o.cr && z > 6) { g.fillStyle = '#7ee0a0'; g.beginPath(); g.arc(x + q.sz / 2 - 1, y - q.sz / 2 + 1, 2.6, 0, TAU); g.fill(); }
        if (!foe && o.t === 'radar' && o.on && level(o.hp) && z > 5.2) this.sweep(g, x, y, q.sz * .95, o.id, P);
      } else if (q.t === 'cov') {
        const rdy = o.rdy <= t; this.put(g, this.covSprite(o, q.sz, rdy), x, y);
      } else {
        g.globalAlpha = foe ? Math.max(.35, 1 - (t - o.kn) / (44 * HOUR)) : 1;
        if (q.rich) {
          g.fillStyle = `rgba(${P.rgb},.10)`; g.strokeStyle = `rgba(${P.rgb},.42)`; g.lineWidth = 1; g.beginPath(); g.arc(x, y + 4, 13.5, 0, TAU); g.fill(); g.stroke();
          this.put(g, this.unitIcon(o, 19), x, y + 4); this.put(g, this.plate(o, true, foe), x, y - 14);
          if (!foe && (o.st === 'rel' || o.st === 'dep' || o.st === 'move')) this.progress(g, x, y + 4, o);
        } else this.put(g, this.plate(o, false, foe), x, y);
        g.globalAlpha = 1;
      }
    }
  }
  covSprite(o, sz, rdy) {
    const P = PAL[o.s];
    return this.sprite(`c${o.s}${sz}${rdy ? 1 : 0}`, sz + 8, sz + 8, (g, w) => { const m = w / 2; g.beginPath(); g.arc(m, m, sz / 2 + 1, 0, TAU); g.fillStyle = 'rgba(20,16,30,.82)'; g.fill(); g.setLineDash(rdy ? [] : [3, 3]); g.strokeStyle = rdy ? '#d7a6ff' : '#9b86b5'; g.lineWidth = 1.4; g.stroke(); const k = sz * .7 / 24; g.translate(m - 12 * k, m - 12 * k); g.scale(k, k); g.setLineDash([]); g.lineWidth = 2; g.strokeStyle = P.line; g.stroke(path2d('covert')); });
  }
  progress(g, x, y, u) {
    const s = this.S.s, U = UNIT[u.k]; let p;
    if (u.st === 'move') { const q = this.S.pathOf(u); p = q.len ? u.mv.d / q.len : 1; } else { const T = (u.st === 'rel' ? U.rel : U.dep) * 12; p = 1 - Math.min(1, Math.max(0, (u.u - s.t) / T)); }
    g.strokeStyle = u.st === 'rel' ? AMBER : '#c5d2d8'; g.lineWidth = 2; g.beginPath(); g.arc(x, y, 13.5, -Math.PI / 2, -Math.PI / 2 + TAU * p); g.stroke();
  }
  sweep(g, x, y, r, id, P) {
    const an = this.reduce ? 0 : this.now / 1500 + id;
    g.strokeStyle = `rgba(${P.rgb},.7)`; g.lineWidth = 1.3; g.beginPath(); g.arc(x, y, r, an, an + 1.1); g.stroke();
    g.strokeStyle = `rgba(${P.rgb},.25)`; g.beginPath(); g.arc(x, y, r, 0, TAU); g.stroke();
  }
  burn(g, x, y, sz, id) {
    const n = this.now / 1000, f = .75 + .25 * Math.sin(n * 9 + id) * Math.sin(n * 5.3 + id * 3);
    for (let i = 0; i < 3; i++) { const q = ((n * .28 + i / 3 + id * .37) % 1), s = sz * (.5 + q * 1.5); g.globalAlpha = (1 - q) * .5; const m = this.glow('38,38,36'); g.drawImage(m.cv, x - s / 2 + q * sz * .7, y - s / 2 - q * sz * 1.5, s, s); }
    g.globalCompositeOperation = 'lighter'; g.globalAlpha = .55 * f; const q = this.glow('255,132,40'), s = sz * 2.1; g.drawImage(q.cv, x - s / 2, y - s / 2, s, s); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
  }

  trains(g) {
    const z = this.z, c = this.cam; if (z < 3.6) return;
    for (const T of this.S.s.trains) {
      if (T.s !== this.me && !this.reveal) continue;
      const [x0, y0] = this.lerp(T), x = c.sx(x0), y = c.sy(y0); if (this.out(x, y)) continue;
      const P = PAL[T.s], k = z < 5.5 ? .62 : z < 7.5 ? .85 : 1.15;
      g.save(); g.translate(x, y); g.rotate(T.h - Math.PI / 2); g.scale(k, k);
      g.fillStyle = 'rgba(5,10,10,.8)'; g.fillRect(-17, -3.8, 31, 7.6);
      g.fillStyle = T.stop > this.S.s.t ? AMBER : P.main; g.beginPath(); g.roundRect(5, -2.6, 8, 5.2, [0, 2.6, 2.6, 0]); g.fill();
      g.fillStyle = T.c === 'ammo' ? '#d9c27a' : '#a9c7a0'; for (let i = 0; i < 3; i++) g.fillRect(-16 + i * 7, -2.2, 5.6, 4.4);
      g.restore();
    }
  }

  // ── контакты и своя авиация ──
  airKind(k, cl) { return !cl ? 'a_unk' : cl === 1 ? { uav: 'a_uav', cruise: 'a_cruise', ball: 'a_ball', air: 'a_fighter' }[AIR[k]?.cat] || 'a_unk' : (AIR[k] || AIR.uav).icon; }
  flying(g) {
    const S = this.S, c = this.cam, z = this.z, sz = z < 4.4 ? 9 : z < 6 ? 13 : z < 8 ? 17 : 22, foeS = 1 - this.me;
    const lab = this.show.labels && z > 5.6 && [], sel = this.sel; this.hits = [];
    // свои аппараты (в наблюдении — обе стороны)
    for (const a of S.s.air) {
      if (a.s !== this.me && !this.reveal) continue;
      const [wx, wy] = this.lerp(a), x = c.sx(wx), y = c.sy(wy); if (this.out(x, y)) continue;
      const P = PAL[a.s] || PAL[0], w = a.w ? sz * 1.12 : sz * .82, col = a.s < 0 ? '#c9d2c9' : a.w ? P.line : a.s === this.me ? P.main : P.main;
      if (this.show.trails && z > 4.2 && a.w) this.wake(g, x, y, a.h, w, P);
      this.turn(g, this.airSprite((AIR[a.k] || AIR.stray).icon, col, Math.round(w)), x, y, a.h);
      this.hits.push([x, y, 'air', a.id, a.w ? 2 : 0]);
      if (lab && a.w && z > 6) lab.push({ id: a.id, x, y, r: w * .62, p: sel?.t === 'air' && sel.id === a.id ? 9 : 1.6, g: 0, l: [[`${WING[a.wk].n}${a.n > 1 ? ' ×' + a.n : ''}`, P.line, 12]] });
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
      this.turn(g, this.airSprite(this.airKind(t.k, t.cl), col, sz), x, y, t.cl ? t.h : 0);
      g.globalAlpha = 1;
      if (t.pr) { g.strokeStyle = '#ffd34d'; g.lineWidth = 1.6; const r = sz * .85; for (let i = 0; i < 4; i++) { g.beginPath(); g.arc(x, y, r, i * Math.PI / 2 + .35, i * Math.PI / 2 + 1.2); g.stroke(); } }
      if (AIR[t.k]?.cat === 'ball' && !lost && !this.reduce) { const q = (this.now / 700) % 1; g.strokeStyle = `rgba(255,70,50,${1 - q})`; g.lineWidth = 2; g.beginPath(); g.arc(x, y, sz * (.6 + q * 1.4), 0, TAU); g.stroke(); }
      this.hits.push([x, y, 'track', t.a, 4]);
      if (lab) {
        const l = [[t.c, col, 12]]; if (z > 6.4) l.push([lost ? 'потерян' : `${t.cl ? TAGN[t.k] || 'самолёт' : 'неизв.'} ${Math.round(t.sp / 10) * 10}`, '#d9ded4', 10.5]);
        lab.push({ id: t.a, x, y, r: sz * .68, p: sel?.t === 'track' && sel.id === t.a ? 9 : t.pr ? 6 : lost ? .6 : { ball: 5, cruise: 4, jet: 3, strike: 3.5, recon: 2.6, decoy: 1 }[t.k] ?? 2, g: 1, l });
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

  shots(g) {
    const c = this.cam, z = this.z, k = z < 5 ? .6 : z < 7 ? .85 : 1.1;
    for (const q of this.S.s.shots) {
      if (q.s !== this.me && !this.reveal) continue;
      const [wx, wy] = this.lerp(q), x = c.sx(wx), y = c.sy(wy), x0 = c.sx(q.x0), y0 = c.sy(q.y0);
      if (this.out(x, y, 200) && this.out(x0, y0, 200)) continue;
      this.trail(g, x0, y0, x, y, q, k, 1);
      const s = this.glow(q.f === 'g' ? '255,214,120' : '214,240,255'), r = (q.f === 'g' ? 9 : 15) * k;
      g.globalCompositeOperation = 'lighter'; g.drawImage(s.cv, x - r, y - r, 2 * r, 2 * r); g.globalCompositeOperation = 'source-over';
      g.fillStyle = '#fff'; g.beginPath(); g.arc(x, y, 1.5 * k, 0, TAU); g.fill();
    }
  }
  trail(g, x0, y0, x, y, q, k, al) {
    const dx = x - x0, dy = y - y0, L = Math.hypot(dx, dy); if (L < 2) return;
    if (q.f === 'g') { g.strokeStyle = `rgba(255,205,110,${.75 * al})`; g.lineWidth = 1.2; g.setLineDash([3, 6]); g.lineDashOffset = -this.now / 18; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x, y); g.stroke(); g.setLineDash([]); return; }
    const b = ((q.id % 7) - 3) * .035 * L, mx = (x0 + x) / 2 - dy / L * b, my = (y0 + y) / 2 + dx / L * b, gr = g.createLinearGradient(x0, y0, x, y);
    gr.addColorStop(0, `rgba(226,234,232,${.06 * al})`); gr.addColorStop(.6, `rgba(226,234,232,${.34 * al})`); gr.addColorStop(1, `rgba(255,255,255,${.95 * al})`);
    g.strokeStyle = gr; g.lineWidth = (q.f === 'a' ? 1.2 : 2) * k; g.lineCap = 'round'; g.beginPath(); g.moveTo(x0, y0); g.quadraticCurveTo(mx, my, x, y); g.stroke();
  }

  // ── эффекты ──
  /** Принимает события симуляции; уже отфильтрованы по стороне наблюдателя. */
  push(e) {
    const D = { launch: 900, kill: 1500, crash: 1000, impact: 2600, miss: 650, self: 500, spawn: 700, takeoff: 800, contact: 1000, trail: 900 }[e.k];
    if (!D) return;
    if (this.fx.length > 160) this.fx.shift();
    this.fx.push({ ...e, d: D, p: 0, sd: Math.random() });
  }
  effects(g, dt) {
    const c = this.cam, z = this.z, B = z < 4.4 ? 11 : z < 6 ? 17 : z < 8 ? 26 : 38;
    this.fx = this.fx.filter(e => (e.p += dt / e.d) < 1);
    for (const e of this.fx) {
      const x = c.sx(e.x), y = c.sy(e.y), p = e.p; if (this.out(x, y, 80)) continue;
      const add = (col, r, a) => { if (a <= 0) return; const s = this.glow(col); g.globalAlpha = Math.min(1, a); g.drawImage(s.cv, x - r, y - r, 2 * r, 2 * r); };
      const ring = (r, a, col, w) => { g.globalAlpha = Math.max(0, a); g.strokeStyle = col; g.lineWidth = w; g.beginPath(); g.arc(x, y, r, 0, TAU); g.stroke(); };
      if (e.k === 'kill') {
        g.globalAlpha = 1; const sm = this.glow('120,122,116'), r = B * (.5 + p * .9); g.globalAlpha = (1 - p) * .5; g.drawImage(sm.cv, x - r, y - r - p * B * .3, 2 * r, 2 * r);
        g.globalCompositeOperation = 'lighter'; add('255,246,214', B * (1 - p) * 1.1, 1.2 - p * 5); add('255,160,60', B * (.7 + p), .95 - p * 1.7);
        ring(B * (.2 + p * 1.5), .85 - p * 1.5, '#ffe2a8', 1.6);
        g.strokeStyle = '#ffd08a'; g.lineWidth = 1.2; g.globalAlpha = Math.max(0, .9 - p * 1.3); g.beginPath();
        for (let i = 0; i < 6; i++) { const an = e.sd * 7 + i * 1.05, r0 = B * p * (.8 + (i % 3) * .35), dy = B * p * p * .8; g.moveTo(x + Math.cos(an) * r0, y + Math.sin(an) * r0 + dy); g.lineTo(x + Math.cos(an) * (r0 + 4), y + Math.sin(an) * (r0 + 4) + dy); } g.stroke();
      } else if (e.k === 'impact') {
        const K = e.hit ? (e.a === 'ball' || e.a === 'cruise' ? 1.75 : 1.25) : .8, sm = this.glow('44,42,38');
        for (let i = 0; i < 3; i++) { const q = Math.min(1, p * (1 + i * .25)), r = B * K * (.4 + q); g.globalAlpha = (1 - q) * .55; g.drawImage(sm.cv, x - r + i * 3, y - r - q * B * (1 + i * .5), 2 * r, 2 * r); }
        g.globalCompositeOperation = 'lighter'; add('255,250,225', B * K * 1.3, 1 - p * 9); add('255,128,34', B * K * (1.1 + p * .5), 1 - p * 2.4); if (p < .5) add('255,70,20', B * K * .8, (.5 - p) * 1.6);
        ring(B * K * (.3 + p * 2.6), .8 - p * 2, '#ffb27a', 2);
      } else if (e.k === 'crash') { const sm = this.glow('90,88,84'), r = B * (.3 + p * .6); g.globalAlpha = (1 - p) * .5; g.drawImage(sm.cv, x - r, y - r - p * 6, 2 * r, 2 * r); g.globalCompositeOperation = 'lighter'; add('255,170,90', B * .6, .7 - p * 2.5); }
      else if (e.k === 'launch') { const sm = this.glow('190,196,192'), r = B * (.25 + p * .7); g.globalAlpha = (1 - p) * .42; g.drawImage(sm.cv, x - r, y - r, 2 * r, 2 * r); g.globalCompositeOperation = 'lighter'; add(e.f === 'g' ? '255,214,120' : '220,240,255', B * .8, .9 - p * 4); }
      else if (e.k === 'miss' || e.k === 'self') { const sm = this.glow('150,156,152'), r = B * (.15 + p * .4); g.globalAlpha = (1 - p) * .55; g.drawImage(sm.cv, x - r, y - r, 2 * r, 2 * r); }
      else if (e.k === 'spawn' || e.k === 'takeoff') { g.globalCompositeOperation = 'lighter'; ring(B * (.2 + p * .8), .6 * (1 - p), `rgb(${PAL[e.s]?.rgb || '200,220,210'})`, 1.4); }
      else if (e.k === 'contact') { ring(B * (1.5 - p * 1.1), .85 * (1 - p), UNK, 1.5); }
      g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
    }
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
    const c = this.cam; let x, y, P;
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
      const it = this.items.find(i => i.o === o); if (it) { x += it.dx; y += it.dy; }
    } else if (q.t === 'track' || q.t === 'air') {
      const o = q.t === 'track' && !this.reveal ? S.trk[this.me].get(q.id) : S.air.get(q.id); if (!o) return; const [wx, wy] = this.lerp(o); x = c.sx(wx); y = c.sy(wy); P = PAL[q.t === 'track' ? 1 - this.me : Math.max(0, o.s)];
      if (q.t === 'air' && o.w && o.s === this.me && WING[o.wk].det) this.circleKm(g, wx, wy, WING[o.wk].det, 'rgba(127,224,208,.4)', null, [5, 6]);
      if (q.t === 'air' && o.r && !o.w) this.poly(g, [wx, wy, ...o.r.slice(2 * o.i)], `rgba(${P.rgb},.7)`, 1.5, [5, 5]);
      if (q.t === 'air' && o.w && o.tx !== undefined && o.m !== 'rtb') { this.poly(g, [wx, wy, o.tx, o.ty], `rgba(${P.rgb},.7)`, 1.5, [5, 5]); this.cross(g, c.sx(o.tx), c.sy(o.ty), P.line); }
      const as = q.t === 'track' && o.as && (S.obj.get(o.as) || S.air.get(o.as)); if (as) this.poly(g, [wx, wy, as.x, as.y], 'rgba(255,211,77,.7)', 1.3, [3, 5]);
    } else return;
    const a = this.reduce ? 0 : this.now / 900, r = 21; g.strokeStyle = '#f4f8e8'; g.lineWidth = 1.8;
    for (let i = 0; i < 4; i++) { g.beginPath(); g.arc(x, y, r, a + i * TAU / 4, a + i * TAU / 4 + .85); g.stroke(); }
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
    g.save(); g.translate(x, y); g.strokeStyle = 'rgba(5,10,10,.8)'; g.lineWidth = 4; g.beginPath(); g.arc(0, 0, 15, 0, TAU); g.stroke(); g.strokeStyle = col; g.lineWidth = 1.8; g.stroke();
    if (q.icon) { g.translate(-10, -10); g.scale(20 / 24, 20 / 24); g.lineJoin = g.lineCap = 'round'; g.strokeStyle = 'rgba(5,10,10,.8)'; g.lineWidth = 4.5; const p = path2d(q.icon); if (SHAPE[q.icon]) { g.fillStyle = col; g.fill(p); } else { g.stroke(p); g.strokeStyle = col; g.lineWidth = 1.9; g.stroke(p); } }
    g.restore();
    if (q.txt) this.tag(g, x + 21, y, q.txt, q.ok ? '#eef4e4' : '#ffb0a5', 12);
  }

  // ── схемы объектов на крупном масштабе ──
  schematics(g) {
    const c = this.cam, al = smooth(9.2, 9.9, this.z), S = this.S;
    const each = (o, wx, wy, f, foe) => { const x = c.sx(wx), y = c.sy(wy); if (this.out(x, y, 160)) return; const k = c.scale / kmPerUnit(wy) * 1.7; g.save(); g.translate(x, y); g.rotate((o.id * 2.399) % TAU); g.scale(k, k); g.globalAlpha = al; g.lineCap = 'butt'; f(g, 1 / k, o, foe); g.restore(); };
    for (const q of S.s.sites) if (this.seen(q)) each(q, q.x, q.y, PLAN[q.t], q.s !== this.me);
    for (const u of S.s.units) if (u.s === this.me || this.reveal) { if (u.st !== 'move') each(u, u.x, u.y, unitPlan, false); }
    g.globalAlpha = 1;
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

// Условные планы объектов (километры, центр в нуле); px — размер одного пикселя в километрах.
const box = (g, x, y, w, h) => { g.fillRect(x, y, w, h); g.strokeRect(x, y, w, h); };
const GROUND = 'rgba(196,190,164,.55)', ASPH = 'rgba(58,64,62,.92)', ROOF = 'rgba(214,216,204,.92)', EDGE = 'rgba(16,20,18,.8)';
const base = (g, px) => { g.strokeStyle = EDGE; g.lineWidth = Math.max(px, .012); };
const PLAN = {
  airfield(g, px) { base(g, px); g.fillStyle = GROUND; g.fillRect(-1.5, -.42, 3, .84); g.fillStyle = ASPH; g.fillRect(-1.45, -.30, 2.9, .11); g.fillRect(-1.2, .05, 2.4, .05); for (const x of [-1.2, -.4, .4, 1.15]) g.fillRect(x, -.22, .05, .3); g.fillRect(-.5, .1, 1, .2); g.fillStyle = ROOF; for (let i = 0; i < 5; i++) box(g, -.48 + i * .2, .32, .14, .08); g.strokeStyle = 'rgba(240,240,230,.8)'; g.lineWidth = Math.max(px * .8, .008); g.setLineDash([.09, .07]); g.beginPath(); g.moveTo(-1.4, -.245); g.lineTo(1.4, -.245); g.stroke(); g.setLineDash([]); },
  uav(g, px) { base(g, px); g.fillStyle = GROUND; g.fillRect(-.8, -.35, 1.6, .7); g.fillStyle = ASPH; g.fillRect(-.75, -.05, 1.5, .07); g.fillStyle = ROOF; for (let i = 0; i < 4; i++) { box(g, -.7 + i * .38, -.28, .24, .1); box(g, -.7 + i * .38, .14, .24, .1); } },
  radar(g, px) { base(g, px); g.fillStyle = GROUND; g.beginPath(); g.arc(0, 0, .42, 0, TAU); g.fill(); g.fillStyle = ROOF; g.beginPath(); g.arc(0, 0, .13, 0, TAU); g.fill(); g.stroke(); box(g, .2, -.2, .14, .1); box(g, .2, .08, .14, .1); g.strokeStyle = 'rgba(127,224,208,.7)'; for (const r of [.22, .34]) { g.beginPath(); g.arc(0, 0, r, 0, TAU); g.stroke(); } },
  power(g, px) { base(g, px); g.fillStyle = GROUND; g.fillRect(-.45, -.35, .9, .7); g.fillStyle = 'rgba(96,104,100,.95)'; for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) box(g, -.38 + i * .2, -.27 + j * .2, .11, .11); g.strokeStyle = 'rgba(20,24,22,.7)'; for (const y of [-.2, 0, .2]) { g.beginPath(); g.moveTo(.45, y); g.lineTo(2.4, y * 1.6); g.moveTo(-.45, y); g.lineTo(-2.4, y * 1.6); g.stroke(); } },
  factory(g, px) { base(g, px); g.fillStyle = GROUND; g.fillRect(-.7, -.5, 1.4, 1); g.fillStyle = ROOF; box(g, -.6, -.4, .7, .3); box(g, .2, -.4, .4, .5); box(g, -.6, 0, .3, .36); box(g, -.2, .02, .3, .34); g.fillStyle = 'rgba(120,70,54,.95)'; for (const x of [.3, .45]) { g.beginPath(); g.arc(x, .3, .05, 0, TAU); g.fill(); g.stroke(); } },
  depot(g, px) { base(g, px); g.fillStyle = GROUND; g.fillRect(-.7, -.5, 1.4, 1); g.fillStyle = 'rgba(112,122,86,.95)'; for (let i = 0; i < 5; i++) for (let j = 0; j < 3; j++) { g.beginPath(); g.ellipse(-.52 + i * .26, -.32 + j * .32, .09, .11, 0, 0, TAU); g.fill(); g.stroke(); } },
  hub(g, px) { base(g, px); g.fillStyle = GROUND; g.fillRect(-1.2, -.3, 2.4, .6); g.strokeStyle = 'rgba(30,34,32,.95)'; for (let i = -3; i <= 3; i++) { g.beginPath(); g.moveTo(-1.8, 0); g.lineTo(-1, i * .07); g.lineTo(1, i * .07); g.lineTo(1.8, 0); g.stroke(); } g.fillStyle = ROOF; base(g, px); box(g, -.4, .3, .8, .12); g.fillStyle = 'rgba(176,86,60,.95)'; box(g, -.6, -.165, .5, .05); box(g, .1, .045, .6, .05); },
  missile(g, px) { base(g, px); g.strokeStyle = 'rgba(196,190,164,.8)'; g.lineWidth = Math.max(px * 1.5, .04); g.beginPath(); g.ellipse(0, 0, .8, .45, 0, 0, TAU); g.stroke(); base(g, px); for (let i = 0; i < 5; i++) { const a = i * TAU / 5, x = Math.cos(a) * .8, y = Math.sin(a) * .45; g.fillStyle = GROUND; g.beginPath(); g.arc(x, y, .15, 0, TAU); g.fill(); g.fillStyle = ASPH; box(g, x - .06, y - .06, .12, .12); } g.fillStyle = ROOF; box(g, -.2, -.1, .4, .2); },
  hq(g, px) { base(g, px); g.fillStyle = GROUND; g.beginPath(); g.arc(0, 0, .5, 0, TAU); g.fill(); g.fillStyle = ROOF; g.beginPath(); for (let i = 0; i < 5; i++) g.lineTo(Math.sin(i * TAU / 5) * .26, -Math.cos(i * TAU / 5) * .26); g.closePath(); g.fill(); g.stroke(); box(g, -.45, .1, .16, .1); box(g, .28, .1, .16, .1); box(g, -.08, -.46, .16, .1); },
};
function unitPlan(g, px, u) {
  base(g, px); const r = UNIT[u.k].role, n = r === 'L' ? 6 : r === 'M' ? 4 : r === 'S' ? 3 : 2, R = r === 'L' ? .34 : .22;
  g.fillStyle = 'rgba(150,146,116,.45)'; g.beginPath(); g.arc(0, 0, R * 1.35, 0, TAU); g.fill();
  for (let i = 0; i < n; i++) { const a = i * TAU / n; g.save(); g.rotate(a); g.translate(0, -R); g.strokeStyle = 'rgba(206,198,160,.9)'; g.lineWidth = Math.max(px, .02); g.beginPath(); g.arc(0, 0, .075, .4, Math.PI - .4, true); g.stroke(); base(g, px); g.fillStyle = 'rgba(74,86,58,1)'; box(g, -.022, -.05, .044, .1); g.restore(); }
  g.fillStyle = 'rgba(90,102,72,1)'; box(g, -.05, -.05, .1, .1);
}

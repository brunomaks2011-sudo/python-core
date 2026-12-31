// Ядро игры: детерминированная симуляция. Один шаг — 5 секунд игрового времени.
// Состояние this.s — обычный JSON; меняется только методами step() и cmd().
import { kmU, dist, sin, cos, atan2, PI, clamp, next } from './math.js';
import { SIDES, SITE, AIR, PKI, UNIT, WING, ARMS, ARM_KEYS, CAT, DIFF, AMMO_BUY, low } from './catalog.js';
import { Router } from './route.js';
import { RAYS } from './env.js';
import { addUnit, addWing, unitName, newStorm, placeIn, addSite } from './gen.js';
import { aiStep, runJob } from './ai.js';
import { eventsHour, applyChoice, packFor, choiceDefault } from './events.js';
import { checkGoals, runScript } from './goals.js';

export const TICK = 5, MIN = 12, HOUR = 720, DAY = 17280;
const TH = TICK / 3600, TAU = 2 * PI;
export const RADAR_SITE = { det: 330, mast: 46 };
/** Ценность цели для обороны. */
export const WT = { uav: 1, decoy: 1, jet: 2.2, cruise: 4, ball: 6, recon: 1.7, fighter: 3, strike: 4.2, awacs: 5, stray: .3, ghost: .8 };
export const UPS = {
  det: { n: ['Единое поле', 'Сплошное поле'], d: '+8% дальность и скорость сопровождения' },
  pk: { n: ['Точный перехват', 'Точный перехват'], d: '+4% вероятность поражения, −10% время перезарядки' },
  log: { n: ['Быстрая логистика', 'Быстрая логистика'], d: '+9% доходы, +15% скорость ремонта и доставки' },
  str: { n: ['Дальние удары', 'Дальние удары'], d: '+5% точность, −8% стоимость производства' },
};

export class Sim {
  constructor(env, s) {
    this.e = env; this.s = s; this.fx = []; this.rt = env.router ||= new Router(env);
    this.index();
  }

  // ───────────────────────── служебное ─────────────────────────
  index() {
    const s = this.s;
    this.air = new Map(s.air.map(a => [a.id, a]));
    this.obj = new Map();
    for (const l of [s.sites, s.units, s.wings, s.cov]) for (const o of l) this.obj.set(o.id, o);
    this.trk = s.tr.map(l => new Map(l.filter(t => !t.res).map(t => [t.a, t])));
    this.cv = new Map(); this.paths = new Map(); this.fc = new Map();
    // питание регионов: веса энергоузлов
    this.pwr = this.e.regions.map(R => {
      const l = s.sites.filter(q => q.t === 'power' && q.s === R.side).map(q => { const d = dist(q.x, q.y, R.lx, R.ly) / 210; return [q, 1 / (1 + d * d)]; }).sort((a, b) => b[1] - a[1]).slice(0, 5);
      const t = l.reduce((m, q) => m + q[1], 0) || 1;
      return l.map(q => [q[0], q[1] / t]);
    });
  }
  r() { return next(this.s.rng); }
  rr(a, b) { return a + (b - a) * next(this.s.rng); }
  get hour() { return this.s.t / HOUR; }
  up(side, k) { return this.s.sd[side].up[k] || 0; }
  regName(id) { return id ? this.e.regions[id - 1].ru : 'нейтральные воды'; }
  where(x, y) { const c = this.e.nearCity(x, y); return c ? c.ru : ''; }
  siteName(q) { return `${SITE[q.t].s} «${q.nm}»`; }
  armName(side, k, alt) { const a = ARMS[k]; return a ? (alt && a.alt ? a.alt[side] : a.names[side]) : AIR[k].n; }

  /** Журнал стороны. cat: d обнаружение, e перехват, h попадания, s система, v событие, m задача. */
  log(side, cat, sev, txt, x, y, id) {
    const l = this.s.sd[side].log;
    l.push({ t: this.s.t, c: cat, v: sev, m: txt, ...(x === undefined ? {} : { x: Math.round(x), y: Math.round(y) }), ...(id ? { id } : {}) });
    if (l.length > 260) l.splice(0, 40);
    this.fx.push({ k: 'log', s: side, c: cat, v: sev, m: txt, vis: 1 << side });
  }
  regEv(reg, txt, sev = 0) {
    if (!reg) return;
    const l = this.s.reg[reg - 1].ev;
    l.push({ t: this.s.t, m: txt, v: sev });
    if (l.length > 8) l.shift();
  }
  storm(x, y) {
    let m = 0;
    for (const w of this.s.wx) {
      const dx = x - w.x, dy = y - w.y, c = cos(w.rot), q = sin(w.rot), a = (dx * c + dy * q) / w.rx, b = (dy * c - dx * q) / w.ry, d = a * a + b * b;
      if (d < 1) m = Math.max(m, w.pw * (1 - d * d));
    }
    return m;
  }
  isNight() { const h = (this.s.t0 / 3600 + this.hour + 3) % 24; return h < 5 || h > 21; }

  // ───────────────────────── радиолокационное поле ─────────────────────────
  cover(o, det, mast) {
    let c = this.cv.get(o.id);
    if (c && c.x === o.x && c.y === o.y) return c;
    c = { x: o.x, y: o.y, low: this.e.lowCover(o.x, o.y, mast, 180, det), mid: this.e.lowCover(o.x, o.y, mast, 3200, det) };
    this.cv.set(o.id, c);
    return c;
  }
  siteCover(q) { return this.cover(q, RADAR_SITE.det, RADAR_SITE.mast); }
  unitCover(u) { const U = UNIT[u.k]; return this.cover(u, Math.max(U.det || 0, U.rng || 0), U.mast || 6); }
  /** Коэффициент дальности РЛС объекта (0 — не работает). */
  siteMul(q) {
    if (q.t !== 'radar' || !q.on || q.hp < 12) return 0;
    return (this.s.reg[q.reg - 1].pw < 40 ? .65 : 1) * (.45 + .55 * q.hp / 100) * (1 + .08 * this.up(q.s, 'det')) * (this.s.sd[q.s].mem.rdr > this.s.t ? .75 : 1);
  }
  sensors(side) {
    const s = this.s, out = [];
    const add = (o, hi, low, mid, m, n) => { const km = kmU(o.y); out.push({ o, x: o.x, y: o.y, km, hi: hi * m, low, mid, m, mu: hi * m * 1.5 / km, p: 1 - .4 * this.storm(o.x, o.y), n }); };
    for (const q of s.sites) if (q.s === side && q.t === 'radar') { const m = this.siteMul(q); if (m > 0) { const c = this.siteCover(q); add(q, RADAR_SITE.det, c.low, c.mid, m, 1.15); } }
    const m0 = 1 + .08 * this.up(side, 'det');
    for (const u of s.units) if (u.s === side && u.on && u.st !== 'move' && u.st !== 'dep' && u.hp > 20 && UNIT[u.k].det) { const c = this.unitCover(u); add(u, UNIT[u.k].det, c.low, c.mid, m0 * (.6 + .4 * u.hp / 100), 1); }
    for (const a of s.air) if (a.s === side && a.w && WING[a.wk].det) { const W = WING[a.wk]; add(a, W.det, W.low || W.det * .5, W.det, m0, 1.2); }
    return out;
  }
  detect(side) {
    const s = this.s, S = this.sensors(side), T = this.trk[side], night = this.isNight() ? .75 : 1;
    for (const a of s.air) {
      if (a.s === side) continue;
      const A = AIR[a.k] || AIR.stray, alt = A.alt;
      let miss = 1, best = 0, n = 0, src = null;
      const wx = alt === 0 ? 1 - .3 * this.storm(a.x, a.y) : 1;
      for (const q of S) {
        const dx = a.x - q.x, dy = a.y - q.y;
        if (dx > q.mu || dx < -q.mu || dy > q.mu || dy < -q.mu) continue;
        const d = Math.sqrt(dx * dx + dy * dy) * q.km;
        const R = alt === 3 ? q.hi * 1.5 : alt === 2 ? q.hi : typeof q.low === 'number' ? (alt ? q.mid * q.m : q.low * q.m) : (alt ? q.mid : q.low)[this.e.ray(q.x, q.y, a.x, a.y)] * q.m;
        if (d >= R) continue;
        const z = d / R, p = .85 * (a.sig ?? A.sig) * (1 - z * z * z) * q.p * wx;
        miss *= 1 - p; n++;
        if (1 - z > best) { best = 1 - z; src = q; }
      }
      let t = T.get(a.id);
      if (n && this.r() < 1 - miss) {
        const g = (4 + 10 * best + Math.min(6, n * 1.4)) * (A.cat === 'ball' ? 3.2 : A.cat === 'cruise' ? 1.6 : 1.1) * (1 + .1 * this.up(side, 'det')) * (a.k === 'ghost' ? .55 : 1);
        t = this.touch(side, a, t, g, best, src.o);
      } else if (alt === 0 && a.k !== 'ghost') {
        const g = this.e.reg(a.x, a.y);
        if (g && this.e.regions[g - 1].side === side) {
          const w = this.e.watch[g - 1] * .13 * night * wx * (s.reg[g - 1].wa > s.t ? 1.8 : 1) * (A.cat === 'cruise' ? .8 : 1);
          if (this.r() < w) t = this.touch(side, a, t, 7, .35, null);
          else if (t && t.st === 'l') t.q = Math.max(6, t.q - 1);
        } else if (t && t.st === 'l') t.q = Math.max(6, t.q - 1.2);
      } else if (t && t.st === 'l') t.q = Math.max(6, t.q - 1.2);
    }
  }
  touch(side, a, t, g, best, src) {
    const s = this.s, D = s.sd[side];
    if (!t) {
      const e = 11 * (1 - best * .7) / kmU(a.y), an = this.r() * TAU;
      t = { a: a.id, c: `${side ? 'В' : 'Ц'}-${++D.seq}`, q: 6 + g, cl: 0, k: null, x: a.x, y: a.y, ox: a.x, oy: a.y, ex: sin(an) * e, ey: cos(an) * e, vx: 0, vy: 0, h: a.h, sp: a.sp, t0: s.t, lt: s.t, st: 'l', u: 0, rg: 0, pr: 0, as: 0, sh: 0, src: src ? src.id : 0, tr: [] };
      this.trk[side].set(a.id, t); s.tr[side].push(t);
      D.k.det++;
      t.rg = this.e.reg(a.x, a.y);
      if (a.s === 1 - side) D.k.inb++;
      this.fx.push({ k: 'contact', s: side, x: a.x, y: a.y, vis: 1 << side });
    } else {
      t.q = Math.min(100, t.q + g);
      if (t.st === 'x') { t.st = 'l'; t.u = 0; if (t.ll) this.log(side, 'd', 0, `Контакт ${t.c} восстановлен, ${this.regName(this.e.reg(a.x, a.y))}`, a.x, a.y, a.id); t.ll = 0; }
      if (src) t.src = src.id;
    }
    t.lt = s.t;
    this.classify(side, a, t);
    return t;
  }
  classify(side, a, t) {
    const A = AIR[a.k] || AIR.stray, q = t.q;
    const cl = q >= 55 ? 2 : q >= 24 ? 1 : 0;
    if (a.k === 'ghost' || a.k === 'stray') {
      if (q > 46) {
        this.log(side, 'd', 0, a.k === 'ghost' ? `${t.c}: ложная отметка, помеха или погодное образование` : `${t.c}: опознан метеозонд, угрозы нет`, a.x, a.y);
        a.end = Math.min(a.end, this.s.t + 1); this.close(side, t, 'g');
      } else if (cl === 1 && !t.cl) { t.cl = 1; t.k = 'uav'; }
      return;
    }
    const seen = a.k === 'decoy' && q < 90 ? 'uav' : a.k;
    if (cl > t.cl || (cl === 2 && t.k !== seen)) {
      const first = t.cl === 0; t.cl = Math.max(t.cl, cl); t.k = seen;
      const rg = this.e.reg(a.x, a.y), sev = A.cat === 'ball' ? 3 : A.cat === 'cruise' ? 2 : 1;
      if (first) this.log(side, 'd', sev, `${t.c}: ${A.cat === 'uav' ? CAT.uav : CAT[A.cat].toLowerCase()}, ${this.regName(rg)}, курс ${course(a.h)}${A.cat === 'ball' ? '. Экстренный перехват!' : ''}`, a.x, a.y, a.id);
    }
  }
  close(side, t, res) {
    const s = this.s, D = s.sd[side];
    if (t.res) return;
    t.res = res;
    D.hist.push({ c: t.c, k: t.k, cl: t.cl, t0: t.t0, t1: s.t, rg: this.e.reg(t.x, t.y), x: Math.round(t.x), y: Math.round(t.y), r: res, q: Math.round(t.q) });
    if (D.hist.length > 240) D.hist.splice(0, 40);
    this.trk[side].delete(t.a); this.trDirty = true;
  }
  moveTracks(side) {
    const s = this.s, l = s.tr[side], min = s.t % 12 === 0;
    for (const t of l) {
      if (t.res) continue;
      t.ox = t.x; t.oy = t.y;
      const a = this.air.get(t.a);
      if (t.st === 'l' && !a) { t.st = 'x'; t.u = 3; t.lx = t.x; t.ly = t.y; t.ll = 0; }   // сел или ушёл: дальше это потерянный контакт
      if (t.st === 'l' && !t.dead) {
        const k = Math.max(0, 1 - t.q / 72);
        const nx = a.x + t.ex * k, ny = a.y + t.ey * k;
        t.vx = a.vx || 0; t.vy = a.vy || 0; t.x = nx; t.y = ny; t.h = a.h; t.sp = a.sp;
        if (s.t - t.lt > (a.k === 'ball' ? 9 : 30)) {
          t.st = 'x'; t.u = 3; t.lx = t.x; t.ly = t.y; t.ll = 0;
        }
      } else {
        // в журнал попадают только потери дольше нескольких минут, а не каждое мерцание отметки
        if (t.st === 'x' && !t.ll && s.t - t.lt >= (t.k === 'ball' ? 14 : 66)) {
          t.ll = 1; if (t.cl > 0) this.log(side, 'd', 1, `Контакт ${t.c} потерян, ${this.regName(this.e.reg(t.x, t.y))}`, t.x, t.y, t.a);
        }
        t.x += t.vx; t.y += t.vy; t.u = Math.min(95, t.u + t.sp * TH * .4);
        if (s.t - t.lt > 150 || (t.k === 'ball' && s.t - t.lt > 24)) this.close(side, t, 'l');
      }
      if (min) { t.tr.push(Math.round(t.x), Math.round(t.y)); if (t.tr.length > 60) t.tr.splice(0, 2); t.rg = this.e.reg(t.x, t.y); }
    }
    if (this.trDirty) { s.tr[side] = l.filter(t => !t.res); }
  }

  // ───────────────────────── воздух ─────────────────────────
  spawn(k, side, x, y, o = {}) {
    const A = AIR[k] || AIR.stray;
    const a = { id: this.s.id++, k, s: side, x, y, ox: x, oy: y, vx: 0, vy: 0, h: 0, sp: A.v * this.rr(.95, 1.05), r: null, i: 1, tg: 0, rd: 0, ...o };
    if (a.r) a.h = atan2(a.r[2] - x, y - a.r[3]);
    this.s.air.push(a); this.air.set(a.id, a);
    return a;
  }
  gone(a) { a.gone = 1; this.air.delete(a.id); this.airDirty = true; }
  /** Движение к точке; возвращает true, если дошли. */
  go(a, x, y, slow = 1) {
    let u = a.sp * slow * TH / kmU(a.y);
    const dx = x - a.x, dy = y - a.y, d = Math.sqrt(dx * dx + dy * dy);
    if (d > 1) a.h = atan2(dx, -dy);
    if (d <= u) { a.x = x; a.y = y; return true; }
    a.x += dx / d * u; a.y += dy / d * u;
    return false;
  }
  moveAir() {
    const s = this.s;
    for (const a of s.air) {
      if (a.gone) continue;
      a.ox = a.x; a.oy = a.y;
      if (a.w) this.flight(a);
      else if (a.k === 'recon') this.recon(a);
      else if (a.k === 'ghost' || a.k === 'stray') {
        a.h += (this.r() - .5) * .12;
        const u = a.sp * TH / kmU(a.y);
        a.x += sin(a.h) * u; a.y -= cos(a.h) * u;
        if (s.t >= a.end) this.gone(a);
      } else {
        const slow = a.k === 'uav' || a.k === 'decoy' ? 1 - .25 * (a.wxs || 0) : 1;
        const n = a.r.length / 2, last = a.i >= n - 1;
        const tx = a.r[2 * a.i] + (last ? 0 : a.dx || 0), ty = a.r[2 * a.i + 1] + (last ? 0 : a.dy || 0);
        if (this.go(a, tx, ty, slow)) { if (last) { if (a.nav) this.kill(a, null, 'n'); else this.impact(a); } else a.i++; }
      }
      a.vx = a.x - a.ox; a.vy = a.y - a.oy;
    }
    if (this.airDirty) { s.air = s.air.filter(a => !a.gone); this.airDirty = false; }
  }
  /** Поля помех: сбивают навигацию БПЛА над позициями РЭБ. */
  ewStep() {
    const s = this.s;
    for (const a of s.air) if (a.k === 'uav' || a.k === 'decoy') a.wxs = this.storm(a.x, a.y);
    for (const u of s.units) {
      const U = UNIT[u.k];
      if (!U.ew || u.st !== 'ok' || !u.on || u.hp < 25) continue;
      const R = U.ew, k = kmU(u.y), m = R / k;
      for (const a of s.air) {
        if (a.s !== 1 - u.s || a.nav || a.w) continue;
        const p = { uav: .024, decoy: .032, recon: .02, jet: .013, cruise: .004 }[a.k];
        if (!p || Math.abs(a.x - u.x) > m || Math.abs(a.y - u.y) > m) continue;
        const d = dist(a.x, a.y, u.x, u.y);
        if (d > R || this.r() > p * (1.25 - d / R * .7) * (1 + .1 * this.up(u.s, 'pk'))) continue;
        a.nav = 1;
        const an = a.h + this.rr(-1.6, 1.6), q = this.rr(9, 40) / k;
        a.r = [a.x, a.y, a.x + sin(an) * q, a.y - cos(an) * q]; a.i = 1; a.tg = 0; a.dx = a.dy = 0;
        if (a.k === 'recon') { a.st = 'go'; a.ho = 1; }
        s.sd[u.s].k.ew++; u.kl++;
        const t = this.trk[u.s].get(a.id);
        if (t) this.log(u.s, 'e', 0, `${u.nm}: подавлена навигация цели ${t.c}`, a.x, a.y, a.id);
      }
    }
  }

  recon(a) {
    const s = this.s, n = a.r.length / 2;
    if (a.st === 'lo') { // барражирование
      a.an += .035;
      this.go(a, a.cx + sin(a.an) * a.lr, a.cy - cos(a.an) * a.lr);
      if (s.t >= a.end) { a.st = 'go'; a.r = [a.x, a.y, ...a.back]; a.i = 1; a.ho = 1; }
    } else if (this.go(a, a.r[2 * a.i], a.r[2 * a.i + 1])) {
      if (a.i < a.r.length / 2 - 1) a.i++;
      else if (a.nav) { this.kill(a, null, 'n'); return; }
      else if (a.ho) { s.sd[a.s].st.recon++; this.log(a.s, 's', 0, `Разведчик ${this.armName(a.s, 'recon')} вернулся на базу`, a.x, a.y); this.gone(a); return; }
      else { a.st = 'lo'; a.cx = a.x; a.cy = a.y; a.an = this.r() * TAU; a.lr = 14 / kmU(a.y); a.end = s.t + 45 * MIN; }
    }
    if ((s.t + a.id) % 12 === 0) this.scan(a.s, a.x, a.y, 48, a);
    void n;
  }
  /** Разведка местности: вскрывает объекты и технику противника в радиусе R км. */
  scan(side, x, y, R, by) {
    const s = this.s, k = kmU(y), m = R / k;
    let nw = 0;
    for (const q of s.sites) {
      if (q.s === side || Math.abs(q.x - x) > m || Math.abs(q.y - y) > m || dist(q.x, q.y, x, y) > R) continue;
      if (!q.kn) { q.kn = 1; nw++; this.log(side, 'd', 1, `Разведка: обнаружен ${this.siteName(q)}, ${this.where(q.x, q.y)}`, q.x, q.y, q.id); }
      q.kh = q.hp; q.kt = s.t;
    }
    for (const u of s.units) {
      if (u.s === side || Math.abs(u.x - x) > m || Math.abs(u.y - y) > m || dist(u.x, u.y, x, y) > R || this.r() > .3) continue;
      this.spot(u, by);
    }
    for (const c of s.cov) if (c.s !== side && dist(c.x, c.y, x, y) < R * .5 && this.r() < .05) this.findCovert(c);
    return nw;
  }
  spot(u) {
    const s = this.s, fresh = !u.kn || s.t - u.kn > 6 * HOUR;
    u.kn = s.t || 1; u.kx = u.x; u.ky = u.y;
    if (fresh) this.log(1 - u.s, 'd', 1, `Вскрыта позиция ${UNIT[u.k].n}, ${this.where(u.x, u.y)}`, u.x, u.y, u.id);
  }

  /** Полёт пилотируемого самолёта. */
  flight(a) {
    const s = this.s, W = WING[a.wk], base = this.obj.get(a.b);
    if (s.t >= a.end && a.m !== 'rtb') a.m = 'rtb';
    if (a.m === 'rtb') {
      let b = base;
      if (!b || b.hp < 20) b = s.sites.filter(q => q.s === a.s && q.t === 'airfield' && q.hp >= 35).sort((p, q) => dist(p.x, p.y, a.x, a.y) - dist(q.x, q.y, a.x, a.y))[0] || base;
      if (this.go(a, b.x, b.y)) this.land(a, b);
      return;
    }
    if (a.m === 'cap' || a.m === 'orb') {
      const R = (a.m === 'orb' ? 38 : 24) / kmU(a.y), d = dist(a.x, a.y, a.tx, a.ty);
      if (d > (a.m === 'orb' ? 60 : 40)) this.go(a, a.tx, a.ty);
      else { a.an = (a.an ?? 0) + (a.m === 'orb' ? .025 : .085); this.go(a, a.tx + sin(a.an) * R, a.ty - cos(a.an) * R * .6, .6); }
      if (a.m === 'cap' && W.aam && a.aam > 0 && (s.t + a.id) % 3 === 0) { const t = this.pickFor(a, a.tx, a.ty, 190); if (t) { a.m = 'int'; a.tr = t.a; t.as = a.id; a.cap = 1; } }
      return;
    }
    if (a.m === 'str') {
      const n = a.r.length / 2;
      if (this.go(a, a.r[2 * a.i], a.r[2 * a.i + 1])) { if (a.i < n - 1) a.i++; else { this.release(a); a.m = 'rtb'; } }
      return;
    }
    // перехват
    const t = this.trk[a.s].get(a.tr), tg = t && this.air.get(t.a);
    if (!t || !tg || t.dead || a.aam <= 0) return this.nextTask(a);
    if (!t.pr && !a.man && this.e.side(t.x, t.y) === 1 - a.s && dist(t.x, t.y, a.x, a.y) > W.reach) return this.nextTask(a);
    const d = dist(a.x, a.y, t.x, t.y), lead = Math.min(40, d / (a.sp * TH) * .8);
    if (d > W.reach * .55) this.go(a, t.x + t.vx * lead, t.y + t.vy * lead);
    else this.go(a, t.x + t.vx * 6, t.y + t.vy * 6, clamp(t.sp * 1.15 / a.sp, .2, 1));
    if (t.st === 'l' && d < W.reach && t.q > 30 && s.t >= (a.cd || 0) && t.sh < .8) {
      const p = W.pk[PKI[tg.k]] || 0;
      if (p > .02) {
        const A = AIR[tg.k];
        this.shoot(a.s, a, tg, 1.15, p * (1 + .04 * this.up(a.s, 'pk')) * (1 + Math.min(.12, (this.obj.get(a.w)?.xp || 0) * .01)) * (1 - .2 * d / W.reach) * (1 - .15 * this.storm(tg.x, tg.y)), 'a', t);
        a.aam--; a.cd = s.t + (A.cat === 'uav' ? 15 : 4);
      } else return this.nextTask(a);
    }
  }
  nextTask(a) {
    a.tr = 0;
    if (a.aam > 0 && this.s.t < a.end - 100) {
      const t = this.pickFor(a, a.x, a.y, 260);
      if (t) { a.tr = t.a; t.as = a.id; a.m = 'int'; return; }
      if (a.cap || a.man) { a.m = 'cap'; a.man = 0; if (a.tx === undefined) { a.tx = a.x; a.ty = a.y; } return; }
    }
    a.m = 'rtb';
  }
  pickFor(a, x, y, R) {
    const W = WING[a.wk];
    let best = null, bs = 0;
    for (const t of this.s.tr[a.s]) {
      if (t.st !== 'l' || t.q < 26 || t.dead || t.sh > .8 || (t.as && t.as !== a.id && this.air.has(t.as))) continue;
      const g = this.air.get(t.a);
      if (!g || !((W.pk[PKI[g.k]] || 0) > .02)) continue;
      const d = dist(x, y, t.x, t.y);
      if (d > (WT[t.k || 'uav'] > 1.5 || t.pr ? R : 55) || (this.e.side(t.x, t.y) === 1 - a.s && !t.pr)) continue;
      const v = WT[t.k || 'uav'] * (t.pr ? 3 : 1) * (1.3 - d / R) * (t.k === 'decoy' ? .25 : 1);
      if (v > bs) { bs = v; best = t; }
    }
    return best;
  }
  land(a, b) {
    const s = this.s, w = this.obj.get(a.w);
    if (w) {
      w.b = b.id;
      if (WING[w.k].aam) this.s.sd[a.s].ammo = Math.max(0, this.s.sd[a.s].ammo - Math.max(0, a.n * WING[w.k].aam - a.aam) * 1.6);
      w.svc.push({ n: a.n, t: s.t + Math.round((a.k === 'fighter' ? 100 : 110) * MIN * (1 - .1 * this.up(a.s, 'log')) * (b.hp < 60 ? 1.5 : 1)) });
    }
    this.gone(a);
  }
  /** Вылет: возвращает объект полёта. */
  takeoff(w, n, o) {
    const b = this.obj.get(w.b), W = WING[w.k];
    n = Math.min(n, w.rdy); w.rdy -= n;
    const a = this.spawn(W.kind, w.s, b.x, b.y, { w: w.id, wk: w.k, b: b.id, n, aam: (W.aam || 0) * n, end: this.s.t + W.end * MIN, ...o });
    this.fx.push({ k: 'takeoff', x: b.x, y: b.y, s: w.s, vis: 1 << w.s });
    return a;
  }
  release(a) {
    const s = this.s, R = s.raids.find(q => q.id === a.rd), W = WING[a.wk], n = Math.min(a.load ?? a.n * W.load, 40);
    const r = [Math.round(a.x), Math.round(a.y), ...a.rt.slice(2)];
    for (let i = 0; i < n; i++) this.launchOne('cruise', a.s, r, a.tg, a.rd, i, 1);
    if (R) R.ln += n;
    this.log(a.s, 's', 1, `${W.n}: пуск ${n} × ${this.armName(a.s, 'cruise', 1)}`, a.x, a.y);
  }
  launchOne(k, side, r, tg, rd, i, alt) {
    const km = kmU(r[1]), sp = AIR[k].cat === 'ball' ? 2 : 3.2;
    const back = (i * (k === 'uav' || k === 'decoy' ? 1.6 : 4)) / km, h = atan2(r[2] - r[0], r[1] - r[3]);
    const lat = ((i % 5) - 2) * sp / km + this.rr(-1, 1) / km;
    const x = r[0] - sin(h) * back + cos(h) * lat, y = r[1] + cos(h) * back + sin(h) * lat;
    const a = this.spawn(k, side, x, y, { r, tg, rd, dx: cos(h) * lat, dy: sin(h) * lat, ...(alt ? { al: 1 } : {}) });
    const D = this.s.sd[side]; D.k.sent++;
    this.fx.push({ k: 'spawn', a: k, x, y, s: side, vis: 1 << side });
    return a;
  }

  // ───────────────────────── перехват ─────────────────────────
  shoot(side, by, tg, v, pk, f, t) {
    const s = this.s, q = { id: s.id++, s: side, f, by: by.id, a: tg.id, x: by.x, y: by.y, ox: by.x, oy: by.y, x0: by.x, y0: by.y, v, pk: clamp(pk * (.6 + .4 * Math.min(1, t.q / 90)), .01, .97), t0: s.t };
    s.shots.push(q); s.sd[side].k.shots++;
    t.sh = 1 - (1 - (t.sh || 0)) * (1 - q.pk);
    this.fx.push({ k: 'launch', f, x: by.x, y: by.y, a: tg.id, id: q.id, by: by.id, s: side, vis: 1 << side });
    return q;
  }
  moveShots() {
    const s = this.s;
    let dirty = false;
    for (const t of s.tr[0]) t.sh = 0;
    for (const t of s.tr[1]) t.sh = 0;
    for (const u of s.units) u.ch = 0;
    for (const q of s.shots) {
      const a = this.air.get(q.a);
      q.ox = q.x; q.oy = q.y;
      if (!a) { q.end = 1; dirty = true; this.fx.push({ k: 'self', id: q.id, x: q.x, y: q.y, s: q.s, vis: 1 << q.s }); continue; }
      const u = q.v * TICK / kmU(q.y), dx = a.x - q.x, dy = a.y - q.y, d = Math.sqrt(dx * dx + dy * dy);
      if (d <= u * 1.05) { q.x = a.x; q.y = a.y; q.end = 1; dirty = true; this.meet(q, a); continue; }
      q.x += dx / d * u; q.y += dy / d * u;
      if (s.t - q.t0 > 80) { q.end = 1; dirty = true; continue; }
      const t = this.trk[q.s].get(q.a);
      if (t) t.sh = 1 - (1 - t.sh) * (1 - q.pk);
      if (q.f !== 'a') { const o = this.obj.get(q.by); if (o) o.ch++; }
    }
    if (dirty) s.shots = s.shots.filter(q => !q.end);
  }
  meet(q, a) {
    const by = this.obj.get(q.by) || this.air.get(q.by);
    if (this.r() < q.pk) { const n = this.fx.length; this.kill(a, by, q.f, q.s); if (this.fx[n]) this.fx[n].id = q.id; }
    else {
      const t = this.trk[q.s].get(a.id);
      this.fx.push({ k: 'miss', id: q.id, x: a.x, y: a.y, s: q.s, vis: 1 << q.s });
      if (t && (q.mn || t.cl && q.f !== 'g' && WT[a.k] > 2)) this.log(q.s, 'e', 1, `${q.mn && by ? `${by.nm}: промах по ${t.c}` : `Промах по цели ${t.c}`}, ${this.regName(this.e.reg(a.x, a.y))}`, a.x, a.y, a.id);
    }
  }
  /** Уничтожение воздушной цели. by — кто сбил, how: s ЗРК, a авиация, g пушки, n РЭБ/авария. */
  kill(a, by, how) {
    const s = this.s, A = AIR[a.k] || AIR.stray, foe = 1 - a.s, x = a.x, y = a.y, rg = this.e.reg(x, y);
    if (a.gone) return;
    this.fx.push({ k: how === 'n' ? 'crash' : 'kill', a: a.k, ac: a.id, x, y, s: foe, vis: a.w ? 3 : 1 << foe | (how === 'n' ? 0 : 1 << a.s) });
    if (a.s >= 0) {
      const K = s.sd[foe].k, g = A.cat === 'air' ? 'air' : a.k;
      if (K.kill[g] !== undefined) K.kill[g]++;
      K.by[how === 'n' ? 'E' : by && by.w ? 'A' : by && UNIT[by.k] ? UNIT[by.k].role : 'E']++;
      const t = this.trk[foe].get(a.id);
      const o = by && by.w ? this.obj.get(by.w) : by;
      if (o) { o.kl++; o.xp = (o.xp || 0) + 1; }
      if (t) {
        const nm = t.cl === 2 ? (t.k === 'decoy' ? 'имитатор' : low(AIR[t.k].n)) : t.cl ? low(CAT[A.cat]) : 'неизвестная цель';
        this.log(foe, 'e', 0, how === 'n' ? `${t.c} (${nm}) потерял управление и упал, ${this.regName(rg)}` : `${by ? by.nm || WING[by.wk]?.n : 'ПВО'}: ${t.c} (${nm}) сбит, ${this.regName(rg)}`, x, y);
        t.x = x; t.y = y; this.close(foe, t, how === 'n' ? 'n' : 'k');
      }
      if (rg) this.regEv(rg, how === 'n' ? `Цель подавлена РЭБ (${CAT[A.cat]})` : `Сбита цель: ${low(CAT[A.cat])}`, 0);
      const R = a.rd && s.raids.find(q => q.id === a.rd);
      if (R) { if (a.m !== 'str' && !a.w) R.ls++; }
      if (!a.w) s.sd[a.s].k.sentLost++;
      // память потерь: будущие маршруты обходят опасные места
      const H = s.sd[a.s].heat, j = this.rt.idx(x, y);
      if (how !== 'n') { H[j] = Math.min(9, (H[j] || 0) + 1); if (o && o.k && UNIT[o.k] && this.r() < .1) this.spot(o); }
      if (a.w) {
        const w = this.obj.get(a.w), lost = Math.min(a.n, 1 + (a.n > 1 && this.r() < .3 ? 1 : 0));
        if (w) { w.n -= lost; s.sd[a.s].k.lostP += lost; }
        this.log(a.s, 'e', 3, `Потерян самолёт ${WING[a.wk].n}, ${this.regName(rg) || 'над морем'}`, x, y);
        a.n -= lost;
        if (a.n > 0) { a.aam = Math.min(a.aam, a.n * (WING[a.wk].aam || 0)); if (a.m === 'str') { a.load = a.n * WING[a.wk].load; } else a.m = 'rtb'; a.gone = 0; return; }
      }
      if ((a.k === 'cruise' || a.k === 'ball') && rg && this.r() < .1) { s.reg[rg - 1].inf = Math.max(0, s.reg[rg - 1].inf - 1.5); this.regEv(rg, 'Падение обломков, повреждена инфраструктура', 1); }
    }
    this.gone(a);
  }

  /** Радиус поражения цели класса A для установки (км) по направлению на точку. */
  reachOf(u, A, x, y, cue) {
    const U = UNIT[u.k];
    let R = U.rng;
    if (A.alt === 0) R = Math.min(R, this.unitCover(u).low[this.e.ray(u.x, u.y, x, y)] * (cue ? 1.2 : 1));
    else if (A.alt === 1) R = Math.min(R, this.unitCover(u).mid[this.e.ray(u.x, u.y, x, y)]);
    if (A.cat === 'ball') R *= .5; else if (A.cat === 'air') R *= .62; else if (U.role !== 'G' && A.sig <= .62 && A.cat === 'uav') R *= .85;
    return R;
  }
  fireUnit(u) {
    const s = this.s, U = UNIT[u.k];
    if (!U.rng || u.st !== 'ok' || !u.on || u.md === 2 || u.rd <= 0 || u.hp < 25 || u.cd > s.t || u.ch >= U.ch) return;
    const k = kmU(u.y), mu = U.rng / k * 1.05;
    let best = null, bs = 0, bd = 0;
    for (const t of s.tr[u.s]) {
      if (t.st !== 'l' || t.q < 26 || t.dead) continue;
      const dx = t.x - u.x, dy = t.y - u.y;
      if (dx > mu || dx < -mu || dy > mu || dy < -mu) continue;
      const a = this.air.get(t.a);
      if (!a) continue;
      const A = AIR[a.k] || AIR.uav, p = U.pk[PKI[a.k] ?? 0];
      if (p < .02 || t.sh > (WT[a.k] > 3 ? .93 : .84)) continue;
      const d = dist(u.x, u.y, a.x, a.y);
      if (d > U.rng || d > this.reachOf(u, A, a.x, a.y, t.q > 60)) continue;
      const w = WT[t.k || 'uav'];
      if (t.k === 'decoy' && t.cl === 2 && !t.pr && U.role !== 'G') continue;
      const big = w > 2 || t.pr;
      if (u.md === 1 && !big) continue;
      if (U.role === 'L' && !big && (d > 48 || u.rd < U.ready * .45 || s.sd[u.s].ammo < 60)) continue;
      if (U.role === 'M' && !big && u.rd < U.ready * .3) continue;
      const v = w * p * (1 - t.sh) * (1.35 - .6 * d / U.rng) * (t.pr ? 3 : 1) * (t.as === u.id ? 6 : 1);
      if (v > bs) { bs = v; best = t; bd = d; }
    }
    if (!best) return;
    const a = this.air.get(best.a);
    this.fireAt(u, best, a, bd, Math.min(u.rd, WT[a.k] > 3 && U.role === 'L' ? 2 : 1));
  }
  /** Вероятность поражения цели a комплексом u с расстояния d км. */
  odds(u, a, d) {
    const U = UNIT[u.k];
    return U.pk[PKI[a.k] ?? 0] * (1 + .04 * this.up(u.s, 'pk')) * (1 + Math.min(.12, u.xp * .008)) * (1 - .22 * d / U.rng) * (1 - .22 * this.storm(a.x, a.y)) * (.7 + .3 * u.hp / 100);
  }
  /** Пуск n ракет (или очередь) по сопровождаемой цели. */
  fireAt(u, t, a, d, n, man) {
    const s = this.s, U = UNIT[u.k], pk = this.odds(u, a, d);
    for (let i = 0; i < n; i++) { const q = this.shoot(u.s, u, a, U.v, pk, U.role === 'G' ? 'g' : 's', t); if (man) { q.mn = 1; this.fx[this.fx.length - 1].man = 1; } }
    u.rd -= n; u.cd = s.t + (WT[a.k] > 2 ? U.cd || 3 : U.cd || { L: 9, M: 7, S: 6 }[U.role] || 7);
    if (u.rd <= 0) this.reload(u);
    if (this.r() < .035 * n) this.spot(u);
  }
  /** Почему комплекс u не может прямо сейчас стрелять по контакту t; пустая строка — может. */
  noFire(u, t) {
    const s = this.s, U = UNIT[u.k], a = t && this.air.get(t.a);
    if (!U?.rng) return 'Не ведёт огонь'; if (u.st === 'rel') return 'Перезаряжается'; if (u.st !== 'ok') return 'Не развёрнут'; if (!u.on) return 'Выключен'; if (u.hp < 25) return 'Повреждён';
    if (!a || t.dead) return 'Цель потеряна'; const A = AIR[a.k] || AIR.uav;
    if (U.pk[PKI[a.k] ?? 0] < .02) return 'Не поражает такие цели';
    const d = dist(u.x, u.y, a.x, a.y); if (d > U.rng) return 'Цель вне зоны'; if (d > this.reachOf(u, A, a.x, a.y, t.q > 60)) return 'Цель ниже радиогоризонта';
    if (t.st !== 'l' || t.q < 20) return 'Нет точного сопровождения'; if (u.rd <= 0) return 'Нет готовых ракет'; if (u.ch >= U.ch) return 'Каналы заняты'; if (u.cd > s.t) return 'Готовит следующий пуск';
    return '';
  }
  reload(u) {
    const s = this.s, U = UNIT[u.k], D = s.sd[u.s], need = U.ready - u.rd;
    if (need <= 0 || u.st !== 'ok') return false;
    const cost = need * U.sup;
    if (D.ammo < U.sup) { if (!u.wa || s.t - u.wa > 6 * HOUR) { u.wa = s.t; this.log(u.s, 's', 2, `${u.nm}: нет боекомплекта для перезарядки`, u.x, u.y, u.id); } return false; }
    const got = Math.min(need, Math.floor(D.ammo / U.sup));
    D.ammo -= Math.min(cost, got * U.sup); D.k.spent += got * U.sup;
    const near = s.sites.some(q => q.s === u.s && q.t === 'depot' && q.hp > 35 && dist(q.x, q.y, u.x, u.y) < 280);
    u.st = 'rel'; u.add = got; u.u = s.t + Math.round(U.rel * MIN * (near ? .75 : 1.1) * (1 - .1 * this.up(u.s, 'pk')) * (got / U.ready * .6 + .4));
    return true;
  }
  unitsStep() {
    const s = this.s;
    let dirty = false;
    for (const u of s.units) {
      if (u.hp <= 0) { dirty = true; continue; }
      if (u.st === 'ok') {
        if ((s.t + u.id) % 2 === 0) this.fireUnit(u);
        const U = UNIT[u.k];
        if (U.ready && u.st === 'ok' && u.rd < U.ready * .4 && (s.t + u.id) % 60 === 0 && !s.tr[u.s].some(t => t.st === 'l' && dist(t.x, t.y, u.x, u.y) < U.rng * 1.8)) this.reload(u);
      } else if (u.st === 'rel') { if (s.t >= u.u) { u.rd += u.add; u.st = 'ok'; } }
      else if (u.st === 'dep') { if (s.t >= u.u) { u.st = 'ok'; this.log(u.s, 's', 0, `${u.nm} развёрнут, ${this.where(u.x, u.y)}`, u.x, u.y, u.id); } }
      else if (u.st === 'move') this.moveUnit(u);
    }
    if (dirty) s.units = s.units.filter(u => { if (u.hp > 0) return true; this.obj.delete(u.id); return false; });
  }
  pathOf(o) { // путь перемещения: восстанавливается из конечных точек
    const m = o.mv, key = `${o.id}:${m.x0},${m.y0},${m.x},${m.y}`;
    let p = this.paths.get(o.id);
    if (p && p.key === key) return p;
    let q = [m.x0, m.y0, m.x, m.y], len = dist(m.x0, m.y0, m.x, m.y);
    if (m.m === 'rail') { const r = this.e.rail.route(m.x0, m.y0, m.x, m.y); if (r) { q = [m.x0, m.y0, ...r.p, m.x, m.y]; len = 0; for (let i = 2; i < q.length; i += 2) len += dist(q[i - 2], q[i - 1], q[i], q[i + 1]); } }
    const cum = [0];
    for (let i = 2; i < q.length; i += 2) cum.push(cum[cum.length - 1] + dist(q[i - 2], q[i - 1], q[i], q[i + 1]));
    p = { key, p: q, len: cum[cum.length - 1], cum }; void len;
    this.paths.set(o.id, p);
    return p;
  }
  at(p, d) { // точка пути на расстоянии d км (двоичный поиск)
    const c = p.cum; let a = 0, b = c.length - 1;
    if (d >= p.len) return [p.p[2 * b], p.p[2 * b + 1]];
    while (b - a > 1) { const m = (a + b) >> 1; if (c[m] <= d) a = m; else b = m; }
    const l = c[b] - c[a], t = l ? (d - c[a]) / l : 0;
    return [p.p[2 * a] + (p.p[2 * b] - p.p[2 * a]) * t, p.p[2 * a + 1] + (p.p[2 * b + 1] - p.p[2 * a + 1]) * t];
  }
  moveUnit(u) {
    const U = UNIT[u.k], m = u.mv, p = this.pathOf(u);
    if (this.s.t < u.u) return; // свёртывание
    m.d += (m.m === 'air' ? 620 : m.m === 'rail' ? 85 : U.spd) * TH * (1 + .15 * this.up(u.s, 'log')) * (m.m === 'road' ? 1 - .3 * this.storm(u.x, u.y) : 1);
    const q = this.at(p, m.d);
    u.ox = u.x; u.oy = u.y; u.x = q[0]; u.y = q[1];
    if (m.d >= p.len) {
      u.x = m.x; u.y = m.y; u.ox = u.x; u.oy = u.y; u.mv = null; u.st = 'dep'; u.u = this.s.t + U.dep * MIN; this.paths.delete(u.id);
      u.reg = this.e.reg(u.x, u.y) || u.reg; u.cid = this.e.nearCity(u.x, u.y).id;
    }
  }

  // ───────────────────────── удары и повреждения ─────────────────────────
  impact(a) {
    const s = this.s, A = AIR[a.k], foe = 1 - a.s, o = this.obj.get(a.tg), rg = this.e.reg(a.x, a.y), R = a.rd && s.raids.find(q => q.id === a.rd);
    const t = this.trk[foe].get(a.id);
    const K = s.sd[foe].k; if (a.k !== 'decoy') K.leak++;
    let p = A.acc * (1 + .05 * this.up(a.s, 'str')) * (1 - .22 * this.storm(a.x, a.y)), hit = false;
    const g = rg && s.reg[rg - 1];
    if (g && g.bl > s.t) p *= .85;
    for (const u of s.units) if (u.s === foe && UNIT[u.k].ew && u.st === 'ok' && u.on && dist(u.x, u.y, a.x, a.y) < UNIT[u.k].ew) { p *= a.k === 'ball' ? .96 : .84; break; }
    if (o && a.k !== 'decoy') {
      const moved = o.st !== undefined && dist(o.x, o.y, a.x, a.y) > 3;
      if (!moved && this.r() < p) { hit = true; this.damage(o, A.dmg * this.rr(.75, 1.25), a.s, R); }
    }
    this.fx.push({ k: 'impact', a: a.k, x: a.x + (hit ? 0 : this.rr(-60, 60)), y: a.y + (hit ? 0 : this.rr(-60, 60)), hit, s: foe, vis: 3 });
    if (g) { g.hit = s.t; g.inf = Math.max(0, g.inf - (hit ? A.dmg * .16 : .25)); }
    if (R) { if (hit) { R.ht++; s.sd[a.s].k.hits++; } else R.ms = (R.ms || 0) + 1; }
    if (!hit && t && a.k !== 'decoy') this.log(foe, 'h', 1, `${t.c}: падение вне цели, ${this.regName(rg)}`, a.x, a.y);
    if (t) { t.x = a.x; t.y = a.y; this.close(foe, t, hit ? 'i' : 'm'); }
    this.gone(a);
  }
  damage(o, dmg, by, R) {
    const s = this.s;
    if (o.t) { // стационарный объект
      const T = SITE[o.t], d = dmg / T.hard, st0 = level(o.hp), was = o.hp;
      if (was <= 0) return;
      o.hp = Math.max(0, o.hp - d); o.fire = s.t + Math.round(this.rr(1.5, 5) * HOUR);
      const st1 = level(o.hp), K = s.sd[1 - o.s].k;
      K.dmg += was - o.hp; s.sd[o.s].k.taken += was - o.hp;
      if (R) R.dm += was - o.hp;
      if (st1 !== st0 || !(o.lm > s.t - 6 * MIN)) {
        o.lm = s.t;
        this.log(o.s, 'h', st1 === 0 ? 3 : 2, `${this.siteName(o)} ${st1 === 0 ? 'уничтожен' : st1 === 1 ? 'в критическом состоянии' : st1 === 2 ? 'повреждён' : 'получил попадание'}, ${this.where(o.x, o.y)}`, o.x, o.y, o.id);
        this.regEv(o.reg, `${this.siteName(o)}: ${st1 === 0 ? 'уничтожен' : 'попадание, состояние ' + Math.round(o.hp) + '%'}`, st1 === 0 ? 3 : 2);
      }
      if (st1 === 0 && st0 !== 0) K.sites++;
      if (this.r() < .65) { o.kn = 1; o.kh = o.hp; o.kt = s.t; }
      if (o.t === 'airfield') for (const w of s.wings) if (w.b === o.id && w.rdy > 0 && this.r() < dmg / 95) {
        const n = Math.min(w.rdy, 1 + (dmg > 25 && this.r() < .4 ? 1 : 0)); w.rdy -= n; w.n -= n; s.sd[o.s].k.lostP += n;
        this.log(o.s, 'h', 3, `На аэродроме «${o.nm}» потерян самолёт ${WING[w.k].n}`, o.x, o.y, o.id);
      }
      if (o.t === 'depot') { const l = Math.min(s.sd[o.s].ammo * .02 * dmg / 10, 40); s.sd[o.s].ammo -= l; }
      this.refreshPower();
    } else if (o.k) { // техника
      const d = dmg * 2.1 / (UNIT[o.k].role === 'L' ? 1.35 : 1);
      o.hp = Math.max(0, o.hp - d);
      if (R) R.dm += d * .5;
      if (o.hp <= 0) {
        s.sd[o.s].k.lostU++; this.obj.delete(o.id);
        this.log(o.s, 'h', 3, `Потеряна техника: ${o.nm}, ${this.where(o.x, o.y)}`, o.x, o.y);
        this.log(by, 'h', 1, `Подтверждено поражение: ${UNIT[o.k].n}, ${this.where(o.x, o.y)}`, o.x, o.y);
        this.regEv(o.reg, `Потеряна техника: ${UNIT[o.k].n}`, 3);
      } else this.log(o.s, 'h', 2, `${o.nm} повреждён (${Math.round(o.hp)}%), ${this.where(o.x, o.y)}`, o.x, o.y, o.id);
    }
  }
  refreshPower() {
    const s = this.s;
    this.pwr.forEach((l, i) => {
      let p = 0;
      for (const [q, w] of l) p += w * clamp((q.hp - 8) / 72, 0, 1);
      const g = s.reg[i];
      g.pw = Math.round(clamp(p * 100 * (.55 + .45 * Math.min(1, g.inf / 70)) + (g.pr > s.t ? 18 : 0) - (g.blk > s.t ? 45 : 0), 0, 100));
    });
  }
  /** Оперативный потенциал стороны, %. */
  pot(side) {
    let a = 0, b = 0;
    for (const q of this.s.sites) if (q.s === side) { const v = SITE[q.t].val; b += v; a += v * clamp(q.hp / 80, 0, 1); }
    // потери складываются нелинейно: чем больше объектов выбито, тем хуже работает вся система
    const x = b ? a / b : 0; return x * Math.sqrt(x) * 100;
  }
  energy(side) {
    let a = 0, b = 0;
    this.e.regions.forEach((R, i) => { if (R.side === side) { a += this.s.reg[i].pw * this.e.pop[i]; b += this.e.pop[i]; } });
    return a / b;
  }
  /** Контроль неба над регионом, %: перекрытие своими ЗРК минус активность противника. */
  sky(id) {
    const R = this.e.regions[id - 1], s = this.s, side = R.side;
    let c = 0;
    for (const u of s.units) {
      const U = UNIT[u.k];
      if (u.s !== side || !U.rng || u.st === 'move' || u.st === 'dep' || u.hp < 25) continue;
      const d = dist(u.x, u.y, R.lx, R.ly), w = { L: 24, M: 26, S: 17, G: 10 }[U.role], r = U.rng + 45;
      if (d < r * 1.5) c += w * clamp(1.5 - d / r, 0, 1) * (u.rd > 0 ? 1 : .4);
    }
    for (const w of s.wings) if (w.s === side && WING[w.k].role === 'F') { const b = this.obj.get(w.b), d = b ? dist(b.x, b.y, R.lx, R.ly) : 1e9; if (b && b.hp > 35 && d < 650) c += 9 * (1 - d / 700) * w.rdy / WING[w.k].size; }
    for (const q of s.sites) if (q.s === side && q.t === 'radar' && q.hp > 35) { const d = dist(q.x, q.y, R.lx, R.ly); if (d < 350) c += 11 * (1 - d / 380); }
    let foe = 0;
    for (const t of s.tr[side]) if (t.rg === id) foe += 7;
    return Math.round(clamp(22 + 78 * c / (c + 42) - Math.min(45, foe) - (s.reg[id - 1].hit > s.t - 4 * HOUR && s.reg[id - 1].hit ? 8 : 0), 3, 99));
  }

  // ───────────────────────── операции ─────────────────────────
  /** Поле стоимости маршрутов стороны side с учётом известной ей ПВО. */
  threatField(side, seed = 0, wild = 0, style = 'evade') {
    // кэш живёт в пределах одной команды или одного предпросмотра, чтобы не влиять на ход партии
    const s = this.s, key = `${side}|${style}|${seed}|${wild}`, C = this.fc, old = C.get(key);
    if (old) return old;
    const th = [];
    if (style !== 'direct') {
      for (const u of s.units) if (u.s !== side && u.kn && s.t - u.kn < 40 * HOUR) { const U = UNIT[u.k], r = U.role === 'E' ? 50 : Math.min(U.rng, 52) * 1.05; if (r) th.push({ x: u.kx, y: u.ky, r: r + 8, k: { L: 3, M: 3.2, S: 2, G: 1, E: 1.2, R: .4 }[U.role] }); }
      for (const q of s.sites) if (q.s !== side && q.kn && q.t === 'radar' && q.kh > 30) th.push({ x: q.x, y: q.y, r: 70, k: .5 });
    }
    const F = { t: s.t, f: this.rt.field(side, th, style === 'direct' ? null : s.sd[side].heat, seed, wild).slice(), p: new Map() };
    C.set(key, F);
    if (C.size > 5) C.delete(C.keys().next().value);
    return F;
  }
  /** Маршрут по полю угроз (с кэшем): {p, km, risk, alien}. */
  routeOn(F, ax, ay, bx, by) {
    const k = `${ax},${ay},${bx},${by}`;
    let r = F.p.get(k);
    if (!r) F.p.set(k, r = this.rt.path(ax, ay, bx, by, F.f));
    return r;
  }
  /** Базы, которые могут применить средство k (в том числе скрытые площадки). */
  bases(side, k) {
    const s = this.s, out = [];
    for (const q of s.sites) {
      if (q.s !== side || q.hp < 35 || q.cool > s.t) continue;
      if (q.t === 'uav' && ['uav', 'decoy', 'jet', 'recon'].includes(k)) out.push({ id: q.id, x: q.x, y: q.y, o: q, cap: { uav: 14, decoy: 12, jet: 6, recon: 3 }[k] });
      if (q.t === 'missile' && (k === 'cruise' || k === 'ball')) out.push({ id: q.id, x: q.x, y: q.y, o: q, cap: k === 'ball' ? 4 : 8 });
      if (q.t === 'airfield' && k === 'cruise') { const w = s.wings.filter(w => w.b === q.id && WING[w.k].role === 'A' && w.rdy > 0); if (w.length) out.push({ id: q.id, x: q.x, y: q.y, o: q, air: 1, cap: w.reduce((m, w) => m + w.rdy * WING[w.k].load, 0) }); }
    }
    if (k === 'uav') for (const c of s.cov) if (c.s === side && c.rdy <= s.t && c.n > 0) out.push({ id: c.id, x: c.x, y: c.y, o: c, cap: c.n, cov: 1, max: 1000 });
    return out;
  }
  /**
   * План удара: {tg, mix:{uav,…}, style}. Возвращает волны с маршрутами или {err}.
   * Не меняет состояние — используется и для предпросмотра (pv: отдельный кэш маршрутов).
   */
  planRaid(side, tgId, mix, style = 'evade', seed = 1, pv = false) {
    const s = this.s, o = this.obj.get(tgId);
    if (pv) this.fc = this.pv && this.pv.t === s.t ? this.pv.m : (this.pv = { t: s.t, m: new Map() }).m;
    if (!o || o.s === side) return { err: 'Цель не выбрана' };
    const X = o.t ? o.x : o.kx, Y = o.t ? o.y : o.ky, W = [], used = new Map();
    let total = 0, slow = 0;
    for (const k of ARM_KEYS) {
      let n = mix[k] | 0;
      if (!n || k === 'recon') continue;
      const cand = this.bases(side, k).map(b => ({ ...b, d: dist(b.x, b.y, X, Y) })).filter(b => b.d < Math.min(AIR[k].range, b.max || 1e9) * .97).sort((a, b) => a.d + (a.cov ? -400 : 0) - b.d - (b.cov ? -400 : 0));
      if (!cand.length) return { err: `${this.armName(side, k)}: нет исправной базы в радиусе ${AIR[k].range} км`, k };
      let parts = 0;
      for (const b of cand) {
        if (n <= 0 || parts > 3) break;
        const m = Math.min(n, b.cap - (used.get(b.id + k) || 0));
        if (m <= 0) continue;
        let r;
        if (k === 'ball') r = { p: [b.x, b.y, X, Y], km: b.d, risk: 0, alien: 0 };
        else {
          r = this.routeOn(this.threatField(side, seed + parts % 2 * 17, style === 'wide' ? .9 : style === 'direct' ? .05 : .3, style), b.x, b.y, Math.round(X), Math.round(Y));
          if (r.alien > 90) continue;
          if (r.km > AIR[k].range * (b.cov ? 1.05 : 1.12)) continue;
        }
        used.set(b.id + k, (used.get(b.id + k) || 0) + m);
        const w = { k, n: m, b: b.id, r: r.p, km: Math.round(r.km), risk: Math.round(r.risk), min: Math.round(r.km / AIR[k].v * 60), air: b.air || 0, cov: b.cov || 0 };
        if (b.air) w.min += 25;
        W.push(w); n -= m; parts++; total += m;
        slow = Math.max(slow, w.min);
      }
      if (n > 0 && !parts) return { err: `${this.armName(side, k)}: маршрут невозможен — слишком далеко или через воздушное пространство третьих стран`, k };
      if (n > 0) return { err: `${this.armName(side, k)}: базы могут выпустить только ${mix[k] - n}`, k, max: mix[k] - n };
    }
    if (!total) return { err: 'Не выбраны средства поражения' };
    return { w: W, total, min: slow, x: X, y: Y, risk: W.reduce((m, w) => m + w.risk * w.n, 0) / total };
  }
  raidsStep() {
    const s = this.s;
    if (s.jobs?.length) runJob(this, s.jobs.shift());
    for (const R of s.raids) {
      if (R.st === 'end') continue;
      for (const w of R.w) if (!w.dn && s.t >= w.t) {
        w.dn = 1;
        const b = this.obj.get(w.b), D = s.sd[R.s];
        if (!b || (b.t && b.hp < 20)) { D.st[w.k] += w.n; this.log(R.s, 's', 2, `Операция «${R.nm}»: волна отменена, база выведена из строя`); continue; }
        if (w.air) {
          let n = w.n;
          for (const q of s.wings) if (q.b === b.id && WING[q.k].role === 'A' && q.rdy > 0 && n > 0) {
            const L = WING[q.k].load, m = Math.min(q.rdy, Math.ceil(n / L)), rel = this.relPoint(R.s, b, w.r);
            this.takeoff(q, m, { m: 'str', r: [b.x, b.y, rel[0], rel[1]], i: 1, rt: w.r, tg: R.tg, rd: R.id, load: Math.min(n, m * L) }); n -= m * L;
          }
          if (n > 0) D.st.cruise += n;
        } else {
          for (let i = 0; i < w.n; i++) this.launchOne(w.k, R.s, w.r, R.tg, R.id, i);
          R.ln += w.n;
          if (b.t) b.cool = s.t + (b.t === 'missile' ? 2.5 : 1.2) * HOUR;
          else {
            b.n -= w.n;
            // постоянная площадка пополняется, обычная после последнего пуска сворачивается
            if (b.per && b.n <= 0) { b.n = 6; b.rdy = s.t + 7 * HOUR; }
            if (b.n <= 0) b.dead = 1; else { this.log(1 - R.s, 'v', 2, `Пуск БПЛА с нашей территории: ${this.regName(b.reg)}. Площадка ещё действует, нужна контрразведка`, b.x, b.y); this.regEv(b.reg, 'Пуск БПЛА со скрытой площадки', 2); if (this.r() < .3) this.findCovert(b); }
          }
          if (w.cov) this.log(R.s, 's', 1, `Скрытая площадка «${b.nm}»: пуск ${w.n} БПЛА`, b.x, b.y);
          if (this.r() < .4 && b.t && !b.kn) { b.kn = 1; b.kh = b.hp; b.kt = s.t; this.log(1 - R.s, 'd', 1, `По трассам пусков вскрыт ${this.siteName(b)}, ${this.where(b.x, b.y)}`, b.x, b.y, b.id); }
        }
      }
      if (R.w.every(w => w.dn) && !s.air.some(a => a.rd === R.id)) {
        R.st = 'end'; R.t1 = s.t;
        const o = this.obj.get(R.tg);
        this.log(R.s, 's', R.ht ? 1 : 0, `Операция «${R.nm}» завершена: запущено ${R.ln}, потеряно ${R.ls}, попаданий ${R.ht}${o && o.t && o.kt >= R.t0 ? `, цель: ${levelName(o.kh)}` : ''}`, R.x, R.y);
        this.fx.push({ k: 'raidend', s: R.s, id: R.id, vis: 1 << R.s });
      }
    }
    if (s.raids.length > 60) s.raids = s.raids.filter((R, i) => R.st !== 'end' || i > s.raids.length - 40);
    if (s.cov.some(c => c.dead)) { for (const c of s.cov) if (c.dead) this.obj.delete(c.id); s.cov = s.cov.filter(c => !c.dead); }
  }
  /** Рубеж пуска ракет самолётами: над своей территорией, не ближе ~90 км к линии соприкосновения. */
  relPoint(side, b, r) {
    const X = r[2], Y = r[3], D = dist(b.x, b.y, X, Y);
    let best = [b.x + 60, b.y - 60];
    for (let d = 25; d < Math.min(420, D); d += 25) {
      const x = b.x + (X - b.x) * d / D, y = b.y + (Y - b.y) * d / D;
      if (this.e.side(x, y) !== side || this.e.toFront(x, y) < 90) break;
      best = [x, y];
    }
    return best;
  }
  tipCovert(side, c) {
    const R = this.e.regions, near = R.filter(r => r.side === side && r.id !== c.reg).sort((a, b) => dist(a.lx, a.ly, c.x, c.y) - dist(b.lx, b.ly, c.x, c.y)).slice(0, 7), l = [c.reg];
    while (l.length < 3 && near.length) l.push(near.splice(Math.floor(this.r() * near.length), 1)[0].id);
    l.sort((a, b) => a - b); for (const id of l) this.regEv(id, 'Агентурные данные: возможна скрытая площадка', 1);
    this.log(side, 'v', 2, `Агентурные данные: в одном из регионов готовят пуск БПЛА. ${l.map(id => this.regName(id)).join(', ')}`, R[l[0] - 1].lx, R[l[0] - 1].ly);
    this.fx.push({ k: 'msg', s: side, m: `Скрытую площадку готовят в одном из регионов: ${l.map(id => this.regName(id)).join(', ')}. Начните там контрразведку.`, n: 'Агентурные данные', vis: 1 << side });
  }
  findCovert(c) {
    if (c.dead) return;
    c.dead = 1;
    const foe = 1 - c.s, D = this.s.sd[foe]; D.k.cov++;
    this.log(foe, 'v', 1, `Контрразведка ликвидировала скрытую пусковую площадку, ${this.regName(c.reg)}`, c.x, c.y);
    this.log(c.s, 'v', 2, `Скрытая площадка «${c.nm}» раскрыта, ${this.regName(c.reg)}`, c.x, c.y);
    this.regEv(c.reg, 'Обнаружена скрытая пусковая площадка', 2);
  }

  // ───────────────────────── экономика ─────────────────────────
  econ() { // каждые 5 минут
    const s = this.s, dt = 1 / 12;
    this.refreshPower();
    for (const side of [0, 1]) {
      const D = s.sd[side], L = 1 + .09 * this.up(side, 'log'), I = this.income(side);
      D.budget = Math.min(9999, D.budget + I.budget * dt); D.ammo = Math.min(3000, D.ammo + I.ammo * dt); D.cp = Math.min(60, D.cp + I.cp * dt); D.sp = Math.min(400, D.sp + I.sp * dt);
      // производство средств поражения
      const W = ARM_KEYS.reduce((m, k) => m + (D.prod[k] || 0), 0) || 1;
      for (const k of ARM_KEYS) {
        D.pp[k] += I.pp * dt * (D.prod[k] || 0) / W;
        const c = ARMS[k].pp * (1 - .08 * this.up(side, 'str'));
        while (D.pp[k] >= c) { D.pp[k] -= c; if (D.st[k] < 400) D.st[k]++; }
      }
      this.repair(side, dt, L);
    }
    for (const g of s.reg) if (g.inf < 100) g.inf = Math.min(100, g.inf + .55 * dt * (g.pr > s.t ? 2 : 1));
    for (const w of s.wings) { for (const q of w.svc) if (q.t <= s.t) { w.rdy += q.n; q.n = 0; } if (w.svc.length) w.svc = w.svc.filter(q => q.n > 0); }
  }
  income(side) {
    const s = this.s, D = s.sd[side], L = (1 + .09 * this.up(side, 'log')) * D.inc;
    let fac = 0, hq = 0, dep = 0, reg = 0, rw = 0;
    for (const q of s.sites) if (q.s === side) {
      const h = clamp((q.hp - 5) / 75, 0, 1), pw = .4 + .6 * s.reg[q.reg - 1].pw / 100;
      if (q.t === 'factory') fac += h * pw; else if (q.t === 'hq') hq += h; else if (q.t === 'depot') dep += h;
    }
    this.e.regions.forEach((R, i) => {
      if (R.side !== side) return;
      const w = Math.sqrt(this.e.pop[i] + 2e5), g = s.reg[i];
      rw += w; reg += w * (.35 + .65 * g.pw / 100) * (.4 + .6 * g.inf / 100) * (g.bl > s.t ? .8 : 1);
    });
    return { budget: (3.2 + 5.2 * reg / rw + .3 * fac) * L, ammo: (.33 * fac + .22 * dep) * L, pp: 1.65 * fac * L, cp: (.35 + .15 * hq), sp: 1.05, reg: reg / rw };
  }
  repair(side, dt, L) {
    const s = this.s, D = s.sd[side];
    const l = s.sites.filter(q => q.s === side && q.hp < 100 && (D.auto.rep || q.rp)).sort((a, b) => (b.rp * 1e3 + SITE[b.t].val * (b.hp < 70 ? 2 : 1) * (110 - b.hp)) - (a.rp * 1e3 + SITE[a.t].val * (a.hp < 70 ? 2 : 1) * (110 - a.hp)) || a.id - b.id);
    let c = D.crews;
    for (const q of s.sites) if (q.s === side) q.cr = 0;
    for (const q of l) {
      if (c <= 0) break;
      const n = Math.min(c, q.rp ? 3 : 2), v = Math.min(100 - q.hp, n * (q.hp <= 0 ? .6 : 1.1) * L * dt * (q.boost > s.t ? 3 : 1)), cost = v * .42;
      if (D.budget < cost) break;
      D.budget -= cost; c -= n; q.cr = n;
      const was = q.hp; q.hp = Math.min(100, q.hp + v);
      if (was < 70 && q.hp >= 70) this.log(side, 's', 0, `${this.siteName(q)} восстановлен до рабочего состояния`, q.x, q.y, q.id);
      if (q.hp >= 100) q.rp = 0;
    }
    for (const u of s.units) if (u.s === side && u.hp < 100 && u.hp > 0 && u.st === 'ok') u.hp = Math.min(100, u.hp + 3.5 * L * dt);
  }
  hourly() {
    const s = this.s;
    for (const side of [0, 1]) {
      const D = s.sd[side];
      D.ts.push([Math.round(this.hour), +this.pot(side).toFixed(1), Math.round(this.energy(side)), Math.round(D.budget), Math.round(D.ammo)]);
      if (D.ts.length > 400) D.ts.splice(0, 80);
      for (const k in D.heat) { D.heat[k] *= .975; if (D.heat[k] < .2) delete D.heat[k]; }
      // эшелоны из тыловых регионов
      if (s.trains.filter(q => q.s === side).length < 7 && this.r() < .42) this.dispatch(side);
      // контрразведка
      for (const c of s.cov) if (c.s !== side) {
        const g = s.reg[c.reg - 1];
        // агентурные данные: три возможных региона, один из них верный
        if (!c.tip && s.t - c.t0 > 1.5 * HOUR) { c.tip = 1; if (c.per || this.r() < .65) this.tipCovert(side, c); }
        if (this.r() < .012 + (g.ci > s.t ? .16 : 0) + (D.auto.ci ? .012 : 0)) this.findCovert(c);
      }
    }
    if (s.opt.wx) {
      for (const w of s.wx) { const d = this.e.D.box; if (s.t > w.t1 || w.x > d.x1 + w.rx || w.y < d.y0 - w.ry || w.y > d.y1 + w.ry) Object.assign(w, newStorm(this.e, s, () => this.r(), this.r() < .55), { id: w.id }); }
    }
    // помехи и ложные отметки
    for (const side of [0, 1]) {
      const n = s.units.filter(u => u.s !== side && UNIT[u.k].ew && u.st === 'ok').length;
      if (this.r() < .16 + n * .05) {
        const R = this.e.regions.filter(q => q.side === side), g = R[Math.floor(this.r() * R.length)], st = s.wx.find(w => this.e.side(w.x, w.y) === side && this.r() < .6);
        const x = st ? st.x + this.rr(-.5, .5) * st.rx : g.lx, y = st ? st.y + this.rr(-.5, .5) * st.ry : g.ly;
        for (let i = 0, m = 1 + Math.floor(this.r() * 3); i < m; i++) this.spawn('ghost', -1, x + this.rr(-1, 1) * 900, y + this.rr(-1, 1) * 900, { h: this.r() * TAU, sp: this.rr(60, 190), sig: .42, end: s.t + Math.floor(this.rr(8, 26) * MIN) });
      }
    }
    if (this.r() < .12) { const l = this.e.front, p = l[Math.floor(this.r() * l.length)]; this.spawn('stray', -1, p[0], p[1], { h: this.r() * TAU, end: s.t + 90 * MIN }); }
  }
  dispatch(side, from) {
    const s = this.s, H = s.sites.filter(q => q.s === side && (q.t === 'hub' || q.t === 'factory') && q.hp > 30), D = s.sites.filter(q => q.s === side && (q.t === 'depot' || q.t === 'hub') && q.hp > 20);
    if (!H.length || D.length < 2) return null;
    const a = from || H[Math.floor(this.r() * H.length)];
    const F = q => this.e.frontKm[q.reg - 1];
    const to = D.filter(q => q.id !== a.id && dist(q.x, q.y, a.x, a.y) > 90 && dist(q.x, q.y, a.x, a.y) < 3600).sort((p, q) => (F(p) + dist(p.x, p.y, a.x, a.y) * .5) - (F(q) + dist(q.x, q.y, a.x, a.y) * .5)).slice(0, 5);
    if (!to.length) return null;
    const b = to[Math.floor(this.r() * to.length)], rt = this.e.rail.route(a.x, a.y, b.x, b.y);
    if (!rt || rt.len > 4600) return null;
    const k = this.r() < .6 ? 'ammo' : 'budget';
    const T = { id: s.id++, s: side, a: a.id, b: b.id, x: a.x, y: a.y, ox: a.x, oy: a.y, h: 0, c: k, v: Math.round((k === 'ammo' ? 34 : 26) * (.8 + rt.len / 2600) * this.rr(.8, 1.2)), mv: { x0: a.x, y0: a.y, x: b.x, y: b.y, m: 'rail', d: 0 } };
    s.trains.push(T);
    return T;
  }
  trainsStep() {
    const s = this.s;
    let dirty = false;
    for (const T of s.trains) {
      const p = this.pathOf(T), g = this.e.reg(T.x, T.y), inf = g ? s.reg[g - 1].inf : 100;
      T.ox = T.x; T.oy = T.y;
      if (T.stop > s.t) continue;
      T.mv.d += 82 * TH * (.45 + .55 * inf / 100) * (1 + .15 * this.up(T.s, 'log'));
      const q = this.at(p, T.mv.d);
      if (q[0] !== T.x || q[1] !== T.y) T.h = atan2(q[0] - T.x, T.y - q[1]);
      T.x = q[0]; T.y = q[1];
      if (T.mv.d >= p.len) {
        T.end = 1; dirty = true;
        const D = s.sd[T.s]; D[T.c] += T.v; D.k.trains++;
        this.log(T.s, 's', 0, `Эшелон прибыл: ${T.c === 'ammo' ? 'боекомплект' : 'материалы'} +${T.v}, ${this.where(T.x, T.y)}`, T.x, T.y);
        this.regEv(this.obj.get(T.b)?.reg, `Прибыл эшелон (+${T.v})`, 0);
        this.paths.delete(T.id);
      }
    }
    if (dirty) s.trains = s.trains.filter(T => !T.end);
  }
  orders() {
    const s = this.s;
    let dirty = false;
    for (const o of s.ord) if (s.t >= o.t) {
      dirty = true; o.end = 1;
      if (o.k === 'w') {
        let b = this.obj.get(o.b);
        if (!b || b.hp < 35) b = s.sites.find(q => q.s === o.s && q.t === 'airfield' && q.hp >= 35) || b;
        if (!b) continue;
        const w = addWing(this.e, s, o.s, o.key, b); this.obj.set(w.id, w);
        this.log(o.s, 's', 1, `Прибыла ${w.nm}, аэродром «${b.nm}»`, b.x, b.y, b.id);
      } else {
        const u = addUnit(this.e, s, o.s, o.key, o.x, o.y, unitName(s, o.s, o.key)); this.obj.set(u.id, u);
        u.st = 'dep'; u.u = s.t + UNIT[o.key].dep * MIN;
        this.log(o.s, 's', 1, `Прибыло подразделение: ${u.nm}, ${this.where(u.x, u.y)}`, u.x, u.y, u.id);
        this.regEv(u.reg, `Развёрнуто подразделение ${UNIT[o.key].n}`, 0);
      }
    }
    if (dirty) s.ord = s.ord.filter(o => !o.end);
  }
  /** Воздушная тревога по регионам — по собственной картине стороны. */
  alarms() {
    const s = this.s, on = new Uint8Array(s.reg.length + 1);
    for (const side of [0, 1]) for (const t of s.tr[side]) {
      if (t.cl < 1 || t.dead || t.k === 'awacs') continue;
      const A = AIR[t.k] || AIR.uav, lvl = A.cat === 'ball' ? 3 : A.cat === 'cruise' ? 2 : 1, n = A.cat === 'ball' ? 14 : 9, T = A.cat === 'ball' ? 60 : A.cat === 'cruise' ? 150 : A.cat === 'air' ? 30 : 420;
      for (let i = 0; i <= n; i++) {
        const g = this.e.reg(t.x + t.vx * T * i / n, t.y + t.vy * T * i / n);
        if (g && this.e.regions[g - 1].side === side && on[g] < lvl) on[g] = lvl;
      }
    }
    s.reg.forEach((g, i) => {
      const side = this.e.regions[i].side, v = on[i + 1];
      if (v && !g.al) { g.at = s.t; this.fx.push({ k: 'alarm', s: side, id: i + 1, vis: 1 << side }); if (v > 1) this.regEv(i + 1, 'Воздушная тревога', 1); }
      if (!v && g.al && s.t - (g.at || 0) > 120) this.fx.push({ k: 'clear', s: side, id: i + 1, vis: 1 << side });
      g.al = v;
    });
  }

  // ───────────────────────── шаг ─────────────────────────
  step() {
    const s = this.s;
    if (s.over) return;
    s.t++;
    const t = s.t;
    this.moveAir();
    this.moveShots();
    this.moveTracks(0); this.moveTracks(1); this.trDirty = false;
    if (t % 4 === 0) { this.detect(0); this.detect(1); }
    this.unitsStep();
    this.trainsStep();
    if (t % 6 === 0) this.raidsStep();
    if (t % 12 === 0) {
      this.ewStep(); this.orders(); this.alarms();
      for (const w of s.wx) { w.x += w.vx; w.y += w.vy; w.rot += .0002; }
      runScript(this);
    }
    if (t % 60 === 0) this.econ();
    if (t % 24 === 0) aiStep(this, (t / 24) % 2);
    if (t % HOUR === 0) { this.hourly(); if (s.opt.ev) eventsHour(this); }
    for (const c of s.ch) if (t >= c.t1) { applyChoice(this, c, choiceDefault(c)); }
    if (t % 60 === 0) checkGoals(this);
  }

  // ───────────────────────── команды ─────────────────────────
  /** Выполняет команду стороны c.s. Возвращает {ok:1} или {err}. */
  cmd(c) {
    const f = CMD[c.k];
    if (!f) return { err: 'Неизвестная команда' };
    if (this.s.over && !c.k.startsWith('sb')) return { err: 'Партия завершена' };
    this.fc = new Map();
    return f(this, this.s.sd[c.s], c, c.s) || { ok: 1 };
  }
  pay(D, c) {
    if (this.s.opt.free) return null;
    const N = { budget: 'бюджета', ammo: 'боекомплекта', cp: 'командных очков', sp: 'особого ресурса' };
    for (const k in c) if (c[k] && D[k] < c[k]) return { err: `Не хватает ${N[k]}: нужно ${c[k]}, есть ${Math.floor(D[k])}` };
    for (const k in c) if (c[k]) D[k] -= c[k];
    return null;
  }
  etaOf(side, key, x, y) {
    let m = 900;
    for (const q of this.s.sites) if (q.s === side && q.t === 'hub' && q.hp > 35) m = Math.min(m, dist(q.x, q.y, x, y));
    return (UNIT[key] || WING[key]).eta * (1 + m / 900) * (1 - .1 * this.up(side, 'log'));
  }
}

export const level = hp => hp <= 0 ? 0 : hp < 35 ? 1 : hp < 70 ? 2 : 3;
export const LEVELS = ['Уничтожен', 'Критический', 'Повреждён', 'Работает'];
export const levelName = hp => ['уничтожена', 'критическое состояние', 'повреждена', 'работоспособна'][level(hp)];
export function course(h) { const d = ((h / TAU * 360) % 360 + 360) % 360; return `${String(Math.round(d)).padStart(3, '0')}°\u00a0${['С', 'СВ', 'В', 'ЮВ', 'Ю', 'ЮЗ', 'З', 'СЗ'][Math.round(d / 45) % 8]}`; }

/** Ближайшая к точке суша стороны side в пределах 7 км (или null). */
export function snap(S, x, y, side) {
  x = Math.round(x); y = Math.round(y);
  if (S.e.side(x, y) === side && !S.e.isWater(x, y)) return [x, y];
  const k = kmU(y);
  for (let r = 1; r <= 7; r++) for (let a = 0; a < 12; a++) {
    const u = Math.round(x + sin(a * TAU / 12) * r / k), v = Math.round(y - cos(a * TAU / 12) * r / k);
    if (S.e.side(u, v) === side && !S.e.isWater(u, v)) return [u, v];
  }
  return null;
}
const mine = (S, id, side) => { const o = S.obj.get(id); return o && o.s === side ? o : null; };
const NO = t => ({ err: t });

export const CMD = {
  // — техника —
  buy(S, D, c, s) {
    const U = UNIT[c.key];
    if (!U || U.side !== s) return NO('Нет такой техники');
    const p = snap(S, c.x, c.y, s); if (!p) return NO('Развернуть можно только на своей территории, на суше');
    if (S.s.units.filter(u => u.s === s).length + S.s.ord.filter(o => o.s === s && o.k === 'u').length >= 110) return NO('Достигнут предел числа подразделений');
    const e = S.pay(D, { budget: U.cost, sp: U.sp }); if (e) return e;
    S.s.ord.push({ id: S.s.id++, s, k: 'u', key: c.key, x: p[0], y: p[1], t: S.s.t + (S.s.opt.free ? MIN : Math.round(S.etaOf(s, c.key, p[0], p[1]) * HOUR)), t0: S.s.t });
    S.log(s, 's', 0, `Заказ принят: ${U.n} → ${S.where(p[0], p[1])}`, p[0], p[1]);
  },
  buyWing(S, D, c, s) {
    const W = WING[c.key], b = mine(S, c.b, s);
    if (!W || W.side !== s) return NO('Нет такой эскадрильи');
    if (!b || b.t !== 'airfield') return NO('Выберите свой аэродром');
    if (b.hp < 35) return NO('Аэродром не готов принять авиацию');
    if (S.s.wings.filter(w => w.b === b.id).length + S.s.ord.filter(o => o.b === b.id).length >= 4) return NO('На аэродроме нет свободных стоянок');
    const e = S.pay(D, { budget: W.cost, sp: W.sp }); if (e) return e;
    S.s.ord.push({ id: S.s.id++, s, k: 'w', key: c.key, b: b.id, x: b.x, y: b.y, t: S.s.t + (S.s.opt.free ? MIN : Math.round(S.etaOf(s, c.key, b.x, b.y) * HOUR)), t0: S.s.t });
    S.log(s, 's', 0, `Заказ принят: эскадрилья ${W.n} → «${b.nm}»`, b.x, b.y);
  },
  cancel(S, D, c, s) {
    const o = S.s.ord.find(o => o.id === c.id && o.s === s); if (!o) return NO('Заказ не найден');
    const U = UNIT[o.key] || WING[o.key]; D.budget += U.cost * .8; D.sp += U.sp * .8;
    S.s.ord = S.s.ord.filter(q => q !== o);
  },
  move(S, D, c, s) {
    const u = mine(S, c.id, s); if (!u || !UNIT[u.k]) return NO('Подразделение не найдено');
    const p = snap(S, c.x, c.y, s); if (!p) return NO('Перемещение возможно только по своей территории, на суше');
    const d = dist(u.x, u.y, p[0], p[1]);
    if (d < 1.5) return NO('Подразделение уже здесь');
    let m = c.m || (d > 260 ? 'rail' : 'road');
    if (m === 'rail' && !S.e.rail.route(Math.round(u.x), Math.round(u.y), p[0], p[1])) m = 'road';
    if (m === 'air') { const e = S.pay(D, { cp: 3, budget: 12 }); if (e) return e; }
    if (u.st === 'rel') { u.rd += Math.floor((u.add || 0) * .5); }
    u.mv = { x0: Math.round(u.x), y0: Math.round(u.y), x: p[0], y: p[1], m, d: 0 };
    u.u = S.s.t + (m === 'air' ? 30 : UNIT[u.k].dep * .5) * MIN; u.st = 'move'; u.ox = u.x; u.oy = u.y;
  },
  stop(S, D, c, s) { const u = mine(S, c.id, s); if (!u || u.st !== 'move') return NO('Подразделение не в пути'); if (S.e.side(u.x, u.y) !== s) return NO('Остановка здесь невозможна'); u.mv = null; u.st = 'dep'; u.u = S.s.t + UNIT[u.k].dep * MIN; u.reg = S.e.reg(u.x, u.y); u.cid = S.e.nearCity(u.x, u.y).id; },
  mode(S, D, c, s) { const u = mine(S, c.id, s); if (!u || !UNIT[u.k]?.rng) return NO('Режим огня недоступен'); u.md = clamp(c.m | 0, 0, 2); },
  modeAll(S, D, c, s) { for (const u of S.s.units) if (u.s === s && UNIT[u.k].rng && (!c.role || UNIT[u.k].role === c.role)) u.md = clamp(c.m | 0, 0, 2); },
  reload(S, D, c, s) { const u = mine(S, c.id, s); if (!u || !UNIT[u.k]?.ready) return NO('Перезарядка не требуется'); if (u.rd >= UNIT[u.k].ready) return NO('Боекомплект полный'); if (u.st !== 'ok') return NO('Подразделение занято'); if (!S.reload(u)) return NO('На складах нет боекомплекта'); },
  power(S, D, c, s) { const u = mine(S, c.id, s); if (!u) return NO('Объект не найден'); u.on = u.on ? 0 : 1; },
  disband(S, D, c, s) { const u = mine(S, c.id, s); if (!u || !UNIT[u.k]) return NO('Подразделение не найдено'); D.budget += UNIT[u.k].cost * .45 * u.hp / 100; u.hp = 0; S.obj.delete(u.id); S.s.units = S.s.units.filter(q => q !== u); S.log(s, 's', 0, `${u.nm} выведен в резерв`); },
  // — контакты —
  prio(S, D, c, s) { const t = S.trk[s].get(c.a); if (!t) return NO('Контакт потерян'); t.pr = c.v ?? (t.pr ? 0 : 1); },
  assign(S, D, c, s) {
    const t = S.trk[s].get(c.a), a = t && S.air.get(t.a); if (!t) return NO('Контакт потерян');
    t.pr = 1;
    if (c.id) { t.as = c.id; return null; }
    // автоматический выбор: сначала ЗРК, в зону которого войдёт цель, затем истребители
    let best = null, bs = 0;
    for (const u of S.s.units) if (u.s === s && UNIT[u.k].rng && u.st === 'ok' && u.rd > 0 && u.md < 2) {
      const p = UNIT[u.k].pk[PKI[a?.k] ?? 0], d = dist(u.x, u.y, t.x, t.y); if (d > UNIT[u.k].rng * 1.6 || p < .05) continue;
      const v = p * (2 - d / UNIT[u.k].rng); if (v > bs) { bs = v; best = u; }
    }
    if (best) { t.as = best.id; S.log(s, 'e', 0, `${t.c}: цель передана ${best.nm}`, t.x, t.y, t.a); return null; }
    return CMD.fly(S, D, { m: 'int', a: c.a, n: 2 }, s);
  },
  /** Ручной пуск: комплекс c.id, контакт c.a, c.n ракет. Работает и в режимах «Экономия» и «Не стрелять». */
  fire(S, D, c, s) {
    const u = mine(S, c.id, s), t = S.trk[s].get(c.a); if (!u || !UNIT[u.k]) return NO('Подразделение не найдено'); if (!t) return NO('Контакт потерян');
    const e = S.noFire(u, t); if (e) return NO(`${u.nm}: ${low(e)}`);
    const a = S.air.get(t.a), n = clamp(c.n | 0, 1, Math.min(2, u.rd));
    S.fireAt(u, t, a, dist(u.x, u.y, a.x, a.y), n, 1); t.as = u.id;
    S.log(s, 'e', 0, `${u.nm}: пуск по ${t.c}${n > 1 ? ', две ракеты' : ''}`, u.x, u.y, u.id);
  },
  // — авиация —
  fly(S, D, c, s) {
    const st = S.s, t = c.a && S.trk[s].get(c.a), X = t ? t.x : c.x, Y = t ? t.y : c.y;
    if (c.m === 'int' && !t) return NO('Контакт потерян');
    const role = c.m === 'orb' ? 'W' : 'F';
    let W = c.id ? [mine(S, c.id, s)] : st.wings.filter(w => w.s === s && WING[w.k].role === role);
    W = W.filter(w => w && w.rdy > 0 && S.obj.get(w.b)?.hp >= 35 && WING[w.k].role === role);
    if (!W.length) return NO(role === 'W' ? 'Нет готовых самолётов ДРЛО' : 'Нет готовых истребителей');
    const D0 = w => { const b = S.obj.get(w.b); return dist(b.x, b.y, X, Y); };
    W.sort((a, b) => D0(a) - D0(b));
    const w = W[0], lim = AIR[WING[w.k].kind].range * .62;
    if (D0(w) > lim) return NO(`Ближайший аэродром дальше ${Math.round(lim)} км`);
    if (S.storm(S.obj.get(w.b).x, S.obj.get(w.b).y) > .72) return NO('Аэродром закрыт из-за непогоды');
    if (c.m !== 'int' && S.e.side(X, Y) === 1 - s) return NO('Зона дежурства — только над своей территорией или морем');
    const a = S.takeoff(w, c.n || (role === 'W' ? 1 : 2), { m: c.m, tx: Math.round(X), ty: Math.round(Y), ...(t ? { tr: t.a, man: c.auto ? 0 : 1 } : {}) });
    if (t) { t.as = a.id; if (!c.auto) t.pr = 1; }
    S.log(s, 's', 0, `${WING[w.k].n}: вылет ${a.n > 1 ? 'пары ' : ''}${c.m === 'int' ? `на перехват ${t.c}` : c.m === 'orb' ? 'на дальнее обнаружение' : 'на дежурство'}`, a.x, a.y, a.id);
  },
  rtb(S, D, c, s) { const a = S.air.get(c.id); if (!a || a.s !== s || !a.w) return NO('Полёт завершён'); a.m = 'rtb'; },
  vector(S, D, c, s) { const a = S.air.get(c.id); if (!a || a.s !== s || !a.w || a.k === 'strike') return NO('Полёт завершён'); if (S.e.side(c.x, c.y) === 1 - s) return NO('Зона дежурства — только над своей территорией или морем'); a.tx = Math.round(c.x); a.ty = Math.round(c.y); a.m = a.k === 'awacs' ? 'orb' : 'cap'; a.cap = 1; a.tr = 0; },
  rebase(S, D, c, s) {
    const w = mine(S, c.id, s), b = mine(S, c.b, s); if (!w || !b || b.t !== 'airfield') return NO('Выберите свой аэродром');
    if (b.id === w.b) return NO('Эскадрилья уже здесь'); if (b.hp < 35) return NO('Аэродром не готов принять авиацию');
    if (S.s.wings.filter(q => q.b === b.id).length >= 4) return NO('На аэродроме нет свободных стоянок');
    const e = S.pay(D, { cp: 1, budget: 6 }); if (e) return e;
    const o = S.obj.get(w.b), h = dist(o.x, o.y, b.x, b.y) / 800; w.b = b.id; if (w.rdy) { w.svc.push({ n: w.rdy, t: S.s.t + Math.round((h + 1) * HOUR) }); w.rdy = 0; }
    S.log(s, 's', 0, `${w.nm} перебазируется на «${b.nm}»`, b.x, b.y, b.id);
  },
  // — удары и разведка —
  raid(S, D, c, s) {
    const st = S.s, P = S.planRaid(s, c.tg, c.mix, c.style, c.seed ?? st.t);
    if (P.err) return P;
    for (const k of ARM_KEYS) if ((c.mix[k] | 0) > (st.opt.free ? 1e9 : D.st[k])) return NO(`Недостаточно на складе: ${S.armName(s, k)} (${D.st[k]})`);
    const cost = c.cheap ? 0 : 1 + Math.floor(P.total / 14), e = S.pay(D, { cp: cost }); if (e) return e;
    if (!st.opt.free) for (const k of ARM_KEYS) D.st[k] -= c.mix[k] | 0;
    const o = S.obj.get(c.tg), slow = P.min, tot = c.at ? Math.max(c.at, st.t + slow * MIN) : st.t + (slow + 6) * MIN;
    const R = { id: st.id++, s, nm: c.nm || opName(S), tg: c.tg, x: P.x, y: P.y, t0: st.t, tot, st: 'go', ln: 0, ls: 0, ht: 0, dm: 0, n: P.total, ai: c.ai ? 1 : 0,
      w: P.w.map(w => ({ ...w, t: c.sync === 0 ? st.t + 4 : tot - w.min * MIN - (w.k === 'decoy' ? 7 * MIN : 0), dn: 0 })) };
    st.raids.push(R); D.k.raids++;
    if (o.t) S.log(s, 's', 1, `Операция «${R.nm}»: цель ${S.siteName(o)}, ${P.total} средств, время удара ${hhmm(st, tot)}`, P.x, P.y, o.id);
    return { ok: 1, id: R.id };
  },
  abort(S, D, c, s) {
    const R = S.s.raids.find(q => q.id === c.id && q.s === s && q.st !== 'end'); if (!R) return NO('Операция уже завершена');
    let n = 0; for (const w of R.w) if (!w.dn) { w.dn = 1; D.st[w.k] += w.n; n += w.n; }
    if (!n) return NO('Все волны уже запущены'); S.log(s, 's', 1, `Операция «${R.nm}»: отменены незапущенные волны (${n})`);
  },
  recon(S, D, c, s) {
    const st = S.s; if (D.st.recon < 1 && !st.opt.free) return NO('Нет готовых разведывательных БПЛА');
    if (S.e.side(c.x, c.y) !== 1 - s) return NO('Выберите район на территории противника');
    const B = S.bases(s, 'recon').map(b => ({ ...b, d: dist(b.x, b.y, c.x, c.y) })).sort((a, b) => a.d - b.d)[0];
    if (!B || B.d > 1250) return NO('Район вне досягаемости баз БПЛА (1250 км)');
    const r = S.routeOn(S.threatField(s, 0, .2), B.x, B.y, Math.round(c.x), Math.round(c.y)); if (r.alien > 90) return NO('Маршрут проходит через воздушное пространство третьих стран');
    if (!st.opt.free) D.st.recon--;
    const back = []; for (let i = r.p.length - 4; i >= 0; i -= 2) back.push(r.p[i], r.p[i + 1]);
    const a = S.spawn('recon', s, B.x, B.y, { r: r.p, st: 'go', back });
    S.log(s, 's', 0, `Разведчик ${S.armName(s, 'recon')} направлен, ${S.where(c.x, c.y)}`, c.x, c.y, a.id);
  },
  covert(S, D, c, s) {
    const st = S.s, R = S.e.regions[c.reg - 1]; if (!R || R.side === s) return NO('Нужен регион противника');
    if (st.cov.filter(q => q.s === s).length >= 4) return NO('Одновременно можно держать не больше 4 площадок');
    if (st.cov.some(q => q.s === s && q.reg === c.reg)) return NO('В этом регионе уже есть площадка');
    if (D.st.uav < 6 && !st.opt.free) return NO('Нужно 6 ударных БПЛА на складе');
    const e = S.pay(D, { cp: 4, budget: 55 }); if (e) return e;
    if (!st.opt.free) D.st.uav -= 6;
    const p = placeIn(S.e, st, c.reg, () => S.r(), 20, 14, 40);
    const q = { id: st.id++, s, reg: c.reg, cid: p.cid, x: p.x, y: p.y, nm: opName(S), rdy: st.t + Math.round((st.opt.free ? .1 : S.rr(7, 12)) * HOUR), n: 6, t0: st.t };
    st.cov.push(q); S.obj.set(q.id, q);
    S.log(s, 'v', 1, `Скрытая площадка «${q.nm}» готовится, ${R.ru}`, q.x, q.y, q.id);
  },
  // — регионы и объекты —
  region(S, D, c, s) {
    const R = S.e.regions[c.reg - 1], g = S.s.reg[c.reg - 1]; if (!R || R.side !== s) return NO('Это не ваш регион');
    const A = REGION_ACTS[c.act]; if (!A) return NO('Неизвестное действие');
    if (A.f && g[A.f] > S.s.t) return NO('Уже действует');
    if (c.act === 'train') { const h = S.s.sites.filter(q => q.s === s && q.reg === c.reg && q.hp > 30 && ['hub', 'factory', 'depot'].includes(q.t))[0]; if (!h) return NO('В регионе нет исправного узла, завода или базы снабжения'); if (S.s.trains.filter(q => q.s === s).length >= 12) return NO('Все локомотивы заняты'); const T0 = S.dispatch(s, h); if (!T0) return NO('Нет железнодорожного сообщения с получателем'); const e = S.pay(D, A.cost); if (e) { S.s.trains.pop(); return e; } S.log(s, 's', 0, `Отправлен эшелон, ${R.ru}`, h.x, h.y); return null; }
    const e = S.pay(D, A.cost); if (e) return e;
    g[A.f] = S.s.t + A.h * HOUR;
    if (c.act === 'aid') { g.inf = Math.min(100, g.inf + 22); g[A.f] = S.s.t + A.h * HOUR; }
    if (A.f === 'pr') S.refreshPower();
    S.log(s, 's', 0, `${A.n}: ${R.ru}`, R.lx, R.ly); S.regEv(c.reg, A.n, 0);
  },
  rep(S, D, c, s) { const q = mine(S, c.id, s); if (!q || !q.t) return NO('Объект не найден'); q.rp = q.rp ? 0 : 1; },
  emer(S, D, c, s) {
    const q = mine(S, c.id, s); if (!q || !q.t) return NO('Объект не найден'); if (q.hp >= 100) return NO('Объект исправен'); if (q.boost > S.s.t) return NO('Аварийные работы уже идут');
    const e = S.pay(D, { cp: 2, budget: 28 }); if (e) return e; q.boost = S.s.t + 4 * HOUR; q.rp = 1; q.hp = Math.min(100, q.hp + 8); S.log(s, 's', 0, `Аварийные работы: ${S.siteName(q)}`, q.x, q.y, q.id);
  },
  build(S, D, c, s) {
    const T = SITE[c.t]; if (!T) return NO('Неизвестный объект'); const p = snap(S, c.x, c.y, s); if (!p) return NO('Строить можно только на своей территории, на суше');
    if (S.s.sites.some(q => dist(q.x, q.y, p[0], p[1]) < 12)) return NO('Слишком близко к другому объекту');
    if (S.s.sites.filter(q => q.s === s).length >= 125) return NO('Достигнут предел числа объектов');
    const e = S.pay(D, { budget: Math.round(170 * T.cost), cp: 2 }); if (e) return e;
    const q = addSite(S.e, S.s, s, c.t, S.e.reg(p[0], p[1]), { x: p[0], y: p[1], cid: S.e.nearCity(p[0], p[1]).id }, opName(S)); q.hp = S.s.opt.free ? 100 : 5; q.kn = 0; q.rp = 1; S.obj.set(q.id, q); S.index();
    S.log(s, 's', 1, `Начато строительство: ${S.siteName(q)}`, q.x, q.y, q.id);
  },
  // — управление —
  prod(S, D, c) { for (const k of ARM_KEYS) if (c.w[k] !== undefined) D.prod[k] = clamp(c.w[k] | 0, 0, 5); },
  auto(S, D, c) { if (D.auto[c.key] === undefined) return NO('Неизвестная автоматика'); D.auto[c.key] = c.v ? 1 : 0; },
  pack(S, D, c, s) { return packFor(S, s, c.i | 0); },
  choice(S, D, c, s) { const q = S.s.ch.find(q => q.id === c.id && q.s === s); if (!q) return NO('Решение уже принято'); return applyChoice(S, q, c.i | 0); },
  ammo(S, D, c, s) { const e = S.pay(D, AMMO_BUY.cost); if (e) return e; D.ammo = Math.min(3000, D.ammo + AMMO_BUY.n); S.log(s, 's', 0, `Закуплен боекомплект: +${AMMO_BUY.n}`); },
  crew(S, D) { if (D.crews >= 14) return NO('Больше бригад не требуется'); const e = S.pay(D, { budget: 90, cp: 2 }); if (e) return e; D.crews++; },
  giveup(S, D, c, s) { S.s.over = { win: 1 - s, why: 'Командование прекратило операцию' }; },
  // — песочница —
  sbRes(S, D, c) { if (!S.s.opt.sb) return NO('Доступно только в песочнице'); D.budget += 500; D.ammo += 500; D.cp = Math.min(60, D.cp + 20); D.sp += 100; for (const k of ARM_KEYS) D.st[k] += { uav: 40, decoy: 20, jet: 10, cruise: 20, ball: 8, recon: 6 }[k]; },
  sbSpawn(S, D, c) {
    if (!S.s.opt.sb) return NO('Доступно только в песочнице');
    const f = c.f ? 1 : 0, U = !c.air && UNIT[c.key]; // air: ключ «uav» есть и у целей, и у баз
    if (U) { if (S.e.side(c.x, c.y) !== U.side) return NO(`Техника стороны «${SIDES[U.side].name}» ставится на её территории`); const u = addUnit(S.e, S.s, U.side, c.key, Math.round(c.x), Math.round(c.y), unitName(S.s, U.side, c.key)); S.obj.set(u.id, u); return null; }
    if (!c.air && SITE[c.key]) { const g = S.e.reg(c.x, c.y); if (!g) return NO('Выберите место на суше'); const q = addSite(S.e, S.s, S.e.regions[g - 1].side, c.key, g, { x: Math.round(c.x), y: Math.round(c.y), cid: S.e.nearCity(c.x, c.y).id }, opName(S)); S.obj.set(q.id, q); S.index(); return null; }
    if (AIR[c.key]) { // цель летит к ближайшему объекту противоположной стороны
      const o = S.s.sites.filter(q => q.s !== f && q.hp > 0).sort((a, b) => dist(a.x, a.y, c.x, c.y) - dist(b.x, b.y, c.x, c.y))[Math.floor(S.r() * 3)]; if (!o) return NO('Нет целей');
      for (let i = 0; i < (c.n || 1); i++) S.launchOne(c.key, f, [Math.round(c.x), Math.round(c.y), o.x, o.y], o.id, 0, i); return null;
    }
    return NO('Неизвестный тип');
  },
  sbHp(S, D, c) { if (!S.s.opt.sb) return NO('Доступно только в песочнице'); const q = S.obj.get(c.id); if (!q || q.hp === undefined) return NO('Объект не найден'); q.hp = clamp(q.hp + c.v, 0, 100); if (q.k && q.hp <= 0) S.obj.delete(q.id); S.refreshPower(); },
  sbStorm(S, D, c) { if (!S.s.opt.sb) return NO('Доступно только в песочнице'); const w = newStorm(S.e, S.s, () => S.r(), false); w.x = c.x; w.y = c.y; w.pw = .9; S.s.wx.push(w); if (S.s.wx.length > 9) S.s.wx.shift(); },
  sbClear(S) { if (!S.s.opt.sb) return NO('Доступно только в песочнице'); for (const a of S.s.air.slice()) S.gone(a); S.s.air = []; for (const s of [0, 1]) for (const t of S.s.tr[s].slice()) S.close(s, t, 'g'); S.s.tr = [[], []]; S.s.shots = []; },
};

/** Действия над регионом: f — поле с временем окончания, h — часы. */
export const REGION_ACTS = {
  ci: { n: 'Контрразведка', d: 'Поиск скрытых площадок противника, 18 ч', f: 'ci', h: 18, cost: { cp: 1, budget: 14 } },
  wa: { n: 'Мобильные посты наблюдения', d: 'Визуальное обнаружение низких целей +80%, 16 ч', f: 'wa', h: 16, cost: { budget: 16 } },
  bl: { n: 'Светомаскировка', d: 'Точность ударов по региону −15%, доход −20%, 12 ч', f: 'bl', h: 12, cost: { budget: 8 } },
  aid: { n: 'Восстановление инфраструктуры', d: 'Инфраструктура +22%, энергия +18% на 10 ч', f: 'pr', h: 10, cost: { budget: 30, cp: 1 } },
  train: { n: 'Отправить эшелон', d: 'Груз боекомплекта или материалов с узла региона', cost: { cp: 1 } },
};

const OPS = ['Гроза', 'Северный ветер', 'Клинок', 'Метель', 'Полынь', 'Вершина', 'Молот', 'Искра', 'Лавина', 'Тишина', 'Компас', 'Якорь', 'Ртуть', 'Серп', 'Ливень', 'Пламя', 'Кольцо', 'Туман', 'Осень', 'Рассвет', 'Стриж', 'Осока', 'Крона', 'Сталь', 'Вереск', 'Прилив', 'Звено', 'Обелиск', 'Призма', 'Карат', 'Ладья', 'Ферзь', 'Гамбит', 'Цейтнот', 'Эндшпиль', 'Зеркало', 'Маятник', 'Пружина', 'Рычаг', 'Клин'];
export function opName(S) { return OPS[Math.floor(S.r() * OPS.length)] + (S.r() < .35 ? '-' + (2 + Math.floor(S.r() * 8)) : ''); }
export function hhmm(s, t = s.t) { const m = Math.floor((s.t0 / 60 + 180 + t / MIN)) % 1440; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; }
export { DIFF, RAYS };

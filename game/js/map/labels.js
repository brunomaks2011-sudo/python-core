// Подписи карты: города, регионы, реки, моря. Размещение без наложений, плавное появление.
import { lonOf, latOf, fx, fy } from './data.js';

const HALO = 'rgba(16,24,20,.82)';
const FONT = '"Exo 2", "Segoe UI", system-ui, sans-serif';

const STYLES = {
  cap: { size: 15.5, weight: 700, color: '#f6f7ee', halo: 3.4, up: true, track: .3 },
  capS: { size: 13, weight: 700, color: '#f3f5ea', halo: 3.2, up: true, track: .2 },
  city: { size: 13.2, weight: 650, color: '#f0f2e6', halo: 3 },
  town: { size: 12, weight: 600, color: '#dfe3d2', halo: 2.8 },
  vill: { size: 11, weight: 500, color: '#c3cab7', halo: 2.5 },
  frn1: { size: 12.5, weight: 600, color: '#aeb5a6', halo: 2.6 },
  frn: { size: 11, weight: 500, color: '#9aa294', halo: 2.4 },
  reg: { size: 12, weight: 700, color: 'rgba(222,228,206,.60)', halo: 0, up: true, track: 3.2 },
  regB: { size: 15, weight: 700, color: 'rgba(226,232,210,.62)', halo: 0, up: true, track: 5 },
  ctr: { size: 16, weight: 700, color: 'rgba(200,206,190,.38)', halo: 0, up: true, track: 7 },
  riv: { size: 11.5, weight: 600, color: 'rgba(168,205,216,.92)', halo: 2.4, italic: true, haloCol: 'rgba(20,38,44,.62)' },
  lake: { size: 11.5, weight: 600, color: 'rgba(190,220,228,.95)', halo: 2.4, italic: true, haloCol: 'rgba(22,42,50,.66)' },
  sea: { size: 15, weight: 600, color: 'rgba(170,200,212,.62)', halo: 0, italic: true, track: 6 },
  sea3: { size: 12, weight: 600, color: 'rgba(178,208,218,.72)', halo: 0, italic: true, track: 1.5 },
};

export class Labels {
  constructor(data) {
    this.d = data; this.lang = 'loc'; this.sprites = new Map(); this.dpr = 1;
    this.items = []; this.obst = []; this.last = 0; this.key = '';
    this.scale = 1;
    this.on = { cities: true, regions: true, water: true, grid: true };
    data.cities.forEach((c, i) => { c.i = i; c.a = 0; c.side = data.regions[c.reg - 1].side; });
    // порядок важности: столицы регионов, затем население; крупные города не проигрывают мелким столицам
    this.order = data.cities.slice().sort((a, b) => (b.pop * (b.cap ? 2.2 : 1) + (b.cap ? 60000 : 0)) - (a.pop * (a.cap ? 2.2 : 1) + (a.cap ? 60000 : 0)));
    this.vis = new Map();
    // украинские названия рек и озёр — только в пределах Украины
    for (const o of [...data.lakes, ...data.riverLabels]) { const r = data.regionAt(o.x, o.y); if (!r || r.side !== 0) o.loc = o.ru; }
  }
  setLang(l) { this.lang = l; this.key = ''; }
  name(o) { return this.lang === 'loc' ? (o.loc ?? o.ru) : o.ru; }
  regName(r) { return this.lang === 'loc' && r.side === 0 ? r.uk : r.ru; }

  sprite(style, text) {
    const k = style + '|' + text;
    let s = this.sprites.get(k);
    if (s) return s;
    const st = STYLES[style], r = this.dpr, cv = document.createElement('canvas'), g = cv.getContext('2d');
    const size = st.size * this.scale, t = st.up ? text.toUpperCase() : text;
    const font = `${st.italic ? 'italic ' : ''}${st.weight} ${size}px ${FONT}`;
    g.font = font;
    const track = (st.track || 0) * this.scale;
    if ('letterSpacing' in g) g.letterSpacing = track + 'px';
    const w = Math.ceil(g.measureText(t).width + ('letterSpacing' in g ? 0 : 0)) + 10, h = Math.ceil(size * 1.5) + 4;
    cv.width = Math.ceil(w * r); cv.height = Math.ceil(h * r);
    g.scale(r, r);
    g.font = font; if ('letterSpacing' in g) g.letterSpacing = track + 'px';
    g.textBaseline = 'middle'; g.lineJoin = 'round';
    if (st.halo) { g.strokeStyle = st.haloCol || HALO; g.lineWidth = st.halo; g.strokeText(t, 5, h / 2); }
    g.fillStyle = st.color; g.fillText(t, 5, h / 2);
    s = { cv, w, h, tw: w - 10 - track };
    this.sprites.set(k, s);
    if (this.sprites.size > 2600) this.sprites.delete(this.sprites.keys().next().value);
    return s;
  }
  reset(dpr) { this.dpr = dpr; this.sprites.clear(); this.key = ''; }

  /** Прямоугольник занят? Иначе занимаем. */
  place(x0, y0, x1, y1, force) {
    const G = 48, B = this.bins;
    const a = Math.floor(x0 / G), b = Math.floor(x1 / G), c = Math.floor(y0 / G), d = Math.floor(y1 / G);
    if (!force) for (let i = a; i <= b; i++) for (let j = c; j <= d; j++) {
      const l = B.get(i * 4096 + j);
      if (l) for (const r of l) if (x0 < r[2] && x1 > r[0] && y0 < r[3] && y1 > r[1]) return false;
    }
    const r = [x0, y0, x1, y1];
    for (let i = a; i <= b; i++) for (let j = c; j <= d; j++) { const k = i * 4096 + j, l = B.get(k); if (l) l.push(r); else B.set(k, [r]); }
    return true;
  }

  /** Пересчёт набора видимых подписей. obst — занятые значками прямоугольники в экранных координатах. */
  layout(cam, obst, marks) {
    const z = cam.z, s = cam.scale, v = cam.view(80 / s), out = new Map(), d = this.d;
    this.bins = new Map();
    for (const o of obst) this.place(o[0], o[1], o[2], o[3], true);
    const X = x => cam.sx(x), Y = y => cam.sy(y);
    const put = (key, sp, x, y, extra) => out.set(key, { sp, x, y, ...extra });
    const regs = () => {
      if (!this.on.regions || z > 9.4) return;
      for (const r of d.regions) {
        if (r.b[0] > v.x1 || r.b[2] < v.x0 || r.b[1] > v.y1 || r.b[3] < v.y0) continue;
        const big = r.lr * s > 190, sp = this.sprite(big ? 'regB' : 'reg', this.regName(r));
        const room = Math.min(r.lr * 2.5, (r.b[2] - r.b[0]) * .92) * s;
        if (room < sp.tw) continue;
        const x = X(r.lx) - sp.tw / 2, y = Y(r.ly), key = 'r' + r.id, prev = this.vis.get(key), lim = Math.min(r.lr * s * .6, 120), at = [0, -24, 24, -48, 48, -76, 76].filter(q => Math.abs(q) <= lim);
        if (prev && prev.k) at.unshift(prev.k);
        for (const q of at) if (this.place(x - 6, y + q - 8, x + sp.tw + 6, y + q + 8)) { put(key, sp, r.lx, r.ly, { dx: -sp.w / 2, dy: -sp.h / 2 + q, k: q, bg: 1 }); break; }
      }
    };
    const inV = o => o.x > v.x0 && o.x < v.x1 && o.y > v.y0 && o.y < v.y1;
    if (this.on.water) {
      for (const q of d.seas) if (inV(q) && z > (q.k === 1 ? 2 : q.k === 2 ? 4.4 : 5.6) && z < (q.k === 1 ? 8 : 9.5)) {
        const sp = this.sprite(q.k === 1 ? 'sea' : 'sea3', q.ru), x = X(q.x), y = Y(q.y);
        if (this.place(x - sp.tw / 2, y - 8, x + sp.tw / 2, y + 8)) put('s' + q.ru, sp, q.x, q.y, { dx: -sp.w / 2, dy: -sp.h / 2, bg: 1 });
      }
      for (const q of d.lakes) if (inV(q) && Math.sqrt(q.km2) * s * 26 > 34) {
        const sp = this.sprite('lake', this.name(q)), x = X(q.x) - sp.w / 2, y = Y(q.y) - sp.h / 2;
        if (this.place(x + 3, y + 5, x + sp.w - 3, y + sp.h - 5)) put('l' + q.ru + q.x, sp, q.x, q.y, { dx: -sp.w / 2, dy: -sp.h / 2 });
      }
    }
    if (z < 6.6) for (const q of d.countries) if (inV(q)) {
      const sp = this.sprite('ctr', q.ru), x = X(q.x), y = Y(q.y);
      if (this.place(x - sp.tw / 2, y - 9, x + sp.tw / 2, y + 9)) put('c' + q.ru, sp, q.x, q.y, { dx: -sp.w / 2, dy: -sp.h / 2, bg: 1 });
    }
    // города
    if (this.on.cities) {
      const gap = z < 4.6 ? 15 : z < 6 ? 11 : 6, limit = cam.w < 700 ? 70 : 170;
      let n = 0;
      const tier = z < 4.2 ? 60000 : z < 5 ? 22000 : z < 6 ? 7000 : z < 7 ? 2600 : z < 8 ? 900 : 0;
      const city = c => {
        if (c.x < v.x0 || c.x > v.x1 || c.y < v.y0 || c.y > v.y1) return;
        if (c.pop < tier && !c.cap) return;
        const hub = marks && marks.has(c.id);
        const st = c.cap ? (c.pop > 420000 || z > 6.4 ? 'cap' : 'capS') : c.pop > 95000 ? 'city' : c.pop > 9000 ? 'town' : 'vill';
        const sp = this.sprite(st, this.name(c)), x = X(c.x), y = Y(c.y);
        const w = sp.tw, hh = sp.h * .36;
        const spots = hub ? [[-sp.w / 2, 15], [16, -sp.h / 2], [-sp.w - 14, -sp.h / 2], [-sp.w / 2, -sp.h - 26]]
          : c.cap ? [[-sp.w / 2, 5], [3, -sp.h / 2], [-sp.w - 1, -sp.h / 2], [-sp.w / 2, -sp.h - 3]]
            : [[2, -sp.h / 2], [-sp.w - 1, -sp.h / 2], [-sp.w / 2, 3], [-sp.w / 2, -sp.h - 2]];
        const prev = this.vis.get('t' + c.id);
        if (prev && prev.k) spots.unshift(spots[prev.k]);
        // подпись у края не должна уходить под панель, если есть место с другой стороны
        const P = cam.pad, edge = x >= P.l && x <= cam.w - P.r;
        const cut = q => { const a = x + q[0] + 5; return Math.max(0, P.l - a) + Math.max(0, a + w - cam.w + P.r); };
        const seq = spots.map((q, i) => i); if (edge && spots.some(cut)) seq.sort((a, b) => cut(spots[a]) - cut(spots[b]));
        for (const i of seq) {
          const [dx, dy] = spots[i], x0 = x + dx + 5, yc = y + dy + sp.h / 2;
          if (!this.place(x0 - gap, yc - hh - gap * .35, x0 + w + gap, yc + hh + gap * .35)) continue;
          if (!hub) this.place(x - 4, y - 4, x + 4, y + 4, true);
          const k = prev && prev.k ? (i === 0 ? prev.k : i - 1) : i;
          put('t' + c.id, sp, c.x, c.y, { dx, dy, k, dot: hub ? 0 : c.cap ? 3 : c.pop > 95000 ? 2.6 : c.pop > 9000 ? 2.1 : 1.5, city: c });
          n++; break;
        }
      };
      // сначала столицы регионов, затем названия областей, затем остальные города
      for (const c of this.order) if (c.cap) city(c);
      regs();
      for (const c of this.order) { if (n > limit) break; if (!c.cap) city(c); }
      for (const q of d.foreign) if (inV(q) && z > (q.k === 1 ? 3 : q.k === 2 ? 4.8 : 6)) {
        const sp = this.sprite(q.k === 1 ? 'frn1' : 'frn', q.ru), x = X(q.x) + 7, y = Y(q.y);
        if (this.place(x - 4, y - 7, x + sp.tw + 4, y + 7)) put('f' + q.ru, sp, q.x, q.y, { dx: 2, dy: -sp.h / 2, dot: 1.7, dim: 1 });
      }
    }
    if (!this.on.cities) regs();
    if (this.on.water && z > 5.6) for (const q of d.riverLabels) {
      if (!inV(q) || z < (q.k === 0 ? 5.6 : q.k === 1 ? 6.4 : 7.1)) continue;
      const sp = this.sprite('riv', this.name(q)), a = q.a * Math.PI / 180, x = X(q.x), y = Y(q.y);
      const w = Math.abs(Math.cos(a)) * sp.tw / 2 + Math.abs(Math.sin(a)) * 7, h = Math.abs(Math.sin(a)) * sp.tw / 2 + Math.abs(Math.cos(a)) * 7;
      if (this.place(x - w - 30, y - h - 20, x + w + 30, y + h + 20)) put('v' + q.x + q.ru, sp, q.x, q.y, { rot: a, dy: -sp.h - 1, dx: -sp.w / 2 });
    }
    for (const [k, o] of out) { const p = this.vis.get(k); o.a = p ? p.a : 0; o.on = true; }
    for (const [k, p] of this.vis) if (!out.has(k) && p.a > .02) { p.on = false; out.set(k, p); }
    this.vis = out;
  }

  draw(g, cam, now, dt, obst, marks) {
    const key = `${cam.x.toFixed(0)}|${cam.y.toFixed(0)}|${cam.z.toFixed(3)}|${cam.w}|${obst.length}|${this.lang}|${this.on.cities}${this.on.regions}${this.on.water}`;
    if (key !== this.key && now - this.last > 110) { this.key = key; this.last = now; this.layout(cam, obst, marks); }
    let fade = false;
    const k = dt / 180;
    if (this.on.grid) this.graticule(g, cam);
    this.sheet(g, cam, this.d.box);
    for (const pass of [1, 0]) for (const [id, o] of this.vis) {
      if ((o.bg ? 1 : 0) !== pass) continue;
      if (pass === 1 || !o.st) {
        const t = o.on ? 1 : 0;
        if (o.a !== t) { o.a += Math.sign(t - o.a) * Math.min(k, Math.abs(t - o.a)); fade = true; }
      }
      if (o.a <= .01) { if (!o.on) this.vis.delete(id); continue; }
      const x = cam.sx(o.x), y = cam.sy(o.y);
      if (x < -260 || x > cam.w + 260 || y < -60 || y > cam.h + 60) continue;
      g.globalAlpha = o.a;
      if (o.dot) this.dot(g, x, y, o.dot, o.dim);
      if (o.rot != null) {
        g.save(); g.translate(x, y); g.rotate(o.rot); g.drawImage(o.sp.cv, o.dx, o.dy, o.sp.w, o.sp.h); g.restore();
      } else g.drawImage(o.sp.cv, Math.round(x + o.dx), Math.round(y + o.dy), o.sp.w, o.sp.h);
    }
    g.globalAlpha = 1;
    return fade || key !== this.key;
  }

  /** Места, занятые подписями городов: подписи целей стараются их обходить. */
  boxes(cam) {
    const out = [];
    for (const o of this.vis.values()) if (!o.bg && o.on && o.rot == null) { const x = cam.sx(o.x) + o.dx, y = cam.sy(o.y) + o.dy; if (x < cam.w && y < cam.h && x + o.sp.w > 0 && y + o.sp.h > 0) out.push([x + 4, y + 3, x + o.sp.w - 4, y + o.sp.h - 3]); }
    return out;
  }
  dot(g, x, y, r, dim) {
    if (!dim) { g.fillStyle = 'rgba(245,250,235,.16)'; g.beginPath(); g.arc(x, y, r * 2.6, 0, 7); g.fill(); }
    g.fillStyle = 'rgba(14,20,16,.75)'; g.beginPath(); g.arc(x, y, r + 1.2, 0, 7); g.fill();
    g.fillStyle = dim ? '#a9b0a2' : '#f7f9ee'; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
  }

  /** Рамка листа карты: видна только на общем плане. */
  sheet(g, cam, b) {
    const x0 = Math.round(cam.sx(b.x0)) + .5, x1 = Math.round(cam.sx(b.x1)) - .5, y0 = Math.round(cam.sy(b.y0)) + .5, y1 = Math.round(cam.sy(b.y1)) - .5;
    if (x0 < -8 && y0 < -8 && x1 > cam.w + 8 && y1 > cam.h + 8) return;
    g.strokeStyle = 'rgba(200,214,190,.42)'; g.lineWidth = 1; g.strokeRect(x0, y0, x1 - x0, y1 - y0);
    g.strokeStyle = 'rgba(200,214,190,.16)'; g.strokeRect(x0 - 5, y0 - 5, x1 - x0 + 10, y1 - y0 + 10);
  }

  /** Перекрестья координатной сетки с подписями. */
  graticule(g, cam) {
    const steps = [.25, .5, 1, 2, 5, 10, 20], px = cam.scale * W360 / 360;
    const st = steps.find(q => q * px > 150) || 20, v = cam.view();
    const lo0 = Math.ceil(lonRaw(v.x0) / st) * st, lo1 = lonRaw(v.x1), la0 = Math.ceil(latOf(v.y1) / st) * st, la1 = latOf(v.y0);
    g.strokeStyle = 'rgba(214,226,204,.30)'; g.fillStyle = 'rgba(206,218,196,.36)'; g.lineWidth = 1;
    g.font = `600 11px ${FONT}`; g.textBaseline = 'middle';
    g.beginPath();
    const T = [];
    for (let la = la0; la <= la1; la += st) for (let lo = lo0; lo <= lo1; lo += st) {
      if (la < 40.5 || la > 78.5 || lo < 16.9 || lo > 191.2) continue;
      const x = Math.round(cam.sx(fx(lo))) + .5, y = Math.round(cam.sy(fy(la))) + .5;
      g.moveTo(x - 5, y); g.lineTo(x + 5, y); g.moveTo(x, y - 5); g.lineTo(x, y + 5);
      T.push([x + 8, y + 9, la, lo]);
    }
    g.stroke();
    const f = q => { const a = Math.abs(q), dd = Math.floor(a + 1e-6), m = Math.round((a - dd) * 60); return st < 1 ? `${dd}°${String(m).padStart(2, '0')}′` : `${dd}°`; };
    for (const [x, y, la, lo] of T) g.fillText(`${f(la)} ${f(lo > 180 ? 360 - lo : lo)}`, x, y);
  }

  /** Ближайший подписанный город к точке экрана. */
  hit(cam, sx, sy) {
    let best = null, bd = 1e9;
    for (const o of this.vis.values()) {
      if (!o.city || !o.on) continue;
      const x = cam.sx(o.x), y = cam.sy(o.y);
      const inT = sx > x + o.dx + 2 && sx < x + o.dx + o.sp.w - 2 && sy > y + o.dy + 3 && sy < y + o.dy + o.sp.h - 3;
      const dd = Math.hypot(sx - x, sy - y);
      if ((inT || dd < 11) && dd < bd) { bd = dd; best = o.city; }
    }
    return best;
  }
}
const W360 = 1 << 20;
const lonRaw = x => x / W360 * 360 - 180;
export { FONT, lonOf };

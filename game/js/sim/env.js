// Неизменяемое окружение симуляции: рельеф, регионы, города, железные дороги.
import { kmU, dist, sin, cos, atan2, PI, clamp } from './math.js';
import { inRing } from '../map/data.js';

export const RAYS = 48;

export class Env {
  constructor(D) {
    this.D = D; this.g = D.grid; this.regions = D.regions; this.cities = D.cities;
    this.cityById = new Map(D.cities.map(c => [c.id, c]));
    // города по регионам, крупные первыми
    this.regCities = D.regions.map(() => []);
    for (const c of D.cities) this.regCities[c.reg - 1].push(c);
    for (const l of this.regCities) l.sort((a, b) => b.pop - a.pop || a.id - b.id);
    this.pop = this.regCities.map(l => l.reduce((s, c) => s + c.pop, 0));
    this.bins = new Map();
    for (const c of D.cities) { const k = Math.floor(c.x / 8192) * 512 + Math.floor(c.y / 8192), l = this.bins.get(k); if (l) l.push(c); else this.bins.set(k, [c]); }
    this.rail = new Rail(D.rails);
    // центр Украины и расстояние регионов до линии соприкосновения сторон (км)
    const war = D.arcs.filter(a => a.k === 4).map(a => a.p), pts = [];
    for (const p of war) for (let i = 0; i < p.length; i += 24) pts.push([p[i], p[i + 1]]);
    this.front = pts;
    this.frontKm = D.regions.map(r => this.toFront(r.lx, r.ly));
    // плотность наблюдателей: вероятность визуального обнаружения низколетящей цели
    this.watch = D.regions.map((r, i) => clamp(.25 + this.pop[i] / Math.max(1, r.km2) / 55, .12, 1));
  }
  toFront(x, y) { let m = 1e9; for (const p of this.front) { const d = dist(x, y, p[0], p[1]); if (d < m) m = d; } return m; }
  cell(x, y) {
    const g = this.g, a = Math.floor(x / g.cell) - g.x0, b = Math.floor(y / g.cell) - g.y0;
    return a < 0 || b < 0 || a >= g.w || b >= g.h ? 0 : g.reg[b * g.w + a];
  }
  /** id региона (быстро, по сетке ~6 км). */
  reg(x, y) { return this.cell(x, y); }
  side(x, y) { const r = this.cell(x, y); return r ? this.regions[r - 1].side : -1; }
  elev(x, y) {
    const g = this.g, c = g.cell * 4, a = Math.floor(x / c - g.x0 / 4), b = Math.floor(y / c - g.y0 / 4);
    return a < 0 || b < 0 || a >= g.ew || b >= g.eh ? 0 : g.elev[b * g.ew + a] * 40;
  }
  rough(x, y) {
    const g = this.g, c = g.cell * 4, a = Math.floor(x / c - g.x0 / 4), b = Math.floor(y / c - g.y0 / 4);
    return a < 0 || b < 0 || a >= g.ew || b >= g.eh ? 0 : g.rough[b * g.ew + a] * 20;
  }
  isWater(x, y) {
    const w = this.D.water, cx = Math.floor(x / w.cell), cy = Math.floor(y / w.cell);
    if (!this.wIdx) this.wIdx = new Map(w.cells.map(c => [c.cx * 4096 + c.cy, c]));
    const c = this.wIdx.get(cx * 4096 + cy);
    if (!c) return false;
    for (const rings of c.polys) {
      let k = false;
      for (const r of rings) if (inRing(r, x, y)) k = !k;
      if (k) return true;
    }
    return false;
  }
  nearCity(x, y, minPop = 0) {
    let best = null, bd = 1e18;
    const bx = Math.floor(x / 8192), by = Math.floor(y / 8192);
    for (let rad = 0; rad < 14; rad++) {
      for (let i = bx - rad; i <= bx + rad; i++) for (let j = by - rad; j <= by + rad; j++) {
        if (Math.max(Math.abs(i - bx), Math.abs(j - by)) !== rad) continue;
        for (const c of this.bins.get(i * 512 + j) || []) {
          if (c.pop < minPop) continue;
          const d = (c.x - x) * (c.x - x) + (c.y - y) * (c.y - y);
          if (d < bd) { bd = d; best = c; }
        }
      }
      if (best && bd < (rad * 8192) * (rad * 8192)) break;
    }
    return best;
  }
  /**
   * Дальность обнаружения цели на высоте ht (м) по азимутам с учётом рельефа и кривизны Земли, км.
   * mast — высота антенны, max — предел станции.
   */
  lowCover(x, y, mast, ht, max) {
    const out = new Float32Array(RAYS), hr = this.elev(x, y) + mast + this.rough(x, y) * .3, k = 1 / kmU(y), st = 7;
    for (let i = 0; i < RAYS; i++) {
      const a = i / RAYS * 2 * PI, ux = sin(a) * k, uy = -cos(a) * k;
      let A = -1e9, last = 12, miss = 0;
      for (let d = st; d <= max; d += st) {
        const px = x + ux * d, py = y + uy * d, g = this.elev(px, py), drop = d * d / 17;
        const t = (g + Math.max(25, ht - this.rough(px, py) * .22) - drop - hr) / d;
        if (t >= A - .4) { last = d; miss = 0; } else if (++miss > 1) break;
        const s = (g - drop - hr) / d;
        if (s > A) A = s;
      }
      out[i] = Math.min(max, last);
    }
    // сглаживаем соседние азимуты
    const r = new Float32Array(RAYS);
    for (let i = 0; i < RAYS; i++) r[i] = (out[(i + RAYS - 1) % RAYS] + out[i] * 2 + out[(i + 1) % RAYS]) / 4;
    return r;
  }
  /** Индекс азимутального луча из (sx, sy) на (x, y). */
  ray(sx, sy, x, y) { const a = atan2(x - sx, sy - y); return Math.floor((a < 0 ? a + 2 * PI : a) / (2 * PI) * RAYS + .5) % RAYS; }
}

/** Граф железных дорог: узлы — концы линий, поиск пути A*. */
class Rail {
  constructor(list) {
    this.nodes = []; this.adj = []; this.edges = [];
    const id = new Map();
    const node = (x, y) => {
      const k = x * 2097152 + y;
      let n = id.get(k);
      if (n === undefined) { n = this.nodes.length; id.set(k, n); this.nodes.push([x, y]); this.adj.push([]); }
      return n;
    };
    // тупики, упирающиеся в середину другой линии (или с разрывом до ~4 км), сшиваем в точке касания
    const G = 170, bins = new Map(), deg = new Map(), kk = (x, y) => x * 2097152 + y;
    list = list.filter(l => l.p.length >= 4);
    list.forEach((l, li) => {
      const p = l.p, m = p.length;
      for (const i of [0, m - 2]) { const k = kk(p[i], p[i + 1]); deg.set(k, (deg.get(k) || 0) + 1); }
      for (let i = 0; i < m; i += 2) { const k = Math.floor(p[i] / G) * 8192 + Math.floor(p[i + 1] / G), q = bins.get(k); if (q) q.push(li, i); else bins.set(k, [li, i]); }
    });
    const cut = list.map(() => []), links = [];
    list.forEach((l, li) => {
      const p = l.p, m = p.length;
      for (const e of [0, m - 2]) {
        const x = p[e], y = p[e + 1];
        if (deg.get(kk(x, y)) > 1) continue;
        const bx = Math.floor(x / G), by = Math.floor(y / G);
        let bd = G * G, bl = -1, bi = 0;
        for (let u = -1; u <= 1; u++) for (let v = -1; v <= 1; v++) {
          const q = bins.get((bx + u) * 8192 + by + v);
          if (q) for (let j = 0; j < q.length; j += 2) {
            if (q[j] === li) continue;
            const o = list[q[j]].p, d = (o[q[j + 1]] - x) * (o[q[j + 1]] - x) + (o[q[j + 1] + 1] - y) * (o[q[j + 1] + 1] - y);
            if (d < bd) { bd = d; bl = q[j]; bi = q[j + 1]; }
          }
        }
        if (bl < 0) continue;
        const o = list[bl].p;
        if (bi > 0 && bi < o.length - 2) cut[bl].push(bi);
        if (bd > 0) links.push(new Float32Array([x, y, o[bi], o[bi + 1]]));
      }
    });
    const add = p => {
      const m = p.length, a = node(p[0], p[1]), b = node(p[m - 2], p[m - 1]);
      let len = .001;
      for (let i = 2; i < m; i += 2) len += dist(p[i - 2], p[i - 1], p[i], p[i + 1]);
      if (a === b) return;
      const e = this.edges.length;
      this.edges.push({ a, b, p, len });
      this.adj[a].push(e); this.adj[b].push(e);
    };
    list.forEach((l, li) => {
      let s = 0;
      for (const c of [...new Set(cut[li])].sort((a, b) => a - b)) { if (c > s) add(l.p.subarray(s, c + 2)); s = c; }
      add(l.p.subarray(s));
    });
    links.forEach(add);
    // компоненты связности: работаем только с крупными
    this.comp = new Int32Array(this.nodes.length).fill(-1); this.csize = [];
    for (let i = 0; i < this.nodes.length; i++) if (this.comp[i] < 0) {
      const c = this.csize.length, st = [i]; let n = 0; this.comp[i] = c;
      while (st.length) { const q = st.pop(); n++; for (const e of this.adj[q]) { const o = this.edges[e].a === q ? this.edges[e].b : this.edges[e].a; if (this.comp[o] < 0) { this.comp[o] = c; st.push(o); } } }
      this.csize.push(n);
    }
    this.cache = new Map();
  }
  near(x, y, comp = -1, max = 90) {
    let b = -1, bd = 1e18;
    for (let i = 0; i < this.nodes.length; i++) {
      if (comp >= 0 ? this.comp[i] !== comp : this.csize[this.comp[i]] < 40) continue;
      const dx = this.nodes[i][0] - x, dy = this.nodes[i][1] - y, d = dx * dx + dy * dy;
      if (d < bd) { bd = d; b = i; }
    }
    return b >= 0 && dist(x, y, ...this.nodes[b]) < max ? b : -1;
  }
  /** Путь по рельсам между точками: {p: [x, y, …], len: км} или null. */
  route(ax, ay, bx, by) {
    const key = `${ax | 0},${ay | 0},${bx | 0},${by | 0}`;
    if (this.cache.has(key)) return this.cache.get(key);
    let res = null;
    const s = this.near(ax, ay), t = s < 0 ? -1 : this.near(bx, by, this.comp[s]);
    if (s >= 0 && t >= 0 && s !== t) {
      const N = this.nodes, G = new Map([[s, 0]]), from = new Map(), done = new Set(), heap = [[dist(...N[s], ...N[t]), s]];
      const push = (f, n) => { heap.push([f, n]); let i = heap.length - 1; while (i) { const q = (i - 1) >> 1; if (heap[q][0] <= heap[i][0]) break; [heap[q], heap[i]] = [heap[i], heap[q]]; i = q; } };
      const pop = () => { const r = heap[0], l = heap.pop(); if (heap.length) { heap[0] = l; let i = 0; for (;;) { let c = 2 * i + 1; if (c >= heap.length) break; if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++; if (heap[i][0] <= heap[c][0]) break; [heap[c], heap[i]] = [heap[i], heap[c]]; i = c; } } return r; };
      let guard = 60000;
      while (heap.length && guard--) {
        const [, n] = pop();
        if (n === t) break;
        if (done.has(n)) continue;
        done.add(n);
        for (const e of this.adj[n]) {
          const E = this.edges[e], o = E.a === n ? E.b : E.a, g = G.get(n) + E.len;
          if (!G.has(o) || g < G.get(o)) { G.set(o, g); from.set(o, e); push(g + dist(...N[o], ...N[t]) * .98, o); }
        }
      }
      if (G.has(t) && from.has(t)) {
        const parts = [];
        let n = t;
        while (n !== s) { const E = this.edges[from.get(n)], f = E.b === n; parts.push([E.p, f]); n = f ? E.a : E.b; }
        const p = [];
        for (const [q, f] of parts.reverse()) { const m = q.length / 2; for (let i = p.length ? 1 : 0; i < m; i++) { const j = f ? i : m - 1 - i; p.push(q[2 * j], q[2 * j + 1]); } }
        res = { p, len: G.get(t) };
      }
    }
    this.cache.set(key, res);
    if (this.cache.size > 400) this.cache.delete(this.cache.keys().next().value);
    return res;
  }
}

/** Точка на полилинии на расстоянии d км от начала. */
export function along(p, d) {
  for (let i = 2; i < p.length; i += 2) {
    const l = dist(p[i - 2], p[i - 1], p[i], p[i + 1]);
    if (d <= l) { const t = l ? d / l : 0; return [p[i - 2] + (p[i] - p[i - 2]) * t, p[i - 1] + (p[i + 1] - p[i - 1]) * t]; }
    d -= l;
  }
  return [p[p.length - 2], p[p.length - 1]];
}

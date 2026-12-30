// Прокладка маршрутов низковысотных целей: A* по грубой сетке (~25 км) с учётом известной ПВО,
// прежних потерь, рельефа и воздушного пространства третьих стран.
import { kmU, dist, clamp } from './math.js';

const CELL = 1024;

export class Router {
  constructor(env) {
    this.e = env;
    const g = env.g;
    this.w = g.ew; this.h = g.eh; this.x0 = g.x0 / 4; this.y0 = g.y0 / 4;
    this.km = new Float64Array(this.h);
    for (let y = 0; y < this.h; y++) this.km[y] = kmU((this.y0 + y + .5) * CELL) * CELL;
    this.land = null;
  }
  /** 0 — чужая суша, 1 — море, 2 — Украина, 3 — Россия. */
  init() {
    if (this.land) return;
    const e = this.e, n = this.w * this.h, L = this.land = new Uint8Array(n);
    for (let y = 0, i = 0; y < this.h; y++) for (let x = 0; x < this.w; x++, i++) {
      const px = (this.x0 + x + .5) * CELL, py = (this.y0 + y + .5) * CELL, s = e.side(px, py);
      L[i] = s >= 0 ? 2 + s : e.g.elev[i] === 0 && e.isWater(px, py) ? 1 : 0;
    }
    this.G = new Float64Array(n); this.F = new Int32Array(n); this.S = new Int32Array(n); this.stamp = 0;
    this.C = new Float32Array(n);
  }
  idx(x, y) { return clamp(Math.floor(y / CELL - this.y0), 0, this.h - 1) * this.w + clamp(Math.floor(x / CELL - this.x0), 0, this.w - 1); }
  /** Стоимость километра пути в точке для стороны side. threats: [{x, y, r, k}], heat — карта потерь. */
  field(side, threats, heat, seed, wild) {
    this.init();
    const { w, h, land: L, C } = this, R = this.e.g.rough;
    for (let i = 0; i < L.length; i++) C[i] = L[i] === 0 ? 45 : (L[i] === 1 ? .95 : L[i] === 2 + side ? .92 : 1) - Math.min(.12, R[i] * .008);
    if (heat) for (const k in heat) { const i = +k; if (L[i] > 0) C[i] += Math.min(2.6, heat[k] * .55); }
    for (const t of threats) {
      const cy = t.y / CELL - this.y0, cx = t.x / CELL - this.x0, k = kmU(t.y) * CELL, m = Math.ceil(t.r / k);
      for (let y = Math.max(0, Math.floor(cy - m)); y <= Math.min(h - 1, cy + m); y++) for (let x = Math.max(0, Math.floor(cx - m)); x <= Math.min(w - 1, cx + m); x++) {
        const dx = (x + .5 - cx) * k, dy = (y + .5 - cy) * k, q = (dx * dx + dy * dy) / (t.r * t.r);
        if (q < 1) C[y * w + x] += t.k * (1 - q * q);
      }
    }
    if (wild) for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) C[i] *= 1 + wild * noise(x / 9, y / 9, seed);
    return C;
  }
  /** Возвращает { p: [x, y, …], km, risk, alien } — alien: километры над третьими странами. */
  path(ax, ay, bx, by, C) {
    const { w, h, G, F, S, km } = this, st = ++this.stamp;
    const s = this.idx(ax, ay), t = this.idx(bx, by), tx = t % w, ty = (t - tx) / w;
    const heap = new Heap();
    const H = i => { const x = i % w, y = (i - x) / w, dx = x - tx, dy = y - ty; return Math.sqrt(dx * dx + dy * dy) * Math.min(km[y], km[ty]) * .78; };
    G[s] = 0; S[s] = st * 2; F[s] = -1; heap.push(H(s), s);
    let found = s === t;
    while (heap.n && !found) {
      const i = heap.pop();
      if (S[i] === st * 2 + 1) continue;
      S[i] = st * 2 + 1;
      if (i === t) { found = true; break; }
      const x = i % w, y = (i - x) / w, g = G[i];
      for (let v = -1; v <= 1; v++) for (let u = -1; u <= 1; u++) {
        if (!u && !v) continue;
        const nx = x + u, ny = y + v;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const j = ny * w + nx;
        if (S[j] === st * 2 + 1) continue;
        const c = g + (u && v ? 1.41421356 : 1) * km[y] * (C[i] + C[j]) * .5;
        if (S[j] !== st * 2 || c < G[j]) { G[j] = c; S[j] = st * 2; F[j] = i; heap.push(c + H(j), j); }
      }
    }
    const cells = [];
    if (found) for (let i = t; i !== -1; i = F[i]) cells.push(i);
    cells.reverse();
    const pts = cells.map(i => { const x = i % w; return [(this.x0 + x + .5) * CELL, (this.y0 + (i - x) / w + .5) * CELL]; });
    if (pts.length < 2) pts.splice(0, pts.length, [ax, ay], [bx, by]);
    pts[0] = [ax, ay]; pts[pts.length - 1] = [bx, by];
    // спрямление: убираем лишние повороты, пока это не дороже исходного пути
    const cost = [0];
    for (let i = 1; i < pts.length; i++) cost.push(cost[i - 1] + this.seg(pts[i - 1], pts[i], C).c);
    const out = [pts[0]];
    for (let i = 0; i < pts.length - 1;) {
      let j = i + 1;
      for (let k = Math.min(pts.length - 1, i + 34); k > i + 1; k -= k - i > 12 ? 4 : 1) if (this.seg(pts[i], pts[k], C).c <= (cost[k] - cost[i]) * 1.04 + 2) { j = k; break; }
      out.push(pts[j]); i = j;
    }
    const p = []; let len = 0, risk = 0, alien = 0;
    for (let i = 0; i < out.length; i++) {
      p.push(Math.round(out[i][0]), Math.round(out[i][1]));
      if (i) { const q = this.seg(out[i - 1], out[i], C); len += q.km; risk += q.r; alien += q.a; }
    }
    return { p, km: len, risk, alien };
  }
  seg(a, b, C) {
    const km = dist(a[0], a[1], b[0], b[1]), n = Math.max(1, Math.ceil(km / 14));
    let c = 0, r = 0, al = 0;
    for (let i = 0; i < n; i++) {
      const t = (i + .5) / n, j = this.idx(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t);
      c += C[j]; if (this.land[j] === 0) al++; else r += Math.max(0, C[j] - 1.1);
    }
    return { km, c: c / n * km, r: r / n * km, a: al / n * km };
  }
}

class Heap {
  constructor() { this.k = []; this.v = []; this.n = 0; }
  push(k, v) {
    let i = this.n++;
    while (i) { const p = (i - 1) >> 1; if (this.k[p] <= k) break; this.k[i] = this.k[p]; this.v[i] = this.v[p]; i = p; }
    this.k[i] = k; this.v[i] = v;
  }
  pop() {
    const r = this.v[0], n = --this.n, k = this.k[n], v = this.v[n];
    let i = 0;
    for (;;) {
      let c = 2 * i + 1;
      if (c >= n) break;
      if (c + 1 < n && this.k[c + 1] < this.k[c]) c++;
      if (k <= this.k[c]) break;
      this.k[i] = this.k[c]; this.v[i] = this.v[c]; i = c;
    }
    this.k[i] = k; this.v[i] = v;
    return r;
  }
}

function hash(x, y, s) {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(s | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function noise(x, y, s) {
  const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j, a = u * u * (3 - 2 * u), b = v * v * (3 - 2 * v);
  return (hash(i, j, s) * (1 - a) + hash(i + 1, j, s) * a) * (1 - b) + (hash(i, j + 1, s) * (1 - a) + hash(i + 1, j + 1, s) * a) * b;
}

// Построение сеток: полилинии с миттером, полигоны, веера зон. Всё лениво, по ячейкам.
import earcut from './earcut.js';
import { mesh, freeMesh } from './glutil.js';

const CELL = 32768;

/** Лента из полилинии: вершины [x, y, nx, ny, сторона, длина] ×2 на точку. */
function strip(p, a, b, dist0, V, I, base) {
  let d = dist0;
  const n = b - a + 1;
  for (let i = a; i <= b; i++) {
    const x = p[2 * i], y = p[2 * i + 1];
    let ax = 0, ay = 0, bx = 0, by = 0, la = 0, lb = 0;
    if (i > 0) { ax = x - p[2 * i - 2]; ay = y - p[2 * i - 1]; la = Math.hypot(ax, ay) || 1; ax /= la; ay /= la; }
    if (2 * i + 3 < p.length) { bx = p[2 * i + 2] - x; by = p[2 * i + 3] - y; lb = Math.hypot(bx, by) || 1; bx /= lb; by /= lb; }
    if (!la) { ax = bx; ay = by; }
    if (!lb) { bx = ax; by = ay; }
    if (i > a) d += la;
    let mx = -(ay + by), my = ax + bx;
    const ml = Math.hypot(mx, my);
    if (ml < 1e-4) { mx = -ay; my = ax; } else {
      mx /= ml; my /= ml;
      const c = mx * -ay + my * ax, k = 1 / Math.max(c, .45);
      mx *= k; my *= k;
    }
    V.push(x, y, mx, my, 1, d, x, y, -mx, -my, -1, d);
    if (i < b) { const q = base + (i - a) * 2; I.push(q, q + 1, q + 2, q + 1, q + 3, q + 2); }
  }
  return { n: n * 2, d };
}

export class LineLayer {
  /** groups: {имя: [Float32Array, …]} — каждая группа рисуется своим стилем. */
  constructor(gl, list) {
    this.gl = gl; this.cells = new Map();
    for (const p of list) {
      const n = p.length / 2;
      let d = 0, a = 0;
      while (a < n - 1) {
        const b = Math.min(n - 1, a + 40), m = (a + b) >> 1;
        const key = Math.floor(p[2 * m] / CELL) * 64 + Math.floor(p[2 * m + 1] / CELL);
        let c = this.cells.get(key);
        if (!c) this.cells.set(key, c = { runs: [], b: [Infinity, Infinity, -Infinity, -Infinity], m: null });
        c.runs.push([p, a, b, d]);
        for (let i = a; i <= b; i++) {
          const x = p[2 * i], y = p[2 * i + 1];
          if (x < c.b[0]) c.b[0] = x; if (x > c.b[2]) c.b[2] = x; if (y < c.b[1]) c.b[1] = y; if (y > c.b[3]) c.b[3] = y;
          if (i > a) d += Math.hypot(x - p[2 * i - 2], y - p[2 * i - 1]);
        }
        a = b;
      }
    }
  }
  build(c) {
    const V = [], I = [];
    for (const [p, a, b, d] of c.runs) strip(p, a, b, d, V, I, V.length / 6);
    c.m = mesh(this.gl, new Float32Array(V), [[0, 2], [1, 2], [2, 2]], new Uint32Array(I));
  }
  draw(view, budget) {
    const gl = this.gl;
    for (const c of this.cells.values()) {
      if (c.b[0] > view.x1 || c.b[2] < view.x0 || c.b[1] > view.y1 || c.b[3] < view.y0) continue;
      if (!c.m) { if (budget && !budget.take()) continue; this.build(c); }
      gl.bindVertexArray(c.m.vao);
      gl.drawElements(gl.TRIANGLES, c.m.n, c.m.type, 0);
    }
  }
  free() { for (const c of this.cells.values()) freeMesh(this.gl, c.m); this.cells.clear(); }
}

/** Триангуляция набора колец (первое — внешнее). */
export function triangulate(rings, V, I) {
  const flat = [], holes = [];
  rings.forEach((r, i) => { if (i) holes.push(flat.length / 2); for (let k = 0; k < r.length; k++) flat.push(r[k]); });
  const base = V.length / 2, t = earcut(flat, holes.length ? holes : null, 2);
  for (const v of flat) V.push(v);
  for (const v of t) I.push(base + v);
}

const ringArea = p => { let s = 0; for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) s += (p[j] - p[i]) * (p[j + 1] + p[i + 1]); return Math.abs(s / 2); };
const on = (a, b) => Math.abs(a - b) < 2.5;
const FAR = 7.6, STEP = 44;      // до этого масштаба берег рисуется прореженным: шаг не больше двух пикселей

/** Кольцо без лишних точек; вершины на границе ячейки остаются, чтобы соседи сходились. */
function thin(r, c) {
  const o = [];
  let lx = Infinity, ly = 0;
  for (let i = 0; i < r.length; i += 2) {
    const x = r[i], y = r[i + 1];
    if (Math.abs(x - lx) + Math.abs(y - ly) < STEP && !(on(x, c.x0) || on(x, c.x1) || on(y, c.y0) || on(y, c.y1))) continue;
    o.push(x, y); lx = x; ly = y;
  }
  return o;
}

export class WaterLayer {
  constructor(gl, water) { this.gl = gl; this.w = water; }
  /** Сетки ячейки. Водоёмы идут от больших к малым, lod хранит [log2 площади, индексов заливки, индексов берега]. */
  build(c, far) {
    const V = [], I = [], LV = [], LI = [], lod = [];
    const P = c.polys.map(p => [ringArea(p[0]), p]).sort((p, q) => q[0] - p[0]);
    for (const [a, src] of P) {
      if (far && a < 1500) break;
      const rings = far ? src.map(r => thin(r, c)).filter(r => r.length > 5) : src;
      if (!rings.length) continue;
      triangulate(rings, V, I);
      for (const r of rings) {
        // берег: пропускаем рёбра, лежащие на границе ячейки
        const n = r.length / 2, L = [];
        let cur = [];
        for (let i = 0; i <= n; i++) {
          const a = i % n, x = r[2 * a], y = r[2 * a + 1];
          if (cur.length) {
            const px = cur[cur.length - 2], py = cur[cur.length - 1];
            const edge = (on(x, px) && (on(x, c.x0) || on(x, c.x1))) || (on(y, py) && (on(y, c.y0) || on(y, c.y1)));
            if (edge) { if (cur.length > 2) L.push(cur); cur = []; }
          }
          cur.push(x, y);
        }
        if (cur.length > 2) L.push(cur);
        for (const p of L) strip(p, 0, p.length / 2 - 1, 0, LV, LI, LV.length / 6);
      }
      const k = Math.floor(Math.log2(a + 1)), q = lod[lod.length - 1];
      if (q && q[0] === k) { q[1] = I.length; q[2] = LI.length; } else lod.push([k, I.length, LI.length]);
    }
    return {
      lod, mesh: mesh(this.gl, new Float32Array(V), [[0, 2]], new Uint32Array(I)),
      edge: mesh(this.gl, new Float32Array(LV), [[0, 2], [1, 2], [2, 2]], new Uint32Array(LI)),
    };
  }
  /** fn(сетка, индексов заливки, индексов берега); водоёмы меньше min (юнит²) пропускаются. */
  each(view, budget, z, min, fn) {
    const k0 = Math.floor(Math.log2(min + 1)), key = z < FAR ? 'far' : 'near';
    for (const c of this.w.cells) {
      if (c.x0 > view.x1 || c.x1 < view.x0 || c.y0 > view.y1 || c.y1 < view.y0) continue;
      if (!c[key] && (!budget || budget.take())) c[key] = this.build(c, z < FAR);
      const m = c[key] || c.near || c.far;
      if (!m) continue;
      let q = null;
      for (const l of m.lod) { if (l[0] < k0) break; q = l; }
      if (q) fn(m, q[1], q[2]);
    }
  }
  reset() { for (const c of this.w.cells) c.near = c.far = null; }
}

/** Полигоны регионов: внешние кольца с дырками. */
export function regionMesh(gl, r) {
  const V = [], I = [], area = p => { let s = 0; for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) s += (p[j] - p[i]) * (p[j + 1] + p[i + 1]); return Math.abs(s / 2); };
  const rs = r.rings.map(q => ({ ...q, a: area(q.p), holes: [], depth: 0 })).sort((a, b) => b.a - a.a);
  const inside = (o, q) => {
    const x = q.p[0], y = q.p[1];
    if (x < o.b[0] || x > o.b[2] || y < o.b[1] || y > o.b[3]) return false;
    // проверяем несколько точек: соседние кольца могут касаться вершиной
    let c = 0;
    for (let k = 0; k < 3; k++) { const i = 2 * Math.floor(q.p.length / 2 * (k + .5) / 3); if (inR(o.p, q.p[i], q.p[i + 1])) c++; }
    return c >= 2;
  };
  const outer = [];
  for (const q of rs) {
    const o = outer.find(o => inside(o, q));
    if (o) o.holes.push(q.p); else outer.push(q);
  }
  for (const o of outer) triangulate([o.p, ...o.holes], V, I);
  return mesh(gl, new Float32Array(V), [[0, 2]], new Uint32Array(I));
}
function inR(p, x, y) {
  let c = false;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2)
    if ((p[i + 1] > y) !== (p[j + 1] > y) && x < (p[j] - p[i]) * (y - p[i + 1]) / (p[j + 1] - p[i + 1]) + p[i]) c = !c;
  return c;
}

export class UrbanLayer {
  constructor(gl, list) {
    this.gl = gl; this.cells = new Map();
    for (const u of list) {
      const key = Math.floor((u.b[0] + u.b[2]) / 2 / 65536) * 64 + Math.floor((u.b[1] + u.b[3]) / 2 / 65536);
      let c = this.cells.get(key);
      if (!c) this.cells.set(key, c = { l: [], b: [Infinity, Infinity, -Infinity, -Infinity], m: null });
      c.l.push(u.p);
      c.b = [Math.min(c.b[0], u.b[0]), Math.min(c.b[1], u.b[1]), Math.max(c.b[2], u.b[2]), Math.max(c.b[3], u.b[3])];
    }
  }
  draw(view, budget) {
    const gl = this.gl;
    for (const c of this.cells.values()) {
      if (c.b[0] > view.x1 || c.b[2] < view.x0 || c.b[1] > view.y1 || c.b[3] < view.y0) continue;
      if (!c.m) {
        if (budget && !budget.take()) continue;
        const V = [], I = [];
        for (const p of c.l) triangulate([p], V, I);
        c.m = mesh(gl, new Float32Array(V), [[0, 2]], new Uint32Array(I));
      }
      gl.bindVertexArray(c.m.vao);
      gl.drawElements(gl.TRIANGLES, c.m.n, c.m.type, 0);
    }
  }
}

/**
 * Веера зон. fans: [{x, y, r: число | Float32Array радиусов по азимуту, ch: 0..3}]
 * ch: 0 — обнаружение, 1 — поражение, 2 — чужое поражение, 3 — чужое обнаружение.
 */
export function coverMesh(gl, fans) {
  if (!fans.length) return null;
  const V = [], I = [];
  for (const f of fans) {
    const R = f.r, num = typeof R === 'number', m = num ? 0 : R.length, n = num ? 96 : m * 3, base = V.length / 7, c = [0, 0, 0, 0];
    c[f.ch] = 1;
    V.push(f.x, f.y, 1, ...c);
    for (let i = 0; i < n; i++) {
      const a = i / n * Math.PI * 2; let r = R;
      if (!num) {     // сглаживание контура сплайном Кэтмулла — Рома
        const j = i / 3 | 0, t = i / 3 - j, p0 = R[(j + m - 1) % m], p1 = R[j], p2 = R[(j + 1) % m], p3 = R[(j + 2) % m];
        r = t ? Math.max(0, .5 * (2 * p1 + (p2 - p0) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (3 * p1 - p0 - 3 * p2 + p3) * t * t * t)) : p1;
      }
      r *= 1.15;      // конус продолжен за край, чтобы линия получалась гладкой
      V.push(f.x + Math.sin(a) * r, f.y - Math.cos(a) * r, -.15, ...c);
      I.push(base, base + 1 + i, base + 1 + (i + 1) % n);
    }
  }
  return mesh(gl, new Float32Array(V), [[0, 2], [1, 1], [2, 4]], new Uint32Array(I), 'DYNAMIC_DRAW');
}

// Загрузка и распаковка данных карты.
// Мировые координаты — «юниты» Web Mercator: W = 2^20 на 360° долготы.

export const W = 1 << 20;

export const fx = lon => (lon + 180) / 360 * W;
export const fy = lat => (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * W;
export const lonOf = x => { const l = x / W * 360 - 180; return l > 180 ? l - 360 : l; };
export const latOf = y => Math.atan(Math.sinh(Math.PI * (1 - 2 * y / W))) * 180 / Math.PI;
export const kmPerUnit = y => 40075.017 / W / Math.cosh(Math.PI * (1 - 2 * y / W));

function bytes(b64) {
  const s = atob(b64), n = s.length, a = new Uint8Array(n);
  for (let i = 0; i < n; i++) a[i] = s.charCodeAt(i);
  return a;
}

class Reader {
  constructor(b64) { this.a = bytes(b64); this.p = 0; }
  get end() { return this.p >= this.a.length; }
  uint() {
    let r = 0, s = 1, b;
    do { b = this.a[this.p++]; r += (b & 127) * s; s *= 128; } while (b > 127);
    return r;
  }
  sint() { const v = this.uint(); return v % 2 ? -(v + 1) / 2 : v / 2; }
  line() {
    const n = this.uint(), o = new Float32Array(n * 2);
    let x = 0, y = 0;
    for (let i = 0; i < n; i++) { x += this.sint(); y += this.sint(); o[2 * i] = x; o[2 * i + 1] = y; }
    return o;
  }
}

function lines(pack) {
  const r = new Reader(pack.d), out = [];
  for (let i = 0; i < pack.k.length; i++) out.push({ k: +pack.k[i], p: r.line() });
  return out;
}

function boundsOf(p, b = [Infinity, Infinity, -Infinity, -Infinity]) {
  for (let i = 0; i < p.length; i += 2) {
    if (p[i] < b[0]) b[0] = p[i]; if (p[i] > b[2]) b[2] = p[i];
    if (p[i + 1] < b[1]) b[1] = p[i + 1]; if (p[i + 1] > b[3]) b[3] = p[i + 1];
  }
  return b;
}

export function inRing(p, x, y) {
  let c = false;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
    const yi = p[i + 1], yj = p[j + 1];
    if ((yi > y) !== (yj > y) && x < (p[j] - p[i]) * (y - yi) / (yj - yi) + p[i]) c = !c;
  }
  return c;
}

function decodeRegions(m) {
  const arcs = [], ra = new Reader(m.arcs);
  for (let i = 0; i < m.arcKinds.length; i++) arcs.push({ k: +m.arcKinds[i], p: ra.line() });
  const rr = new Reader(m.rings);
  const touch = arcs.map(() => []);
  const regions = m.regions.map((r, i) => {
    const rings = [], n = rr.uint();
    for (let k = 0; k < n; k++) {
      const refs = rr.uint(), pts = [];
      for (let q = 0; q < refs; q++) {
        const ref = rr.sint(), idx = ref >= 0 ? ref : -ref - 1, a = arcs[idx].p;
        if (!touch[idx].includes(i + 1)) touch[idx].push(i + 1);
        const len = a.length / 2;
        for (let t = pts.length ? 1 : 0; t < len; t++) {
          const s = ref >= 0 ? t : len - 1 - t;
          pts.push(a[2 * s], a[2 * s + 1]);
        }
      }
      const L = pts.length;
      if (L > 4 && pts[0] === pts[L - 2] && pts[1] === pts[L - 1]) pts.length = L - 2;
      if (pts.length >= 6) { const p = new Float32Array(pts); rings.push({ p, b: boundsOf(p) }); }
    }
    return {
      id: i + 1, code: r[0], side: r[1], ru: r[2], uk: r[3], capRu: r[4], capUk: r[5],
      lx: r[6], ly: r[7], lr: r[8], b: r[9], km2: r[10], rings, near: [],
    };
  });
  touch.forEach(t => {
    for (const a of t) for (const b of t) if (a !== b && !regions[a - 1].near.includes(b)) regions[a - 1].near.push(b);
  });
  return { arcs, regions };
}

function decodeGrid(g) {
  const reg = new Uint8Array(g.w * g.h), r = new Reader(g.reg);
  for (let y = 0; y < g.h; y++) {
    let x = y * g.w;
    for (let n = r.uint(); n > 0; n--) { const v = r.uint(), l = r.uint(); if (v) reg.fill(v, x, x + l); x += l; }
  }
  return { cell: g.cell, x0: g.x0, y0: g.y0, w: g.w, h: g.h, reg, ew: g.ew, eh: g.eh, elev: bytes(g.elev), rough: bytes(g.rough) };
}

function decodeWater(w) {
  const r = new Reader(w.d), cells = [];
  for (const [cx, cy] of w.index) {
    const polys = [];
    for (let n = r.uint(); n > 0; n--) {
      const rings = [];
      for (let k = r.uint(); k > 0; k--) rings.push(r.line());
      polys.push(rings);
    }
    cells.push({ cx, cy, x0: cx * w.cell, y0: cy * w.cell, x1: (cx + 1) * w.cell, y1: (cy + 1) * w.cell, polys, near: null, far: null });
  }
  return { cell: w.cell, cells };
}

export async function loadMapData(base, onProgress = () => {}) {
  const names = ['map', 'places', 'grid', 'water', 'tiles'];
  let done = 0;
  const raw = await Promise.all(names.map(async n => {
    const res = await fetch(`${base}data/${n}.json`);
    if (!res.ok) throw new Error(`Не загружен файл карты ${n}.json (${res.status})`);
    const j = await res.json();
    onProgress(++done / names.length);
    return j;
  }));
  const [m, pl, g, w, tiles] = raw;
  const { arcs, regions } = decodeRegions(m);
  const cities = pl.cities.map(c => ({
    id: c[0], reg: c[1], cap: !!c[2], pop: c[3], x: c[4], y: c[5], ru: c[6], loc: c[7] || c[6],
  }));
  const D = {
    box: { x0: fx(m.box[0]), x1: fx(m.box[1]), y0: fy(m.box[3]), y1: fy(m.box[2]) },
    regions, arcs, cities,
    rivers: lines(m.rivers), roads: lines(m.roads), rails: lines(m.rails), urban: lines(m.urban).map(u => ({ p: u.p, b: boundsOf(u.p) })),
    riverLabels: pl.rivers.map(r => ({ loc: r[0], ru: r[1], k: r[2], x: r[3], y: r[4], a: r[5] })),
    lakes: pl.lakes.map(l => ({ loc: l[0], ru: l[1], km2: l[2], x: l[3], y: l[4] })),
    foreign: pl.foreign.map(f => ({ ru: f[0], x: f[1], y: f[2], k: f[3] })),
    countries: pl.countries.map(f => ({ ru: f[0], x: f[1], y: f[2] })),
    seas: pl.seas.map(f => ({ ru: f[0], x: f[1], y: f[2], k: f[3] })),
    grid: decodeGrid(g), water: decodeWater(w), tiles,
  };
  D.regionAt = (x, y) => regionAt(D, x, y);
  return D;
}

/** Регион под точкой: сетка даёт кандидатов, полигон — точный ответ. */
export function regionAt(D, x, y) {
  const g = D.grid, cx = Math.floor(x / g.cell) - g.x0, cy = Math.floor(y / g.cell) - g.y0;
  const seen = new Set();
  for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
    const a = cx + i, b = cy + j;
    if (a >= 0 && b >= 0 && a < g.w && b < g.h) { const v = g.reg[b * g.w + a]; if (v) seen.add(v); }
  }
  for (const id of seen) {
    const r = D.regions[id - 1];
    let c = false;
    for (const q of r.rings) if (x >= q.b[0] && x <= q.b[2] && y >= q.b[1] && y <= q.b[3] && inRing(q.p, x, y)) c = !c;
    if (c) return r;
  }
  return null;
}

// Рендер карты на WebGL2: спутниковая подложка, вода, линии, регионы, ночь, зоны, погода.
import { W, kmPerUnit } from './data.js';
import { program, texture, mesh, freeMesh, loadBitmap } from './glutil.js';
import * as S from './shaders.js';
import { LineLayer, WaterLayer, UrbanLayer, regionMesh, coverMesh } from './layers.js';

const lerpStops = (z, st) => {                       // кусочно-линейная интерполяция по масштабу
  if (z <= st[0][0]) return st[0][1];
  for (let i = 1; i < st.length; i++) if (z <= st[i][0]) {
    const [a, b] = [st[i - 1], st[i]], t = (z - a[0]) / (b[0] - a[0]);
    return a[1] + (b[1] - a[1]) * t;
  }
  return st[st.length - 1][1];
};
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const hex = (h, a = 1) => [parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255, a];

export class MapEngine {
  constructor(canvas, data, cam, base) {
    this.cv = canvas; this.d = data; this.cam = cam; this.base = base;
    this.quality = 1; this.dpr = 1;
    this.layers = { roads: true, rails: true, rivers: true, borders: true, night: true, weather: true, cover: true, urban: true, tint: true };
    this.sun = { x: 0, dec: 0 };                     // задаёт игра
    this.time = 0; this.still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.regionStyle = new Map();                    // id → {fill:[r,g,b,a], hatch}
    this.hover = 0; this.selected = 0;
    this.power = new Uint8Array(256).fill(255);
    this.clouds = []; this.cover = null; this.coverFans = [];
    this.coverColors = ['#7fe0d0', '#5fb0ff', '#ff6a55', '#ffb066'];
    this.lit = [];
    this.tiles = new Map(); this.frame = 0; this.loading = 0;
    this.dirty = true; this.last = 0;
    this.onTile = () => {};
    this.have = new Set(data.tiles.have);
    canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); this.lost = true; });
    canvas.addEventListener('webglcontextrestored', () => { this.lost = false; this.ovTex = this.depTex = this.nightTex = this.kept = null; this.initGL(); this.loadBase(); });
    this.initGL();
  }

  initGL() {
    const gl = this.gl = this.cv.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('WEBGL2');
    this.aniso = gl.getExtension('EXT_texture_filter_anisotropic');
    this.hf = gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float');
    const P = this.P = {};
    P.ter = program(gl, S.TERRAIN_VS, S.TERRAIN_FS, 'местность');
    P.wat = program(gl, S.WATER_VS, S.WATER_FS, 'вода');
    P.lin = program(gl, S.LINE_VS, S.LINE_FS, 'линии');
    P.fil = program(gl, S.WATER_VS, S.FILL_FS, 'заливка');
    P.urb = program(gl, S.WATER_VS, S.URBAN_FS, 'застройка');
    P.lit = program(gl, S.TERRAIN_VS, S.LIGHTS_FS, 'огни');
    P.fls = program(gl, S.TERRAIN_VS, S.FLASH_FS, 'вспышки'); P.kep = program(gl, S.POST_VS, S.KEEP_FS, 'готовый кадр');
    P.cov = program(gl, S.COVER_VS, S.COVER_FS, 'зоны'); P.edg = program(gl, S.TERRAIN_VS, S.EDGE_FS, 'край листа');
    P.pst = program(gl, S.POST_VS, S.POST_FS, 'сведение');
    P.cld = program(gl, S.CLOUD_VS, S.CLOUD_FS, 'погода');
    this.quad = mesh(gl, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), [[0, 2]]);
    const d = this.d, by = k => d.arcs.filter(a => k.includes(a.k)).map(a => a.p);
    this.L = {
      riv0: new LineLayer(gl, d.rivers.filter(r => r.k === 0).map(r => r.p)),
      riv1: new LineLayer(gl, d.rivers.filter(r => r.k === 1).map(r => r.p)),
      riv2: new LineLayer(gl, d.rivers.filter(r => r.k === 2 || r.k === 3).map(r => r.p)),
      rivIn: new LineLayer(gl, d.rivers.filter(r => r.k > 3).map(r => r.p)),
      rd0: new LineLayer(gl, d.roads.filter(r => r.k === 0).map(r => r.p)),
      rd1: new LineLayer(gl, d.roads.filter(r => r.k === 1).map(r => r.p)),
      rd2: new LineLayer(gl, d.roads.filter(r => r.k > 1).map(r => r.p)),
      rl0: new LineLayer(gl, d.rails.filter(r => r.k === 0).map(r => r.p)),
      rl1: new LineLayer(gl, d.rails.filter(r => r.k === 1).map(r => r.p)),
      reg: new LineLayer(gl, by([0])), nat: new LineLayer(gl, by([1])), frn: new LineLayer(gl, by([3])), war: new LineLayer(gl, by([4])),
    };
    this.water = new WaterLayer(gl, d.water); this.water.reset();
    this.urban = new UrbanLayer(gl, d.urban);
    this.regM = new Map(); this.regL = new Map();
    this.tiles.clear(); this.fbo = null; this.cover = null;
    this.buildMask();
    if (this.coverFans.length) this.setCover(this.coverFans);
    this.dirty = true;
  }

  /** Маска: R — игровая территория, G — наличие электроснабжения региона. */
  buildMask() {
    const g = this.d.grid, gl = this.gl, a = new Uint8Array(g.w * g.h * 2);
    for (let i = 0; i < g.reg.length; i++) if (g.reg[i]) { a[2 * i] = 255; a[2 * i + 1] = this.power[g.reg[i]]; }
    this.maskTex = texture(gl, { w: g.w, h: g.h, data: a, fmt: 'RG8' });
    this.maskBuf = a;
    this.maskRect = [g.x0 * g.cell, g.y0 * g.cell, g.w * g.cell, g.h * g.cell];
  }
  setPower(arr) {
    let ch = false;
    for (let i = 0; i < arr.length; i++) if (this.power[i] !== arr[i]) { this.power[i] = arr[i]; ch = true; }
    if (!ch || this.lost) return;
    const g = this.d.grid, gl = this.gl, a = this.maskBuf;
    for (let i = 0; i < g.reg.length; i++) if (g.reg[i]) a[2 * i + 1] = this.power[g.reg[i]];
    gl.bindTexture(gl.TEXTURE_2D, this.maskTex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, g.w, g.h, gl.RG, gl.UNSIGNED_BYTE, a);
    this.dirty = true;
  }

  async loadBase(onProgress = () => {}) {
    const names = ['overview', 'depth', 'night_00', 'night_01', 'night_10', 'night_11'];
    let k = 0;
    const im = await Promise.all(names.map(async n => {
      const b = await loadBitmap(`${this.base}tiles/${n}.webp`); onProgress(++k / names.length); return b;
    }));
    const gl = this.gl, max = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    const fit = src => {
      if (src.width <= max) return src;
      const c = document.createElement('canvas'); c.width = max; c.height = Math.round(src.height * max / src.width);
      c.getContext('2d').drawImage(src, 0, 0, c.width, c.height); return c;
    };
    this.ovTex = texture(gl, { src: fit(im[0]), fmt: 'RGB8', mip: true, aniso: this.aniso });
    this.depTex = texture(gl, { src: im[1], fmt: 'R8' });
    this.nightTex = im.slice(2).map(b => texture(gl, { src: fit(b), fmt: 'R8', mip: true }));
    this.overviewBitmap = im[0];
    im.slice(1).forEach(b => b.close && b.close());
    this.dirty = true;
  }

  resize(w, h, dpr) {
    this.dpr = Math.min(dpr, 2) * this.quality;
    const cw = Math.max(1, Math.round(w * this.dpr)), ch = Math.max(1, Math.round(h * this.dpr));
    if (this.cv.width !== cw || this.cv.height !== ch) { this.cv.width = cw; this.cv.height = ch; this.fbo = null; }
    this.dirty = true;
  }

  setCover(fans) {
    this.coverFans = fans;
    if (this.lost) return;
    freeMesh(this.gl, this.cover);
    this.cover = coverMesh(this.gl, fans);
    this.dirty = true;
  }

  regionMesh(id) {
    let m = this.regM.get(id);
    if (!m) this.regM.set(id, m = regionMesh(this.gl, this.d.regions[id - 1]));
    return m;
  }
  regionOutline(id) {
    let m = this.regL.get(id);
    if (!m) {
      const r = this.d.regions[id - 1];
      m = new LineLayer(this.gl, r.rings.map(q => { const p = new Float32Array(q.p.length + 2); p.set(q.p); p[q.p.length] = q.p[0]; p[q.p.length + 1] = q.p[1]; return p; }));
      this.regL.set(id, m);
    }
    return m;
  }

  use(prog) {
    const gl = this.gl, c = this.cam, s = c.scale;
    gl.useProgram(prog.p);
    const u = prog.u;
    if (u.u_cam) gl.uniform2f(u.u_cam, c.x, c.y);
    if (u.u_k) gl.uniform2f(u.u_k, 2 * s / c.w, -2 * s / c.h);
    if (u.u_sun) gl.uniform3f(u.u_sun, this.sun.x, Math.sin(this.sun.dec), Math.cos(this.sun.dec));
    if (u.u_nightOn) gl.uniform1f(u.u_nightOn, this.layers.night ? 1 : 0);
    if (u.u_zoom) gl.uniform1f(u.u_zoom, c.z);
    if (u.u_org) gl.uniform2f(u.u_org, Math.floor(c.x / 4096) * 4096, Math.floor(c.y / 4096) * 4096);
    if (u.u_maskRect) gl.uniform4f(u.u_maskRect, ...this.maskRect);
    if (u.u_time) gl.uniform1f(u.u_time, this.time);
    if (u.u_px) gl.uniform2f(u.u_px, 2 / this.cv.width, 2 / this.cv.height);
    return u;
  }
  bind(unit, tex, loc) { const gl = this.gl; gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform1i(loc, unit); }

  line(layer, col, w, opt = {}) {
    if (col[3] <= .004 || w <= 0) return;
    const gl = this.gl, u = this.P.lin.u, dp = this.dpr;
    let a = col[3];
    const px = w * dp;
    if (px < 1) a *= Math.max(.25, px);
    gl.uniform4f(u.u_col, col[0], col[1], col[2], a);
    gl.uniform1f(u.u_w, Math.max(1, px));
    gl.uniform3f(u.u_dash, (opt.dash || 0) * dp, opt.duty || .5, this.cam.scale * dp);
    gl.uniform1f(u.u_glow, opt.glow || 0);
    layer.draw(this.view, this.budget);
  }

  requestTiles(z) {
    const ts = this.d.tiles.ts, v = this.view, list = [];
    if (z < 5.25) return list;
    const cx = this.cam.x / ts - .5, cy = this.cam.y / ts - .5;
    for (let x = Math.floor(v.x0 / ts); x <= Math.floor(v.x1 / ts); x++)
      for (let y = Math.floor(v.y0 / ts); y <= Math.floor(v.y1 / ts); y++) {
        const k = `${x}_${y}`;
        if (!this.have.has(k)) continue;
        let t = this.tiles.get(k);
        if (!t) this.tiles.set(k, t = { k, x, y, st: 0, a: 0, used: 0 });
        t.used = this.frame; list.push(t);
      }
    list.sort((a, b) => Math.hypot(a.x - cx, a.y - cy) - Math.hypot(b.x - cx, b.y - cy));
    for (const t of list) if (t.st === 0 && this.loading < 6) {
      t.st = 1; this.loading++;
      loadBitmap(`${this.base}tiles/t_${t.k}.webp`).then(b => { t.bmp = b; t.st = 2; }, () => { t.st = 0; t.err = (t.err || 0) + 1; if (t.err > 3) this.have.delete(t.k); })
        .finally(() => { this.loading--; this.dirty = true; });
    }
    const ready = list.find(t => t.st === 2);
    if (ready && !this.lost) {
      ready.tex = texture(this.gl, { src: ready.bmp, fmt: 'RGB8', mip: true, aniso: this.aniso });
      ready.bmp.close && ready.bmp.close(); ready.bmp = null; ready.st = 3; ready.t0 = performance.now(); this.dirty = true;
      this.onTile();
    }
    if (this.tiles.size > list.length + 14) {
      const old = [...this.tiles.values()].filter(t => t.used !== this.frame && t.st === 3).sort((a, b) => a.used - b.used);
      for (const t of old.slice(0, this.tiles.size - list.length - 14)) { this.gl.deleteTexture(t.tex); this.tiles.delete(t.k); }
    }
    return list;
  }

  /** Вспышки и пожары, которые освещают местность: до восьми самых ярких, координаты и радиус в юнитах карты. */
  setLights(L) {
    if (!L.length && !this.lit.length) return; this.lit = L; if (this.kept?.ok) this.relit = true; else this.dirty = true;
  }
  /** Запоминает готовый кадр, чтобы мерцание огня не перерисовывало всю карту. */
  keep() {
    const gl = this.gl, w = this.cv.width, h = this.cv.height;
    if (this.kept?.w !== w || this.kept.h !== h) { if (this.kept) gl.deleteTexture(this.kept.t); const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGB8, w, h); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v); this.kept = { t, w, h }; }
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.kept.t); gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 0, 0, w, h); this.kept.ok = 1;
  }
  /** Свет вспышек и пожаров: готовая карта умножается на пятна света. */
  spots() {
    if (!this.lit.length) return; const gl = this.gl, u = this.use(this.P.fls); gl.blendFunc(gl.DST_COLOR, gl.ONE); gl.bindVertexArray(this.quad.vao);
    for (const l of this.lit) { gl.uniform4f(u.u_rect, l.x - l.r, l.y - l.r, 2 * l.r, 2 * l.r); gl.uniform4f(u.u_col, l.c[0], l.c[1], l.c[2], l.i); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); }
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.bindVertexArray(null);
  }

  /** Идёт ли ещё подгрузка видимой области. */
  get busy() { return this.loading > 0 || this.pending; }

  render(now) {
    if (this.lost || !this.ovTex) return;
    const idle = now - this.last > (this.cam.z > 7.5 ? 90 : 220);
    if (!this.dirty && (!idle || this.relit)) {
      if (!this.relit) return; this.relit = false; const gl = this.gl, u = this.use(this.P.kep); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, this.cv.width, this.cv.height); gl.disable(gl.BLEND);
      this.bind(0, this.kept.t, u.u_tex); gl.bindVertexArray(this.quad.vao); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); gl.enable(gl.BLEND); this.spots(); if (idle && now - this.last > 700) this.dirty = true; return;
    }
    this.last = now; this.dirty = false; this.relit = false; this.frame++;
    this.time = this.still ? 40 : now / 1000 % 3600;
    const gl = this.gl, c = this.cam, z = c.z, P = this.P;
    this.view = c.view(40 / c.scale);
    const t0 = performance.now();
    this.budget = { n: 0, take() { if (this.n && performance.now() - t0 > 14) { this.missed = true; return false; } this.n++; return true; } };
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.cv.width, this.cv.height);
    gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE);
    gl.clearColor(.055, .075, .078, 1); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    const T = this.d.tiles, ts = T.ts;
    // 1. подложка
    let u = this.use(P.ter);
    this.bind(1, this.maskTex, u.u_mask);
    this.bind(0, this.ovTex, u.u_tex);
    gl.uniform4f(u.u_rect, T.x0 * ts, T.y0 * ts, (T.x1 - T.x0) * ts, (T.y1 - T.y0) * ts);
    gl.uniform1f(u.u_alpha, 1); gl.uniform1f(u.u_texel, 0);
    gl.bindVertexArray(this.quad.vao);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    const tiles = this.requestTiles(z), za = smooth(5.3, 5.9, z);
    gl.uniform1f(u.u_texel, 1 / 1024);
    this.pending = false;
    for (const t of tiles) {
      if (t.st !== 3) { this.pending = true; continue; }
      t.a = Math.min(1, (now - t.t0) / 260);
      if (t.a < 1) this.dirty = true;
      gl.uniform1f(u.u_alpha, za * t.a);
      gl.uniform4f(u.u_rect, t.x * ts, t.y * ts, ts, ts);
      this.bind(0, t.tex, u.u_tex);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    // 2. застройка
    if (this.layers.urban && z > 6.2) {
      u = this.use(P.urb); gl.uniform1f(u.u_alpha, .62 * smooth(6.2, 7.6, z));
      this.urban.draw(this.view, this.budget);
    }
    // 3. вода
    if (za > 0) {
      u = this.use(P.wat);
      this.bind(0, this.depTex, u.u_depth); this.bind(1, this.maskTex, u.u_mask);
      gl.uniform4f(u.u_depthRect, T.x0 * ts, T.y0 * ts, (T.x1 - T.x0) * ts, (T.y1 - T.y0) * ts);
      gl.uniform1f(u.u_alpha, za);
      const vis = [];
      this.water.each(this.view, this.budget, z, 5 / (c.scale * c.scale), (k, n, e) => { vis.push([k, e]); gl.bindVertexArray(k.mesh.vao); gl.drawElements(gl.TRIANGLES, n, k.mesh.type, 0); });
      u = this.use(P.lin);
      const w = lerpStops(z, [[5.3, .6], [8, 1.2], [10, 2]]) * this.dpr;
      gl.uniform4f(u.u_col, .47, .63, .68, za * lerpStops(z, [[5.3, .35], [8, .55], [10, .7]]));
      gl.uniform1f(u.u_w, Math.max(1, w)); gl.uniform3f(u.u_dash, 0, 1, 1); gl.uniform1f(u.u_glow, 0);
      for (const [k, e] of vis) { gl.bindVertexArray(k.edge.vao); gl.drawElements(gl.TRIANGLES, e, k.edge.type, 0); }
    }
    this.use(P.lin);
    const L = this.L;
    // 4. реки
    if (this.layers.rivers) {
      const rc = a => [.345, .495, .548, a], hl = a => [.56, .70, .72, a];
      const rv = (l, w0, a) => { if (a <= 0) return; if (z > 7) this.line(l, hl(a * .30 * smooth(7, 8, z)), w0 + 1.7); this.line(l, rc(a), w0); };
      rv(L.riv0, lerpStops(z, [[3.5, .8], [6, 1.5], [8, 2.6], [10, 5], [11.5, 9]]), smooth(3, 4.4, z) * .95);
      rv(L.rivIn, lerpStops(z, [[3.5, .8], [6, 1.5], [8, 2.4]]), smooth(3, 4.4, z) * .95 * (1 - smooth(6.6, 7.5, z)));
      rv(L.riv1, lerpStops(z, [[4.5, .6], [6, 1.1], [8, 2], [10, 4], [11.5, 7]]), smooth(4.2, 5.4, z) * .92);
      rv(L.riv2, lerpStops(z, [[5.5, .6], [7, 1.1], [8, 1.6], [10, 3.2], [11.5, 6]]), smooth(5.4, 6.8, z) * .9);
    }
    // 5. тон регионов
    if (this.layers.tint) {
      const ta = 1 - smooth(6.2, 8.2, z) * .55;
      u = this.use(P.fil);
      for (const [id, st] of this.regionStyle) {
        const b = this.d.regions[id - 1].b;
        if (b[0] > this.view.x1 || b[2] < this.view.x0 || b[1] > this.view.y1 || b[3] < this.view.y0 || !st.fill[3]) continue;
        if (!this.regM.has(id) && !this.budget.take()) { this.dirty = true; continue; }
        const m = this.regionMesh(id);
        gl.uniform4f(u.u_col, st.fill[0], st.fill[1], st.fill[2], st.fill[3] * ta); gl.uniform1f(u.u_hatch, st.hatch || 0);
        gl.bindVertexArray(m.vao); gl.drawElements(gl.TRIANGLES, m.n, m.type, 0);
      }
    }
    this.use(P.lin);
    // 6. железные дороги и шоссе
    const dark = a => [.10, .125, .10, a], cream = (a, k = 1) => [.80 * k, .78 * k, .66 * k, a];
    if (this.layers.rails) {
      const w = lerpStops(z, [[5, .5], [7, 1], [9, 1.7], [11, 3]]);
      this.line(L.rl1, dark(.62 * smooth(6.3, 7.4, z)), w * .85);
      this.line(L.rl0, dark(.72 * smooth(5.0, 6.2, z)), w);
      if (z > 8.4) this.line(L.rl0, [.62, .64, .56, .55 * smooth(8.4, 9.4, z)], w * .5, { dash: 14, duty: .5 });
    }
    if (this.layers.roads) {
      const w0 = lerpStops(z, [[5, .5], [7, 1], [8, 1.25], [9, 1.9], [11, 4.4]]);
      const cs = smooth(6.6, 7.8, z);
      const rd = (l, k, a, kk) => { if (a <= 0) return; if (cs > 0) this.line(l, dark(.55 * a * cs), w0 * k + 2); this.line(l, cream(a, kk), w0 * k); };
      rd(L.rd2, .66, smooth(7.2, 8.6, z) * .62, .88);
      rd(L.rd1, .82, smooth(6.2, 7.4, z) * .74, .94);
      rd(L.rd0, 1, smooth(5.0, 6.4, z) * .86, 1);
    }
    // 7. границы
    if (this.layers.borders) {
      this.line(L.frn, [.62, .64, .60, .20], lerpStops(z, [[4, .7], [8, 1.4]]));
      this.line(L.reg, [.86, .88, .80, lerpStops(z, [[3.4, .20], [5, .34], [8, .50], [10, .6]])], lerpStops(z, [[4, .7], [8, 1.35], [10, 2]]), z > 6.2 ? { dash: 5, duty: .52 } : {});
      this.line(L.nat, [.08, .10, .10, .5], lerpStops(z, [[4, 2.2], [8, 4]]));
      this.line(L.nat, [.90, .90, .82, .62], lerpStops(z, [[4, .9], [8, 1.7]]), z > 6 ? { dash: 16, duty: .7 } : {});
      this.line(L.war, [.07, .07, .07, .62], lerpStops(z, [[4, 3.4], [8, 6]]));
      this.line(L.war, [.98, .80, .42, .85], lerpStops(z, [[4, 1.3], [8, 2.4]]), { dash: z > 6 ? 18 : 0, duty: .68, glow: 1 });
    }
    // 8. ночные огни
    if (this.layers.night && this.nightTex) {
      u = this.use(P.lit);
      gl.blendFunc(gl.ONE, gl.ONE);
      this.bind(1, this.maskTex, u.u_mask);
      gl.uniform1f(u.u_alpha, lerpStops(z, [[4, .95], [8, .72], [11, .5]]));
      gl.bindVertexArray(this.quad.vao);
      const w = (T.x1 - T.x0) * ts / 2, h = (T.y1 - T.y0) * ts / 2;
      for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) {
        const x = T.x0 * ts + i * w, y = T.y0 * ts + j * h;
        if (x > this.view.x1 || x + w < this.view.x0 || y > this.view.y1 || y + h < this.view.y0) continue;
        this.bind(0, this.nightTex[i * 2 + j], u.u_tex);
        gl.uniform4f(u.u_rect, x, y, w, h);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      }
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    }
    // 9. погода и помехи
    if (this.clouds.length) {
      u = this.use(P.cld);
      gl.bindVertexArray(this.quad.vao);
      for (const k of this.clouds) {
        if (k.kind === 0 && !this.layers.weather) continue;
        const r = Math.max(k.rx, k.ry) * 1.3;
        if (k.x - r > this.view.x1 || k.x + r < this.view.x0 || k.y - r > this.view.y1 || k.y + r < this.view.y0) continue;
        gl.uniform4f(u.u_ell, k.x, k.y, k.rx, k.ry); gl.uniform1f(u.u_rot, k.rot || 0);
        gl.uniform1f(u.u_kind, k.kind); gl.uniform1f(u.u_pow, k.pow); gl.uniform1f(u.u_seed, k.seed || 0);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      }
    }
    // 10. зоны обнаружения и поражения
    if (this.cover && this.layers.cover) this.drawCover();
    // 11. выделение региона
    this.use(P.fil);
    for (const [id, a, w] of [[this.hover, .05, 1.3], [this.selected, .09, 2.2]]) {
      if (!id) continue;
      u = this.use(P.fil);
      const m = this.regionMesh(id);
      gl.uniform4f(u.u_col, .95, .97, .86, a * (1 - smooth(8, 10, z) * .5)); gl.uniform1f(u.u_hatch, 0);
      gl.bindVertexArray(m.vao); gl.drawElements(gl.TRIANGLES, m.n, m.type, 0);
      this.use(P.lin);
      const l = this.regionOutline(id);
      this.line(l, [.05, .07, .06, .5], w + 2.4); this.line(l, [.97, .98, .88, id === this.selected ? .95 : .6], w, { glow: 1 });
    }
    // 12. край листа
    const B = this.d.box, m = (B.x1 - B.x0) * .016, E = [T.x0 * ts, T.y0 * ts, T.x1 * ts, T.y1 * ts], I = [B.x0 + m, B.y0 + m * .4, B.x1 - m, B.y1], V = this.view;
    if (V.x0 < I[0] || V.y0 < I[1] || V.x1 > I[2] || V.y1 > I[3]) {
      u = this.use(P.edg); gl.uniform4f(u.u_in, ...I); gl.uniform4f(u.u_out, ...E); gl.uniform4f(u.u_rect, V.x0, V.y0, V.x1 - V.x0, V.y1 - V.y0); gl.bindVertexArray(this.quad.vao); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    // 13. вспышки и пожары
    if (this.lit.length) { this.keep(); this.spots(); } else if (this.kept) this.kept.ok = 0;
    gl.bindVertexArray(null);
    if (this.budget.missed) { this.dirty = true; this.pending = true; }
  }

  drawCover() {
    const gl = this.gl, k = this.cv.width * this.cv.height > 1.6e6 ? .5 : .75;
    const w = Math.max(1, Math.round(this.cv.width * k)), h = Math.max(1, Math.round(this.cv.height * k));
    if (!this.fbo || this.fbo.w !== w || this.fbo.h !== h) {
      if (this.fbo) { gl.deleteFramebuffer(this.fbo.f); gl.deleteTexture(this.fbo.t); }
      const t = texture(gl, { w, h, fmt: this.hf ? 'RGBA16F' : 'RGBA8' }), f = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, f);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
      this.fbo = { f, t, w, h };
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo.f);
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.blendEquation(gl.MAX); gl.blendFunc(gl.ONE, gl.ONE);
    this.use(this.P.cov);
    gl.bindVertexArray(this.cover.vao); gl.drawElements(gl.TRIANGLES, this.cover.n, this.cover.type, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.cv.width, this.cv.height);
    gl.blendEquation(gl.FUNC_ADD); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const u = this.use(this.P.pst);
    this.bind(0, this.fbo.t, u.u_tex);
    this.coverColors.forEach((c, i) => gl.uniform3f(u['u_c' + i], ...hex(c).slice(0, 3)));
    gl.uniform1f(u.u_cs, k); gl.uniform1f(u.u_dpr, Math.max(1, this.dpr));
    gl.bindVertexArray(this.quad.vao); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  }
}
export { lerpStops, smooth, hex, kmPerUnit, W };

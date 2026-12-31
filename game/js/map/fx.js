// Эффекты поверх карты: пуски, дымные следы, взрывы, пожары, трассеры, свет на местности.
// Кадры огня и дыма просчитаны симуляцией (tools/vfx), здесь они расставляются, освещаются и живут.
import { program, texture, loadBitmap } from './glutil.js';
import { PACK_VS, PACK_FS, SPRITE_VS, SPRITE_FS, RIB_VS, RIB_FS } from './fxshaders.js';
import { UNIT, AIR } from '../sim/catalog.js';
import { level } from '../sim/sim.js';
import { LaunchCam } from './launchcam.js';
import { W } from './data.js';

const TAU = Math.PI * 2, A = 2048;
/** Раскладка атласа: угол, колонок, слой; размер кадра, кадров, цикл. Совпадает с tools/vfx/pack.py. */
export const BOOK = {
  boom: { i: 0, x: 0, y: 0, c: 8, l: 0, w: 192, h: 192, n: 64 }, puff: { i: 1, x: 1536, y: 0, c: 4, l: 0, w: 128, h: 128, n: 16 },
  dirt: { i: 2, x: 0, y: 0, c: 8, l: 1, w: 160, h: 160, n: 48 }, air: { i: 3, x: 0, y: 960, c: 8, l: 1, w: 160, h: 160, n: 48 },
  fire: { i: 4, x: 1280, y: 0, c: 6, l: 1, w: 128, h: 160, n: 64, loop: 1 }, pad: { i: 5, x: 0, y: 0, c: 8, l: 2, w: 192, h: 144, n: 48 },
};
const GLOW = 20, JET = 21, BODY = 22, STREAK = 23, RING = 24, FLASH = 25, SCORCH = 26;
/** Как выглядит пуск: v — вертикальный старт, k — размах, g — пушечная очередь. */
export const SHOT = {
  patriot: { k: 1.12 }, sampt: { v: 1, k: 1.05 }, s300ps: { v: 1, k: 1.15 }, iris: { v: 1, k: .74 }, nasams: { k: .74 }, buk1: { k: .92 }, crotale: { k: .56 }, osa: { k: .54 }, gepard: { g: 1, k: .5 }, mvg: { g: 1, k: .36 },
  s400: { v: 1, k: 1.18 }, s300v4: { v: 1, k: 1.18 }, s300pm: { v: 1, k: 1.12 }, buk3: { k: .94 }, s350: { v: 1, k: .8 }, buk2: { k: .92 }, tor: { v: 1, k: .56 }, strela: { k: .48 }, pantsir: { g: 2, k: .5 }, mog: { g: 1, k: .36 },
};
const WHITE = [.84, .84, .82], SOOT = [.135, .13, .125], GREY = [.36, .35, .34], EARTH = [.40, .34, .25];
const clamp = (v, a = 0, b = 1) => v < a ? a : v > b ? b : v, mix = (a, b, t) => a + (b - a) * t, smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const mix3 = (a, b, t) => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];

export class Fx {
  constructor(cv, cam) {
    this.cv = cv; this.cam = cam; this.L = []; this.S = null; this.me = 0; this.reveal = false; this.q = 1; this.level = 1;
    this.reduce = matchMedia('(prefers-reduced-motion: reduce)').matches; this.win = new LaunchCam(this); this.clear(); this.now = 0; this.wind = [9, -3]; this.sun = { x: 0, dec: 0 }; this.nightOn = true; this.shake = 0;
    cv.addEventListener('webglcontextlost', e => { e.preventDefault(); this.ready = false; });
    cv.addEventListener('webglcontextrestored', () => this.load(this.base).catch(() => {}));
  }
  clear() { this.fx = []; this.P = []; this.shots = new Map(); this.trails = []; this.cons = new Map(); this.fires = new Map(); this.scars = []; this.shake = 0; this.wait = []; this.drawn = false; }
  setGame(S, me) { this.S = S; this.me = me; this.clear(); this.win.close(); }

  // ── загрузка ──
  async load(base) {
    this.base = base;
    const gl = this.gl = this.cv.getContext('webgl2', { alpha: true, antialias: false, depth: false, stencil: false, premultipliedAlpha: true, powerPreference: 'high-performance' }); if (!gl) return;
    const names = Object.keys(BOOK), im = await Promise.all(names.map(n => loadBitmap(`${base}fx/${n}.webp`)));
    const pk = program(gl, PACK_VS, PACK_FS, 'сборка кадров'), S = this.S_ = innerWidth < 760 || gl.getParameter(gl.MAX_TEXTURE_SIZE) < 4096 ? 1024 : 2048;
    this.ps = program(gl, SPRITE_VS, SPRITE_FS, 'дым и огонь'); this.pr = program(gl, RIB_VS, RIB_FS, 'след');
    const vb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vb); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    const v0 = gl.createVertexArray(); gl.bindVertexArray(v0); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const at = this.at = gl.createTexture(), mips = Math.log2(S) + 1; gl.bindTexture(gl.TEXTURE_2D_ARRAY, at); gl.texStorage3D(gl.TEXTURE_2D_ARRAY, Math.min(mips, 5), gl.RGBA8, S, S, 3);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.disable(gl.BLEND); gl.useProgram(pk.p); gl.activeTexture(gl.TEXTURE0); gl.uniform1i(pk.u.u_t, 0);
    names.forEach((n, i) => {
      const b = BOOK[n], rows = Math.ceil(b.n / b.c), k = S / A, t = texture(gl, { src: im[i], fmt: 'R8' });
      gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, at, 0, b.l); gl.viewport(b.x * k, b.y * k, b.c * b.w * k, rows * b.h * k); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); gl.deleteTexture(t); im[i].close?.();
    });
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.deleteFramebuffer(fb); gl.deleteProgram(pk.p); gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
    this.nt = texture(gl, { w: 256, h: 256, data: noiseTile(256), fmt: 'RG8', wrap: 'REPEAT', mip: true });
    // спрайты: один прямоугольник и массив экземпляров
    this.sb = gl.createBuffer(); this.sv = gl.createVertexArray(); gl.bindVertexArray(this.sv); gl.bindBuffer(gl.ARRAY_BUFFER, vb); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.sb); for (let i = 0; i < 5; i++) { gl.enableVertexAttribArray(i + 1); gl.vertexAttribPointer(i + 1, 4, gl.FLOAT, false, 80, i * 16); gl.vertexAttribDivisor(i + 1, 1); }
    this.rb = gl.createBuffer(); this.rv = gl.createVertexArray(); gl.bindVertexArray(this.rv); gl.bindBuffer(gl.ARRAY_BUFFER, this.rb); for (let i = 0; i < 5; i++) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 80, i * 16); }
    gl.bindVertexArray(null); this.sd = new Float32Array(20 * 4096); this.rd = new Float32Array(20 * 12000);
    const L = Object.values(BOOK); this.uB = new Float32Array(32); this.uC = new Float32Array(32); for (const b of L) { this.uB.set([b.x, b.y, b.c, b.l], b.i * 4); this.uC.set([b.w, b.h, b.n, b.loop || 0], b.i * 4); }
    this.v0 = v0; this.ready = true; this.resize(this.w || 1, this.h || 1, this.dpr || 1); this.win.load(base).catch(e => console.warn('окно наблюдения недоступно', e));
  }
  resize(w, h, dpr) {
    this.w = w; this.h = h; this.dpr = dpr; const k = Math.min(dpr, 1.6) * clamp(this.q, .4, 1); this.cv.width = Math.max(1, Math.round(w * k)); this.cv.height = Math.max(1, Math.round(h * k)); this.drawn = true;
  }

  // ── свет ──
  /** Ночь в точке карты: 0 день, 1 ночь. Та же формула, что в шейдере местности. */
  night(x, y) {
    if (!this.nightOn) return 0; const m = Math.PI * (1 - 2 * y / W), s = Math.tanh(m), c = 1 / Math.cosh(m), e = s * Math.sin(this.sun.dec) + c * Math.cos(this.sun.dec) * Math.cos((x - this.sun.x) / W * TAU); this.el = e;
    return 1 - smooth(-.16, .09, e);
  }
  sunAt(x, y) {
    const n = this.night(x, y), lo = 1 - smooth(.05, .42, this.el ?? 1), c = mix3(mix3([.80, .775, .73], [.86, .62, .42], lo * .8), [.44, .48, .56], n); return [c[0], c[1], c[2], mix(.235, .17, n), n];
  }

  // ── события ──
  /** e — событие симуляции, wait — на сколько миллисекунд отложить (картинка идёт на такт позже расчёта). */
  push(e, wait = 0) {
    if (!this.ready || !{ launch: 1, kill: 1, crash: 1, impact: 1, miss: 1, self: 1, spawn: 1, takeoff: 1 }[e.k]) return;
    if (wait > 20 && e.k !== 'launch' && e.k !== 'spawn') { this.wait.push([e, wait]); return; }
    if (this.fx.length > 90) return;
    const c = this.cam, X = c.sx(e.x), Y = c.sy(e.y), m = 260; if (X < -m || Y < -m || X > c.w + m || Y > c.h + m) return;
    this[e.k](e);
  }
  add(o) { this.fx.push({ a: 0, d: 1000, ...o }); }
  smoke(x, y, o) { if (this.P.length < 1500) this.P.push({ x, y, ox: 0, oy: 0, vx: 0, vy: 0, s0: 8, s1: 30, a: 0, d: 2400, r: (Math.random() - .5) * 1.4, vr: (Math.random() - .5) * .25, f: Math.random() * 16 | 0, al: .6, c: WHITE, w: 1, ...o }); }
  launch(e) {
    const q = this.S.s.shots.find(q => q.id === e.id), u = q && this.S.obj.get(q.by), T = u && SHOT[u.k] || { k: .6 };
    if (e.f === 'a') { this.add({ t: 'flash', x: e.x, y: e.y, s: 15, d: 140 }); return; }
    if (T.g === 1 || T.g === 2 && e.id % 3) return;
    this.add({ t: 'pad', x: e.x, y: e.y, s: 58 * T.k, d: 2500, al: .92, fl: Math.random() < .5 }); this.add({ t: 'flash', x: e.x, y: e.y, s: 40 * T.k, d: 190, li: 1.3 * T.k });
    for (let i = 0; i < (this.cam.z > 8 ? 5 : 2); i++) this.smoke(e.x, e.y, { ox: (Math.random() - .5) * 8, oy: -2 - i * 3, vx: (Math.random() - .5) * 12, vy: -5 - i * 2.5, s0: 9 * T.k, s1: (30 + i * 5) * T.k, d: 2400 + i * 300, al: .62 });
  }
  spawn(e) {
    if (AIR[e.a]?.cat === 'uav') { this.add({ t: 'pad', x: e.x, y: e.y, s: 24, d: 1500, al: .6 }); return; }
    const b = e.a === 'ball', k = b ? 1.5 : .85; this.add({ t: 'pad', x: e.x, y: e.y, s: 70 * k, d: 3200 }); this.add({ t: 'flash', x: e.x, y: e.y, s: 52 * k, d: 240, li: 1.6 * k });
    this.boost(e.x, e.y, k, b);
  }
  /** Старт крылатой или баллистической ракеты: столб дыма уходит вверх и заваливается по курсу. */
  boost(x, y, k, ball) {
    const T = { p: [], w: 7 * k, life: 4200, c: WHITE, al: .92, sd: Math.random(), heat: 1, dead: 0 }; this.trails.push(T);
    this.add({ t: 'boost', x, y, T, s: k, h: ball ? 118 : 46, dx: (Math.random() - .5) * 30, d: ball ? 1500 : 900 });
  }
  takeoff(e) { for (let i = 0; i < 4; i++) this.smoke(e.x, e.y, { ox: (i - 1.5) * 5, vx: (Math.random() - .5) * 6, vy: -3, s0: 4, s1: 15, d: 1300, al: .28, c: GREY }); this.add({ t: 'glow', x: e.x, y: e.y, s: 26, d: 500, c: [1, .62, .25], al: .8, li: .5 }); }
  kill(e) {
    const A_ = AIR[e.a] || AIR.stray, k = A_.cat === 'air' ? 1.35 : A_.cat === 'ball' ? 1.3 : A_.cat === 'cruise' ? 1.05 : .72;
    this.add({ t: 'air', x: e.x, y: e.y, s: 62 * k, d: 1500 + k * 700, r: Math.random() * TAU, c: k > 1 ? [.27, .26, .25] : GREY }); this.add({ t: 'flash', x: e.x, y: e.y, s: 58 * k, d: 170, li: 1.5 * k });
    this.add({ t: 'ring', x: e.x, y: e.y, s: 92 * k, d: 420, al: .5 }); this.sparks(e.x, e.y, 10 * k | 0, 88 * k); this.debris(e.x, e.y, k > 1 ? 4 : 2, k, k > 1);
  }
  crash(e) { this.add({ t: 'dirt', x: e.x, y: e.y, s: 40, d: 1700 }); this.add({ t: 'flash', x: e.x, y: e.y, s: 26, d: 150, li: .6 }); this.scar(e.x, e.y, 9); }
  impact(e) {
    const big = e.a === 'ball' ? 1.5 : e.a === 'cruise' ? 1.25 : e.a === 'jet' ? 1.05 : .82, k = big;
    if (e.hit) {
      this.add({ t: 'boom', x: e.x, y: e.y, s: 104 * k, d: 2700 + 900 * k, fl: Math.random() < .5 }); this.add({ t: 'flash', x: e.x, y: e.y, s: 92 * k, d: 210, li: 2.4 * k }); this.add({ t: 'light', x: e.x, y: e.y, s: 150 * k, d: 1500, li: 1.5 * k });
      this.add({ t: 'ring', x: e.x, y: e.y, s: 190 * k, d: 620, al: .8 }); this.sparks(e.x, e.y, 16 * k | 0, 130 * k); this.debris(e.x, e.y, 3 + k | 0, k, true, 1);
      if (!this.reduce) this.shake = Math.min(1, this.shake + .38 * k * clamp((this.cam.z - 5.4) / 2.6));
    } else { this.add({ t: 'dirt', x: e.x, y: e.y, s: 74 * k, d: 2500, fl: Math.random() < .5 }); this.add({ t: 'flash', x: e.x, y: e.y, s: 44 * k, d: 150, li: 1.1 * k }); this.sparks(e.x, e.y, 5, 60 * k); }
    this.scar(e.x, e.y, 17 * k);
  }
  miss(e) { this.add({ t: 'air', x: e.x + (Math.random() - .5) * 60, y: e.y - 20 - Math.random() * 40, s: 30, d: 1200, r: Math.random() * TAU, c: [.52, .52, .52], e: .8 }); }
  self(e) { this.add({ t: 'air', x: e.x, y: e.y, s: 24, d: 1100, r: Math.random() * TAU, c: [.56, .56, .56], e: .7 }); }
  scar(x, y, s) { this.scars.push({ x, y, s, f: Math.random(), a: 0 }); if (this.scars.length > 70) this.scars.shift(); }
  sparks(x, y, n, v) { n *= this.level; for (let i = 0; i < n; i++) { const a = Math.random() * TAU, s = v * (.45 + Math.random() * .8); this.add({ t: 'spark', x, y, ox: 0, oy: 0, vx: Math.cos(a) * s, vy: Math.sin(a) * s * .8 - v * .25, d: 380 + Math.random() * 460, s: 1.5 + Math.random() }); } }
  /** Обломки: летят по дуге и тянут за собой дым; крупные горят. */
  debris(x, y, n, k, hot, up = 0) {
    n *= this.level; for (let i = 0; i < n; i++) {
      const a = Math.random() * TAU, v = (24 + Math.random() * 44) * k, T = { p: [], w: .75 + Math.random() * .7 * k, gr: 2.1, life: 1150, c: hot ? [.34, .33, .32] : [.50, .49, .48], al: .5, sd: Math.random(), heat: hot ? .7 : .2, dead: 0 };
      this.trails.push(T); this.add({ t: 'chunk', x, y, ox: 0, oy: 0, vx: Math.cos(a) * v, vy: Math.sin(a) * v * .55 - (up ? 62 : 16) * k * (.6 + Math.random() * .7), g: 88, T, hot, d: 900 + Math.random() * 800, fl: Math.random() * 9 });
    }
  }

  // ── движение ──
  update(now, dt, a, live, raw) {
    this.now = now; if (!this.ready || !this.S) return; const S = this.S, c = this.cam, K = this.K = 2 ** ((c.z - 7) * .42), ds = dt / 1000; this.alpha = a;
    if (this.wait.length) { const w = this.wait; this.wait = []; for (const q of w) { q[1] -= live ? dt : 0; if (q[1] <= 0) this.push(q[0]); else this.wait.push(q); } }
    if (live) this.track(dt, a); this.burning(dt); this.wakes(dt, a, live);
    for (const e of this.fx) {
      e.a += dt; if (e.vx !== undefined) { e.ox += e.vx * ds; e.oy += e.vy * ds; if (e.g) e.vy += e.g * ds; else { e.vx *= 1 - 2.2 * ds; e.vy *= 1 - 2.2 * ds; } }
      if (e.T) {
        if (e.t === 'chunk') { e.T.p.push({ x: e.x, y: e.y, ox: e.ox, oy: e.oy, t: now }); if (e.a >= e.d) { e.T.dead = 1; if (e.hot && Math.random() < .5) this.smoke(e.x, e.y, { ox: e.ox, oy: e.oy, vy: -9, s0: 4, s1: 15, d: 1800, al: .34, c: GREY }); } }
        else { const p = Math.min(1, e.a / e.d), q = p * p * (1.6 - .6 * p); e.px = e.dx * q * q; e.py = -e.h * q * e.s; e.T.p.push({ x: e.x, y: e.y, ox: e.px, oy: e.py, t: now }); if (p >= 1) e.T.dead = 1; }
      }
    }
    this.fx = this.fx.filter(e => e.a < e.d);
    for (const p of this.P) { p.a += dt; p.ox += (p.vx + this.wind[0] * p.w * Math.min(1, p.a / 900)) * ds; p.oy += (p.vy + this.wind[1] * p.w * Math.min(1, p.a / 900)) * ds; p.vx *= 1 - .7 * ds; p.vy *= 1 - .45 * ds; p.r += p.vr * ds; }
    this.P = this.P.filter(p => p.a < p.d);
    if (live) for (const T of this.trails) { T.age = (T.age || 0) + dt; for (const p of T.p) { const g = Math.min(1, (now - p.t) / 1200); p.ox += this.wind[0] * ds * g; p.oy += this.wind[1] * ds * g; } while (T.p.length && now - T.p[0].t > T.life) T.p.shift(); }
    else for (const T of this.trails) for (const p of T.p) p.t += dt;            // на паузе следы застывают
    this.trails = this.trails.filter(T => T.p.length > 1 || !T.dead);
    for (const s of this.scars) s.a += live ? dt : 0; this.shake = Math.max(0, this.shake - ds * 2.4);
    for (let q = Math.min(raw ?? dt, 300); q > 0; q -= 50) this.win.step(Math.min(q, 50), live);   // окно идёт по настоящему времени даже на медленном устройстве
    this.hot = this.fx.length + this.P.length + this.trails.length + this.fires.size + this.cons.size > 0 || !!this.win.on;
  }
  /** Инверсионные следы самолётов на высоте и раскалённый след баллистических целей. Неопознанные отметки следа не дают. */
  wakes(dt, a, live) {
    const c = this.cam, S = this.S, M = this.cons, now = this.now, seen = new Set(); if (c.z < 5.6 || this.level < .6) { if (M.size) M.clear(); return; }
    if (!live) { for (const T of M.values()) for (const p of T.p) p.t += dt; return; }
    const at = (id, o, k) => {
      const cat = AIR[k]?.cat, ball = cat === 'ball'; if (!ball && cat !== 'air') return;
      const x = o.ox === undefined ? o.x : o.ox + (o.x - o.ox) * a, y = o.oy === undefined ? o.y : o.oy + (o.y - o.oy) * a, X = c.sx(x), Y = c.sy(y); if (X < -160 || Y < -160 || X > c.w + 160 || Y > c.h + 160) return; seen.add(id);
      let T = M.get(id); if (!T) M.set(id, T = ball ? { p: [], w: 1.9, gr: 1.5, life: 1300, c: WHITE, al: .7, heat: 1, sd: id % 17 / 17, dead: 0 } : { p: [], w: 1.35, gr: 2.3, life: 6200, c: [.96, .97, .98], al: .66, heat: 0, sd: id % 17 / 17, dead: 0 });
      const q = T.p[T.p.length - 1], d = q ? Math.hypot(x - q.x, y - q.y) * c.scale : 99; if (d > 170) T.p = []; if (d > 4) T.p.push({ x, y, ox: 0, oy: 0, t: now });
    };
    for (const o of S.s.air) if (o.s === this.me || this.reveal) at(o.id, o, o.k);
    if (!this.reveal) for (const t of S.s.tr[this.me]) if (t.st === 'l' && t.cl) at(t.a, t, t.k);
    for (const [id, T] of M) { while (T.p.length && (now - T.p[0].t > T.life || T.p.length > 52)) T.p.shift(); if (!seen.has(id)) { T.dead = 1; if (T.p.length < 2) M.delete(id); } else T.dead = 0; }
  }
  /** Ведёт ракеты: видимая точка идёт по дуге от пусковой к текущему месту цели. */
  track(dt, a) {
    const S = this.S, L = this.shots, now = this.now, seen = new Set(), lp = o => o.ox === undefined ? [o.x, o.y] : [o.ox + (o.x - o.ox) * a, o.oy + (o.y - o.oy) * a];
    for (const q of S.s.shots) {
      if (q.s !== this.me && !this.reveal) continue; seen.add(q.id); let v = L.get(q.id);
      if (!v) {
        const u = S.obj.get(q.by), T = u && SHOT[u.k] || { k: .5 }, gun = q.f === 'g' && (T.g === 1 || T.g === 2 && q.id % 3 !== 0);
        v = { id: q.id, x0: q.x0, y0: q.y0, tau: 0, T, gun, a: q.f === 'a', up: T.v ? 1 : 0, j: ((q.id * 7) % 11 - 5) * .012, k: q.f === 'a' ? .42 : T.k };
        if (gun) { v.b = Array.from({ length: 9 }, (_, i) => ({ d: i * 46, j: (Math.random() - .5) * .09 })); v.t = 0; } else { v.tr = { p: [], w: (v.a ? 2.0 : 3.9) * v.k ** .6, life: v.a ? 1900 : 3600, c: WHITE, al: v.a ? .62 : .9, sd: Math.random(), heat: 1, dead: 0 }; this.trails.push(v.tr); }
        L.set(q.id, v);
      }
      const g = S.air.get(q.a), [x, y] = lp(q), t = g ? lp(g) : [v.x1 ?? x, v.y1 ?? y], d0 = Math.hypot(x - v.x0, y - v.y0), d1 = Math.hypot(t[0] - x, t[1] - y);
      v.x1 = t[0]; v.y1 = t[1]; v.p = d0 / (d0 + d1 || 1); this.fly(v, clamp(v.p * (.62 + .38 * v.p)));
    }
    for (const [id, v] of L) if (!seen.has(id)) { if (v.gun ? v.t > 700 : v.tau >= 1) { L.delete(id); if (v.tr) v.tr.dead = 1; } else if (v.gun) v.t += dt; else this.fly(v, Math.min(1, v.tau + dt / 260)); }
  }
  at_(v, t) {
    const x0 = v.x0, y0 = v.y0, x3 = v.x1, y3 = v.y1, dx = x3 - x0, dy = y3 - y0, L = Math.hypot(dx, dy) || 1, nx = -dy / L, ny = dx / L, j = v.j * L, u = 1 - t;
    const [a, b, c, d] = v.a ? [.3, 0, .3, 0] : v.up ? [.02, .44, .26, .16] : [.24, .26, .28, .13];
    const x1 = x0 + dx * a + nx * j, y1 = y0 + dy * a - L * b + ny * j, x2 = x3 - dx * c + nx * j, y2 = y3 - dy * c - L * d + ny * j;
    return [u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3, u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3];
  }
  fly(v, t) {
    if (v.gun) { v.t = (v.t || 0) + 16; v.tau = t; return; }
    if (t <= v.tau) { this.head(v); return; }
    const n = Math.min(24, Math.ceil((t - v.tau) * 34)), t0 = v.tau;
    for (let i = 1; i <= n; i++) { const s = t0 + (t - t0) * i / n, p = this.at_(v, s); v.tr.p.push({ x: p[0], y: p[1], ox: 0, oy: 0, t: this.now }); v.hx = p[0]; v.hy = p[1]; }
    if (v.tr.p.length > 90) v.tr.p.splice(0, v.tr.p.length - 90); v.tau = t; this.head(v);
  }
  head(v) { const e = .012, p = this.at_(v, Math.max(0, v.tau - e)), q = this.at_(v, Math.min(1, v.tau + e)); v.h = Math.atan2(q[0] - p[0], p[1] - q[1]); }

  /** Пожары на объектах: языки пламени и дым, пока объект горит; уничтоженный ещё долго тлеет. */
  burning(dt) {
    const S = this.S, s = S.s, c = this.cam, t = s.t, F = this.fires; if (c.z < 4.6) { F.clear(); return; }
    for (const o of s.sites) {
      const own = o.s === this.me || this.reveal, hp = own ? o.hp : o.kh, on = o.fire > t && (own || o.kt) || hp <= 0 && own && o.fire + 4300 > t;
      if (!on) { if (F.has(o.id)) F.delete(o.id); continue; }
      const X = c.sx(o.x), Y = c.sy(o.y); if (X < -80 || Y < -80 || X > c.w + 80 || Y > c.h + 120) { F.delete(o.id); continue; }
      let f = F.get(o.id); if (!f) F.set(o.id, f = { o, sd: Math.random() * 64, e: 0, n: 0 });
      f.k = hp <= 0 ? 1.2 : hp < 35 ? 1.05 : hp < 70 ? .82 : .6; f.hot = o.fire > t; f.e += dt;
      const step = (c.z < 6 ? 330 : 190) / (this.level > .7 ? 1 : .6);
      while (f.e > step) { f.e -= step; f.n++; if (this.fires.size < 26 || f.n % 2) this.smoke(o.x, o.y, { ox: (Math.random() - .5) * 9 * f.k, oy: -15 * f.k - Math.random() * 5, vx: (Math.random() - .5) * 5, vy: -15 - 7 * f.k, s0: 9 * f.k, s1: (34 + Math.random() * 14) * f.k, d: 3300 + Math.random() * 1300, al: f.hot ? .78 : .42, c: f.hot ? SOOT : GREY, w: 1.25, fi: f.hot ? 1 : 0 }); }
    }
  }

  // ── рисование ──
  render() {
    const gl = this.gl; if (!this.ready || gl.isContextLost()) return;
    if (!this.hot && !this.scars.length && !this.shots.size) { if (this.drawn) { this.drawn = false; gl.viewport(0, 0, this.cv.width, this.cv.height); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); this.L = []; } return; }
    this.drawn = true;
    this.L = []; this.n = 0; this.ranges = []; this.rn = 0; this.runs = [];
    this.build();
    gl.viewport(0, 0, this.cv.width, this.cv.height); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); gl.disable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.at); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.nt);
    this.flush(); this.sprites(0, this.cut); this.strips(); this.sprites(this.cut, this.n); gl.bindVertexArray(null); if (this.win.on) this.win.draw();
  }
  /** Рисует загруженные экземпляры с a по b; grey — серый кадр прицела. */
  sprites(a, b, w = this.w, h = this.h, grey = 0) {
    if (b <= a) return; const gl = this.gl, u = this.ps.u; gl.useProgram(this.ps.p); gl.uniform2f(u.u_v, w, h); gl.uniform4fv(u.u_B, this.uB); gl.uniform4fv(u.u_C, this.uC); gl.uniform1i(u.u_a, 0); gl.uniform1i(u.u_n, 1); gl.uniform1f(u.u_t, this.now / 1000 % 600); gl.uniform1f(u.u_g, grey);
    gl.bindVertexArray(this.sv); gl.bindBuffer(gl.ARRAY_BUFFER, this.sb); for (let i = 0; i < 5; i++) gl.vertexAttribPointer(i + 1, 4, gl.FLOAT, false, 80, a * 80 + i * 16); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, b - a);
  }
  strips(w = this.w, h = this.h, grey = 0) {
    if (!this.runs.length) return; const gl = this.gl, u = this.pr.u; gl.useProgram(this.pr.p); gl.uniform2f(u.u_v, w, h); gl.uniform1i(u.u_n, 1); gl.uniform1f(u.u_g, grey); gl.bindVertexArray(this.rv); for (const [a, n] of this.runs) gl.drawArrays(gl.TRIANGLE_STRIP, a, n);
  }
  /** Отправляет накопленные экземпляры и ленты в видеопамять. */
  flush() {
    const gl = this.gl; gl.bindBuffer(gl.ARRAY_BUFFER, this.sb); gl.bufferData(gl.ARRAY_BUFFER, this.sd.subarray(0, this.n * 20), gl.STREAM_DRAW);
    if (this.rn) { gl.bindBuffer(gl.ARRAY_BUFFER, this.rb); gl.bufferData(gl.ARRAY_BUFFER, this.rd.subarray(0, this.rn * 20), gl.STREAM_DRAW); }
  }
  /** Экземпляр: центр, размер, поворот, наклон, книга, кадр, цвет, непрозрачность, жар, свет. */
  put(x, y, w, h, r, sk, b, f, c, al, em, L) {
    if (this.n >= 4096) return; const d = this.sd, i = this.n++ * 20; let lr = 0, lg = 0, lb = 0;
    if (b < 8 || b === BODY) for (const l of this.L) { const dx = l.x - x, dy = l.y - y, q = l.i / (1 + (dx * dx + dy * dy) / (l.r * l.r) * 5); if (q > .01) { lr += q * l.c[0]; lg += q * l.c[1]; lb += q * l.c[2]; } }
    d[i] = x; d[i + 1] = y; d[i + 2] = w; d[i + 3] = h; d[i + 4] = r; d[i + 5] = sk; d[i + 6] = b; d[i + 7] = f; d[i + 8] = c[0]; d[i + 9] = c[1]; d[i + 10] = c[2]; d[i + 11] = al; d[i + 12] = lr; d[i + 13] = lg; d[i + 14] = lb; d[i + 15] = em; d[i + 16] = L[0]; d[i + 17] = L[1]; d[i + 18] = L[2]; d[i + 19] = L[3];
  }
  light(x, y, r, i, c = [1, .55, .20]) { if (i > .02 && x > -r && y > -r && x < this.w + r && y < this.h + r) this.L.push({ x, y, r, i, c }); }
  build() {
    const c = this.cam, K = this.K, sx = x => c.sx(x), sy = y => c.sy(y), now = this.now, far = c.z < 5.6, cx = this.w / 2, cy = this.h / 2, base = this.sunAt(c.wx(cx), c.wy(cy)), wide = c.z < 6.5, sun = wide ? (x, y) => this.sunAt(x, y) : () => base;
    const nt = base[4], P = K * (far ? .8 : 1), gl_ = mix(.42, 1, nt), thin = mix(1, .84, nt); this.thin = thin;
    // источники света собираются до дыма, чтобы он на них откликался
    for (const e of this.fx) { const p = e.a / e.d, x = sx(e.x), y = sy(e.y); if (e.li) this.light(x, y, e.s * P * (e.t === 'light' ? .95 : 1.15), e.li * .62 * (1 - p) ** 1.6, e.t === 'light' ? [1, .50, .16] : [1, .76, .46]); if (e.t === 'boost') this.light(x + e.px * P, y + e.py * P * .5, 52 * P * e.s, .62, [1, .72, .40]); }
    for (const f of this.fires.values()) if (f.hot) { const fl = .82 + .18 * Math.sin(now / 71 + f.sd) * Math.sin(now / 127 + f.sd * 3); f.fl = fl; this.light(sx(f.o.x), sy(f.o.y) - 9 * P * f.k, 46 * P * f.k, .62 * fl * f.k, [1, .46, .14]); }
    for (const v of this.shots.values()) if (!v.gun && v.hx !== undefined) this.light(sx(v.hx), sy(v.hy), 30 * P * v.k, .42, [1, .74, .44]);
    // 1. земля: гарь, облака пуска, дым пожаров и языки пламени — с севера на юг
    for (const s of this.scars) if (c.z > 6.4) { const x = sx(s.x), y = sy(s.y), z = s.s * P * 1.5; this.put(x, y, z * 1.3, z, s.f * 6, 0, SCORCH, s.f, [.05, .045, .04], .62 * smooth(6.4, 7.6, c.z) * (1 - smooth(5e4, 9e4, s.a)), 0, base); }
    const G = [];
    for (const e of this.fx) if (e.t === 'pad' || e.t === 'dirt' || e.t === 'boom') G.push([e.y, e, 0]);
    for (const p of this.P) G.push([p.y + (p.fi ? 1 : 0), p, 1]);
    for (const f of this.fires.values()) if (f.hot) G.push([f.o.y + 2, f, 2]);
    G.sort((a, b) => a[0] - b[0]);
    for (const [, e, k] of G) {
      const x = sx(e.x ?? e.o.x), y = sy(e.y ?? e.o.y);
      if (k === 1) {
        const p = e.a / e.d, s = mix(e.s0, e.s1, 1 - (1 - p) ** 1.7) * P, al = e.al * thin * smooth(0, .07, p) * (1 - smooth(.35, 1, p)), X = x + e.ox * P, Y = y + e.oy * P; if (X < -s || Y < -s || X > this.w + s || Y > this.h + s || al < .01) continue;
        const col = e.c === SOOT ? mix3(SOOT, [.30, .30, .30], smooth(.15, .9, p)) : e.c; this.put(X, Y, s, s, e.r, 0, 1, e.f, col, al, 0, sun(e.x, e.y));
      } else if (k === 2) {
        const w = 37 * P * e.k, h = w * 1.25; this.put(x, y - h * .36 + 5 * P, w, h, 0, -this.wind[0] * .012, 4, now / 34 + e.sd, [.15, .14, .13], .95, 1.25 * e.fl, sun(e.o.x, e.o.y)); this.put(x, y - h * .2, w * 3.6, w * 3.2, 0, 0, GLOW, 0, [1, .42, .10], mix(.10, .34, nt) * e.fl, 0, base);
      } else {
        const p = e.a / e.d, b = BOOK[e.t], s = e.s * P * (e.t === 'boom' ? 1.18 : 1), h = s * b.h / b.w, fr = (e.t === 'boom' ? p ** .82 : p ** .9) * (b.n - 1), al = (e.al || 1) * (1 - smooth(.58, 1, p)) * mix(1, thin, smooth(.12, .4, p)), S = sun(e.x, e.y);
        this.put(x, y - h * (e.t === 'pad' ? .08 : .20), e.fl ? -s : s, h, 0, this.wind[0] * -.004 * p * 10, b.i, fr, e.t === 'pad' ? [.80, .78, .73] : e.t === 'dirt' ? EARTH : [.33, .31, .29], al * (e.t === 'boom' ? .93 : 1), e.t === 'boom' ? 1.75 : 1.6, S);
      }
    }
    this.cut = this.n;
    // 2. следы
    for (const T of this.trails) this.ribbon(T, P, sun);
    for (const v of this.cons.values()) this.ribbon(v, P, sun);
    // 3. воздух: ракеты, подрывы, вспышки
    for (const e of this.fx) {
      const p = e.a / e.d, x = sx(e.x), y = sy(e.y), s = (e.s || 1) * P;
      if (e.t === 'air') { const z = s * 1.12; this.put(x, y, z, z, e.r, 0, 3, p ** .86 * 47, e.c, (1 - smooth(.5, 1, p)) * mix(1, thin, smooth(.12, .4, p)), (e.e || 1) * 1.7, sun(e.x, e.y)); }
      else if (e.t === 'flash') { this.put(x, y, s * 1.5, s * 1.5, 0, 0, FLASH, e.x % 7 / 7, WHITE, 1 - p, 1.1 * (1 - p), base); this.put(x, y, s * 4.6, s * 4.6, 0, 0, GLOW, 0, [1, .72, .38], (1 - p) ** 1.5 * .5 * gl_, 0, base); }
      else if (e.t === 'glow') this.put(x, y, s * 2, s * 2, 0, 0, GLOW, 0, e.c, e.al * (1 - p), 0, base);
      else if (e.t === 'ring') { const q = 1 - (1 - p) ** 2.2, z = s * q; this.put(x, y, z, z * .82, 0, 0, RING, 0, [1, .95, .86], e.al * (1 - p) ** 1.8 * mix(.5, .28, nt), 0, base); }
      else if (e.t === 'spark') { const L = Math.hypot(e.vx, e.vy) || 1, l = Math.min(26, 5 + L * .15) * P; this.put(x + e.ox * P, y + e.oy * P, 1.15 * e.s * P ** .5, l, Math.atan2(e.vx, -e.vy), 0, STREAK, 0, [1, .92, .8], (1 - p) ** .7, 1.4, base); }
      else if (e.t === 'chunk') { const X = x + e.ox * P, Y = y + e.oy * P; if (e.hot) { this.put(X, Y, 11 * P, 11 * P, 0, 0, GLOW, 0, [1, .55, .18], .9 * (1 - p * .6), 0, base); this.put(X, Y, 3.4 * P, 3.4 * P, 0, 0, GLOW, 0, [1, .92, .7], 1, 0, base); } }
      else if (e.t === 'boost') { const X = x + e.px * P, Y = y + e.py * P, q = e.a / e.d, h = Math.atan2(e.dx * 4 * q ** 3 * .02, 1); this.missile(X, Y, h, 1.5 * e.s, P, 1 - smooth(.86, 1, q), base); }
    }
    for (const v of this.shots.values()) {
      if (v.gun) { this.burst(v, P, base); continue; } if (v.hx === undefined || v.tau >= 1) continue;
      const cold = v.up && v.tau < .035; this.missile(sx(v.hx), sy(v.hy), v.h, v.a ? .5 : v.k, P, 1, sun(v.hx, v.hy), cold);
    }
  }
  missile(x, y, h, k, P, al, L, cold) {
    const s = Math.sin(h), c = -Math.cos(h), l = 11 * k * P, big = P > 1.05, B = big ? l * .5 : 0;
    if (!cold) { const f = (big ? 26 : 19) * k * P; this.put(x - s * (f * .5 + B * .8), y - c * (f * .5 + B * .8), f * .34, f, h, 0, JET, x % 3, WHITE, al, 1.5, L); this.put(x - s * B, y - c * B, 30 * k * P, 30 * k * P, 0, 0, GLOW, 0, [1, .70, .36], .62 * al, 0, L); this.put(x - s * B, y - c * B, 7 * k * P, 7 * k * P, 0, 0, GLOW, 0, [1, .95, .82], al, 0, L); }
    if (big) this.put(x, y, Math.max(3.2, l * .30), l, h, 0, BODY, 0, [.78, .79, .77], al * smooth(1.05, 1.35, P), 0, L);
  }
  /** Очередь зенитных пушек: трассеры по дуге и мелкие разрывы у цели. */
  burst(v, P, L) {
    if (v.x1 === undefined) return; const c = this.cam, x0 = c.sx(v.x0), y0 = c.sy(v.y0), x1 = c.sx(v.x1), y1 = c.sy(v.y1), D = Math.hypot(x1 - x0, y1 - y0) || 1, h0 = Math.atan2(x1 - x0, y0 - y1); v.age = (v.age || 0) + 16;
    for (const b of v.b) {
      const t = (v.age - b.d) / 420; if (t < 0) continue; if (t >= 1) { if (!b.e) { b.e = 1; if (v.b.indexOf(b) % 3 === 0) this.add({ t: 'air', x: v.x1 + (Math.random() - .5) * 26 / c.scale * P, y: v.y1 + (Math.random() - .5) * 26 / c.scale * P, s: 12, d: 900, r: Math.random() * TAU, c: [.30, .30, .30], e: .7 }); } continue; }
      const w = b.j * D * t, x = x0 + (x1 - x0) * t - (y1 - y0) / D * w, y = y0 + (y1 - y0) * t + (x1 - x0) / D * w - Math.sin(t * Math.PI) * D * .05; this.put(x, y, 2.6 * P ** .4, 13 * P, h0, 0, STREAK, 0, [1, .95, .85], 1, 1.8, L);
      if (t < .12) this.put(x0, y0, 15 * P, 15 * P, 0, 0, GLOW, 0, [1, .82, .5], .9, 0, L);
    }
  }
  ribbon(T, P, sun) {
    const p = T.p, n = p.length; if (n < 2 || this.rn + n * 2 + 4 > 12000) return; const c = this.cam, d = this.rd, L = sun(p[n - 1].x, p[n - 1].y), a0 = this.rn, now = this.now; let len = 0, px = 0, py = 0, vis = false;
    const X = new Float32Array(n), Y = new Float32Array(n); for (let i = 0; i < n; i++) { X[i] = c.sx(p[i].x) + p[i].ox * P; Y[i] = c.sy(p[i].y) + p[i].oy * P; if (X[i] > -40 && Y[i] > -40 && X[i] < this.w + 40 && Y[i] < this.h + 40) vis = true; } if (!vis) return;
    let lr = 0, lg = 0, lb = 0;
    for (let i = 0; i < n; i++) {
      const i0 = Math.max(0, i - 1), i1 = Math.min(n - 1, i + 1); let nx = Y[i0] - Y[i1], ny = X[i1] - X[i0]; const l = Math.hypot(nx, ny); if (l > .001) { nx /= l; ny /= l; px = nx; py = ny; } else { nx = px; ny = py; }
      if (i) len += Math.hypot(X[i] - X[i - 1], Y[i] - Y[i - 1]); const age = clamp((now - p[i].t) / T.life), w = T.w * P * (.42 + (T.gr || 2.7) * age ** .62) * (T.dead ? 1 : Math.min(1, .35 + (n - 1 - i) * .16)), al = T.al * this.thin * (1 - smooth(.45, 1, age)) * Math.min(1, i * .6 + .1), heat = T.dead ? 0 : T.heat * Math.exp(-(n - 1 - i) * .85) * 1.6;
      if (i % 4 === 0) { lr = lg = lb = 0; for (const q of this.L) { const dx = q.x - X[i], dy = q.y - Y[i], k = q.i / (1 + (dx * dx + dy * dy) / (q.r * q.r) * 5); if (k > .01) { lr += k * q.c[0]; lg += k * q.c[1]; lb += k * q.c[2]; } } }
      for (let s = -1; s < 2; s += 2) { const j = this.rn++ * 20; d[j] = X[i] + nx * w * s; d[j + 1] = Y[i] + ny * w * s; d[j + 2] = s; d[j + 3] = len / (T.w * P * 9); d[j + 4] = nx; d[j + 5] = ny; d[j + 6] = age; d[j + 7] = heat; d[j + 8] = T.c[0]; d[j + 9] = T.c[1]; d[j + 10] = T.c[2]; d[j + 11] = al; d[j + 12] = L[0]; d[j + 13] = L[1]; d[j + 14] = L[2]; d[j + 15] = L[3]; d[j + 16] = lr; d[j + 17] = lg; d[j + 18] = lb; d[j + 19] = T.sd; }
    }
    this.runs.push([a0, this.rn - a0]);
  }
  /** Самые яркие источники для шейдера местности. */
  lights() {
    const c = this.cam; return this.L.filter(l => l.i > .05).sort((a, b) => b.i * b.r - a.i * a.r).slice(0, 8).map(l => ({ x: c.wx(l.x), y: c.wy(l.y), r: l.r * 1.9 / c.scale, i: l.i, c: l.c }));
  }
}

/** Бесшовный шум: R — крупные клубы, G — мелкие. */
function noiseTile(n) {
  const out = new Uint8Array(n * n * 2), H = new Float32Array(65536); let s = 1234567; for (let i = 0; i < 65536; i++) { s = Math.imul(s ^ s >>> 15, 0x2c1b3c6d) + 0x9e3779b9 | 0; H[i] = (s >>> 8 & 65535) / 65535; }
  const vn = (x, y, p, k) => { const i = Math.floor(x), j = Math.floor(y); let a = x - i, b = y - j; a = a * a * (3 - 2 * a); b = b * b * (3 - 2 * b); const h = (u, v) => H[((u % p + p) % p) * 251 + ((v % p + p) % p) * 13 + k * 977 & 65535]; return (h(i, j) * (1 - a) + h(i + 1, j) * a) * (1 - b) + (h(i, j + 1) * (1 - a) + h(i + 1, j + 1) * a) * b; };
  for (let c = 0; c < 2; c++) { const f0 = c ? 12 : 5; let lo = 9, hi = -9; const t = new Float32Array(n * n); for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { let v = 0, a = .5, f = f0; for (let o = 0; o < 5; o++) { v += a * vn(x / n * f, y / n * f, f, o + c * 7); a *= .52; f *= 2; } t[y * n + x] = v; if (v < lo) lo = v; if (v > hi) hi = v; } for (let i = 0; i < n * n; i++) out[i * 2 + c] = (t[i] - lo) / (hi - lo) * 255; }
  return out;
}

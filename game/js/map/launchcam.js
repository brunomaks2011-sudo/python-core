// Окно наблюдения: место пуска, уход ракеты в небо и цель в оптическом прицеле.
// Дым старта просчитан симуляцией (tools/vfx/launch.py), техника и ракеты отрендерены (tools/models), здесь они сводятся в один кадр.
// Координаты на месте пуска: U — ширины кадра, V — высоты кадра при исходном положении камеры, начало слева внизу.
import { program, texture, loadBitmap } from './glutil.js';
import { CAM_VS, CAM_FS, PIC_VS, PIC_FS, EYE_FS, GRAIN_FS, TRAIL_VS, TRAIL_FS } from './camshaders.js';
import { TOPS, artKey } from '../ui/art.js';
import { kmPerUnit } from './data.js';

const A = 16 / 9, RAD = Math.PI / 180, SL = 38 * RAD, TAU = Math.PI * 2, GLOW = 20, JET = 21, STREAK = 23, FLASH = 25;
const ROWS = 'pac3 aster v48 v82 buk amraam iris osa tor pants strela vt1 v96'.split(' ');
/** r — ракета, L — её длина в метрах, k — размах дыма наклонного старта, hot — двигатель работает уже в контейнере, m — срезы стволов на снимке. */
const GEAR = {
  patriot: { r: 'pac3', L: 5.2, k: 1.15 }, sampt: { r: 'aster', L: 4.9, hot: 1 }, s300ps: { r: 'v48', L: 7.5 }, iris: { r: 'iris', L: 3.25, hot: 1 }, nasams: { r: 'amraam', L: 3.66, k: .85 }, buk1: { r: 'buk', L: 5.55, k: 1 }, crotale: { r: 'vt1', L: 2.34, k: .66 }, osa: { r: 'osa', L: 3.16, k: .62 }, gepard: { gun: 1, m: [[.486, .518], [.353, .523]] }, mvg: { gun: 1, m: [[.562, .536]] },
  s400: { r: 'v48', L: 7.5 }, s300v4: { r: 'v82', L: 7.9 }, s300pm: { r: 'v48', L: 7.5 }, buk3: { r: 'buk', L: 5.55, k: 1 }, s350: { r: 'v96', L: 5.65 }, buk2: { r: 'buk', L: 5.55, k: 1 }, tor: { r: 'tor', L: 2.9 }, strela: { r: 'strela', L: 2.19, k: .6 }, pantsir: { r: 'pants', L: 3.2, k: .64 }, mog: { gun: 1, m: [[.540, .567], [.522, .567]] },
};
/** Ширина цели в прицеле, доля кадра. */
export const SIZE = { f16: .60, mig29: .60, su24: .64, saab: .72, su35: .62, mig31: .64, su34: .64, a50: .80, uav0: .50, uav1: .44, decoy0: .38, decoy1: .38, jet0: .42, jet1: .42, cruise0: .46, cruise1: .46, ball0: .50, ball1: .50, recon0: .34, recon1: .34 };
const clamp = (v, a = 0, b = 1) => v < a ? a : v > b ? b : v, mix = (a, b, t) => a + (b - a) * t, smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); }, rnd = (a, b) => a + Math.random() * (b - a);
/** Точка следа; s — пройденный путь, чтобы рисунок дыма не «плыл». */
const mark = (l, x, y, t, max = 60, k = A) => { const p = l[l.length - 1]; l.push({ x, y, t, s: p ? p.s + Math.hypot((x - p.x) * k, y - p.y) : 0 }); if (l.length > max) l.shift(); };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Камера симуляции дыма: точка в метрах → место на просчитанном кадре (0…1, снизу вверх). */
function eye(z, span) {
  const a = 34 * RAD, e = 2.2 * RAD, d = [Math.cos(a) * Math.cos(e), Math.sin(a) * Math.cos(e), Math.sin(e)], tx = 18 / 42, D = span / 2 / tx, f = d.map(v => -v), n = Math.hypot(f[0], f[1]), r = [f[1] / n, -f[0] / n, 0], u = [r[1] * f[2], -r[0] * f[2], r[0] * f[1] - r[1] * f[0]], o = [d[0] * D, d[1] * D, z + d[2] * D];
  return p => { const q = [p[0] - o[0], p[1] - o[1], p[2] - o[2]], m = Math.max(4, dot(q, f)); return [.5 + dot(q, r) / m / tx / 2, .5 + dot(q, u) / m / tx / 2, m]; };
}
const EV = eye(14, 32), ES = eye(12, 34), DIR = [Math.cos(SL), 0, Math.sin(SL)];

export class LaunchCam {
  constructor(F) { this.F = F; this.on = null; this.ok = false; this.sc = new Map(); this.sm = {}; this.rect = null; this.onEnd = () => {}; this.onCue = () => {}; this.n = 0; this.speed = 1; }

  // ── загрузка ──
  async load(base) {
    const gl = this.F.gl; this.base = base; this.ok = false; this.sc.clear(); this.sm = {}; this.on = null; if (gl.getParameter(gl.MAX_TEXTURE_SIZE) < 4096) return;
    this.pc = program(gl, CAM_VS, CAM_FS, 'место пуска'); this.pp = program(gl, PIC_VS, PIC_FS, 'снимок'); this.pe = program(gl, CAM_VS, EYE_FS, 'прицел'); this.pg = program(gl, CAM_VS, GRAIN_FS, 'зерно'); this.pt = program(gl, TRAIL_VS, TRAIL_FS, 'дым за ракетой');
    this.J = await (await fetch(`${base}art/launch.json`)).json(); this.wait = null; this.ok = true;
  }
  /** Общие кадры: ракеты и цели. Загружаются один раз, когда понадобятся. */
  common() {
    return this.wait ||= Promise.all(['rockets', 'targets'].map(n => loadBitmap(`${this.base}art/${n}.webp`))).then(im => {
      const gl = this.F.gl; [this.tr, this.tt] = im.map(src => texture(gl, { src, mip: true })); for (const i of im) i.close?.();
    }).catch(e => { this.wait = null; throw e; });
  }
  /** Просчитанный дым: v — выброс из контейнера, h — вертикальный старт с работающим двигателем, s — наклонный. */
  smoke(key) {
    const G = GEAR[key], k = G.gun ? '' : this.J[key].el < 90 ? 's' : G.hot ? 'h' : 'v'; if (!k) return null;
    return this.sm[k] ||= loadBitmap(`${this.base}art/smoke-${k}.webp`).then(src => { const t = texture(this.F.gl, { src, fmt: 'R8' }); src.close?.(); return t; }).catch(e => { delete this.sm[k]; throw e; });
  }
  async scene(key) {
    const S = this.sc; if (S.has(key)) { const t = S.get(key); S.delete(key); S.set(key, t); return t; }
    const im = await loadBitmap(`${this.base}art/l/${key}.webp`), gl = this.F.gl, t = texture(gl, { src: im }); im.close?.(); S.set(key, t);
    if (S.size > 7) { const k = [...S.keys()].find(k => k !== this.on?.key); gl.deleteTexture(S.get(k)); S.delete(k); } return t;
  }
  /** Заранее готовит кадры для техники, которая есть в партии. */
  async warm(keys) { if (!this.ok) return; try { await this.common(); for (const k of keys.slice(0, 6)) if (GEAR[k]) { await this.scene(k); await this.smoke(k); } } catch { /* загрузится при пуске */ } }

  // ── показ ──
  /** o: {key — тип комплекса, u — подразделение, a — цель, id — выстрел}. Возвращает true, если окно открылось. */
  async open(o) {
    const G = GEAR[o.key]; if (!this.ok || !G) return false; const n = ++this.n; let tex, fog;
    try { [tex, fog] = await Promise.race([Promise.all([this.scene(o.key), this.smoke(o.key), this.common()]), new Promise((_, no) => setTimeout(() => no(new Error('долго')), 3500))]); } catch { return false; }
    if (n !== this.n || !this.F.S) return false; const J = this.J[o.key], t = o.a, up = J.el === 90, gun = !!G.gun, dx = t.x - o.u.x, dy = t.y - o.u.y, cr = -dx * Math.cos(t.h || 0) - dy * Math.sin(t.h || 0);
    const c = this.on = { key: o.key, G, J, tex, fog, up, gun, hot: !!G.hot, ids: new Set([o.id]), u: o.u, tg: t.id, t: 0, ph: 1, st: gun ? -.3 : up && !G.hot ? -.8 : -.4, rate: 1, C: { x: .5, y: .512, z: 1 }, pts: [], free: null, near: [Math.random(), Math.random()], sh: 0, res: '', t3: 0, th: -1, p3: 0, P: [], bits: [], tr: [], sky: [Math.random() * 9, Math.random() * 9] };
    const k = t.w ? t.wk : artKey(t.k, t.s === 1 ? 1 : 0), i = TOPS.indexOf(k); c.cell = i < 0 ? 8 : i; c.kind = i < 0 ? 'uav0' : k; c.flip = cr >= 0 ? 1 : -1; c.air = !!t.w; c.side = dx < 0 ? -1 : 1;
    this.light(c); if (!gun) { this.fit(c); this.stepRocket(c, 0); } return true;
  }
  /** Закрыть окно и отменить то, что ещё загружается. */
  close() { this.n++; this.finish(); }
  finish() { if (this.on) { this.on = null; this.onEnd(); } }
  add(id) { this.on?.ids.add(id); }
  /** Исход выстрела: k — поражена, m — промах, o — цель сбил кто-то другой, s — цель исчезла раньше. */
  result(id, r) { const c = this.on; if (!c || c.res === 'k' || !c.ids.has(id)) return; c.ids.delete(id); if (r === 'k' || !c.ids.size) c.res = r === 's' && c.last === 'm' ? 'm' : r; c.last = r; }

  /** Совмещает просчитанный дым со снимком пусковой: масштаб, наклон, точка привязки. */
  fit(c) {
    const { J, G } = c, px = J.px, [um, vm] = J.muzzle, vg = J.ground[1]; let M;
    if (c.up) { const a = EV([0, 0, 0]), b = EV([0, 0, 8.6]), sy = (vm - vg) / (b[1] - a[1]); M = { sy, k: 0, q: a, u: um, v: vg, m: sy / 32, km: (vm - vg) / 8.6 / px }; }
    else {
      const k = G.k, b = Math.max(0, ((vm - vg) / px - 3.2 * k) / Math.sin(SL)), P0 = this.axis(J, -b), P1 = this.axis(J, -b + 8 * k), q0 = ES([0, 0, 3.2]), q1 = ES([DIR[0] * 8, 0, 3.2 + DIR[2] * 8]);
      M = { sy: 34 * k * px, k: (P1[0] - P0[0]) * A / (P1[1] - P0[1]) - (q1[0] - q0[0]) / (q1[1] - q0[1]), q: q0, u: P0[0], v: P0[1], m: k * px, km: k };
    }
    c.M = M;
  }
  /** Точка на оси ствола в s метрах от среза (перспектива снимка). */
  axis(J, s) { const [a, b, d] = J.muzzle, [x, y, z] = J.aim, w = Math.max(3, d + (z - d) * s / 10); return [(a * d + (x * z - a * d) * s / 10) / w, (b * d + (y * z - b * d) * s / 10) / w]; }
  put(M, q) { const y = q[1] - M.q[1]; return [M.u + M.sy * (q[0] - M.q[0] + M.k * y) / A, M.v + M.sy * y]; }
  /** Сопло на оси пуска: s — метры симуляции от среза (или от начала контейнера у наклонных). */
  at(c, s) { return this.put(c.M, c.up ? EV([0, 0, 8.6 + s]) : ES([DIR[0] * s, 0, 3.2 + DIR[2] * s])); }
  path(c, t) {
    if (!c.up) return t < 0 ? 0 : Math.max(0, 5 * t + 55 * t * t - 5.2);
    if (c.hot) return -6.2 + 46 * Math.max(0, t) ** 2;
    const L = c.G.L / c.M.km; if (t < 0) return t < -.5 ? -L : -L * (1 - ((t + .5) / .5) ** 1.6); return t < .95 ? 20.5 * t - 9.2 * t * t : 11.17 + 3 * (t - .95) + 22 * (t - .95) ** 2;
  }
  light(c) {
    this.F.night(c.u.x, c.u.y); const e = this.F.nightOn ? this.F.el : .8, N = 1 - smooth(-.16, -.01, e), D = (1 - smooth(.05, .24, e)) * (1 - N), d = 1 - N - D, m = (a, b, q) => a * d + b * D + q * N;
    c.L = { day: d, dusk: D, night: N, sun: [m(.80, .80, .085), m(.775, .56, .10), m(.73, .42, .145), m(.235, .17, .05)] };
  }

  // ── время ──
  step(dt, live) {
    const c = this.on; if (!c || !this.F.S) return; if (!live) { c.sh = 0; return; } const d = Math.min(dt, 50) / 1000, S = this.F.S; c.t += d; if (c.t % 1 < d) this.light(c);
    for (const id of c.ids) if (!S.s.shots.some(q => q.id === id) && (c.lost = (c.lost || 0) + d) > 2.5) this.result(id, S.air.has(c.tg) ? 'm' : 's');   // выстрел исчез без события
    const q = S.s.shots.find(q => c.ids.has(q.id)), g = S.air.get(c.tg); let eta = 99;
    if (q && g) { const f = kmPerUnit(q.y), al = this.F.alpha ?? 1, km = Math.hypot(q.x - g.x, q.y - g.y) * f, k0 = Math.hypot(q.ox - g.ox, q.oy - g.oy) * f; c.km = Number.isFinite(k0) ? k0 + (km - k0) * al : km; eta = km / (q.v * 5) / 12 / (this.speed || 1); } else if (c.km && c.th < 0) c.km *= Math.exp(-d * 5);
    if (c.ph < 3) { c.gun ? this.stepGun(c, d) : this.stepRocket(c, d); const long = c.gun ? 2.5 : c.fly > 1.25; if ((c.gun ? c.t > long : long) && (c.res || eta < 1.2)) { c.ph = 3; c.t3 = 0; } }
    else this.stepEye(c, d);
    for (const p of c.P) { p.a += d; p.x += p.vx * d; p.y += p.vy * d; p.vx *= 1 - 1.4 * d; p.vy *= 1 - 1.4 * d; } c.P = c.P.filter(p => p.a < p.d);
  }
  stepRocket(c, d) {
    const cold = c.up && !c.hot, slow = cold ? c.st < .9 ? .86 : c.st < 1.75 ? .60 : 1 : c.st < 0 ? 1 : c.st < .85 ? .40 : 1; c.rate += (slow - c.rate) * Math.min(1, d * 7); const ds = d * c.rate; const s0 = c.st; c.st += ds; const M = c.M, st = c.st, on = cold ? .93 : -.01; if (cold && s0 < -.5 && st >= -.5) this.onCue('eject', c.G.L / 7.5); if (s0 < on && st >= on) this.onCue('roar', c.G.L / 7.5);
    const fly = c.fly = (c.fly || 0) + (c.free ? d : 0);
    if (!c.free) {
      const s = c.s = this.path(c, st), a = this.at(c, s), b = this.at(c, s + c.G.L / M.km), dx = (b[0] - a[0]) * A, dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1e-4; c.n = a; c.dir = [dx / l, dy / l]; c.len = l; const e = c.up ? EV([0, 0, 8.6 + s]) : ES([DIR[0] * s, 0, 3.2 + DIR[2] * s]), qx = e[0], qy = e[1]; c.tk = c.G.L * c.J.px * (c.up ? 1 : ES([0, 0, 3.2])[2] / e[2]);
      if (c.up ? qy > .80 : qx < .17) this.trail(c, st);
      if (c.up ? qy > 1.04 : qx < .02) { const p = c.prev || a, v = Math.hypot((a[0] - p[0]) * A, a[1] - p[1]) / Math.max(ds, 1e-3); c.free = { x: a[0], y: a[1], v: clamp(v, 1.2, 3.6), h: Math.atan2(c.dir[1], c.dir[0]), l, tk: c.tk, z: clamp(l / .21, .95, 1.9) }; }
      c.prev = a;
    } else {
      const f = c.free, to = c.up ? Math.PI / 2 - c.side * .62 : f.h0 ??= f.h + (f.h > Math.PI / 2 ? -.10 : .10); f.v += ((c.up ? 3.3 : 3.2) - f.v) * Math.min(1, ds * 1.6); f.h += (to - f.h) * Math.min(1, ds * (c.up ? smooth(0, 1.4, fly) * 1.05 : .8)); const k = f.v * ds; f.x += Math.cos(f.h) * k / A; f.y += Math.sin(f.h) * k; c.n = [f.x, f.y]; c.dir = [Math.cos(f.h), Math.sin(f.h)]; this.trail(c, st);
      const u = f.v * d * .19; c.near[0] += c.dir[0] * u; c.near[1] += c.dir[1] * u;
    }
    this.follow(c, d, st, fly);
    // сила факела у земли
    const burn = cold ? smooth(.90, .99, st) : smooth(-.02, .05, st), h = Math.max(0, c.s ?? 60); c.I = burn * (.88 + .24 * Math.random()) * (c.up ? 1.5 / (1 + (Math.max(0, h - (cold ? 11 : 4)) / 13) ** 2) : 1.7 / (1 + (h / 9) ** 2)) * (c.free ? Math.exp(-fly * 4) : 1); c.burn = burn; c.sh = this.F.reduce ? 0 : c.I * .010 + (c.free ? .0022 : 0);
  }
  /** Камера: сначала отъезжает, чтобы в кадре были и машина, и ракета, затем уходит вверх вслед за ней. */
  follow(c, d, st, fly) {
    const C = c.C, lock = smooth(0, 1.2, fly), z0 = 1 + (c.hot ? .60 * smooth(.02, .50, st) + .24 * smooth(.48, .80, st) : c.up ? .56 * smooth(-.15, .85, st) + .26 * smooth(.86, 1.45, st) : .30 * smooth(-.05, .34, st)), Z = C.z = c.free ? mix(c.z0 ?? z0, c.free.z, smooth(0, 1.5, fly)) : c.z0 = z0;
    const nx = c.n[0] + c.dir[0] * c.len / A, ny = c.n[1] + c.dir[1] * c.len, mx = c.n[0] + c.dir[0] * c.len * .3 / A, my = c.n[1] + c.dir[1] * c.len * .3;
    const lo = Z * .5 + .012, wy = Math.max(lo, mix(ny + .07 * Z - Z * .5, my - (c.up ? .14 : .08) * Z, lock)), free = smooth(.86, 1.25, C.y - Z * .5 + .5), side = c.up ? 0 : .10 * Z / A, wx = mix(.5, mix(clamp(mx, nx - .43 * Z, nx + .43 * Z), mx - Math.sign(c.dir[0]) * side, lock), free), r = mix(c.up ? 13 : 15, 30, lock);
    C.x += (wx - C.x) * (1 - Math.exp(-d * r * mix(.45, 1, lock))); C.y = Math.max(lo, C.y + (wy - C.y) * (1 - Math.exp(-d * r)));
  }
  trail(c, st) { mark(c.pts, c.n[0], c.n[1], st, 240, A); }
  stepGun(c, d) {
    c.st += d; const st = c.st, on = st > .12 && st < .78 || st > 1.05 && st < 1.7 || st > 1.95 && st < 2.6; c.I = Math.max(0, (c.I || 0) - d * 16); c.sh = this.F.reduce ? 0 : c.I * .0045;
    if (on && !c.fire) this.onCue('burst', 1); c.fire = on;
    if (on && (c.gap = (c.gap || 0) - d) <= 0) { c.gap = .058; c.I = 1; c.alt = ((c.alt || 0) + 1) % c.G.m.length; const m = c.G.m[c.alt]; c.tr.push({ t: 0, b: c.alt, j: rnd(-1, 1), v: rnd(-1, 1) }); c.P.push({ x: m[0] - .012, y: m[1], vx: rnd(-.05, .02), vy: rnd(.02, .07), s0: .05, s1: rnd(.14, .24), a: 0, d: rnd(.8, 1.4), f: Math.random() * 16 | 0, r: rnd(-1, 1) }); }
    for (const q of c.tr) q.t += d; c.tr = c.tr.filter(q => q.t < .5);
  }
  stepEye(c, d) {
    c.t3 += d; c.mo = (c.mo || 0) + ((c.res === 'm' ? 1 : 0) - (c.mo || 0)) * Math.min(1, d * 9); c.sky[0] += c.flip * d * (c.air ? .30 : .20); c.sky[1] += d * .03;
    if (c.th < 0) {
      if (!c.res) c.p3 += (Math.min(.84, c.t3 * .8) - c.p3) * Math.min(1, d * 6); else { c.go = (c.go || 0) + d; c.p3 += d * mix(.75, 3.2, smooth(0, .5, c.go)); }
      if (c.gun && (c.gap = (c.gap || 0) - d) <= 0 && c.t3 % .9 < .62) { c.gap = .05; c.tr.push({ t: 0, x: rnd(-1, 1), y: rnd(-1, 1), b: Math.random() < .3 }); }
      if (c.p3 >= 1 && (!c.gun || c.t3 > .9)) { c.th = 0; this.hit(c); }
    } else { c.th += d; if (c.th > (c.res === 'k' || c.res === 'o' ? 2.5 : 1.7)) { this.finish(); return; } }
    for (const q of c.tr) q.t += d; c.tr = c.tr.filter(q => q.t < .55);
    for (const b of c.bits) { b.vy -= .62 * d; b.x += b.vx * d; b.y += b.vy * d; mark(b.p, b.x, b.y, c.t); }
  }
  /** Путь ракеты в прицеле: p < 1 — подход, больше — после промаха. Возвращает место и направление. */
  way(c, p) {
    const ox = c.flip > 0 ? -1 : 1, [x0, y0] = this.spot(c), k = (c.mo || 0) * smooth(.45, 1, p), bx = x0 + ox * .05 * k, by = y0 - .20 * k, ax = .5 + ox * .56, ay = -.16, f = q => { const e = q < 1 ? 1 - (1 - q) ** 1.7 : 1, z = Math.max(0, q - 1); return [mix(ax, bx, e) - ox * z * .62, mix(ay, by, e) - Math.sin(e * Math.PI) * .05 + z * .10]; }, a = f(p), b = f(p + .03);
    return [a[0], a[1], Math.atan2((b[0] - a[0]) * A, b[1] - a[1])];
  }
  hit(c) {
    c.cut = [1, -1].map(i => ({ i, vx: (i > 0 ? .03 : -.11) * rnd(.7, 1.3), vy: rnd(-.10, .02), w: (c.air ? rnd(.35, .8) : rnd(1.4, 3.2)) * (Math.random() < .7 ? i : -i), p: [] }));
    this.onCue(c.res === 'k' || c.res === 'o' ? 'hit' : c.res === 'm' ? 'pop' : '', 1); if (c.res !== 'k' && c.res !== 'o') return; const [x, y] = this.spot(c), n = c.air ? 9 : 7;
    for (let i = 0; i < n; i++) { const a = rnd(0, TAU), v = rnd(.08, .46); c.bits.push({ x, y, vx: Math.cos(a) * v / A + c.flip * .10, vy: Math.sin(a) * v + .10, p: [], k: rnd(.5, 1.2) }); }
  }
  /** Место цели в прицеле: лёгкое дрожание сопровождения. */
  spot(c) { const t = c.t3; return [.5 + .010 * Math.sin(t * 1.9) + .004 * Math.sin(t * 7.3), .5 + .012 * Math.sin(t * 1.3 + 1) + .004 * Math.sin(t * 8.9)]; }

  // ── кадр ──
  draw() {
    const c = this.on, r = this.rect, F = this.F, gl = F.gl; if (!r || r.w < 40) return; const k = F.cv.width / F.w, w = r.w, h = r.h, keep = F.L, now = F.now / 1000;
    const X = Math.round(r.x * k), Y = Math.round(F.cv.height - (r.y + h) * k), PW = Math.round(w * k), PH = Math.round(h * k); gl.enable(gl.SCISSOR_TEST); gl.scissor(X, Y, PW, PH); gl.viewport(X, Y, PW, PH); F.L = []; F.n = 0; F.rn = 0; F.runs = [];
    c.ph < 3 ? this.drawSite(c, w, h, now) : this.drawEye(c, w, h, now);
    F.L = keep; F.n = 0; gl.bindVertexArray(null); gl.disable(gl.SCISSOR_TEST); gl.viewport(0, 0, F.cv.width, F.cv.height);
  }
  full() { const gl = this.F.gl; gl.bindVertexArray(this.F.v0); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); }
  bind(u, t, name, loc) { const gl = this.F.gl; gl.activeTexture(gl.TEXTURE0 + u); gl.bindTexture(gl.TEXTURE_2D, t); gl.uniform1i(loc[name], u); }
  drawSite(c, w, h, now) {
    const F = this.F, gl = F.gl, L = c.L, J = c.J, C = c.C, M = c.M, sh = c.sh || 0, cx = C.x + Math.sin(now * 61) * sh * .6 + Math.sin(now * 37) * sh * .4, cy = C.y + Math.cos(now * 53) * sh + Math.sin(now * 29) * sh * .5, Z = C.z, sx = x => ((x - cx) / Z + .5) * w, sy = y => (.5 - (y - cy) / Z) * h, sun = L.sun, fly = c.fly || 0;
    gl.disable(gl.BLEND); gl.useProgram(this.pc.p); const u = this.pc.u; gl.uniform4f(u.u_c, cx, cy, Z, A); gl.uniform4f(u.u_d, L.day, L.dusk, L.night, now % 500);
    const near = c.free ? .55 * smooth(.35, 1.1, fly) * smooth(.30, .85, Math.sin(fly * 2.3) * .5 + .5) : 0; gl.uniform4f(u.u_y, c.near[0], c.near[1], near, mix(1, 1.35, L.night) + (c.up && !c.hot ? Math.exp(-Math.max(0, c.st - .95) * 5) * (c.st > .95 ? .5 : 0) : 0));
    const vis = c.gun ? 0 : c.up ? 1 : 1 - smooth(2.1, 2.9, c.st), f = clamp(c.st * 12.5 - 1, 0, 38.99); gl.uniform4f(u.u_f, Math.floor(f), f % 1, vis * smooth(.01, .08, c.st), c.up ? 1.0 : 2);
    if (M) { gl.uniform4f(u.u_q, M.q[0], M.q[1], M.u, M.v); gl.uniform4f(u.u_r, A / M.sy, 0, -M.k / M.sy, 1 / M.sy); }
    const n = c.gun ? c.G.m[c.alt || 0] : c.n; gl.uniform4f(u.u_g, n[0], n[1], (c.I || 0) * (c.gun ? .9 : 1), c.gun ? (c.I || 0) * .3 : c.burn * (c.free ? .55 : 1)); gl.uniform2f(u.u_k, c.hot ? .30 + .62 * smooth(.6, 1.8, c.st) : c.up ? .30 + .62 * smooth(1.2, 2.4, c.st) : .22 + .45 * smooth(.6, 1.8, c.st), .10); gl.uniform3f(u.u_s, cy - Z * .5 < 1 ? 1 : 0, J.muzzle[1], J.ground[1]); gl.uniform2f(u.u_w, .5 + 1.2 * Math.tanh((cx - .5) / 1.2) - cx, cy > 1.2 ? 1.2 + 1.1 * (1 - Math.exp((1.2 - cy) / 2.2)) - cy : 0);
    this.bind(0, c.tex, 'u_l', u); this.bind(1, c.fog || F.nt, 'u_m', u); this.bind(2, F.nt, 'u_n', u); this.full();
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D_ARRAY, F.at); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, F.nt);
    if (c.gun) {
      for (const p of c.P) { const q = p.a / p.d, s = mix(p.s0, p.s1, q ** .6) * h; F.put(sx(p.x), sy(p.y), s, s, p.r, 0, 1, p.f, [.62, .61, .58], .30 * smooth(0, .1, q) * (1 - smooth(.3, 1, q)), 0, sun); }
      const at = (b, q) => { const m = c.G.m[b], o = this.axis(J, q), f = J.muzzle[2] / Math.max(3, J.muzzle[2] + (J.aim[2] - J.muzzle[2]) * q / 10); return [sx(o[0] + (m[0] - J.muzzle[0]) * f), sy(o[1] + (m[1] - J.muzzle[1]) * f)]; };
      for (const q of c.tr) { const s = 4 + q.t * 150, [x, y] = at(q.b, s), [ex, ey] = at(q.b, s + 3), f = s * .0014 * h; F.put(x + q.j * f, y + q.v * f, .012 * h, Math.min(.42 * h, Math.hypot(ex - x, ey - y)), Math.atan2(ex - x, y - ey), 0, STREAK, 0, [1, .93, .82], 1, 2.1, sun); }
      if (c.I > .25) {
        const [X, Y] = at(c.alt || 0, 0), [ax, ay] = at(c.alt || 0, 1.5), hd = Math.atan2(ax - X, Y - ay), g = c.I * c.I, s = J.px * h * (1.1 + .5 * g); F.put(X, Y, s * 7, s * 7, 0, 0, GLOW, 0, [1, .66, .30], .5 * g * mix(.6, 1, L.night), 0, sun);
        F.put(X + Math.sin(hd) * s * .62, Y - Math.cos(hd) * s * .62, s * .62, s * 1.35, hd + Math.PI, 0, JET, now * 7 % 3, [1, 1, 1], g, 2.2, sun); F.put(X + Math.sin(hd) * s * .16, Y - Math.cos(hd) * s * .16, s * 1.25, s * 1.25, 0, 0, FLASH, now * 13 % 1, [1, 1, 1], g, .8 * g, sun);
      }
      F.flush(); F.sprites(0, F.n, w, h); return;
    }
    // след выше просчитанного облака
    const m = M.m * (c.up ? 1 : 1.15), jet = [sx(c.n[0]), sy(c.n[1])], hot = c.burn, S1 = c.pts.at(-1)?.s || 0, seam = (c.up ? .07 : .13) * M.sy, fog = c.free ? smooth(.2, 1.1, fly) : 0; this.strip(c.pts, sx, sy, h / Z, (p, i, n) => { const a = c.st - p.t, q = clamp(a / 3.2), b = Math.max(fog, smooth(0, seam, p.s - c.pts[0].s)), l = (S1 - p.s) / M.sy; return { w: m * (.36 + 3.4 * Math.min(a, .5) + .9 * Math.max(0, a - .5) ** .7), age: q * .82, al: .95 * (1 - smooth(.62, 1, q)) * b, heat: 1.6 * Math.exp(-a * 24) * b * b, near: 1.15 * Math.exp(-l * 3.2) * mix(1, .30, L.day) * b }; }, [.92, .92, .90], sun, 1);
    this.strips(w, h);
    // факел и ракета; пока она в контейнере, всё ниже среза скрыто
    const [dx, dy] = c.dir, ang = Math.atan2(-dy, dx), len = c.len / Z * h, cw = len / .94, chh = (c.free ? c.free.tk : c.tk) / .94 * 112 / 512 / Z * h, mu = J.muzzle, inside = !c.free && ((c.n[0] - mu[0]) * A * dx + (c.n[1] - mu[1]) * dy) < 0, clip = inside ? [dx, -dy, dx * sx(mu[0]) - dy * sy(mu[1])] : [0, 0, -1];
    const px = sx(c.n[0] + dx * c.len * .5 / A), py = sy(c.n[1] + dy * c.len * .5), gl_ = mix(.45, 1, L.night); const hd = Math.atan2(dx, dy);
    this.pic(this.tr, [px, py, cw, chh], ang, w, h, [0, ROWS.indexOf(c.G.r) / ROWS.length, 1, 1 / ROWS.length], [sun[0] * 1.0 + sun[3], sun[1] * 1.0 + sun[3], sun[2] * 1.0 + sun[3], 1], clip, [0, 0, 1, 0], [0, 0, 0, hot * mix(.25, 1.1, L.night)]);
    if (hot > .01 && !inside) {
      const s = c.len / Z * h, out = c.free ? 9 : ((c.n[0] - mu[0]) * A * dx + (c.n[1] - mu[1]) * dy) / Z * h * 1.06 + s * .06, fl = Math.min(out, s * (.98 + .16 * Math.sin(now * 47) * Math.sin(now * 31))), wd = chh * 1.35, [x, y] = jet; gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D_ARRAY, F.at); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, F.nt);
      F.put(x - dx * fl * .5, y + dy * fl * .5, wd, fl, hd, 0, JET, now % 3, [1, 1, 1], hot, 1.9, sun); F.put(x - dx * fl * .30, y + dy * fl * .30, wd * .55, fl * .62, hd, 0, JET, now * 1.7 % 3, [1, 1, 1], hot, 3, sun);
      F.put(x - dx * fl * .12, y + dy * fl * .12, s * 1.5, s * 1.5, 0, 0, GLOW, 0, [1, .66, .32], .55 * gl_ * hot, 0, sun); F.put(x - dx * fl * .06, y + dy * fl * .06, chh * 1.5, chh * 1.5, 0, 0, GLOW, 0, [1, .95, .82], .95 * hot, 0, sun);
    }
    F.flush(); F.sprites(0, F.n, w, h);
  }
  /** Лента дыма по точкам; f(точка, номер, всего) → ширина в долях кадра, возраст, плотность, жар. */
  strip(p, sx, sy, k, f, col, sun, sd) {
    const F = this.F, n = p.length, d = F.rd; if (n < 2 || F.rn + n * 2 > 11000) return; const a0 = F.rn; let px = 0, py = 0; const X = p.map(q => sx(q.x)), Y = p.map(q => sy(q.y));
    for (let i = 0; i < n; i++) {
      const i0 = Math.max(0, i - 2), i1 = Math.min(n - 1, i + 2); let nx = Y[i0] - Y[i1], ny = X[i1] - X[i0]; const l = Math.hypot(nx, ny); if (l > .001) { nx /= l; ny /= l; px = nx; py = ny; } else { nx = px; ny = py; }
      const o = f(p[i], i, n), w = o.w * k, g = o.near || 0;
      for (let s = -1; s < 2; s += 2) { const j = F.rn++ * 20; d[j] = X[i] + nx * w * s; d[j + 1] = Y[i] + ny * w * s; d[j + 2] = s; d[j + 3] = p[i].s / .42; d[j + 4] = nx; d[j + 5] = ny; d[j + 6] = o.age; d[j + 7] = o.heat; d[j + 8] = col[0]; d[j + 9] = col[1]; d[j + 10] = col[2]; d[j + 11] = o.al; d[j + 12] = sun[0]; d[j + 13] = sun[1]; d[j + 14] = sun[2]; d[j + 15] = sun[3]; d[j + 16] = g; d[j + 17] = g * .55; d[j + 18] = g * .22; d[j + 19] = sd; }
    }
    F.runs.push([a0, F.rn - a0]);
  }
  /** Отправляет накопленное и рисует ленты дыма. */
  strips(w, h, grey = 0) {
    const F = this.F, gl = F.gl, u = this.pt.u; F.flush(); if (!F.runs.length) return; gl.useProgram(this.pt.p); gl.uniform2f(u.u_v, w, h); gl.uniform1f(u.u_g, grey); this.bind(1, F.nt, 'u_n', u); gl.bindVertexArray(F.rv); for (const [a, n] of F.runs) gl.drawArrays(gl.TRIANGLE_STRIP, a, n); F.runs = []; F.rn = 0;
  }
  pic(tex, r, ang, w, h, uv, m, clip, hot, e) {
    const gl = this.F.gl, u = this.pp.u; gl.useProgram(this.pp.p); gl.uniform4f(u.u_r, ...r); gl.uniform2f(u.u_a, Math.sin(ang), Math.cos(ang)); gl.uniform2f(u.u_v, w, h); gl.uniform4f(u.u_t, ...uv); gl.uniform4f(u.u_m, ...m); gl.uniform3f(u.u_k, ...clip); gl.uniform4f(u.u_h, ...hot); gl.uniform4f(u.u_e, ...e); this.bind(0, tex, 'u_i', u); this.full();
  }

  // ── прицел ──
  drawEye(c, w, h, now) {
    const F = this.F, gl = F.gl, t = c.t3, [x0, y0] = this.spot(c), X = x0 * w, Y = (1 - y0) * h, T = this.J._t[c.kind], wd = (SIZE[c.kind] || .45) * (.94 + .06 * Math.sin(t * .7)) * w, dead = c.th >= 0 && (c.res === 'k' || c.res === 'o'), away = c.th >= 0 && c.res === 's' ? smooth(0, .8, c.th) : 0, sun = [.5, .5, .5, .30], fl = dead ? Math.exp(-c.th * 9) * (F.reduce ? .15 : .75) : 0;
    gl.disable(gl.BLEND); gl.useProgram(this.pe.p); let u = this.pe.u; gl.uniform4f(u.u_c, c.sky[0], c.sky[1], 1.25, A); gl.uniform4f(u.u_d, 0, 0, 0, now % 500); gl.uniform4f(u.u_y, fl * .35, 0, 0, 0); this.bind(0, F.nt, 'u_n', u); this.full();
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); const vx = x => x * w, vy = y => (1 - y) * h, arr = () => { gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D_ARRAY, F.at); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, F.nt); };
    const jink = c.th > 0 && c.res === 'm' ? smooth(.1, 1, c.th) : 0, tx = X + c.flip * away * w, ty = Y - jink * wd * .05, rot = -c.flip * jink * .10, col = c.cell % 4 / 4, row = Math.floor(c.cell / 4) / 5, ball = c.kind.startsWith('ball'), hp = ball ? [T[2], 1 - T[3]] : [T[0], 1 - T[1]], prop = /^(uav|decoy|recon)/.test(c.kind), broke = dead && c.th > .07, f = c.flip;
    const body = (x, y, a, al, clip, heat) => this.pic(this.tt, [x, y, wd * f, wd * 9 / 16], a, w, h, [col, row, .25, .2], [.97, 1, .97, al], clip, [hp[0], hp[1], prop ? .055 : ball ? .10 : .085, (prop ? .75 : 1.35) * heat * (.92 + .08 * Math.sin(now * 40))], [1, dead ? .55 : .43, .34, 0]);
    if (!broke) body(tx, ty, rot, 1, [0, 0, -1e9], 1);
    else {                                              // корпус ломается пополам, половины кувыркаются и горят
      const e = c.th - .07, al = 1 - smooth(1.6, 2.3, e);
      for (const q of c.cut) {
        const a = q.w * e, k = q.i * .17 * wd * f, gx = X + k + f * q.vx * e * h * 1.6, gy = Y - q.vy * e * h + .42 * e * e * h, nx = Math.cos(a) * f * q.i, ny = Math.sin(a) * f * q.i, cx = gx - Math.cos(a) * k, cy = gy - Math.sin(a) * k; q.c = [cx, cy, nx, ny];
        if (e > .02) mark(q.p, cx / w, 1 - cy / h, c.t, 160);
        this.strip(q.p.map(p => ({ ...p, x: p.x - f * (c.t - p.t) * .10, y: p.y + (c.t - p.t) * .05 })), vx, vy, h, p => { const a = c.t - p.t; return { w: (c.air ? 1 : .62) * (.022 + .085 * clamp(a / 1.6) ** .6), age: clamp(a * .42), al: .72 * al ** .5 * Math.exp(-a * .5), heat: 1.7 * Math.exp(-a * 6), near: .30 * Math.exp(-a * 3.5) }; }, [.46, .46, .46], sun, .3 + q.i * .2);
      }
      this.strips(w, h, 1); for (const q of c.cut) { const [cx, cy, nx, ny] = q.c; body(cx, cy, q.w * e, al, [nx, ny, cx * nx + cy * ny], q.i > 0 ? 0 : Math.exp(-e * 2)); }
    }
    for (const b of c.bits) this.strip(b.p, vx, vy, h, p => { const a = c.t - p.t; return { w: (.004 + .020 * clamp(a / 1.2) ** .6) * b.k, age: clamp(a / 1.5), al: .55 * (1 - smooth(.5, 1.4, a)), heat: 1.6 * Math.exp(-a * 9), near: .3 * Math.exp(-a * 5) }; }, [.42, .42, .42], sun, b.k);
    this.strips(w, h, 1);
    arr(); const ox = c.flip > 0 ? -1 : 1, fire = [1, 1, 1];
    if (c.gun) for (const q of c.tr) {
      const p = q.t / .42, sxx = mix(.5 + ox * .32, x0 + q.x * .13, p), yy = mix(-.10, y0 + q.y * .16, p); if (p < 1) { const a = Math.atan2((x0 + q.x * .13 - .5 - ox * .32) * w, (y0 + q.y * .16 + .10) * h); F.put(sxx * w, (1 - yy) * h, mix(5, 2.4, p), mix(.16, .035, p) * h, a, 0, STREAK, 0, fire, 1, 2.2, sun); }
      else if (q.b) { const e = (q.t - .42) / .13; F.put((x0 + q.x * .13) * w, (1 - y0 - q.y * .16) * h, .10 * h, .10 * h, q.x * 9, 0, 3, e * 30, [.5, .5, .5], 1 - e * .5, 1.6, sun); }
    }
    else if (c.th < 0 || c.res === 'm' && c.th < .55) {              // ракета подходит снизу: уменьшается и сближается
      const p = c.th < 0 ? c.p3 : 1 + c.th * .9, [x, y, a] = this.way(c, p), s = mix(.20, .030, Math.min(1, p ** .7)) * h;
      mark(c.dot ||= [], x, y, c.t, 46); F.put(x * w, (1 - y) * h, s * 2.6, s * 2.6, 0, 0, GLOW, 0, fire, .75, 0, sun); F.put(x * w, (1 - y) * h, s * .62, s * .62, 0, 0, GLOW, 0, fire, 1, 0, sun); F.put(x * w - Math.sin(a) * s * .7, (1 - y) * h + Math.cos(a) * s * .7, s * .42, s * 1.5, a, 0, JET, now % 3, fire, .9, 2.2, sun);
    }
    if (c.dot && !dead) { this.strip(c.dot, vx, vy, h, (p, i, n) => { const a = c.t - p.t; return { w: mix(.026, .005, i / n) * (1 + 2.4 * a), age: clamp(a / 1.1), al: .30 * (1 - smooth(.12, .85, a)), heat: 1.1 * Math.exp(-a * 17), near: 0 }; }, [.50, .50, .50], sun, .7); }
    if (c.th >= 0) {
      const e = c.th, big = wd / w > .55 ? 1.25 : 1;
      if (dead) {
        const s = .74 * h * big; const q = mix(1.25, .42, smooth(0, 1.3, e)); F.put(X, Y, s, s, c.flip * .4, 0, 3, clamp(e / 2.2) ** .80 * 47, [q, q, q], 1 - smooth(1.2, 2.2, e), 3.4, sun); F.put(X, Y, s * 1.7, s * 1.7, 0, 0, GLOW, 0, fire, .55 * Math.exp(-e * 2.4), 0, sun); if (broke) for (const q of c.cut) { const g = (.8 + .2 * Math.sin(now * 43 + q.i) * Math.sin(now * 29)) * (c.air ? 1 : .6) * (1 - smooth(1.5, 2.3, e)); F.put(q.c[0], q.c[1], .20 * h * g, .20 * h * g, 0, 0, GLOW, 0, fire, .95 * g, 0, sun); F.put(q.c[0], q.c[1], .075 * h * g, .075 * h * g, 0, 0, GLOW, 0, fire, g, 0, sun); }
        if (e < .24) { F.put(X, Y, s * 1.3, s * 1.3, 0, 0, FLASH, .37, fire, 1 - e / .24, 1.6, sun); F.put(X, Y, s * 4, s * 4, 0, 0, GLOW, 0, fire, 1 - e / .24, 0, sun); }
        for (const b of c.bits) { const s = .020 * h * b.k; F.put(b.x * w, (1 - b.y) * h, s * 3, s * 3, 0, 0, GLOW, 0, fire, .8 * (1 - smooth(1.2, 2.2, e)), 0, sun); F.put(b.x * w, (1 - b.y) * h, s, s, 0, 0, GLOW, 0, fire, 1 - smooth(1.4, 2.4, e), 0, sun); }
      } else if (c.res === 'm' && e > .5 && !c.gun) { const q = e - .5, [x1, y1] = this.way(c, 1.45), x = x1 * w, y = (1 - y1) * h, s = .20 * h; F.put(x, y, s, s, 1, 0, 3, clamp(q / 1.1) ** .8 * 47, [.5, .5, .5], 1 - smooth(.7, 1.2, q), 1.9 * Math.exp(-q), sun); if (q < .14) F.put(x, y, s * 2.4, s * 2.4, 0, 0, GLOW, 0, fire, 1 - q / .14, 0, sun); }
    }
    this.strips(w, h, 1); arr(); F.sprites(0, F.n, w, h, 1);
    gl.useProgram(this.pg.p); u = this.pg.u; gl.uniform4f(u.u_d, 0, 0, 0, now % 500); gl.uniform4f(u.u_y, fl * .85, 0, 0, 0); this.full();
  }
}

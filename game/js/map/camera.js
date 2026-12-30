// Камера карты: центр в юнитах, масштаб z как у веб-карт (z8 — масштаб референса).
import { W } from './data.js';

export const scaleOf = z => Math.pow(2, z) * 256 / W;      // пикселей на юнит

export class Camera {
  constructor(box) {
    this.box = box;
    this.x = 612000; this.y = 352000; this.z = 5;
    this.tx = this.x; this.ty = this.y; this.tz = this.z;
    this.w = 1; this.h = 1;
    this.pad = { l: 0, r: 0, t: 0, b: 0 };                 // панели интерфейса поверх карты
    this.vx = 0; this.vy = 0;
    this.anim = null;
    this.maxZ = 11;
  }
  get scale() { return scaleOf(this.z); }
  get minZ() {
    const b = this.box;
    // вся карта должна помещаться между панелями
    const p = this.pad, w = Math.max(80, this.w - p.l - p.r), h = Math.max(80, this.h - p.t - p.b), s = Math.min(w / (b.x1 - b.x0), h / (b.y1 - b.y0)) * .97;
    return Math.log2(s * W / 256);
  }
  resize(w, h) { this.w = w; this.h = h; this.clamp(true); }
  sx(x) { return (x - this.x) * this.scale + this.w / 2; }
  sy(y) { return (y - this.y) * this.scale + this.h / 2; }
  wx(sx) { return (sx - this.w / 2) / this.scale + this.x; }
  wy(sy) { return (sy - this.h / 2) / this.scale + this.y; }
  view(m = 0) {
    const s = this.scale, a = this.w / 2 / s + m, b = this.h / 2 / s + m;
    return { x0: this.x - a, x1: this.x + a, y0: this.y - b, y1: this.y + b };
  }
  clamp(hard) {
    const mz = this.minZ;
    this.tz = Math.min(this.maxZ, Math.max(mz, this.tz));
    if (hard) this.z = Math.min(this.maxZ, Math.max(mz, this.z));
    const s = scaleOf(this.tz), b = this.box, hw = this.w / 2 / s, hh = this.h / 2 / s;
    const m = 60 / s;
    const lim = (v, a, c, h, l, r) => (c - a + (l + r) / s < 2 * h ? (a + c) / 2 - (l - r) / 2 / s : Math.min(c - h + m + r / s, Math.max(a + h - m - l / s, v)));
    this.tx = lim(this.tx, b.x0, b.x1, hw, this.pad.l, this.pad.r);
    this.ty = lim(this.ty, b.y0, b.y1, hh, this.pad.t, this.pad.b);
    if (hard) { this.x = this.tx; this.y = this.ty; }
  }
  /** Масштаб вокруг точки экрана. */
  zoomAt(sx, sy, dz, instant) {
    this.anim = null; this.vx = this.vy = 0;
    const z0 = this.tz, s0 = scaleOf(z0);
    const wx = (sx - this.w / 2) / s0 + this.tx, wy = (sy - this.h / 2) / s0 + this.ty;
    this.tz = Math.min(this.maxZ, Math.max(this.minZ, z0 + dz));
    const s1 = scaleOf(this.tz);
    this.tx = wx - (sx - this.w / 2) / s1;
    this.ty = wy - (sy - this.h / 2) / s1;
    this.clamp();
    if (instant) { this.x = this.tx; this.y = this.ty; this.z = this.tz; }
  }
  pan(dx, dy) {
    this.anim = null;
    const s = this.scale;
    this.tx -= dx / s; this.ty -= dy / s; this.tz = this.z;
    this.clamp();
    this.x = this.tx; this.y = this.ty;
  }
  fling(vx, vy) { this.vx = vx; this.vy = vy; }
  /** Перелёт к точке с учётом панелей. */
  flyTo(x, y, z, ms = 900) {
    if (z == null) z = Math.max(this.z, 7);
    z = Math.min(this.maxZ, Math.max(this.minZ, z));
    const s = scaleOf(z);
    x -= (this.pad.l - this.pad.r) / 2 / s;
    y -= (this.pad.t - this.pad.b) / 2 / s;
    this.vx = this.vy = 0;
    this.tx = x; this.ty = y; this.tz = z; this.clamp();
    if (ms <= 0) { this.x = this.tx; this.y = this.ty; this.z = this.tz; this.anim = null; return; }
    const s0 = this.scale, d = Math.hypot(this.tx - this.x, this.ty - this.y);
    // дуга: на дальних перелётах камера сначала отъезжает
    const span = Math.max(this.w, this.h);
    const dip = Math.max(0, Math.log2(d * Math.min(s0, s) / span + 1e-9) + .6);
    this.anim = { t: 0, ms: ms + Math.min(700, dip * 220), x0: this.x, y0: this.y, z0: this.z, x1: this.tx, y1: this.ty, z1: this.tz, dip: Math.min(dip, 4) };
  }
  fitBox(b, ms = 900, margin = 60) {
    const w = this.w - this.pad.l - this.pad.r - margin, h = this.h - this.pad.t - this.pad.b - margin;
    const s = Math.min(w / Math.max(1, b[2] - b[0]), h / Math.max(1, b[3] - b[1]));
    this.flyTo((b[0] + b[2]) / 2, (b[1] + b[3]) / 2, Math.min(9, Math.log2(s * W / 256)), ms);
  }
  /** true, если камера двигалась. */
  step(dt) {
    const px = this.x, py = this.y, pz = this.z;
    if (this.anim) {
      const a = this.anim;
      a.t = Math.min(1, a.t + dt / a.ms);
      const e = a.t < .5 ? 4 * a.t ** 3 : 1 - Math.pow(-2 * a.t + 2, 3) / 2;
      this.z = a.z0 + (a.z1 - a.z0) * e - Math.sin(Math.PI * e) * a.dip;
      this.x = a.x0 + (a.x1 - a.x0) * e;
      this.y = a.y0 + (a.y1 - a.y0) * e;
      if (a.t >= 1) this.anim = null;
    } else {
      if (this.vx || this.vy) {
        const s = this.scale, k = Math.exp(-dt / 260);
        this.tx -= this.vx * dt / s; this.ty -= this.vy * dt / s;
        this.vx *= k; this.vy *= k;
        if (Math.hypot(this.vx, this.vy) < .015) this.vx = this.vy = 0;
        this.clamp();
      }
      const k = 1 - Math.exp(-dt / 75);
      // масштаб и центр идут согласованно, чтобы точка под курсором не «плыла»
      if (Math.abs(this.tz - this.z) > .0005) {
        const s0 = this.scale, z1 = this.z + (this.tz - this.z) * k, s1 = scaleOf(z1), st = scaleOf(this.tz);
        const f = Math.abs(1 / s0 - 1 / st) < 1e-9 ? 1 : (1 / s0 - 1 / s1) / (1 / s0 - 1 / st);
        this.x += (this.tx - this.x) * f; this.y += (this.ty - this.y) * f; this.z = z1;
      } else {
        this.z = this.tz;
        this.x += (this.tx - this.x) * k; this.y += (this.ty - this.y) * k;
        if (Math.hypot(this.tx - this.x, this.ty - this.y) * this.scale < .05) { this.x = this.tx; this.y = this.ty; }
      }
    }
    return px !== this.x || py !== this.y || pz !== this.z;
  }
}

// Детерминированная математика: одинаковый результат в любом браузере
// (Math.sin/cos/exp в разных движках отличаются в последних битах, поэтому свои).

export const W = 1 << 20;
export const PI = 3.141592653589793;
const TAU = PI * 2;

export function sin(x) {
  x -= TAU * Math.floor(x / TAU + .5);
  if (x > PI / 2) x = PI - x; else if (x < -PI / 2) x = -PI - x;
  const q = x * x;
  return x * (1 - q / 6 * (1 - q / 20 * (1 - q / 42 * (1 - q / 72 * (1 - q / 110)))));
}
export const cos = x => sin(x + PI / 2);

export function atan(z) {
  if (z < 0) return -atan(-z);
  if (z > 1) return PI / 2 - atan(1 / z);
  if (z > .4142135623730951) return PI / 4 + atan((z - 1) / (z + 1));
  const q = z * z;
  return z * (1 - q * (1 / 3 - q * (1 / 5 - q * (1 / 7 - q * (1 / 9 - q / 11)))));
}
export function atan2(y, x) {
  if (x > 0) return atan(y / x);
  if (x < 0) return y >= 0 ? atan(y / x) + PI : atan(y / x) - PI;
  return y > 0 ? PI / 2 : y < 0 ? -PI / 2 : 0;
}
export function exp(x) {
  let k = 0;
  while (x > .5 || x < -.5) { x /= 2; k++; }
  let r = 1 + x * (1 + x / 2 * (1 + x / 3 * (1 + x / 4 * (1 + x / 5 * (1 + x / 6 * (1 + x / 7))))));
  while (k--) r *= r;
  return r;
}

// Километров в юните на данной широте (таблица с шагом 1024 юнита).
const KM = new Float64Array(1026);
for (let i = 0; i < 1026; i++) {
  const m = PI * (1 - 2 * (i * 1024) / W), e = exp(m);
  KM[i] = 40075.017 / W / ((e + 1 / e) / 2);
}
export function kmU(y) {
  const q = y / 1024, i = q < 0 ? 0 : q > 1024 ? 1024 : Math.floor(q);
  return KM[i] + (KM[i + 1] - KM[i]) * (q - i);
}
export function dist(ax, ay, bx, by) {
  const dx = ax - bx, dy = ay - by;
  return Math.sqrt(dx * dx + dy * dy) * kmU((ay + by) / 2);
}
export const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
export const lerp = (a, b, t) => a + (b - a) * t;

/** Расстояние от точки до отрезка, км. */
export function distSeg(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
  const t = l ? clamp(((px - ax) * dx + (py - ay) * dy) / l, 0, 1) : 0;
  return dist(px, py, ax + dx * t, ay + dy * t);
}

// sfc32: состояние генератора хранится в сохранении игры.
export function seedRng(seed) {
  const s = [seed >>> 0, 0x9e3779b9, 0x243f6a88, 1];
  for (let i = 0; i < 16; i++) next(s);
  return s;
}
export function next(s) {
  const t = (((s[0] + s[1]) | 0) + s[3]) | 0;
  s[3] = (s[3] + 1) | 0;
  s[0] = s[1] ^ (s[1] >>> 9);
  s[1] = (s[2] + (s[2] << 3)) | 0;
  s[2] = (s[2] << 21) | (s[2] >>> 11);
  s[2] = (s[2] + t) | 0;
  return (t >>> 0) / 4294967296;
}

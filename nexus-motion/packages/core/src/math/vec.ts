/**
 * Small, allocation-light vector helpers used across the engine, the scripting
 * runtime and the UI. Vectors are plain number tuples so they serialize to JSON
 * without conversion.
 */
export type Vec2 = [number, number];
export type Vec3 = [number, number, number];

export const vec2 = (x = 0, y = x): Vec2 => [x, y];
export const vec3 = (x = 0, y = x, z = x): Vec3 => [x, y, z];

export const sub2 = (a: Vec2, b: Vec2): Vec2 => [a[0] - b[0], a[1] - b[1]];
export const dot2 = (a: Vec2, b: Vec2): number => a[0] * b[0] + a[1] * b[1];
export const len2 = (a: Vec2): number => Math.hypot(a[0], a[1]);
export const norm2 = (a: Vec2): Vec2 => {
  const l = len2(a);
  return l > 1e-12 ? [a[0] / l, a[1] / l] : [0, 0];
};
export const rotate2 = (a: Vec2, rad: number): Vec2 => {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return [a[0] * c - a[1] * s, a[0] * s + a[1] * c];
};

export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
export const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
export const remap = (v: number, inLo: number, inHi: number, outLo: number, outHi: number): number =>
  inHi === inLo ? outLo : outLo + ((v - inLo) / (inHi - inLo)) * (outHi - outLo);
/** Rounded to a k-th, and never -0. */
export const roundTo = (v: number, k = 100): number => Math.round(v * k) / k + 0;
export const degToRad = (d: number): number => (d * Math.PI) / 180;
export const radToDeg = (r: number): number => (r * 180) / Math.PI;


import type { Vec3 } from './vec';

/** Vectors and matrices of 3D scenes. A matrix has 16 numbers, column by column, as in WebGL. */
export type Mat4 = ArrayLike<number>;

export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const length = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
export const normalize = (a: Vec3): Vec3 => {
  const l = length(a);
  return l > 1e-12 ? scale(a, 1 / l) : [0, 0, 0];
};

/** One of the three directions of a matrix (0 to 2), or the place it moves things to (3). */
export const column = (m: Mat4, i: 0 | 1 | 2 | 3): Vec3 => [m[i * 4], m[i * 4 + 1], m[i * 4 + 2]];

/** Where the matrix puts a point. */
export const point = (m: Mat4, p: Vec3): Vec3 => add(vector(m, p), column(m, 3));

/** What the matrix makes of a direction. */
export const vector = (m: Mat4, v: Vec3): Vec3 => add(add(scale(column(m, 0), v[0]), scale(column(m, 1), v[1])), scale(column(m, 2), v[2]));

/** Smaller than 0 if the matrix mirrors, 0 if it makes everything flat. */
export const determinant = (m: Mat4): number => dot(column(m, 0), cross(column(m, 1), column(m, 2)));

/** The direction that the matrix turns into `v`. */
export function unvector(m: Mat4, v: Vec3): Vec3 {
  const d = determinant(m);
  if (Math.abs(d) < 1e-12) return [0, 0, 0];
  const [x, y, z] = [column(m, 0), column(m, 1), column(m, 2)];
  return [dot(cross(y, z), v) / d, dot(cross(z, x), v) / d, dot(cross(x, y), v) / d];
}

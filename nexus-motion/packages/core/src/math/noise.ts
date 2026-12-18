/**
 * Gradient noise (Perlin "improved noise") in 1D/2D/3D plus fractal helpers.
 * Used by wiggle(), turbulence in particles, and procedural expressions.
 */
const PERM = new Uint8Array(512);
(() => {
  const p = new Uint8Array(256);
  for (let i = 0; i < 256; i++) p[i] = i;
  // fixed shuffle (deterministic across sessions)
  let s = 1337;
  for (let i = 255; i > 0; i--) {
    s = (s * 16807) % 2147483647;
    const j = s % (i + 1);
    const t = p[i];
    p[i] = p[j];
    p[j] = t;
  }
  for (let i = 0; i < 512; i++) PERM[i] = p[i & 255];
})();

const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

function grad3(hash: number, x: number, y: number, z: number): number {
  const h = hash & 15;
  const u = h < 8 ? x : y;
  const v = h < 4 ? y : h === 12 || h === 14 ? x : z;
  return ((h & 1) === 0 ? u : -u) + ((h & 2) === 0 ? v : -v);
}

/** 3D Perlin noise in roughly [-1, 1]. */
export function noise3(x: number, y: number, z: number): number {
  const X = Math.floor(x) & 255;
  const Y = Math.floor(y) & 255;
  const Z = Math.floor(z) & 255;
  x -= Math.floor(x);
  y -= Math.floor(y);
  z -= Math.floor(z);
  const u = fade(x);
  const v = fade(y);
  const w = fade(z);
  const A = PERM[X] + Y;
  const AA = PERM[A] + Z;
  const AB = PERM[A + 1] + Z;
  const B = PERM[X + 1] + Y;
  const BA = PERM[B] + Z;
  const BB = PERM[B + 1] + Z;
  return lerp(
    lerp(lerp(grad3(PERM[AA], x, y, z), grad3(PERM[BA], x - 1, y, z), u), lerp(grad3(PERM[AB], x, y - 1, z), grad3(PERM[BB], x - 1, y - 1, z), u), v),
    lerp(
      lerp(grad3(PERM[AA + 1], x, y, z - 1), grad3(PERM[BA + 1], x - 1, y, z - 1), u),
      lerp(grad3(PERM[AB + 1], x, y - 1, z - 1), grad3(PERM[BB + 1], x - 1, y - 1, z - 1), u),
      v,
    ),
    w,
  );
}

export const noise2 = (x: number, y: number): number => noise3(x, y, 0.5);
export const noise1 = (x: number): number => noise3(x, 0.5, 0.5);

/** Fractal Brownian motion. */
export function fbm3(x: number, y: number, z: number, octaves = 4, lacunarity = 2, gain = 0.5): number {
  let amp = 1;
  let freq = 1;
  let sum = 0;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += amp * noise3(x * freq, y * freq, z * freq);
    norm += amp;
    amp *= gain;
    freq *= lacunarity;
  }
  return sum / norm;
}

/**
 * After Effects–style wiggle for one dimension: smooth random deviation of +-amplitude
 * at `freq` wiggles per second. `seed` decorrelates dimensions/layers.
 */
export function wiggle1(time: number, freq: number, amp: number, octaves = 1, ampMult = 0.5, seed = 0): number {
  let sum = 0;
  let a = 1;
  let f = freq;
  let norm = 0;
  for (let o = 0; o < Math.max(1, Math.floor(octaves)); o++) {
    sum += a * noise3(time * f, seed * 17.31 + o * 3.7, seed * 0.713);
    norm += a;
    a *= ampMult;
    f *= 2;
  }
  // Perlin noise rarely reaches +-1; scale so typical peaks hit the amplitude.
  return (sum / norm) * amp * 1.8;
}

/** Divergence-free-ish 2D curl noise used for particle turbulence. */
export function curl2(x: number, y: number, t: number): [number, number] {
  const e = 0.01;
  const n1 = noise3(x, y + e, t);
  const n2 = noise3(x, y - e, t);
  const n3 = noise3(x + e, y, t);
  const n4 = noise3(x - e, y, t);
  return [(n1 - n2) / (2 * e), -(n3 - n4) / (2 * e)];
}

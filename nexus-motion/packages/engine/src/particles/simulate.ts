/**
 * Deterministic, stateless particle system. Every particle's state is an analytic
 * function of (seed, index, time), so scrubbing, looping and exporting always produce
 * identical frames without re-simulating from frame 0.
 */
import { clamp, curl2, degToRad, hash01, lerp, lerpColor, parseColor, type PropValue } from '@nexus/core';

export interface ParticleParams {
  emitterShape: string;
  emitterSize: [number, number];
  rate: number;
  burst: number;
  maxParticles: number;
  seed: number;
  prewarm: number;
  lifetime: number;
  lifetimeRandom: number;
  speed: number;
  speedRandom: number;
  direction: number;
  spread: number;
  gravity: [number, number];
  drag: number;
  turbulence: number;
  turbulenceScale: number;
  size: number;
  sizeEnd: number;
  sizeRandom: number;
  color: string;
  colorEnd: string;
  opacityStart: number;
  opacityEnd: number;
  spin: number;
  alignToVelocity: boolean;
}

export interface ParticleState {
  count: number;
  x: Float32Array;
  y: Float32Array;
  size: Float32Array;
  rotation: Float32Array;
  /** 0xRRGGBB */
  tint: Uint32Array;
  alpha: Float32Array;
}

const n = (v: PropValue | undefined, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const v2 = (v: PropValue | undefined, d: [number, number]): [number, number] => (Array.isArray(v) ? [Number(v[0]) || 0, Number(v[1]) || 0] : d);

export function particleParams(p: Record<string, PropValue>): ParticleParams {
  return {
    emitterShape: String(p.emitterShape ?? 'point'),
    emitterSize: v2(p.emitterSize, [200, 200]),
    rate: Math.max(0, n(p.rate, 60)),
    burst: Math.max(0, Math.floor(n(p.burst, 0))),
    maxParticles: Math.max(1, Math.floor(n(p.maxParticles, 3000))),
    seed: n(p.seed, 1),
    prewarm: Math.max(0, n(p.prewarm, 0)),
    lifetime: Math.max(0.01, n(p.lifetime, 2.5)),
    lifetimeRandom: clamp(n(p.lifetimeRandom, 0.3), 0, 1),
    speed: n(p.speed, 220),
    speedRandom: clamp(n(p.speedRandom, 0.4), 0, 1),
    direction: n(p.direction, -90),
    spread: clamp(n(p.spread, 360), 0, 360),
    gravity: v2(p.gravity, [0, 120]),
    drag: Math.max(0, n(p.drag, 0.3)),
    turbulence: Math.max(0, n(p.turbulence, 0)),
    turbulenceScale: Math.max(1e-5, n(p.turbulenceScale, 0.006)),
    size: Math.max(0, n(p.size, 14)),
    sizeEnd: Math.max(0, n(p.sizeEnd, 2)),
    sizeRandom: clamp(n(p.sizeRandom, 0.4), 0, 1),
    color: String(p.color ?? '#00E5FF'),
    colorEnd: String(p.colorEnd ?? '#7C4DFF'),
    opacityStart: clamp(n(p.opacityStart, 1), 0, 1),
    opacityEnd: clamp(n(p.opacityEnd, 0), 0, 1),
    spin: n(p.spin, 0),
    alignToVelocity: p.alignToVelocity === true,
  };
}

function emitPoint(pp: ParticleParams, seed: number, i: number): [number, number] {
  const [w, h] = pp.emitterSize;
  const r1 = hash01(seed, i, 11);
  const r2 = hash01(seed, i, 12);
  switch (pp.emitterShape) {
    case 'line':
      return [(r1 - 0.5) * w, 0];
    case 'circle': {
      const a = r1 * Math.PI * 2;
      const r = Math.sqrt(r2);
      return [Math.cos(a) * r * w * 0.5, Math.sin(a) * r * h * 0.5];
    }
    case 'ring': {
      const a = r1 * Math.PI * 2;
      return [Math.cos(a) * w * 0.5, Math.sin(a) * h * 0.5];
    }
    case 'rectangle':
      return [(r1 - 0.5) * w, (r2 - 0.5) * h];
    default:
      return [0, 0];
  }
}

const colorCache = new Map<string, number>();
function lerpTint(a: string, b: string, t: number): number {
  const q = Math.round(clamp(t, 0, 1) * 32);
  const key = `${a}|${b}|${q}`;
  let v = colorCache.get(key);
  if (v === undefined) {
    const c = parseColor(lerpColor(a, b, q / 32));
    v = (Math.round(c[0] * 255) << 16) | (Math.round(c[1] * 255) << 8) | Math.round(c[2] * 255);
    colorCache.set(key, v);
    if (colorCache.size > 4096) colorCache.clear();
  }
  return v;
}

/**
 * Position under linear drag k and constant gravity g after `age` seconds:
 *   v(t) = (v0 - g/k) e^{-kt} + g/k
 *   x(t) = x0 + (v0 - g/k)(1 - e^{-kt})/k + (g/k) t
 */
function integrate(x0: number, v0: number, g: number, k: number, t: number): [number, number] {
  if (k < 1e-4) return [x0 + v0 * t + 0.5 * g * t * t, v0 + g * t];
  const e = Math.exp(-k * t);
  const term = v0 - g / k;
  return [x0 + (term * (1 - e)) / k + (g / k) * t, term * e + g / k];
}

export function simulateParticles(pp: ParticleParams, time: number, out?: ParticleState): ParticleState {
  const t = time + pp.prewarm;
  const max = pp.maxParticles;
  const state =
    out && out.x.length >= max
      ? out
      : { count: 0, x: new Float32Array(max), y: new Float32Array(max), size: new Float32Array(max), rotation: new Float32Array(max), tint: new Uint32Array(max), alpha: new Float32Array(max) };
  state.count = 0;
  if (t < 0) return state;
  const seed = Math.floor(pp.seed * 7919) + 17;
  const lifeMax = pp.lifetime * (1 + pp.lifetimeRandom);
  const add = (index: number, birth: number) => {
    if (state.count >= max) return;
    const life = pp.lifetime * (1 + (hash01(seed, index, 1) * 2 - 1) * pp.lifetimeRandom);
    const age = t - birth;
    if (age < 0 || age >= life) return;
    const u = age / life;
    const [ex, ey] = emitPoint(pp, seed, index);
    const dir = degToRad(pp.direction + (hash01(seed, index, 2) - 0.5) * pp.spread);
    const speed = pp.speed * (1 + (hash01(seed, index, 3) * 2 - 1) * pp.speedRandom);
    const [px, vx] = integrate(ex, Math.cos(dir) * speed, pp.gravity[0], pp.drag, age);
    const [py, vy] = integrate(ey, Math.sin(dir) * speed, pp.gravity[1], pp.drag, age);
    let x = px;
    let y = py;
    if (pp.turbulence > 0) {
      const [cx, cy] = curl2(ex * pp.turbulenceScale + index * 0.013, ey * pp.turbulenceScale, birth * 0.37 + age * 0.5);
      const amp = pp.turbulence * age * age * 0.5;
      x += cx * amp;
      y += cy * amp;
    }
    const k = state.count++;
    state.x[k] = x;
    state.y[k] = y;
    const sr = 1 + (hash01(seed, index, 4) * 2 - 1) * pp.sizeRandom;
    state.size[k] = Math.max(0, lerp(pp.size, pp.sizeEnd, u) * sr);
    state.rotation[k] = pp.alignToVelocity ? Math.atan2(vy, vx) : degToRad(pp.spin * age + hash01(seed, index, 5) * 360);
    state.tint[k] = lerpTint(pp.color, pp.colorEnd, u);
    // fade in quickly to avoid popping
    const fadeIn = clamp(age / Math.min(0.08, life * 0.1), 0, 1);
    state.alpha[k] = lerp(pp.opacityStart, pp.opacityEnd, u) * fadeIn;
  };
  // initial burst at t = 0 (index space starting at 1e7 so it never collides with stream ids)
  const burst = t < lifeMax ? Math.min(pp.burst, max) : 0;
  for (let i = 0; i < burst; i++) add(10_000_000 + i, 0);
  if (pp.rate > 0) {
    const first = Math.max(0, Math.floor((t - lifeMax) * pp.rate));
    const last = Math.floor(t * pp.rate);
    // newest particles first so the cap keeps the freshest ones
    for (let i = last; i >= first && state.count < max; i--) add(i, i / pp.rate);
  }
  return state;
}

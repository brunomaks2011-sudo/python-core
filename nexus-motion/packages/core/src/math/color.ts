/**
 * Color utilities. Colors are stored in documents as CSS-like hex strings
 * ("#rrggbb" or "#rrggbbaa") so that projects and generated code stay readable.
 * Interpolation happens on straight (non-premultiplied) RGBA floats.
 */
import type { ColorString } from '../model/types';
export type { ColorString };
export type RGBA = [number, number, number, number];

const NAMED: Record<string, string> = {
  white: '#ffffff', black: '#000000', red: '#ff0000', green: '#00ff00', blue: '#0000ff',
  cyan: '#00ffff', magenta: '#ff00ff', yellow: '#ffff00', orange: '#ff8800', purple: '#8800ff',
  pink: '#ff4fa3', gray: '#808080', grey: '#808080', transparent: '#00000000',
};

const cache = new Map<string, RGBA>();

/** Parse "#rgb", "#rgba", "#rrggbb", "#rrggbbaa", "rgb()/rgba()", "hsl()/hsla()" or a few names. */
export function parseColor(input: string | number | RGBA | undefined | null): RGBA {
  if (input == null) return [0, 0, 0, 1];
  if (Array.isArray(input)) return [input[0] ?? 0, input[1] ?? 0, input[2] ?? 0, input[3] ?? 1];
  if (typeof input === 'number') {
    return [((input >> 16) & 255) / 255, ((input >> 8) & 255) / 255, (input & 255) / 255, 1];
  }
  const key = input;
  const hit = cache.get(key);
  if (hit) return [hit[0], hit[1], hit[2], hit[3]];
  let s = input.trim().toLowerCase();
  if (NAMED[s]) s = NAMED[s];
  let out: RGBA = [0, 0, 0, 1];
  if (s.startsWith('#')) {
    let h = s.slice(1);
    if (h.length === 3 || h.length === 4) h = h.split('').map((c) => c + c).join('');
    const n = parseInt(h.slice(0, 6), 16);
    if (!Number.isNaN(n)) {
      out = [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, h.length >= 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1];
    }
  } else if (s.startsWith('rgb')) {
    const nums = s.replace(/rgba?\(|\)/g, '').split(/[\s,/]+/).filter(Boolean).map(Number);
    out = [(nums[0] ?? 0) / 255, (nums[1] ?? 0) / 255, (nums[2] ?? 0) / 255, nums[3] ?? 1];
  } else if (s.startsWith('hsl')) {
    const parts = s.replace(/hsla?\(|\)/g, '').split(/[\s,/]+/).filter(Boolean);
    const h = parseFloat(parts[0] ?? '0');
    const sat = parseFloat(parts[1] ?? '0') / 100;
    const l = parseFloat(parts[2] ?? '0') / 100;
    const a = parts[3] !== undefined ? parseFloat(parts[3]) : 1;
    const rgb = hslToRgb(h, sat, l);
    out = [rgb[0], rgb[1], rgb[2], a];
  }
  cache.set(key, out);
  if (cache.size > 4096) cache.clear();
  return [out[0], out[1], out[2], out[3]];
}

const hex2 = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0');

export function formatColor(c: RGBA, forceAlpha = false): ColorString {
  const base = `#${hex2(c[0])}${hex2(c[1])}${hex2(c[2])}`;
  return forceAlpha || c[3] < 0.999 ? base + hex2(c[3]) : base;
}

export function normalizeColor(input: string): ColorString {
  return formatColor(parseColor(input));
}

/** 0xRRGGBB integer (PixiJS friendly) */
export function colorToNumber(input: string | RGBA): number {
  const c = typeof input === 'string' ? parseColor(input) : input;
  return (Math.round(c[0] * 255) << 16) | (Math.round(c[1] * 255) << 8) | Math.round(c[2] * 255);
}
export function colorAlpha(input: string): number {
  return parseColor(input)[3];
}

export function lerpColor(a: string, b: string, t: number): ColorString {
  const ca = parseColor(a);
  const cb = parseColor(b);
  return formatColor([
    ca[0] + (cb[0] - ca[0]) * t,
    ca[1] + (cb[1] - ca[1]) * t,
    ca[2] + (cb[2] - ca[2]) * t,
    ca[3] + (cb[3] - ca[3]) * t,
  ]);
}

export function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  h = ((h % 360) + 360) % 360 / 360;
  if (s === 0) return [l, l, l];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const f = (t: number) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return [f(h + 1 / 3), f(h), f(h - 1 / 3)];
}

export function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h * 60, s, l];
}

export function hsl(h: number, s: number, l: number, a = 1): ColorString {
  const [r, g, b] = hslToRgb(h, s > 1 ? s / 100 : s, l > 1 ? l / 100 : l);
  return formatColor([r, g, b, a]);
}

/** Rec. 709 luminance of straight RGB in 0..1. */
export const luminance = (c: RGBA): number => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

export function isColorString(v: unknown): v is string {
  return typeof v === 'string' && /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(v.trim());
}

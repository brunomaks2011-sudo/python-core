/**
 * Color utilities. Colors are stored in documents as CSS-like hex strings
 * ("#rrggbb" or "#rrggbbaa") so that projects and generated code stay readable.
 * Interpolation happens on straight (non-premultiplied) RGBA floats.
 */
import type { ColorString } from '../model/types';
export type { ColorString };
export type RGBA = [number, number, number, number];

/** The CSS colour names. */
const NAMES = new Map(
  (
    'aliceblue f0f8ff antiquewhite faebd7 aqua 00ffff aquamarine 7fffd4 azure f0ffff beige f5f5dc bisque ffe4c4 black 000000 blanchedalmond ffebcd ' +
    'blue 0000ff blueviolet 8a2be2 brown a52a2a burlywood deb887 cadetblue 5f9ea0 chartreuse 7fff00 chocolate d2691e coral ff7f50 cornflowerblue 6495ed ' +
    'cornsilk fff8dc crimson dc143c cyan 00ffff darkblue 00008b darkcyan 008b8b darkgoldenrod b8860b darkgray a9a9a9 darkgreen 006400 darkgrey a9a9a9 ' +
    'darkkhaki bdb76b darkmagenta 8b008b darkolivegreen 556b2f darkorange ff8c00 darkorchid 9932cc darkred 8b0000 darksalmon e9967a darkseagreen 8fbc8f ' +
    'darkslateblue 483d8b darkslategray 2f4f4f darkslategrey 2f4f4f darkturquoise 00ced1 darkviolet 9400d3 deeppink ff1493 deepskyblue 00bfff ' +
    'dimgray 696969 dimgrey 696969 dodgerblue 1e90ff firebrick b22222 floralwhite fffaf0 forestgreen 228b22 fuchsia ff00ff gainsboro dcdcdc ' +
    'ghostwhite f8f8ff gold ffd700 goldenrod daa520 gray 808080 green 008000 greenyellow adff2f grey 808080 honeydew f0fff0 hotpink ff69b4 indianred cd5c5c ' +
    'indigo 4b0082 ivory fffff0 khaki f0e68c lavender e6e6fa lavenderblush fff0f5 lawngreen 7cfc00 lemonchiffon fffacd lightblue add8e6 lightcoral f08080 ' +
    'lightcyan e0ffff lightgoldenrodyellow fafad2 lightgray d3d3d3 lightgreen 90ee90 lightgrey d3d3d3 lightpink ffb6c1 lightsalmon ffa07a ' +
    'lightseagreen 20b2aa lightskyblue 87cefa lightslategray 778899 lightslategrey 778899 lightsteelblue b0c4de lightyellow ffffe0 lime 00ff00 ' +
    'limegreen 32cd32 linen faf0e6 magenta ff00ff maroon 800000 mediumaquamarine 66cdaa mediumblue 0000cd mediumorchid ba55d3 mediumpurple 9370db ' +
    'mediumseagreen 3cb371 mediumslateblue 7b68ee mediumspringgreen 00fa9a mediumturquoise 48d1cc mediumvioletred c71585 midnightblue 191970 ' +
    'mintcream f5fffa mistyrose ffe4e1 moccasin ffe4b5 navajowhite ffdead navy 000080 oldlace fdf5e6 olive 808000 olivedrab 6b8e23 orange ffa500 ' +
    'orangered ff4500 orchid da70d6 palegoldenrod eee8aa palegreen 98fb98 paleturquoise afeeee palevioletred db7093 papayawhip ffefd5 peachpuff ffdab9 ' +
    'peru cd853f pink ffc0cb plum dda0dd powderblue b0e0e6 purple 800080 rebeccapurple 663399 red ff0000 rosybrown bc8f8f royalblue 4169e1 ' +
    'saddlebrown 8b4513 salmon fa8072 sandybrown f4a460 seagreen 2e8b57 seashell fff5ee sienna a0522d silver c0c0c0 skyblue 87ceeb slateblue 6a5acd ' +
    'slategray 708090 slategrey 708090 snow fffafa springgreen 00ff7f steelblue 4682b4 tan d2b48c teal 008080 thistle d8bfd8 tomato ff6347 turquoise 40e0d0 ' +
    'violet ee82ee wheat f5deb3 white ffffff whitesmoke f5f5f5 yellow ffff00 yellowgreen 9acd32'
  )
    .match(/\S+ \S+/g)!
    .map((x) => x.split(' ') as [string, string]),
);

const cache = new Map<string, RGBA | null>();

const unit = (v: number) => Math.min(1, Math.max(0, v));

/** Channels of a CSS function such as "255, 0, 0, 0.5" or "120deg 50% 50% / 30%". */
function channels(args: string): string[] | null {
  const parts = args.split(/[\s,/]+/).filter(Boolean);
  return (parts.length === 3 || parts.length === 4) && parts.every((p) => /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?(%|deg|grad|rad|turn)?$/.test(p)) ? parts : null;
}
const part = (s: string, full: number) => unit(parseFloat(s) / (s.endsWith('%') ? 100 : full));
const DEGREES: Record<string, number> = { turn: 360, grad: 0.9, rad: 180 / Math.PI };

function read(input: string): RGBA | null {
  const s = input.trim().toLowerCase();
  if (s === 'transparent') return [0, 0, 0, 0];
  const name = NAMES.get(s);
  const hex = name ?? /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(s)?.[1];
  if (hex) {
    const h = hex.length < 6 ? [...hex].map((c) => c + c).join('') : hex;
    const at = (i: number) => parseInt(h.slice(i, i + 2), 16) / 255;
    return [at(0), at(2), at(4), h.length === 8 ? at(6) : 1];
  }
  const fn = /^(rgb|hsl)a?\(([^()]*)\)$/.exec(s);
  const c = fn && channels(fn[2]);
  if (!c) return null;
  const alpha = c[3] === undefined ? 1 : part(c[3], 1);
  if (fn[1] === 'rgb') return [part(c[0], 255), part(c[1], 255), part(c[2], 255), alpha];
  const turn = DEGREES[c[0].replace(/^[^a-z]*(e[+-]?\d+)?/, '')] ?? 1;
  return [...hslToRgb(parseFloat(c[0]) * turn, part(c[1], 100), part(c[2], 100)), alpha];
}

function lookUp(input: string): RGBA | null {
  let c = cache.get(input);
  if (c === undefined) {
    if (cache.size > 4096) cache.clear();
    cache.set(input, (c = read(input)));
  }
  return c;
}

/**
 * Parse a CSS colour: "#rgb", "#rgba", "#rrggbb", "#rrggbbaa", "rgb()", "hsl()" (with
 * commas or spaces) or a name. Anything else is black.
 */
export function parseColor(input: string | number | RGBA | undefined | null): RGBA {
  if (input == null) return [0, 0, 0, 1];
  if (Array.isArray(input)) return [input[0] ?? 0, input[1] ?? 0, input[2] ?? 0, input[3] ?? 1];
  if (typeof input === 'number') return [((input >> 16) & 255) / 255, ((input >> 8) & 255) / 255, (input & 255) / 255, 1];
  const c = lookUp(input);
  return c ? [c[0], c[1], c[2], c[3]] : [0, 0, 0, 1];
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

/**
 * From one colour to another. The less a colour shows, the less it counts: like in CSS, a colour
 * that turns "transparent" (which is a clear black) gets clear and not dark.
 */
export function mixColors(a: RGBA, b: RGBA, t: number): RGBA {
  const alpha = a[3] + (b[3] - a[3]) * t;
  const k = alpha > 0 ? (b[3] * t) / alpha : t;
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k, alpha];
}

export function lerpColor(a: string, b: string, t: number): ColorString {
  return formatColor(mixColors(parseColor(a), parseColor(b), t));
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
  return typeof v === 'string' && lookUp(v) !== null;
}

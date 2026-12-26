/** How much room layers take in the picture, as far as their data tells. */
import * as Mat from '../math/matrix';
import type { Mat2D } from '../math/matrix';
import { flattenPath } from '../math/path';
import { degToRad, type Vec2 } from '../math/vec';
import type { Layer, Project, PropValue } from '../model/types';
import { convexHull, growHull } from '../physics/shape';
import { shapePath } from '../registry/shapes';
import type { CompositionEvaluator } from './evaluator';

export interface Box {
  /** Upper left corner. */
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The properties of a text that decide how large it is. */
const TEXT_LOOK = ['text', 'font', 'fontSize', 'fontWeight', 'fontStyle', 'align', 'textCase', 'letterSpacing', 'lineHeight', 'wrapWidth', 'fitWidth', 'strokeEnabled', 'strokeWidth'] as const;

export type TextLook = { [K in (typeof TEXT_LOOK)[number]]?: PropValue };

export const textLook = (props: Readonly<Record<string, PropValue>>): TextLook => Object.fromEntries(TEXT_LOOK.map((k) => [k, props[k]]));

/** The same for texts of the same size. */
export const textKey = (look: TextLook): string => JSON.stringify(TEXT_LOOK.map((k) => look[k] ?? null));

/** What the data of a composition does not tell. */
export interface Surroundings {
  project: Project | null;
  /** The room that the letters of a text take, from the place of the layer. Only something that draws text knows it. */
  text: (look: TextLook) => Box;
}

const num = (v: PropValue | undefined, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

/** Where the repeater of a shape layer puts its copies, the shape itself first. */
export function shapeCopies(p: Readonly<Record<string, PropValue>>): Mat2D[] {
  const count = Math.max(1, Math.min(500, Math.round(num(p.repeatCount, 1))));
  const vec = (v: PropValue | undefined, d: Vec2): Vec2 => (Array.isArray(v) && typeof v[0] === 'number' ? [Number(v[0]), Number(v[1])] : d);
  const step = Mat.multiply(Mat.translate(...vec(p.repeatOffset, [0, 0])), Mat.multiply(Mat.rotation(degToRad(num(p.repeatRotation, 0))), Mat.scaling(...vec(p.repeatScale, [1, 1]))));
  const copies = [Mat.identity()];
  while (copies.length < count) copies.push(Mat.multiply(step, copies[copies.length - 1]));
  return copies;
}

export const boxCorners = ({ x, y, width, height }: Box): Vec2[] => [[x, y], [x + width, y], [x + width, y + height], [x, y + height]];

const sized = (size: PropValue | undefined, d: Vec2): Vec2[] => {
  const [w, h] = Array.isArray(size) && typeof size[0] === 'number' ? (size as Vec2) : d;
  return boxCorners({ x: -w / 2, y: -h / 2, width: Math.max(0, w), height: Math.max(0, h) });
};

function shapeOutline(p: Readonly<Record<string, PropValue>>, scale: number): Vec2[] {
  const points = flattenPath(shapePath(p), 3 / Math.max(1e-3, scale));
  const copies = shapeCopies(p);
  const hull = convexHull(copies.length > 1 ? copies.flatMap((m) => points.map((q) => Mat.apply(m, q))) : points);
  const stroke = p.strokeEnabled === true ? num(p.strokeWidth, 6) / 2 : 0;
  if (!(stroke > 0) || !hull.length) return hull;
  if (hull.length > 2) return growHull(hull, stroke);
  // a straight line is as thick as its stroke
  const [a, b] = [hull[0], hull[hull.length - 1]];
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const [x, y] = length ? [((b[0] - a[0]) / length) * stroke, ((b[1] - a[1]) / length) * stroke] : [stroke, 0];
  const end = p.lineCap === 'butt' && length ? 0 : 1;
  return [
    [a[0] - x * end + y, a[1] - y * end - x],
    [b[0] + x * end + y, b[1] + y * end - x],
    [b[0] + x * end - y, b[1] + y * end + x],
    [a[0] - x * end - y, a[1] - y * end + x],
  ];
}

/** Corners around what a layer shows, in its own space. Nothing for layers that show nothing, or not in one place. */
function contentOutline(ev: CompositionEvaluator, layer: Layer, time: number, { project, text }: Surroundings, scale: number): Vec2[] {
  const { comp } = ev;
  switch (layer.type) {
    case 'shape':
      return shapeOutline(ev.props(layer, time), scale);
    case 'text':
      return boxCorners(text(textLook(ev.props(layer, time))));
    case 'solid':
    case 'shader':
    case 'scene3d':
      return sized(ev.props(layer, time).size, [comp.width, comp.height]);
    case 'adjustment':
      return sized(undefined, [comp.width, comp.height]);
    case 'image':
    case 'video': {
      const file = project?.assets.find((a) => a.id === layer.source?.assetId);
      return file ? sized(undefined, [file.width || 1920, file.height || 1080]) : [];
    }
    case 'precomp': {
      const nested = project?.compositions.find((c) => c.id === layer.source?.compositionId);
      return nested ? sized(undefined, [nested.width, nested.height]) : [];
    }
    default:
      return [];
  }
}

/**
 * Corners around what a layer shows at a time of the composition, in the coordinates of the
 * composition, without what a camera does to it. A group goes around everything in it.
 */
export function layerOutline(ev: CompositionEvaluator, layer: Layer, time: number, around: Surroundings, depth = 0): Vec2[] {
  if (layer.type === 'group') {
    if (depth > 32) return [];
    return convexHull(ev.comp.layers.flatMap((l) => (l.groupId === layer.id && l.visible ? layerOutline(ev, l, time, around, depth + 1) : [])));
  }
  const m = ev.worldMatrix(layer, time);
  return contentOutline(ev, layer, time, around, Mat.maxScale(m)).map((p) => Mat.apply(m, p));
}

/** The upright box around points, or null when there are none. */
export function boxAround(points: readonly Vec2[]): Box | null {
  if (!points.length) return null;
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of points) {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

const NARROW = /[\s.,:;!'|ijltfrI()[\]]/;
const WIDE = /[mwMW@%\u2014]/;
const FULL = /[\u1100-\u11ff\u2e80-\ua4cf\uac00-\ud7af\uf900-\ufaff\uff00-\uff60]|\p{Extended_Pictographic}/u;

/** About how much room a text takes, for when nothing is there to draw it. */
export function guessTextBox(look: TextLook): Box {
  const size = num(look.fontSize, 96);
  const spacing = num(look.letterSpacing, 0);
  const cased = String(look.text ?? '');
  const text = look.textCase === 'upper' ? cased.toUpperCase() : look.textCase === 'lower' ? cased.toLowerCase() : cased;
  const wide = (line: string) => [...line].reduce((w, c) => w + size * (FULL.test(c) ? 1 : WIDE.test(c) ? 0.88 : NARROW.test(c) ? 0.3 : /\p{Lu}/u.test(c) ? 0.68 : 0.59) + spacing, 0) - (line ? spacing : 0);
  const wrap = num(look.wrapWidth, 0);
  const lines = text.split('\n').flatMap((line) => {
    if (!(wrap > 0)) return [line];
    const out = [''];
    for (const word of line.split(/(?<=\s)/)) {
      if (out[out.length - 1] && wide((out[out.length - 1] + word).trimEnd()) > wrap) out.push('');
      out[out.length - 1] += word;
    }
    return out;
  });
  const full = Math.max(0, ...lines.map((l) => wide(l.trimEnd())));
  const fit = num(look.fitWidth, 0);
  const shrink = fit > 0 && full > fit ? fit / full : 1;
  const stroke = look.strokeEnabled === true ? num(look.strokeWidth, 4) * shrink : 0;
  const [width, high] = [full * shrink + stroke, size * shrink];
  const below = /[gjpqy,;()Q]/.test(lines[lines.length - 1]) ? 0.21 : 0;
  const height = high * (0.73 + below + (lines.length - 1) * num(look.lineHeight, 1.15)) + stroke;
  const k = look.align === 'left' ? 0 : look.align === 'right' ? 1 : 0.5;
  // capitals stand in the middle of their line
  return { x: -width * k, y: -high * (0.365 + ((lines.length - 1) / 2) * num(look.lineHeight, 1.15)) - stroke / 2, width, height };
}

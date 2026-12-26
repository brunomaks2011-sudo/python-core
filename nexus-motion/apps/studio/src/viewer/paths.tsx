/**
 * Curves in the viewer: the motion paths of layers, path shapes and masks, with points and
 * handles to pull.
 */
import {
  Mat,
  dragVertex,
  evaluateProp,
  findComposition,
  findLayer,
  hasExpression,
  insertVertex,
  isAnimated,
  isPathValue,
  nearestOnPath,
  removeVertex,
  roundTo,
  tidyPath,
  toggleCorner,
  type Composition,
  type Layer,
  type Mat2D,
  type PathValue,
  type Vec2,
} from '@nexus/core';
import * as A from '../state/actions';
import { doc } from '../state/doc';
import { editor, useEditor } from '../state/editor';
import { ui } from '../state/ui';
import { dragState, evaluator } from './transforms';

type Part = 'p' | 'i' | 'o';
const NONE: Vec2 = [0, 0];
const layerTime = (l: Layer, t: number) => (t - l.startTime) / (l.stretch || 1);
const compTime = (l: Layer, t: number) => l.startTime + t * (l.stretch || 1);

/* ---------------------------------------------------------------- motion paths */

/** A place where a layer is at a keyframe; with separate X and Y at one of either. */
interface Stop {
  /** In layer time. */
  time: number;
  keys: string[];
  p: Vec2;
  i: Vec2;
  o: Vec2;
}

export function movesByKeyframes(layer: Layer): boolean {
  const { position, positionX, positionY } = layer.transform;
  return (layer.separatePosition ? [positionX, positionY] : [position]).some((p) => (p?.keyframes?.length ?? 0) > 1);
}

const positionPaths = (layer: Layer) => (layer.separatePosition ? ['transform.positionX', 'transform.positionY'] : ['transform.position']);

function stopsOf(layer: Layer): Stop[] {
  const { position, positionX, positionY } = layer.transform;
  if (!layer.separatePosition)
    return (position.keyframes ?? []).map((k) => ({ time: k.time, keys: [A.keyId(layer.id, 'transform.position', k.id)], p: k.value as Vec2, i: (k.inTangent as Vec2) ?? NONE, o: (k.outTangent as Vec2) ?? NONE }));
  const byTime = new Map<number, string[]>();
  for (const [path, prop] of [['transform.positionX', positionX], ['transform.positionY', positionY]] as const)
    for (const k of prop?.keyframes ?? []) byTime.set(k.time, [...(byTime.get(k.time) ?? []), A.keyId(layer.id, path, k.id)]);
  const axis = (prop: typeof positionX, t: number) => Number(evaluateProp(prop, t, 'number', 0));
  return [...byTime].sort(([a], [b]) => a - b).map(([time, keys]) => ({ time, keys, p: [axis(positionX, time), axis(positionY, time)], i: NONE, o: NONE }));
}

/** Where a layer goes, in composition coordinates. */
interface Way {
  times: number[];
  points: Vec2[];
}

const ways = new WeakMap<Layer, { comp: Composition; most: number; way: Way }>();

/** Whether what moves a layer can change without a change of the project. */
function isLive(comp: Composition, layer: Layer): boolean {
  return comp.layers.some((l) => (l === layer || l.id === layer.parentId || l.type === 'group' || l.type === 'camera' || l.type === 'null') && [...Object.values(l.transform), ...Object.values(l.props)].some(hasExpression));
}

const placeAt = (ev: ReturnType<typeof evaluator>, layer: Layer, t: number): Vec2 => Mat.apply(ev.parentMatrix(layer, t), ev.transform(layer, t).position);

/** At every frame, with short movements more often and with very long ones less: `most` points. */
function wayOf(comp: Composition, layer: Layer, most = 600): Way {
  const known = ways.get(layer);
  if (known?.comp === comp && known.most === most) return known.way;
  const ev = evaluator(comp);
  const [first, last] = [Math.ceil(Math.max(layer.inPoint, 0) * comp.fps - 1e-6), Math.floor(Math.min(layer.outPoint, comp.duration) * comp.fps + 1e-6)];
  const frames = Math.max(0, last - first);
  const step = frames > most ? Math.ceil(frames / most) : frames < 120 ? 1 / Math.ceil(Math.min(most, 120) / Math.max(1, frames)) : 1;
  const times: number[] = [];
  for (let f = first; f <= last + 1e-6; f += step) times.push(f / comp.fps);
  // where it stops or turns, the line does so exactly there
  for (const s of stopsOf(layer)) if (compTime(layer, s.time) > first / comp.fps && compTime(layer, s.time) < last / comp.fps) times.push(compTime(layer, s.time));
  times.sort((a, b) => a - b);
  const way = { times, points: times.map((t) => placeAt(ev, layer, t)) };
  if (!isLive(comp, layer)) ways.set(layer, { comp, most, way });
  return way;
}

/** The handles that are shown: those of selected keyframes and what leads to them, or those that matter now. */
function handlesOf(stops: Stop[], selected: ReadonlySet<number>, now: number): Set<string> {
  const out = new Set<string>();
  const both = (k: number) => out.add(`${k}i`).add(`${k}o`);
  if (selected.size) for (const k of selected) both(k).add(`${k - 1}o`).add(`${k + 1}i`);
  else if (stops.length <= 8) stops.forEach((_, k) => both(k));
  else {
    const next = stops.findIndex((s) => s.time > now);
    if (next > 0) out.add(`${next - 1}o`).add(`${next}i`);
  }
  return out;
}

/** Keyframes of a layer that are shown at once; of more only those around the playhead. */
const MANY = 200;

/**
 * The way of a layer, with a dot for every frame around the playhead: the farther apart, the
 * faster it moves. `of`: how many ways are shown; the more, the less there is of each.
 */
export function MotionPath({ comp, layer, time, toScreen, keys, of }: { comp: Composition; layer: Layer; time: number; toScreen: (p: Vec2) => Vec2; keys: readonly string[]; of: number }) {
  const grab = of === 1 && !layer.locked;
  const ev = evaluator(comp);
  const way = wayOf(comp, layer, Math.max(8, Math.min(600, Math.round(6000 / of))));
  const stops = stopsOf(layer);
  const selected = new Set(stops.flatMap((s, k) => (s.keys.some((id) => keys.includes(id)) ? [k] : [])));
  const shown = handlesOf(stops, selected, layerTime(layer, time));
  const [from, to] = [Math.max(layer.inPoint, 0), Math.min(layer.outPoint, comp.duration)];
  const now = Math.round(time * comp.fps);
  const reach = of > 10 ? -1 : Math.min(60, Math.round(comp.fps));
  const dots: string[] = [];
  for (let f = now - reach; f <= now + reach; f++) if (f / comp.fps >= from - 1e-6 && f / comp.fps <= to + 1e-6) dots.push(`M${toScreen(placeAt(ev, layer, f / comp.fps)).join(',')}h0`);
  const line = way.points.map((p) => toScreen(p).join(',')).join(' ');
  return (
    <g data-motion={layer.id}>
      <polyline points={line} fill="none" stroke="rgba(255,201,74,0.6)" strokeWidth={1} />
      {grab ? (
        <polyline className="curve" points={line} data-line={`motion:${layer.id}`}>
          <title>Double-click: add a keyframe here</title>
        </polyline>
      ) : null}
      <path d={dots.join('')} stroke="#ffc94a" strokeWidth={2.5} strokeLinecap="round" />
      <Points
        id={`motion:${layer.id}`}
        color="#ffc94a"
        grab={grab}
        diamonds
        points={stops.map((s, k) => {
          const t = compTime(layer, s.time);
          if (stops.length > MANY && !selected.has(k) && Math.abs(t - time) > 1) return null;
          const m = ev.parentMatrix(layer, t);
          const p = placeAt(ev, layer, t);
          const handle = (v: Vec2, part: Part): Vec2 | null => {
            if (!shown.has(`${k}${part}`) || (part === 'i' ? k === 0 : k === stops.length - 1)) return null;
            const d = Mat.applyVector(m, v);
            return toScreen([p[0] + d[0], p[1] + d[1]]);
          };
          return { p: toScreen(p), i: handle(s.i, 'i'), o: handle(s.o, 'o'), selected: selected.has(k), title: `${roundTo(t, 100)} s` };
        })}
      />
    </g>
  );
}

/* ---------------------------------------------------------------- shapes and masks */

export function EditablePath({ layerId, matrix, path, value, color, toScreen }: { layerId: string; matrix: Mat2D; path: string; value: PathValue; color: string; toScreen: (p: Vec2) => Vec2 }) {
  const vs = value?.vertices ?? [];
  if (!vs.length) return null;
  const at = (p: Vec2, d: Vec2 = NONE) => toScreen(Mat.apply(matrix, [p[0] + d[0], p[1] + d[1]]));
  const to = (a: number, b: number) => `C${at(vs[a].p, vs[a].o)} ${at(vs[b].p, vs[b].i)} ${at(vs[b].p)}`;
  const line = `M${at(vs[0].p)}${vs.slice(1).map((_, k) => to(k, k + 1)).join('')}${value.closed && vs.length > 1 ? `${to(vs.length - 1, 0)}Z` : ''}`;
  const id = `vertex:${layerId}:${path}`;
  return (
    <g>
      <path d={line} fill="none" stroke={color} strokeWidth={1.2} />
      <path className="curve" d={line} data-line={id}>
        <title>Double-click: add a point here</title>
      </path>
      <Points id={id} color={color} grab points={vs.map((v) => ({ p: at(v.p), i: at(v.p, v.i), o: at(v.p, v.o) }))} />
    </g>
  );
}

interface PointOnScreen {
  p: Vec2;
  i: Vec2 | null;
  o: Vec2 | null;
  selected?: boolean;
  title?: string;
}

const HOW = 'Drag to move, Alt+drag for handles\nAlt+click: corner or curve\nCtrl+click: remove';

function Points({ id, points, color, grab, diamonds }: { id: string; points: (PointOnScreen | null)[]; color: string; grab: boolean; diamonds?: boolean }) {
  const r = diamonds ? 3.5 : 4;
  const handle = (at: Vec2 | null, p: Vec2, k: number, part: Part) =>
    at && Math.hypot(at[0] - p[0], at[1] - p[1]) > 0.5 ? (
      <g key={`${k}${part}`}>
        <line x1={p[0]} y1={p[1]} x2={at[0]} y2={at[1]} stroke={color} strokeWidth={0.8} />
        <circle className={grab ? 'handle' : undefined} data-handle={grab ? `${id}:${k}:${part}` : undefined} cx={at[0]} cy={at[1]} r={3.5} fill={color} style={{ cursor: 'crosshair' }} />
      </g>
    ) : null;
  return (
    <>
      {points.map((point, k) => point && [handle(point.i, point.p, k, 'i'), handle(point.o, point.p, k, 'o')])}
      {points.map((point, k) => {
        if (!point) return null;
        const { p, selected, title } = point;
        return (
          <rect
            key={k}
            className={grab ? 'handle' : undefined}
            data-handle={grab ? `${id}:${k}:p` : undefined}
            x={p[0] - r}
            y={p[1] - r}
            width={2 * r}
            height={2 * r}
            fill={selected || (diamonds && !grab) ? color : '#0b0d12'}
            stroke={color}
            strokeWidth={1.5}
            transform={diamonds ? `rotate(45 ${p[0]} ${p[1]})` : undefined}
            style={{ cursor: 'move' }}
          >
            <title>{title ? `Keyframe at ${title}\n${HOW}` : HOW}</title>
          </rect>
        );
      })}
    </>
  );
}

/* ---------------------------------------------------------------- gestures */

/** A point of a curve, or one of its handles, that was taken hold of. */
export interface Grip {
  /** The layer is at this place now: to move it is to move the layer. */
  here: boolean;
  /** Pull it by a way in the composition, inside of an open transaction. */
  pull(delta: Vec2, how: { free: boolean; snap: boolean }): void;
  /** What a pull is called in the list of steps. */
  label: string;
  toggle(): void;
  remove(): void;
  select(add: boolean): void;
}

/** `rest`: what follows the kind and the layer in the name of a handle. */
export function gripOf(comp: Composition, kind: string, layerId: string, rest: string[], time: number): Grip | null {
  const layer = findLayer(comp, layerId);
  if (!layer || layer.locked) return null;
  return kind === 'motion' ? stopGrip(comp, layer, Number(rest[0]), rest[1] as Part, time) : vertexGrip(comp, layer, rest[0], Number(rest[1]), rest[2] as Part, time);
}

function stopGrip(comp: Composition, layer: Layer, index: number, part: Part, time: number): Grip | null {
  const stops = stopsOf(layer);
  const stop = stops[index];
  if (!stop) return null;
  const t = compTime(layer, stop.time);
  const inverse = Mat.invert(evaluator(comp).parentMatrix(layer, t));
  const place = evaluator(comp).transform(layer, time).position;
  const path: PathValue = { closed: false, vertices: stops.map(({ p, i, o }) => ({ p, i, o })) };
  const write = (next: PathValue, label?: string) => {
    const { p, i, o } = tidyPath(next).vertices[index];
    if (!layer.separatePosition) A.setMotionPoint(stop.keys[0], { value: p, inTangent: i, outTangent: o }, label);
    else A.previewProps([layer.id], () => [['transform.positionX', p[0]], ['transform.positionY', p[1]]], t);
  };
  const bent = (next: PathValue) => (layer.separatePosition ? ui.status('A path with separate X and Y has no curves. Combine them first') : write(next, 'Bend motion path'));
  return {
    // where the layer rests on a keyframe it is the layer that people drag, to give it another place from now on
    here: part === 'p' && (Math.abs(t - time) < 1e-4 || Math.hypot(place[0] - stop.p[0], place[1] - stop.p[1]) < 1),
    label: part === 'p' ? 'Move keyframe' : 'Bend motion path',
    pull: (delta, how) => write(dragVertex(path, index, part, Mat.applyVector(inverse, delta), part === 'p' && layer.separatePosition ? { ...how, free: false } : how)),
    toggle: () => bent(toggleCorner(path, index)),
    remove: () => (part === 'p' ? A.deleteKeys(stop.keys) : bent(without(path, index, part))),
    select(add) {
      const { keys } = useEditor.getState().selection;
      editor.select({ keys: add ? [...new Set([...keys, ...stop.keys])] : stop.keys });
      ui.status(`Keyframe at ${roundTo(t, 100)} s selected`);
    },
  };
}

function vertexGrip(comp: Composition, layer: Layer, name: string, index: number, part: Part, time: number): Grip | null {
  const path = pathAt(layer, name, time);
  const state = dragState(comp, layer.id, time);
  if (!path?.vertices[index] || !state) return null;
  const write = (next: PathValue) => A.setProp([layer.id], name, tidyPath(next), { label: 'Edit path' });
  return {
    here: false,
    label: 'Edit path',
    pull: (delta, how) => A.previewProps([layer.id], () => [[name, tidyPath(dragVertex(path, index, part, Mat.applyVector(state.inverse, delta), how))]], time),
    toggle: () => write(toggleCorner(path, index)),
    remove() {
      if (part !== 'p') write(without(path, index, part));
      else if (path.vertices.length <= 2) ui.status('A path needs two points');
      else A.changeVertices(layer.id, name, path, 'Remove point', (p) => removeVertex(p, index));
    },
    select: () => undefined,
  };
}

/** A path without one of its handles. */
function without(path: PathValue, index: number, part: 'i' | 'o'): PathValue {
  return { ...path, vertices: path.vertices.map((v, k) => (k === index ? { ...v, [part]: [0, 0] } : v)) };
}

/** The path of a shape ('props.path') or a mask ('masks.<id>.path') at a time of the composition. */
export function pathAt(layer: Layer, name: string, time: number): PathValue | null {
  const prop = name === 'props.path' ? layer.props.path : layer.masks.find((m) => `masks.${m.id}.path` === name)?.path;
  const value = prop && evaluateProp(prop, layerTime(layer, time), 'path');
  return isPathValue(value) ? value : null;
}

/** Add a point where a curve was double-clicked. `line` names it: 'motion:<layer>' or 'vertex:<layer>:<path>'. */
export function addPointOn(comp: Composition, line: string, point: Vec2, time: number): void {
  const [kind, layerId, name] = line.split(':');
  const layer = findLayer(comp, layerId);
  if (!layer || layer.locked) return;
  if (kind === 'motion') {
    // between the first and the last keyframe the layer comes along here on some frame
    const { times, points } = wayOf(comp, layer);
    const stops = stopsOf(layer);
    const [first, last] = [stops[0], stops[stops.length - 1]].map((s) => compTime(layer, s.time));
    let [best, away] = [-1, Infinity];
    times.forEach((t, k) => {
      const d = Math.hypot(points[k][0] - point[0], points[k][1] - point[1]);
      if (t > first && t < last && d < away) [best, away] = [Math.round(t * comp.fps) / comp.fps, d];
    });
    if (best < 0 || stops.some((s) => Math.abs(compTime(layer, s.time) - best) < 1e-4)) return void ui.status('There is a keyframe on this frame already');
    const paths = positionPaths(layer).filter((p) => isAnimated(layer.transform[p.split('.')[1] as 'position']));
    A.addKeyframes(layerId, paths, best);
    const changed = findComposition(doc.project, comp.id);
    const now = changed && findLayer(changed, layerId);
    const added = now && stopsOf(now).find((s) => Math.abs(compTime(now, s.time) - best) < 1e-4);
    if (added) editor.select({ keys: added.keys });
    return;
  }
  const path = pathAt(layer, name, time);
  const state = dragState(comp, layerId, time);
  const place = path && state && nearestOnPath(path, Mat.apply(state.inverse, point));
  if (path && place) A.changeVertices(layerId, name, path, 'Add point', (p) => insertVertex(p, place.segment, place.t));
}

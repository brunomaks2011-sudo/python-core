/**
 * The time of what is inside a layer: a video, a sound, a nested composition, particles, a
 * shader, what spins in a 3D scene. It runs along with the layer unless keyframes say which moment is shown when (time
 * remapping). They can make it slower, faster, let it stand still or run backwards.
 */
import { isContinuous } from '../animation/interpolate';
import { evaluateProp } from '../animation/keyframes';
import { uid } from '../model/ids';
import { listLayerProps } from '../model/query';
import type { AnimProp, Composition, Layer, Project } from '../model/types';
import { selectionRoots, withMembers } from './hierarchy';
import { reverseKeyframes, slideLayer } from './ops';

const WITH_TIME: ReadonlySet<Layer['type']> = new Set(['video', 'audio', 'precomp', 'particles', 'shader', 'scene3d']);

/** Whether something runs in a layer besides its keyframes. */
export const hasOwnTime = (layer: Pick<Layer, 'type'>): boolean => WITH_TIME.has(layer.type);

const tidy = (t: number) => Math.round(t * 1e6) / 1e6;

/** Seconds that the content of a layer lasts. Infinity when it goes on and on. */
export function contentLength(project: Pick<Project, 'assets' | 'compositions'>, layer: Layer): number {
  if (layer.type === 'precomp') return project.compositions.find((c) => c.id === layer.source?.compositionId)?.duration ?? Infinity;
  const loop = !!layer.props.loop && !!evaluateProp(layer.props.loop, 0, 'boolean', false);
  const file = (layer.type === 'video' || layer.type === 'audio') && !loop ? project.assets.find((a) => a.id === layer.source?.assetId) : undefined;
  return file?.duration || Infinity;
}

const layerTime = (layer: Layer, time: number) => (time - layer.startTime) / (layer.stretch || 1);

/** From when to when a layer shows its content, in layer time. */
function shownSpan(project: Pick<Project, 'assets' | 'compositions'>, layer: Layer): [number, number] {
  const [from, to] = [layerTime(layer, layer.inPoint), layerTime(layer, layer.outPoint)];
  const [a, b] = [Math.max(0, from), Math.min(contentLength(project, layer), to)];
  return (b - a > 1e-3 ? [a, b] : [from, to]).map(tidy) as [number, number];
}

/** Give the content of a layer keyframes for its time. Until they are changed it runs as before. */
export function remapTime(project: Pick<Project, 'assets' | 'compositions'>, layer: Layer): void {
  const key = (time: number) => ({ id: uid('kf'), time, value: time });
  const [from, to] = shownSpan(project, layer);
  layer.timeRemap = { enabled: true, value: from, keyframes: [key(from), key(to)] };
}

/** Let what a layer shows run backwards. Doing it twice changes nothing. */
export function reverseTime(project: Pick<Project, 'assets' | 'compositions'>, layer: Layer): void {
  if (!layer.timeRemap?.enabled) remapTime(project, layer);
  const kfs = layer.timeRemap!.keyframes;
  if (!kfs?.length) return;
  // around the middle of what can be seen, so that a trimmed layer keeps showing the same part
  const [from, to] = [layerTime(layer, layer.inPoint), layerTime(layer, layer.outPoint)];
  const [a, b] = [Math.max(from, kfs[0].time), Math.min(to, kfs[kfs.length - 1].time)];
  reverseKeyframes(layer.timeRemap!, undefined, b > a ? a + b : from + to);
}

/** Texts and choices change at their keyframes, so each one now begins where it ended before. */
function reverseSteps(prop: AnimProp, from: number, to: number): void {
  const kfs = prop.keyframes!;
  const last = kfs[kfs.length - 1];
  const turned = kfs.slice(1).map((k, i) => ({ ...k, time: from + to - k.time, value: kfs[i].value }));
  prop.keyframes = [{ ...kfs[0], time: Math.min(from, from + to - last.time - 1e-3), value: last.value }, ...turned.reverse()];
}

/**
 * Let a layer run backwards within the time that it is there: all that is animated in it and
 * what it shows. Returns the paths that were changed. Expressions go on as they are.
 */
export function reverseLayer(project: Pick<Project, 'assets' | 'compositions'>, layer: Layer): string[] {
  const changed: string[] = [];
  const [from, to] = [layerTime(layer, layer.inPoint), layerTime(layer, layer.outPoint)];
  for (const { path, prop, descriptor } of listLayerProps(layer)) {
    if (path === 'timeRemap' || (prop.keyframes?.length ?? 0) < 2) continue;
    if (isContinuous(descriptor.type)) reverseKeyframes(prop, undefined, from + to);
    else reverseSteps(prop, from, to);
    changed.push(path);
  }
  if (hasOwnTime(layer)) {
    reverseTime(project, layer);
    changed.push('layer.timeRemap');
  }
  return changed;
}

/** Let layers run backwards, groups with everything in them. Returns what was changed in each layer. */
export function reverseLayers(project: Pick<Project, 'assets' | 'compositions'>, comp: Composition, ids: Iterable<string>): Map<Layer, string[]> {
  const out = new Map<Layer, string[]>();
  for (const root of selectionRoots(comp, ids)) {
    const ends = root.inPoint + root.outPoint;
    const inside = withMembers(comp, [root.id]);
    for (const layer of comp.layers) {
      if (!inside.has(layer.id)) continue;
      const changed = reverseLayer(project, layer);
      const delta = ends - layer.outPoint - layer.inPoint;
      if (Math.abs(delta) > 1e-6) {
        slideLayer(layer, delta);
        changed.push('layer.timing');
      }
      if (changed.length) out.set(layer, changed);
    }
  }
  return out;
}

/** Let the content of a layer stand still at the moment that it shows at a time of the composition. */
export function freezeTime(project: Pick<Project, 'assets' | 'compositions'>, layer: Layer, time: number): void {
  const now = layerTime(layer, time);
  const shown = layer.timeRemap?.enabled ? evaluateProp(layer.timeRemap, now, 'number') : now;
  layer.timeRemap = { enabled: true, value: tidy(Math.max(0, Math.min(contentLength(project, layer), shown))) };
}

/**
 * What is heard when: audio layers and the sound of video layers, also those in nested
 * compositions and on 3D objects, in seconds of the composition that is played.
 */
import { CompositionEvaluator, findComposition, hasExpression, isAnimated, RUSH, type AnimProp, type Composition, type ExpressionResolver, type ID, type Layer, type Project } from '@nexus/core';

export interface AudioClip {
  /** Unique path of layer ids from the root composition. */
  key: string;
  layerId: string;
  compId: string;
  assetId: string;
  /** Root time at which source time 0 would play. */
  origin: number;
  /** Source seconds per root second. */
  rate: number;
  /** Audible window in root time. */
  start: number;
  end: number;
  loop: boolean;
  /** True when volume or pan are animated (needs automation). */
  animated: boolean;
  /**
   * The second of the file at a root time, NaN while nothing is heard. Set where `origin` and
   * `rate` do not tell everything: the sound runs unevenly, or expressions take part in it.
   */
  at?(rootTime: number): number;
  /** What it depends on. When all of it is the same as before, it sounds the same. */
  basis: readonly unknown[];
  gain(rootTime: number): number;
  pan(rootTime: number): number;
}

export type BentClip = AudioClip & Required<Pick<AudioClip, 'at'>>;
export const isBent = (clip: AudioClip): clip is BentClip => !!clip.at;

interface CollectOptions {
  expressions?: ExpressionResolver;
}

const MAX_DEPTH = 12;
/** How often a composition on a 3D object is heard again. Shorter ones fall silent after that. */
const MAX_ROUNDS = 500;

/**
 * Expressions have values for frames. Between two of them a value goes evenly from one to the
 * other, unless that is more than `jump` per second: then it goes on as it came until the next frame.
 */
function betweenFrames(value: (time: number) => number, fps: number, jump = Infinity): (time: number) => number {
  return (time) => {
    const f = Math.floor(time * fps + 1e-6);
    const u = time * fps - f;
    const here = value(f / fps);
    if (u < 1e-6) return here;
    const pace = value((f + 1) / fps) - here;
    if (Math.abs(pace) * fps <= jump) return here + pace * u;
    const came = here - value((f - 1) / fps);
    return here + (Math.abs(came) * fps <= jump ? came * u : 0);
  };
}

/** Where a composition is while the root composition runs. */
interface Place {
  /** root time = a + b * composition time, unless it is `bent` */
  a: number;
  b: number;
  /** Time of the composition at a root time, NaN while it is not there. */
  bent: ((rootTime: number) => number) | null;
  basis: readonly unknown[];
  /** An expression says how its time runs. */
  live: boolean;
  /** Where it can be heard, in root time. */
  from: number;
  to: number;
}

const isDynamic = (p: AnimProp | undefined): boolean => isAnimated(p) || hasExpression(p);

/** What is on the objects of a 3D scene. When it changes during the scene, nothing of it is heard. */
function onObjects({ objects = [] }: Layer): ID[] {
  const maps = objects.filter((o) => o.visible && o.props.map && !isDynamic(o.props.map)).map((o) => String(o.props.map.value ?? ''));
  return [...new Set(maps)].filter(Boolean);
}

/** Collect every audible clip of a composition (pure: no WebAudio needed). */
export function collectAudioClips(project: Project, compId: string, opts: CollectOptions = {}): AudioClip[] {
  const out: AudioClip[] = [];
  const root = findComposition(project, compId);
  if (!root) return out;

  /** `within`: this composition and those around it. */
  const walk = (comp: Composition, place: Place, path: string, within: string[]) => {
    if (within.length > MAX_DEPTH || place.to <= place.from) return;
    const { a, b, bent } = place;
    const ev = new CompositionEvaluator(project, comp, { expressions: opts.expressions });
    const toComp = bent ?? ((t: number) => (t - a) / b);
    const soloActive = comp.layers.some((l) => l.solo);
    const groupMuted = (l: Layer): boolean => {
      let g = l.groupId ? ev.layer(l.groupId) : undefined;
      for (let i = 0; g && i < 64; i++) {
        if (g.muted) return true;
        g = g.groupId ? ev.layer(g.groupId) : undefined;
      }
      return false;
    };
    for (const layer of comp.layers) {
      if (layer.muted || (soloActive && !layer.solo) || groupMuted(layer)) continue;
      const from = bent ? place.from : Math.max(place.from, a + b * layer.inPoint);
      const to = bent ? place.to : Math.min(place.to, a + b * layer.outPoint);
      if (to <= from) continue;
      // root = a + b * compTime ; compTime = startTime + layerTime * stretch
      const origin = a + b * layer.startTime;
      const scale = b * (layer.stretch || 1); // root seconds per layer second
      const remap = layer.timeRemap?.enabled ? layer.timeRemap : null;
      const basis = [...place.basis, comp.fps, layer.inPoint, layer.outPoint, layer.startTime, layer.stretch, remap];
      const live = place.live || hasExpression(remap ?? undefined);
      const time = (c: number) => ev.sourceTime(layer, c);
      const source = hasExpression(remap ?? undefined) ? betweenFrames(time, comp.fps, RUSH) : time;
      /** Second of what is in the layer at a root time, NaN while the layer is not there. */
      const inside = (t: number): number => {
        const c = toComp(t);
        return c >= layer.inPoint && c < layer.outPoint ? source(c) : NaN;
      };
      const uneven = !!bent || !!remap;

      /** A composition in this layer. With `again` it starts over at its end. */
      const enter = (nested: Composition | undefined, key: string, again: boolean): void => {
        if (!nested || within.includes(nested.id)) return;
        const { duration } = nested;
        const next: Place = { a: origin, b: scale, bent: null, basis: [...basis, duration, again], live, from, to };
        const inner = [...within, nested.id];
        if (uneven) {
          const moment = again ? (s: number) => s - Math.floor(s / duration) * duration : (s: number) => (s >= 0 && s < duration ? s : NaN);
          walk(nested, { ...next, bent: (t) => moment(inside(t)) }, key, inner);
          return;
        }
        const round = scale * duration;
        const first = again ? Math.floor((from - origin) / round) : 0;
        const rounds = again ? Math.min(MAX_ROUNDS, Math.ceil((to - origin) / round) - first) : 1;
        for (let n = first; n < first + rounds; n++) {
          const a = origin + n * round;
          walk(nested, { ...next, a, from: Math.max(from, a), to: Math.min(to, a + round) }, n ? `${key}:${n}` : key, inner);
        }
      };

      /** A file in this layer. */
      const hear = (assetId: ID | null | undefined, key: string, loop: boolean, { volume, pan }: Record<string, AnimProp>): void => {
        const asset = assetId ? project.assets.find((x) => x.id === assetId) : undefined;
        if (!asset || (asset.kind !== 'audio' && asset.kind !== 'video')) return;
        if (asset.kind === 'video' && asset.hasAudio === false) return;
        const expressions = hasExpression(volume) || hasExpression(pan);
        const dial = (name: 'volume' | 'pan', prop: AnimProp | undefined, otherwise: number) => {
          if (!prop) return () => otherwise;
          const value = (c: number) => Number(ev.value(layer, `props.${name}`, c, otherwise));
          return hasExpression(prop) ? betweenFrames(value, comp.fps) : value;
        };
        const [gain, side] = [dial('volume', volume, 1), dial('pan', pan, 0)];
        // footage is silent before its first sample unless it loops
        const start = loop || uneven ? from : Math.max(from, origin);
        if (to <= start) return;
        out.push({
          key,
          layerId: layer.id,
          compId: comp.id,
          assetId: asset.id,
          origin,
          rate: 1 / scale,
          start,
          end: to,
          loop,
          animated: isDynamic(volume) || isDynamic(pan),
          ...((uneven || expressions) && { at: inside }),
          // an expression can depend on anything
          basis: [...basis, asset.uri, volume, pan, loop, expressions || live ? project : null],
          gain: (t) => Math.max(0, gain(toComp(t))),
          pan: (t) => Math.max(-1, Math.min(1, side(toComp(t)))),
        });
      };

      const key = `${path}/${layer.id}`;
      if (layer.type === 'precomp') enter(findComposition(project, layer.source?.compositionId), key, false);
      else if (layer.type === 'audio' || layer.type === 'video') hear(layer.source?.assetId, key, !!ev.value(layer, 'props.loop', layer.inPoint, false), layer.props);
      else if (layer.type === 'scene3d') {
        for (const id of onObjects(layer)) {
          enter(findComposition(project, id), `${key}/${id}`, true);
          hear(id, `${key}/${id}`, true, {});
        }
      }
    }
  };
  walk(root, { a: 0, b: 1, bent: null, basis: [], live: false, from: 0, to: root.duration }, '', [root.id]);
  return out;
}

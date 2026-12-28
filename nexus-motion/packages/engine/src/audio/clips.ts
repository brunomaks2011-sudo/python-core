/**
 * What is heard when: audio layers and the sound of video layers, also those in nested
 * compositions, in seconds of the composition that is played.
 */
import { CompositionEvaluator, findComposition, hasExpression, isAnimated, RUSH, type AnimProp, type Composition, type ExpressionResolver, type Layer, type Project } from '@nexus/core';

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
      if (layer.type === 'precomp') {
        const nested = layer.source?.compositionId ? findComposition(project, layer.source.compositionId) : undefined;
        if (!nested || within.includes(nested.id)) continue;
        const { duration } = nested;
        const next: Place = { a: origin, b: scale, bent: null, basis: [...basis, duration], live, from, to };
        if (bent || remap) {
          next.bent = (t) => {
            const s = inside(t);
            return s >= 0 && s < duration ? s : NaN;
          };
        } else {
          next.from = Math.max(from, origin);
          next.to = Math.min(to, origin + scale * duration);
        }
        walk(nested, next, `${path}/${layer.id}`, [...within, nested.id]);
        continue;
      }
      if (layer.type !== 'audio' && layer.type !== 'video') continue;
      const assetId = layer.source?.assetId;
      const asset = assetId ? project.assets.find((x) => x.id === assetId) : undefined;
      if (!asset || (asset.kind !== 'audio' && asset.kind !== 'video')) continue;
      if (asset.kind === 'video' && asset.hasAudio === false) continue;
      const { volume, pan } = layer.props;
      const loop = !!ev.value(layer, 'props.loop', layer.inPoint, false);
      const uneven = !!bent || !!remap;
      const expressions = hasExpression(volume) || hasExpression(pan);
      const dial = (key: 'volume' | 'pan', otherwise: number) => {
        const value = (c: number) => Number(ev.value(layer, `props.${key}`, c, otherwise));
        return hasExpression(layer.props[key]) ? betweenFrames(value, comp.fps) : value;
      };
      const [gain, side] = [dial('volume', 1), dial('pan', 0)];
      // footage is silent before its first sample unless it loops
      const start = loop || uneven ? from : Math.max(from, origin);
      if (to <= start) continue;
      out.push({
        key: `${path}/${layer.id}`,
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
        basis: [...basis, volume, pan, loop, expressions || live ? project : null],
        gain: (t) => Math.max(0, gain(toComp(t))),
        pan: (t) => Math.max(-1, Math.min(1, side(toComp(t)))),
      });
    }
  };
  walk(root, { a: 0, b: 1, bent: null, basis: [], live: false, from: 0, to: root.duration }, '', [root.id]);
  return out;
}

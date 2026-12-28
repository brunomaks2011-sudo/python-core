/**
 * Animation presets: reusable keyframe/expression recipes applied to the selected layers
 * at the playhead. Each preset writes ordinary keyframes or expressions, so the result is
 * fully editable afterwards in the timeline, graph editor or as code.
 */
import {
  cloneValue,
  createEffect,
  evaluateProp,
  getPropForEdit,
  getPropType,
  markScriptOverride,
  setKeyframe,
  type Easing,
  type Layer,
  type LayerType,
  type PropValue,
} from '@nexus/core';
import type { Draft } from 'immer';
import { doc } from '../state/doc';
import { editor, useEditor } from '../state/editor';

export type PresetCategory = 'Entrance' | 'Exit' | 'Emphasis' | 'Loop' | 'Text';

export interface PresetContext {
  layer: Draft<Layer>;
  /** Composition time where the preset starts (the playhead). */
  t: number;
  fps: number;
  /** Current (pre-preset) value of a property at the playhead. */
  value(path: string): PropValue;
  /** Set a keyframe `offset` seconds after the playhead. */
  key(path: string, offset: number, value: PropValue, easing?: Easing | string): void;
  /** Attach an expression. */
  expr(path: string, code: string): void;
  /** Set a value that does not change over time. */
  set(path: string, value: PropValue): void;
  /** The layer's effect of this type, added with these values when it has none. Returns the start of its paths. */
  effect(type: string, params: Record<string, PropValue>): string;
}

export interface AnimationPreset {
  id: string;
  name: string;
  category: PresetCategory;
  description: string;
  only?: LayerType[];
  apply(ctx: PresetContext): void;
}

const NON_VISUAL: LayerType[] = ['audio', 'camera', 'null'];

/** Text that appears part by part (see the text layer's Animator properties). */
const reveal = (id: string, name: string, description: string, seconds: number, props: Record<string, PropValue>, out = false): AnimationPreset => ({
  id, name, category: 'Text', description, only: ['text'],
  apply: (c) => {
    // text that came in one way leaves the same way: its look cannot change halfway
    const keepLook = out && !!c.layer.props.reveal?.keyframes?.length;
    if (!keepLook) for (const [k, v] of Object.entries({ revealMode: 'characters', revealStyle: 'type', revealClip: false, revealOrder: 'forward', revealOverlap: 0.6, revealAmount: 1, ...props })) c.set(`props.${k}`, v);
    c.key('props.reveal', 0, out ? 1 : 0, 'linear');
    c.key('props.reveal', seconds, out ? 0 : 1);
  },
});

const scaleBy = (v: PropValue, k: number) => (v as number[]).map((x) => x * k);
const offset = (v: PropValue, dx: number, dy: number) => {
  const a = (v as number[]).slice();
  a[0] += dx;
  a[1] += dy;
  return a;
};

export const ANIMATION_PRESETS: AnimationPreset[] = [
  {
    id: 'fadeIn', name: 'Fade In', category: 'Entrance', description: 'Opacity 0 → current over 0.5 s.',
    apply: (c) => {
      const o = c.value('transform.opacity');
      c.key('transform.opacity', 0, 0, 'easeOutCubic');
      c.key('transform.opacity', 0.5, o);
    },
  },
  {
    id: 'popIn', name: 'Pop In', category: 'Entrance', description: 'Scale up from zero with overshoot.',
    apply: (c) => {
      const s = c.value('transform.scale');
      c.key('transform.scale', 0, scaleBy(s, 0), 'easeOutBack');
      c.key('transform.scale', 0.6, s);
      const o = c.value('transform.opacity');
      c.key('transform.opacity', 0, 0, 'linear');
      c.key('transform.opacity', 0.15, o);
    },
  },
  {
    id: 'springIn', name: 'Spring In', category: 'Entrance', description: 'Physically based spring scale-in.',
    apply: (c) => {
      const s = c.value('transform.scale');
      c.key('transform.scale', 0, scaleBy(s, 0), 'springWobbly');
      c.key('transform.scale', 1.2, s);
    },
  },
  ...(['Left', 'Right', 'Up', 'Down'] as const).map<AnimationPreset>((dir) => ({
    id: `slideIn${dir}`, name: `Slide In ${dir === 'Left' ? 'from Left' : dir === 'Right' ? 'from Right' : dir === 'Up' ? 'from Below' : 'from Above'}`, category: 'Entrance',
    description: 'Moves in 400 px with a smooth deceleration.',
    apply: (c) => {
      const d = 400;
      const [dx, dy] = dir === 'Left' ? [-d, 0] : dir === 'Right' ? [d, 0] : dir === 'Up' ? [0, d] : [0, -d];
      if (c.layer.separatePosition) {
        const x = c.value('transform.positionX') as number;
        const y = c.value('transform.positionY') as number;
        if (dx) {
          c.key('transform.positionX', 0, x + dx, 'easeOutCubic');
          c.key('transform.positionX', 0.7, x);
        }
        if (dy) {
          c.key('transform.positionY', 0, y + dy, 'easeOutCubic');
          c.key('transform.positionY', 0.7, y);
        }
      } else {
        const p = c.value('transform.position');
        c.key('transform.position', 0, offset(p, dx, dy), 'easeOutCubic');
        c.key('transform.position', 0.7, p);
      }
      const o = c.value('transform.opacity');
      c.key('transform.opacity', 0, 0, 'linear');
      c.key('transform.opacity', 0.3, o);
    },
  })),
  {
    id: 'dropBounce', name: 'Drop & Bounce', category: 'Entrance', description: 'Falls from above and bounces into place.',
    apply: (c) => {
      const p = c.value('transform.position');
      c.key('transform.position', 0, offset(p, 0, -600), 'easeOutBounce');
      c.key('transform.position', 1, p);
    },
  },
  {
    id: 'spinIn', name: 'Spin In', category: 'Entrance', description: 'Rotates in from −180° while scaling up.',
    apply: (c) => {
      const r = c.value('transform.rotation') as number;
      const s = c.value('transform.scale');
      c.key('transform.rotation', 0, r - 180, 'easeOutCubic');
      c.key('transform.rotation', 0.8, r);
      c.key('transform.scale', 0, scaleBy(s, 0), 'easeOutCubic');
      c.key('transform.scale', 0.8, s);
    },
  },
  {
    id: 'flowIn', name: 'Flow In', category: 'Entrance', description: 'Takes shape out of swirling ink. The Fluid effect it adds has the settings.',
    apply: (c) => {
      const fx = c.effect('fluid', { amount: 0 });
      c.key(`${fx}.amount`, 0, 480, 'easeOutCubic');
      c.key(`${fx}.amount`, 1.8, c.value(`${fx}.amount`));
      c.key(`${fx}.loss`, 0, 1, 'easeOutQuad');
      c.key(`${fx}.loss`, 1, c.value(`${fx}.loss`));
    },
  },
  {
    id: 'fadeOut', name: 'Fade Out', category: 'Exit', description: 'Opacity current → 0 over 0.5 s.',
    apply: (c) => {
      const o = c.value('transform.opacity');
      c.key('transform.opacity', 0, o, 'easeInCubic');
      c.key('transform.opacity', 0.5, 0);
    },
  },
  {
    id: 'zoomOut', name: 'Shrink Out', category: 'Exit', description: 'Scales down to zero and fades.',
    apply: (c) => {
      const s = c.value('transform.scale');
      const o = c.value('transform.opacity');
      c.key('transform.scale', 0, s, 'easeInBack');
      c.key('transform.scale', 0.5, scaleBy(s, 0));
      c.key('transform.opacity', 0.3, o, 'linear');
      c.key('transform.opacity', 0.5, 0);
    },
  },
  {
    id: 'flowOut', name: 'Flow Out', category: 'Exit', description: 'Dissolves like ink in water. The Fluid effect it adds has the settings.',
    apply: (c) => {
      const fx = c.effect('fluid', { amount: 0 });
      c.key(`${fx}.amount`, 0, c.value(`${fx}.amount`), 'easeInQuad');
      c.key(`${fx}.amount`, 1.6, 480);
      c.key(`${fx}.loss`, 0.2, c.value(`${fx}.loss`), 'easeInOutQuad');
      c.key(`${fx}.loss`, 1.6, 1);
    },
  },
  {
    id: 'pulse', name: 'Pulse', category: 'Emphasis', description: 'Scale up 15% and back.',
    apply: (c) => {
      const s = c.value('transform.scale');
      c.key('transform.scale', 0, s, 'easyEase');
      c.key('transform.scale', 0.2, scaleBy(s, 1.15), 'easyEase');
      c.key('transform.scale', 0.45, s);
    },
  },
  {
    id: 'shake', name: 'Shake', category: 'Emphasis', description: 'Quick rotational shake.',
    apply: (c) => {
      const r = c.value('transform.rotation') as number;
      [0, 8, -7, 5, -3, 0].forEach((a, i) => c.key('transform.rotation', i * 0.08, r + a, 'easyEase'));
    },
  },
  {
    id: 'flash', name: 'Flash', category: 'Emphasis', description: 'Blinks opacity twice.',
    apply: (c) => {
      const o = c.value('transform.opacity') as number;
      [o, 0.1, o, 0.1, o].forEach((v, i) => c.key('transform.opacity', i * 0.1, v, 'hold'));
    },
  },
  {
    id: 'wiggle', name: 'Wiggle Position', category: 'Loop', description: 'Expression: wiggle(2, 25) — organic random motion.',
    apply: (c) => c.expr(c.layer.separatePosition ? 'transform.positionX' : 'transform.position', 'wiggle(2, 25)'),
  },
  {
    id: 'spinForever', name: 'Spin Forever', category: 'Loop', description: 'Expression: value + time * 90 (degrees per second).',
    apply: (c) => c.expr('transform.rotation', 'value + time * 90'),
  },
  {
    id: 'float', name: 'Float', category: 'Loop', description: 'Expression: gentle vertical sine bob.',
    apply: (c) => c.expr('transform.position', '[value[0], value[1] + Math.sin(time * 2) * 18]'),
  },
  {
    id: 'breathe', name: 'Breathe', category: 'Loop', description: 'Expression: scale oscillates ±5%.',
    apply: (c) => c.expr('transform.scale', 'value.map(v => v * (1 + Math.sin(time * 3) * 0.05))'),
  },
  reveal('typewriter', 'Typewriter', 'Letters appear one after another over 1.5 s.', 1.5, {}),
  reveal('lettersRise', 'Letters Rise', 'Letters come up from behind the edge of their line.', 1.1, { revealStyle: 'rise', revealClip: true }),
  reveal('lettersPop', 'Letters Pop', 'Letters grow from nothing with a little overshoot.', 1.1, { revealStyle: 'pop' }),
  reveal('lettersZoom', 'Letters Land', 'Letters come from close up and land in random order.', 1.2, { revealStyle: 'zoom', revealOrder: 'random', revealOverlap: 0.5 }),
  reveal('lettersSpin', 'Letters Spin', 'Letters turn into place.', 1.2, { revealStyle: 'spin' }),
  reveal('wordsFade', 'Words Fade', 'Words fade in one after another, good for quotes.', 1.6, { revealStyle: 'fade', revealMode: 'words' }),
  reveal('wordsRise', 'Words Rise', 'Words float up while they fade in.', 1.4, { revealStyle: 'rise', revealMode: 'words', revealAmount: 0.6 }),
  reveal('linesRise', 'Lines Rise', 'Whole lines come up from behind their edge.', 1.1, { revealStyle: 'rise', revealMode: 'lines', revealClip: true, revealOverlap: 0.5 }),
  reveal('lettersLeave', 'Letters Leave', 'Letters leave the way they came in, or sink behind the edge of their line, for the end of a title.', 0.8, { revealStyle: 'rise', revealClip: true, revealOrder: 'backward' }, true),
  {
    id: 'trackingIn', name: 'Tracking In', category: 'Text', description: 'Letter spacing collapses while fading in.', only: ['text'],
    apply: (c) => {
      const ls = c.value('props.letterSpacing') as number;
      c.key('props.letterSpacing', 0, ls + 40, 'easeOutExpo');
      c.key('props.letterSpacing', 1.2, ls);
      const o = c.value('transform.opacity');
      c.key('transform.opacity', 0, 0, 'linear');
      c.key('transform.opacity', 0.4, o);
    },
  },
];

export function presetApplies(p: AnimationPreset, layer: Layer): boolean {
  if (p.only) return p.only.includes(layer.type);
  return !NON_VISUAL.includes(layer.type);
}

/** Apply a preset to layers (default: selection) at the playhead as one undo step. */
export function applyPreset(presetId: string, layerIds = useEditor.getState().selection.layers): number {
  const preset = ANIMATION_PRESETS.find((p) => p.id === presetId);
  const compId = useEditor.getState().compId;
  if (!preset || !compId || !layerIds.length) return 0;
  const t = editor.time();
  let n = 0;
  doc.apply(`Preset: ${preset.name}`, (p) => {
    const comp = p.compositions.find((c) => c.id === compId);
    if (!comp) return;
    for (const layer of comp.layers) {
      if (!layerIds.includes(layer.id) || layer.locked || !presetApplies(preset, layer as Layer)) continue;
      const lt = (time: number) => (time - layer.startTime) / (layer.stretch || 1);
      const base = new Map<string, PropValue>();
      const ctx: PresetContext = {
        layer,
        t,
        fps: comp.fps,
        value(path) {
          if (base.has(path)) return cloneValue(base.get(path)!);
          const prop = getPropForEdit(layer as Layer, path);
          const v = prop ? evaluateProp(prop, lt(t), getPropType(layer as Layer, path)) : 0;
          base.set(path, cloneValue(v));
          return cloneValue(v);
        },
        key(path, off, value, easing) {
          ctx.value(path); // capture the base value before the first key changes it
          const prop = getPropForEdit(layer as Layer, path);
          if (!prop) return;
          setKeyframe(prop, lt(t + off), value, easing ?? 'linear');
          markScriptOverride(layer as Layer, path);
        },
        set(path, value) {
          const prop = getPropForEdit(layer as Layer, path);
          if (!prop) return;
          prop.value = cloneValue(value);
          delete prop.keyframes;
          markScriptOverride(layer as Layer, path);
        },
        expr(path, code) {
          const prop = getPropForEdit(layer as Layer, path);
          if (!prop) return;
          prop.expression = code;
          prop.expressionEnabled = true;
          markScriptOverride(layer as Layer, path);
        },
        effect(type, params) {
          let fx = layer.effects.find((e) => e.type === type && e.enabled);
          if (!fx) {
            fx = createEffect(type, params);
            layer.effects.push(fx);
            markScriptOverride(layer as Layer, 'layer.effects');
          }
          return `effects.${fx.id}`;
        },
      };
      preset.apply(ctx);
      n++;
    }
  });
  return n;
}

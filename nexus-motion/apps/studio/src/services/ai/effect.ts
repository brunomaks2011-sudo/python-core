/**
 * Effects from a model: GLSL that changes layers (custom shader effect), GLSL that draws a
 * picture (shader layer), or a system of layers built by a scene script. Shaders are
 * compiled and rendered in a copy of the project first. Their parameters become ordinary
 * properties that can be edited and keyframed.
 */
import { produce, type Draft } from 'immer';
import { createEffect, createLayer, findComposition, findLayer, markScriptOverride, normalizeGroups, parseShaderParams, replaceShaderCode, type Composition, type Layer, type Project } from '@nexus/core';
import { errorReport, kindOfBlock, mainBlock, metaComments, titleFor, type Verdict } from '@nexus/ai';
import { compileUserShader } from '@nexus/engine';
import { doc, type HistoryEntry } from '../../state/doc';
import { inspectScene } from '../frames';
import { lastStep, planScene, tryScene, type SceneValue } from './scene';
import type { EffectSubject, Frame, ThreadOptions } from './threads';

export type EffectKind = 'effect' | 'generator' | 'system';

/** Where the result goes, fixed when the request is sent. */
export interface EffectPlan {
  compId: string;
  layerIds: string[];
  subject: EffectSubject | null;
  want: ThreadOptions['effectKind'];
}

export interface ShaderValue {
  kind: 'effect' | 'generator';
  title: string;
  code: string;
  frames: Frame[];
  recipe: (p: Draft<Project>) => void;
  subject: Extract<EffectSubject, { kind: 'effect' | 'generator' }>;
}

export type EffectValue = ShaderValue | { kind: 'system'; title: string; scene: SceneValue };

const comp = (p: Draft<Project>, id: string) => p.compositions.find((c) => c.id === id) as Composition | undefined;

/** Which of the three an answer is. */
export function kindOfEffect(code: string, lang: 'js' | 'glsl' | 'svg' | 'other'): EffectKind {
  if (lang === 'js') return 'system';
  const said = metaComments(code).kind?.toLowerCase();
  if (/\bvec4\s+effect\s*\(/.test(code)) return 'effect';
  if (/\bvoid\s+mainImage\s*\(/.test(code)) return 'generator';
  return said === 'effect' ? 'effect' : 'generator';
}

/** Keep only layers that still exist. */
function alive(subject: EffectSubject | null, project: Project): EffectSubject | null {
  if (!subject || subject.kind === 'system') return subject;
  const c = findComposition(project, subject.compId);
  if (!c) return null;
  if (subject.kind === 'generator') return findLayer(c, subject.layerId) ? subject : null;
  const targets = subject.targets.filter((t) => findLayer(c, t.layerId)?.effects.some((e) => e.id === t.effectId));
  return targets.length ? { ...subject, targets } : null;
}

/** Index for a picture that belongs behind everything: above a plain backdrop. */
function backIndex(c: Composition): number {
  let i = c.layers.length;
  while (i > 0) {
    const l = c.layers[i - 1];
    const size = l.props.size?.value as number[] | undefined;
    if (l.type !== 'solid' || !size || size[0] < c.width || size[1] < c.height) break;
    i--;
  }
  return i;
}

/** Everything needed to put a shader into a project; ids are the same for preview and commit. */
export function planShader(kind: 'effect' | 'generator', code: string, title: string, plan: EffectPlan, project: Project): Pick<ShaderValue, 'recipe' | 'subject'> {
  const { compId } = plan;
  const c = findComposition(project, compId)!;
  const subject = alive(plan.subject, project);

  if (kind === 'generator') {
    if (subject?.kind === 'generator') {
      return {
        subject: { ...subject, title },
        recipe: (p) => {
          const l = comp(p, compId)?.layers.find((x) => x.id === subject.layerId);
          if (l) replaceShaderCode(l.props, code, 'layer');
        },
      };
    }
    const params = Object.fromEntries(parseShaderParams(code, 'layer').map((x) => [x.key, x.default]));
    const layer = createLayer('shader', c, { name: title, props: { ...params, code } });
    const back = metaComments(code).place?.toLowerCase() === 'back';
    return {
      subject: { kind: 'generator', title, compId, layerId: layer.id },
      recipe: (p) => {
        const t = comp(p, compId);
        if (!t) return;
        t.layers.splice(back ? backIndex(t) : 0, 0, structuredClone(layer));
        normalizeGroups(t);
      },
    };
  }

  if (subject?.kind === 'effect') {
    return {
      subject: { ...subject, title },
      recipe: (p) => {
        for (const { layerId, effectId } of subject.targets) {
          const l = comp(p, compId)?.layers.find((x) => x.id === layerId);
          const e = l?.effects.find((x) => x.id === effectId);
          if (!l || !e) continue;
          replaceShaderCode(e.params, code, 'effect');
          markScriptOverride(l, 'layer.effects');
        }
      },
    };
  }
  const picked = plan.layerIds.filter((id) => findLayer(c, id));
  if (picked.length) {
    const made = picked.map((layerId) => ({ layerId, effect: createEffect('customShader', { code }, title) }));
    return {
      subject: { kind: 'effect', title, compId, targets: made.map((m) => ({ layerId: m.layerId, effectId: m.effect.id })) },
      recipe: (p) => {
        for (const { layerId, effect } of made) {
          const l = comp(p, compId)?.layers.find((x) => x.id === layerId);
          if (!l) continue;
          l.effects.push(structuredClone(effect));
          markScriptOverride(l, 'layer.effects');
        }
      },
    };
  }
  // nothing selected: everything below an adjustment layer
  const layer: Layer = createLayer('adjustment', c, { name: title });
  const effect = createEffect('customShader', { code }, title);
  layer.effects.push(effect);
  return {
    subject: { kind: 'effect', title, compId, targets: [{ layerId: layer.id, effectId: effect.id }] },
    recipe: (p) => void comp(p, compId)?.layers.unshift(structuredClone(layer)),
  };
}

export const subjectLayers = (s: ShaderValue['subject']): string[] => (s.kind === 'effect' ? s.targets.map((t) => t.layerId) : [s.layerId]);
export const subjectTab = (s: ShaderValue['subject']): string => (s.kind === 'effect' ? `prop:${s.targets[0].layerId}|effects.${s.targets[0].effectId}.code` : `prop:${s.layerId}|props.code`);

/** Check an answer of the effect generator. `value: null` when it contains no code. */
export async function tryEffect(answer: string, prompt: string, plan: EffectPlan, signal?: AbortSignal): Promise<Verdict<EffectValue>> {
  const block = mainBlock(answer, ['glsl', 'js']);
  if (!block) return { ok: true, value: null };
  const code = block.code;
  const kind = kindOfEffect(code, kindOfBlock(block));
  const title = titleFor(code, prompt);

  if (kind === 'system') {
    const target = plan.subject?.kind === 'system' ? `script:${plan.subject.scriptId}` : 'comp';
    const v = await tryScene(planScene(target), code, { signal, layersOnly: true });
    return v.ok && v.value ? { ok: true, value: { kind, title, scene: v.value }, warnings: (v as { warnings?: string[] }).warnings } : (v as Verdict<EffectValue>);
  }

  const { diagnostics } = compileUserShader(code, kind === 'effect' ? 'effect' : 'layer');
  if (diagnostics.length) {
    const first = diagnostics[0];
    return {
      ok: false,
      report: diagnostics.slice(0, 4).map((d) => errorReport(d.message, code, d.line || undefined)).join('\n\n'),
      label: `${first.line ? `Line ${first.line}: ` : ''}${first.message}`.slice(0, 200),
    };
  }
  const project = doc.project;
  const c = findComposition(project, plan.compId);
  if (!c) return { ok: false, report: 'The composition no longer exists.', label: 'The composition was deleted' };
  const { recipe, subject } = planShader(kind, code, title, plan, project);
  const ids = new Set(subjectLayers(subject));
  const look = await inspectScene(produce(project, recipe), plan.compId, { layers: ids, signal });
  if (look.errors.length) return { ok: false, report: look.errors.join('\n'), label: look.errors[0].slice(0, 200) };
  // an effect on nothing shows nothing
  const judged = kind === 'generator' || c.layers.some((l) => l.visible && !['adjustment', 'null', 'camera', 'audio', 'group'].includes(l.type));
  return { ok: true, value: { kind, title, code, frames: look.frames, recipe, subject }, warnings: judged ? look.warnings : [] };
}

export function commitShader(v: ShaderValue, label: string): HistoryEntry | null {
  if (!doc.apply(label, v.recipe)) throw new Error('The composition or layer this was made for no longer exists.');
  return lastStep();
}

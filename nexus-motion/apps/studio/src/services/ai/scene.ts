/**
 * Scenes from a model or a template. The script runs in the sandbox and its result is
 * rendered and looked at before anything changes in the project; then the composition,
 * the script and its layers go in as one undo step.
 */
import { createComposition, createScript, findComposition, nowIso, type Composition, type Layer, type Project, type Script } from '@nexus/core';
import { AIError, errorReport, type Verdict } from '@nexus/ai';
import type { SceneOutput } from '@nexus/scripting';
import { doc, useDoc, type HistoryEntry } from '../../state/doc';
import { editor, useEditor } from '../../state/editor';
import { ui } from '../../state/ui';
import { inspectScene } from '../frames';
import { applyRun, scripts } from '../scripts';
import type { Frame } from './threads';

/** Where a scene goes. */
export interface ScenePlan {
  /** The script to change; its code is empty for a new one. */
  script: Script;
  /** The composition it builds. Not part of the project yet when `isNew`. */
  comp: Composition;
  isNew: boolean;
  /** The composition has layers this script does not make. */
  additive: boolean;
}

export interface SceneValue {
  plan: ScenePlan;
  code: string;
  out: SceneOutput;
  frames: Frame[];
  warnings: string[];
  durationMs: number;
}

const newScene = (compId: string, origin: Script['origin']): Script => createScript({ name: 'Scene', kind: 'scene', code: '', compositionId: compId, live: true, origin });

/** 'auto' uses the open composition if it is empty, 'comp' in any case, `script:<id>` changes a scene. */
export function planScene(target: string, opts: { size?: string; length?: number; origin?: Script['origin'] } = {}): ScenePlan {
  const project = doc.project;
  const origin = opts.origin ?? 'ai';
  if (target.startsWith('script:')) {
    const script = project.scripts.find((s) => s.id === target.slice(7) && s.kind === 'scene');
    const comp = findComposition(project, script?.compositionId ?? null);
    if (script && comp) return { script, comp, isNew: false, additive: comp.layers.some((l) => l.script?.scriptId !== script.id) };
  }
  const open = editor.comp();
  if (open && (target === 'comp' || (target === 'auto' && !open.layers.length && !opts.size && !opts.length))) {
    return { script: newScene(open.id, origin), comp: open, isNew: false, additive: open.layers.length > 0 };
  }
  const d = project.settings;
  const [width, height] = opts.size ? opts.size.split('x').map(Number) : [open?.width ?? d.defaultWidth, open?.height ?? d.defaultHeight];
  const comp = createComposition({ name: 'Scene', width, height, fps: open?.fps ?? d.defaultFps, duration: opts.length || open?.duration || d.defaultDuration });
  return { script: newScene(comp.id, origin), comp, isNew: true, additive: false };
}

/** The project with this composition and script in it. */
export function withScene(project: Project, comp: Composition, script: Script): Project {
  const has = project.compositions.some((c) => c.id === comp.id);
  const known = project.scripts.some((s) => s.id === script.id);
  return {
    ...project,
    compositions: has ? project.compositions.map((c) => (c.id === comp.id ? comp : c)) : [...project.compositions, comp],
    scripts: known ? project.scripts.map((s) => (s.id === script.id ? script : s)) : [...project.scripts, script],
  };
}

export const stopped = () => new AIError('aborted', 'Stopped');

/** One line for people. */
export const problemLabel = (e: { message: string; line?: number }): string => `${e.line ? `Line ${e.line}: ` : ''}${e.message.split('\n')[0]}`.slice(0, 200);

/** Run the script and look at the result. Nothing in the project changes. */
export async function tryScene(plan: ScenePlan, code: string, opts: { signal?: AbortSignal; /** The script must leave the composition's settings alone. */ layersOnly?: boolean } = {}): Promise<Verdict<SceneValue>> {
  const project = doc.project;
  const comp = findComposition(project, plan.comp.id) ?? plan.comp;
  const script: Script = { ...plan.script, code };
  const res = await scripts.runtime.runScene(withScene(project, comp, script), script, { signal: opts.signal });
  if (!res.ok) {
    if (res.cancelled) throw stopped();
    const e = res.error;
    const here = !e.script || e.script === script.name;
    return { ok: false, report: here ? errorReport(e.message, code, e.line, e.column) : `${e.message} (in the module ${JSON.stringify(e.script)}, line ${e.line ?? '?'})`, label: problemLabel(e) };
  }
  const out = res.value;
  if (!out.layers.length) return { ok: false, report: 'The script ran without an error but created no layers.', label: 'The script created no layers' };
  if (opts.layersOnly && (out.comp.background || out.comp.width || out.comp.height || out.comp.fps || out.comp.duration)) {
    return { ok: false, report: 'The script changes the background, size, frame rate or length of the composition. It is added to a composition that is already in use, so it may only create layers.', label: 'It would change the settings of the open composition' };
  }
  const tried = withScene(project, comp, structuredClone(script));
  const isMine = (l: Layer) => l.script?.scriptId === script.id;
  tried.compositions = tried.compositions.map((c) => (c.id === comp.id || c.layers.some(isMine) ? structuredClone(c) : c));
  applyRun(tried, script.id, structuredClone(out));
  const mine = new Set(findComposition(tried, comp.id)!.layers.filter(isMine).map((l) => l.id));
  const look = await inspectScene(tried, comp.id, { layers: mine, signal: opts.signal });
  if (look.errors.length) return { ok: false, report: look.errors.join('\n'), label: look.errors[0].slice(0, 200) };
  const warnings = [...out.warnings, ...look.warnings];
  return { ok: true, value: { plan, code, out, frames: look.frames, warnings, durationMs: res.durationMs }, warnings };
}

export const lastStep = (): HistoryEntry | null => useDoc.getState().past.at(-1) ?? null;

export function uniqueName(name: string, taken: string[]): string {
  if (!taken.includes(name)) return name;
  for (let i = 2; ; i++) if (!taken.includes(`${name} ${i}`)) return `${name} ${i}`;
}

/** Put a tried scene into the project. */
export function commitScene(v: SceneValue, opts: { title: string; label: string }): { scriptId: string; compId: string; layers: number; undo: HistoryEntry | null } {
  const { plan } = v;
  const compId = plan.comp.id;
  const scriptId = plan.script.id;
  let layers = 0;
  doc.apply(opts.label, (p) => {
    if (!p.compositions.some((c) => c.id === compId)) {
      // new, or deleted while the scene was being made
      const name = uniqueName(plan.isNew ? opts.title : plan.comp.name, p.compositions.map((c) => c.name));
      p.compositions.push({ ...structuredClone(plan.comp), name, layers: [] });
    }
    const s = p.scripts.find((x) => x.id === scriptId);
    if (s) {
      s.code = v.code;
      s.modifiedAt = nowIso();
    } else p.scripts.push({ ...plan.script, name: uniqueName(opts.title, p.scripts.map((x) => x.name)), code: v.code, compositionId: compId });
    applyRun(p, scriptId, structuredClone(v.out));
    layers = findComposition(p as Project, compId)!.layers.filter((l) => l.script?.scriptId === scriptId).length;
  });
  ui.setScript(scriptId, { running: false, ok: true, error: null, warnings: v.out.warnings.map((message) => ({ message })), durationMs: v.durationMs, lastRun: Date.now(), layers });
  return { scriptId, compId, layers, undo: lastStep() };
}

/** Show a scene in the viewer, the timeline and the code panel. */
export function showScene(compId: string, scriptId: string): void {
  if (!findComposition(doc.project, compId)) return;
  if (useEditor.getState().compId !== compId) editor.openComp(compId);
  editor.setTime(0, compId);
  if (doc.project.scripts.some((s) => s.id === scriptId)) editor.openTab(scriptId);
}

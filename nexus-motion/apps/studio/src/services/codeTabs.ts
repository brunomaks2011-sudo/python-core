/**
 * What the tabs of the code panel show: scripts, a composition as declarative code, shader
 * code stored in a property, and expressions. Shared by the editor and the AI assistant.
 */
import { findComposition, findLayer, getEffectDescriptor, getProp, getPropDescriptor, uid, type Composition, type Layer, type Project, type Script, type ScriptKind } from '@nexus/core';
import { compileUserShader } from '@nexus/engine';
import type { ScriptDiagnostic } from '@nexus/scripting';
import * as A from '../state/actions';
import { doc } from '../state/doc';
import { editor, useEditor } from '../state/editor';
import { ui, useUI, type ScriptStatus } from '../state/ui';
import { layout } from './layout';
import { plugins } from './plugins';
import { scripts } from './scripts';

export type TabInfo =
  | { kind: 'script'; id: string; title: string; script: Script; language: 'javascript' | 'typescript'; typings: ScriptKind }
  | { kind: 'comp'; id: string; title: string; comp: Composition; language: 'javascript'; typings: 'declarative' }
  | { kind: 'prop'; id: string; title: string; layer: Layer; path: string; language: 'glsl' | 'javascript'; typings: 'none'; code: string }
  | { kind: 'expr'; id: string; title: string; comp: Composition; layer: Layer; path: string; language: 'javascript'; typings: 'expression'; code: string; /** Expressions can be switched off. */ on: boolean };

/** The tab with the expression of a property. */
export const expressionTab = (layerId: string, path: string) => `expr:${layerId}|${path}`;

/** "Glow › Color": a property with the effect, mask or 3D object that it is part of. */
function propTitle(layer: Layer, path: string): string {
  const [kind, id] = path.split('.');
  const effect = kind === 'effects' ? layer.effects.find((e) => e.id === id) : null;
  const owner = effect ? (effect.name ?? getEffectDescriptor(effect.type)?.name) : kind === 'masks' ? layer.masks.find((m) => m.id === id)?.name : kind === 'objects' ? layer.objects?.find((o) => o.id === id)?.name : null;
  return `${owner ? `${owner} › ` : ''}${A.propLabel(layer, path)}`;
}

export function tabInfo(project: Project, id: string): TabInfo | null {
  if (id.startsWith('comp-code:')) {
    const comp = findComposition(project, id.slice(10));
    return comp ? { kind: 'comp', id, title: `${comp.name} ‹code›`, comp, language: 'javascript', typings: 'declarative' } : null;
  }
  if (id.startsWith('prop:') || id.startsWith('expr:')) {
    const bar = id.indexOf('|');
    const layerId = id.slice(5, bar);
    const path = id.slice(bar + 1);
    for (const c of project.compositions) {
      const layer = findLayer(c, layerId);
      if (!layer) continue;
      const prop = getProp(layer, path);
      if (!prop) return null;
      if (id.startsWith('expr:')) return { kind: 'expr', id, title: `${layer.name} › ${propTitle(layer, path)}`, comp: c, layer, path, language: 'javascript', typings: 'expression', code: prop.expression ?? '', on: prop.expressionEnabled !== false };
      const d = getPropDescriptor(layer, path);
      const effect = path.startsWith('effects.') ? layer.effects.find((e) => e.id === path.split('.')[1]) : null;
      const title = `${layer.name} › ${effect ? (effect.name ?? 'Shader') : (d?.label ?? path)}`;
      return { kind: 'prop', id, title, layer, path, language: 'glsl', typings: 'none', code: String(prop.value ?? '') };
    }
    return null;
  }
  const script = project.scripts.find((s) => s.id === id);
  return script ? { kind: 'script', id, title: script.name, script, language: script.language, typings: script.kind } : null;
}

export const shaderPurpose = (path: string): 'effect' | 'layer' => (path.startsWith('effects.') ? 'effect' : 'layer');

export interface CodeProblem {
  message: string;
  line?: number;
  column?: number;
}

export const shaderProblems = (path: string, code: string): CodeProblem[] => compileUserShader(code, shaderPurpose(path)).diagnostics.map((d) => ({ message: d.message, line: d.line || undefined }));

/** Messages about expressions of more than one line end with the line. */
function expressionProblem(text: string | null | undefined): CodeProblem | null {
  if (!text) return null;
  const at = / \(line (\d+)\)$/.exec(text);
  return { message: at ? text.slice(0, at.index) : text, line: at ? Number(at[1]) : 1 };
}

export const expressionKey = (t: Extract<TabInfo, { kind: 'expr' }>) => `${t.comp.id}|${t.layer.id}|${t.path}`;

export function tabCode(t: TabInfo): string {
  return t.kind === 'script' ? t.script.code : t.kind === 'comp' ? scripts.compositionCode(t.comp.id) : t.code;
}

/** Open a tab in the code panel, at a line. */
export function showLine(tab: string, line?: number, column = 1): void {
  editor.openTab(tab);
  layout.show('code');
  if (line) useUI.setState({ reveal: { tab, line, column } });
}

/** What went wrong the last time this code ran. */
export function tabProblem(t: TabInfo): CodeProblem | null {
  if (t.kind === 'prop') return shaderProblems(t.path, t.code)[0] ?? null;
  if (t.kind === 'expr') return expressionProblem(useUI.getState().exprErrors[expressionKey(t)]);
  return useUI.getState().scripts[t.id]?.error ?? null;
}

/** What the last runs of all scripts found in the code of this one. A module has no runs of its own. */
export function problemsIn(script: Script, runs: Record<string, ScriptStatus>): Array<ScriptDiagnostic & { severe: boolean }> {
  return Object.entries(runs).flatMap(([id, run]) =>
    [...(run.error ? [{ ...run.error, severe: true }] : []), ...run.warnings.map((w) => ({ ...w, severe: false }))].filter((p) => (p.script ? p.script === script.name : id === script.id)),
  );
}

/** Try new code for a tab without changing the project. Null: it works. */
export async function checkTabCode(t: TabInfo, code: string, signal?: AbortSignal): Promise<CodeProblem | null> {
  if (t.kind === 'prop') return shaderProblems(t.path, code)[0] ?? null;
  if (t.kind === 'expr') {
    const { id: compId, duration } = t.comp;
    return expressionProblem(await scripts.runtime.tryExpression(doc.project, { compId, layerId: t.layer.id, path: t.path, times: [0, duration / 2, duration] }, code, { signal }));
  }
  if (t.kind === 'comp') {
    const r = await scripts.runtime.runDeclarative(doc.project, code, t.comp.id, { signal });
    return r.ok ? null : r.error;
  }
  return checkScript({ ...t.script, code }, signal);
}

export async function checkScript(script: Script, signal?: AbortSignal): Promise<CodeProblem | null> {
  if (script.kind === 'scene') {
    const r = await scripts.runtime.runScene(doc.project, { ...script, compositionId: script.compositionId ?? editor.comp()?.id }, { signal });
    return r.ok ? null : r.error;
  }
  if (script.kind === 'plugin') {
    const r = await plugins.check(script, script.name);
    return r.ok ? null : r.error;
  }
  const syntax = await scripts.runtime.check(script.code, script.language, script.name);
  // a macro may rightly refuse to run while nothing is selected
  if (syntax || script.kind === 'module' || !useEditor.getState().selection.layers.length) return syntax;
  const { res } = await scripts.tryMacro(script.code, scripts.macroContext(script.name, script.language), { signal, quiet: true });
  return res.ok ? null : res.error;
}

/** Put new code into a tab, the way typing it there would. */
export function applyTabCode(t: TabInfo, code: string, label: string): void {
  if (t.kind === 'script') {
    const key = uid('change');
    A.updateScript(t.id, { code }, { label, merge: key });
    editor.openTab(t.id);
    if (t.script.kind === 'scene') void scripts.runScene(t.id, { joins: key });
    else scripts.codeChanged(t.id, key);
  } else if (t.kind === 'prop') {
    A.setShaderCode(t.layer.id, t.path, code, label);
    editor.openTab(t.id);
  } else if (t.kind === 'expr') {
    A.setExpression(t.layer.id, t.path, code, { label });
    editor.openTab(t.id);
  } else {
    void scripts.applyCompositionCode(t.comp.id, code).then((ok) => ok && ui.toast(`${t.comp.name} updated`, 'success'));
  }
}

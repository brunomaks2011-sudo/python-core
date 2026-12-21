/**
 * Script service: runs scene scripts, macros and "composition as code" in the sandbox and
 * merges the results into the project without destroying visual edits.
 */
import { findComposition, generateCompositionCode, mergeScriptLayers, type Composition, type Project, type Script } from '@nexus/core';
import { ScriptRuntime, type RunLog, type RunResult, type SceneOutput } from '@nexus/scripting';
import { doc, useDoc } from '../state/doc';
import { editor, useEditor } from '../state/editor';
import { ui, type ConsoleLevel } from '../state/ui';
import { createSandboxWorker } from './workers';

const LIVE_DELAY_MS = 350;

export interface MacroContext {
  compId: string | null;
  selection: string[];
  time: number;
  name: string;
  language: Script['language'];
}

export function logLevel(l: RunLog['level']): ConsoleLevel {
  return l === 'warn' || l === 'error' || l === 'info' ? l : 'log';
}

/** Apply scene output to a draft composition. */
export function applySceneOutput(comp: Composition, scriptId: string, out: SceneOutput) {
  const stats = mergeScriptLayers(comp, scriptId, out.layers);
  const patch = out.comp;
  if (patch.background) comp.background = patch.background;
  if (patch.transparent !== undefined) comp.transparent = patch.transparent;
  if (patch.fps) comp.fps = patch.fps;
  if (patch.width) comp.width = patch.width;
  if (patch.height) comp.height = patch.height;
  if (patch.duration) {
    const followEnd = comp.workArea[1] >= comp.duration - 1e-6;
    comp.duration = patch.duration;
    if (followEnd || comp.workArea[1] > comp.duration) comp.workArea = [Math.min(comp.workArea[0], comp.duration), comp.duration];
  }
  const prefix = `mk_${scriptId}_`;
  comp.markers = [...comp.markers.filter((m) => !m.id.startsWith(prefix)), ...(patch.markers ?? [])].sort((a, b) => a.time - b.time);
  return stats;
}

class ScriptService {
  readonly runtime = new ScriptRuntime({ createWorker: createSandboxWorker, timeoutMs: 10_000 });
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  private running = new Map<string, AbortController>();

  prewarm(): void {
    this.runtime.prewarm();
  }

  /** Called by the code editor after the user changed a script's code. */
  codeChanged(scriptId: string): void {
    const s = doc.project.scripts.find((x) => x.id === scriptId);
    if (!s || s.kind !== 'scene' || !s.live) {
      // modules can be imported by live scenes: re-run those
      if (s?.kind === 'module') for (const scene of doc.project.scripts) if (scene.kind === 'scene' && scene.live && importsModule(scene, s)) this.schedule(scene.id);
      return;
    }
    this.schedule(scriptId);
  }

  private schedule(scriptId: string) {
    clearTimeout(this.timers.get(scriptId));
    this.timers.set(
      scriptId,
      setTimeout(() => {
        this.timers.delete(scriptId);
        void this.runScene(scriptId, { live: true });
      }, LIVE_DELAY_MS),
    );
  }

  /** Run a scene script and merge its layers. Returns true on success. */
  async runScene(scriptId: string, opts: { live?: boolean } = {}): Promise<boolean> {
    const project = doc.project;
    const script = project.scripts.find((s) => s.id === scriptId);
    if (!script) return false;
    if (script.kind !== 'scene') {
      ui.toast(script.kind === 'macro' ? 'Use Run Macro for macros' : 'Modules are imported by scene scripts and macros', 'info');
      return false;
    }
    if (!script.compositionId || !findComposition(project, script.compositionId)) {
      ui.setScript(scriptId, { ok: false, error: { message: 'Attach this script to a composition (Code panel ▸ target)' } });
      return false;
    }
    this.running.get(scriptId)?.abort();
    const ac = new AbortController();
    this.running.set(scriptId, ac);
    ui.setScript(scriptId, { running: true });
    const res = await this.runtime.runScene(project, script, {
      signal: ac.signal,
      onLog: (l) => ui.log(logLevel(l.level), l.text, script.name, { scriptId }),
    });
    if (this.running.get(scriptId) === ac) this.running.delete(scriptId);
    if (!res.ok) {
      if (res.cancelled) return false;
      ui.setScript(scriptId, { running: false, ok: false, error: res.error, durationMs: res.durationMs, lastRun: Date.now() });
      const where = res.error.line ? ` (${res.error.script ?? script.name}:${res.error.line}${res.error.column ? `:${res.error.column}` : ''})` : '';
      ui.log('error', `${res.error.message}${where}`, script.name, { scriptId, line: res.error.line, column: res.error.column });
      if (!opts.live) ui.toast(`${script.name}: ${res.error.message}`, 'error');
      return false;
    }
    const out = res.value;
    let stats = { added: 0, updated: 0, removed: 0 };
    doc.apply(
      opts.live ? 'Edit script' : `Run ${script.name}`,
      (p) => {
        const comp = p.compositions.find((c) => c.id === script.compositionId) as Composition | undefined;
        if (comp) stats = applySceneOutput(comp, scriptId, out);
      },
      { merge: opts.live ? `script:${scriptId}` : undefined },
    );
    for (const w of out.warnings) ui.log('warn', w, script.name, { scriptId });
    ui.setScript(scriptId, { running: false, ok: true, error: null, warnings: out.warnings, durationMs: res.durationMs, lastRun: Date.now(), layers: out.layers.length });
    if (!opts.live) {
      ui.log('info', `${script.name}: ${out.layers.length} layers (${stats.added} added, ${stats.updated} updated, ${stats.removed} removed) in ${Math.round(res.durationMs)} ms`, script.name, { scriptId });
      if (useEditor.getState().compId !== script.compositionId && script.compositionId) editor.openComp(script.compositionId);
    }
    return true;
  }

  /**
   * Run a macro on the open project without applying it. The result is a whole project, so
   * when something else changed while the macro ran, it runs again on the new state.
   */
  async tryMacro(code: string, ctx: MacroContext, opts: { signal?: AbortSignal; scriptId?: string; quiet?: boolean } = {}): Promise<{ res: RunResult<Project>; base: Project }> {
    for (let attempt = 1; ; attempt++) {
      const base = doc.project;
      const logs: RunLog[] = [];
      const res = await this.runtime.runMacro(base, code, ctx, { signal: opts.signal, onLog: (l) => logs.push(l) });
      if (res.ok && attempt < 4 && !sameContent(base, doc.project)) continue;
      if (!opts.quiet) for (const l of logs) ui.log(logLevel(l.level), l.text, ctx.name, { scriptId: opts.scriptId });
      return { res, base };
    }
  }

  /** Is everything a macro can change still what it was in `base`? */
  unchangedSince(base: Project): boolean {
    return sameContent(base, doc.project);
  }

  /** Where a macro works: the open composition, selection and playhead. */
  macroContext(name = 'Macro', language: Script['language'] = 'javascript'): MacroContext {
    const e = useEditor.getState();
    return { compId: e.compId, selection: e.selection.layers, time: editor.time(), name, language };
  }

  /** Run a macro (one undo step). */
  async runMacro(code: string, opts: { name?: string; language?: Script['language']; scriptId?: string } = {}): Promise<boolean> {
    const name = opts.name ?? 'Macro';
    if (opts.scriptId) ui.setScript(opts.scriptId, { running: true });
    const { res } = await this.tryMacro(code, this.macroContext(name, opts.language), { scriptId: opts.scriptId });
    if (!res.ok) {
      if (opts.scriptId) ui.setScript(opts.scriptId, { running: false, ok: false, error: res.error, durationMs: res.durationMs, lastRun: Date.now() });
      ui.log('error', `${res.error.message}${res.error.line ? ` (line ${res.error.line})` : ''}`, name, { scriptId: opts.scriptId, line: res.error.line, column: res.error.column });
      ui.toast(`${name}: ${res.error.message}`, 'error');
      return false;
    }
    doc.replace(name, keepUnchanged(doc.project, res.value));
    if (opts.scriptId) ui.setScript(opts.scriptId, { running: false, ok: true, error: null, durationMs: res.durationMs, lastRun: Date.now() });
    ui.log('info', `${name} finished in ${Math.round(res.durationMs)} ms`, name);
    return true;
  }

  /** "Composition as code": evaluate declarative code and replace the composition. */
  async applyCompositionCode(compId: string, code: string): Promise<boolean> {
    const comp = findComposition(doc.project, compId);
    if (!comp) return false;
    const res = await this.runtime.runDeclarative(doc.project, code, compId, { onLog: (l) => ui.log(logLevel(l.level), l.text, `${comp.name} (code)`) });
    if (!res.ok) {
      ui.log('error', `${res.error.message}${res.error.line ? ` (line ${res.error.line})` : ''}`, `${comp.name} (code)`, { line: res.error.line, column: res.error.column });
      ui.toast(`Composition code: ${res.error.message}`, 'error');
      return false;
    }
    const next = res.value;
    doc.apply(`Apply code to ${comp.name}`, (p) => {
      const i = p.compositions.findIndex((c) => c.id === compId);
      if (i >= 0) p.compositions[i] = { ...next, id: compId, folder: comp.folder ?? null } as Composition;
    });
    ui.log('info', `Applied code to ${comp.name}: ${next.layers.length} layers`, `${comp.name} (code)`);
    return true;
  }

  compositionCode(compId: string): string {
    const comp = findComposition(useDoc.getState().project, compId);
    return comp ? generateCompositionCode(comp) : '';
  }

  cancel(scriptId: string): void {
    this.running.get(scriptId)?.abort();
    clearTimeout(this.timers.get(scriptId));
  }
}

function importsModule(scene: Script, mod: Script): boolean {
  const name = mod.name.replace(/\.(t|j)s$/, '');
  return new RegExp(`from\\s+["']\\.?/?${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\.(t|j)s)?["']|require\\(\\s*["']\\.?/?${name}`).test(scene.code);
}

/** Everything a macro can change is still the same object. */
const sameContent = (a: Project, b: Project) => a.compositions === b.compositions && a.assets === b.assets && a.scripts === b.scripts && a.folders === b.folders && a.settings === b.settings;

/** Keep object identity for untouched compositions so renderers don't rebuild them. */
export function keepUnchanged(prev: Project, next: Project): Project {
  const prevComps = new Map(prev.compositions.map((c) => [c.id, c]));
  next.compositions = next.compositions.map((c) => {
    const old = prevComps.get(c.id);
    return old && JSON.stringify(old) === JSON.stringify(c) ? old : c;
  });
  return next;
}

export const scripts = new ScriptService();

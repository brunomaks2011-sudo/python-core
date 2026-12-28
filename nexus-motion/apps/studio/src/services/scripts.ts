/**
 * Script service: runs scene scripts, macros and "composition as code" in the sandbox and
 * merges the results into the project without destroying visual edits.
 */
import { findComposition, generateCompositionCode, getPropDescriptor, mergeScriptLayers, recordScriptOverrides, sameAsCode, sameData, uid, type Composition, type Layer, type Project, type PropValue, type Script } from '@nexus/core';
import { changedControls, mentionsPlugin, mergeControls, type RunLog, type RunResult, type SceneOutput, type ScriptDiagnostic } from '@nexus/scripting';
import type { Draft } from 'immer';
import type { EditPhase } from '../components/fields';
import { doc, useDoc, type Recipe } from '../state/doc';
import { editor, useEditor } from '../state/editor';
import { ui } from '../state/ui';
import { logCode, logLine } from './codeLog';
import { plugins } from './plugins';
import { runtime } from './runtime';
import { counted } from './format';
import { followHistory } from './scriptHistory';

const LIVE_DELAY_MS = 350;

export interface MacroContext {
  compId: string | null;
  selection: string[];
  time: number;
  name: string;
  language: Script['language'];
}

/** The project before a script was tried out, see ScriptService.trial. */
interface Start {
  compositions: Composition[];
  released: Script['released'];
}

const madeBy = (scriptId: string, compositions: Composition[]): Layer[] => compositions.flatMap((c) => c.layers).filter((l) => l.script?.scriptId === scriptId);

/**
 * Everything a run of a scene script changes: its layers, composition settings and controls.
 * If the project is as it was before the script was tried out, `seen` are its layers now.
 */
export function applyRun(p: Draft<Project>, scriptId: string, out: SceneOutput, trial?: { released: Script['released']; seen: Layer[] }) {
  const script = p.scripts.find((s) => s.id === scriptId) as Script | undefined;
  const comp = p.compositions.find((c) => c.id === script?.compositionId) as Composition | undefined;
  if (!script || !comp) return { added: 0, updated: 0, removed: 0 };
  const controls = mergeControls(out.controls, script.controls);
  if (!sameData(controls, script.controls ?? [])) script.controls = controls;
  if (trial && !sameData(script.released, trial.released)) script.released = trial.released && { ...trial.released };
  const stats = mergeScriptLayers(p as Project, script, out.layers, trial?.seen);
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
  const isOwn = (m: { id: string }) => m.id.startsWith(prefix);
  // also those in a composition that it was attached to before
  for (const c of p.compositions) if (c.markers.some(isOwn)) c.markers = c.markers.filter((m) => !isOwn(m));
  if (patch.markers?.length) comp.markers = [...comp.markers, ...patch.markers].sort((a, b) => a.time - b.time);
  return stats;
}

/** Undo key of typing in a script: consecutive edits and the layers they produce are one step. */
export const editKey = (scriptId: string) => `script:${scriptId}`;

/** A control that is being dragged: the scene runs again and again until it is let go. */
interface Scrub {
  scriptId: string;
  key: string;
  value: PropValue;
  /** Layers of the last run that finished. */
  out: SceneOutput | null;
  running: boolean;
}

class ScriptService {
  readonly runtime = runtime;
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  private running = new Map<string, AbortController>();
  private scrub: Scrub | null = null;
  /**
   * A script that is being changed, in its code or with its controls: how things were before,
   * and the compositions its last run left behind. As long as nothing else happens in these,
   * every run starts from before. So a layer that is missing for a moment, while another number
   * is typed, comes back with what was changed on it by hand.
   */
  private trial: (Start & { scriptId: string; now: Composition[] }) | null = null;

  constructor() {
    followHistory();
  }

  prewarm(): void {
    this.runtime.prewarm();
  }

  /**
   * Called after a script's code changed (undo step `joins`). Live scenes that depend on it
   * run again, as part of the same undo step.
   */
  codeChanged(scriptId: string, joins = editKey(scriptId)): void {
    const s = doc.project.scripts.find((x) => x.id === scriptId);
    if (s?.kind === 'scene' && s.live) this.schedule(scriptId, joins);
    // modules can be imported by live scenes: re-run those
    if (s?.kind === 'module') for (const scene of liveScenes()) if (importsModule(scene, s)) this.schedule(scene.id, joins);
    if (s?.kind === 'plugin') {
      this.afterPause(scriptId, async () => {
        await plugins.ready();
        const id = plugins.idOf(scriptId);
        if (id) this.runScenesWith([id], joins);
      });
    }
  }

  /** Run the live scenes that use one of these plugins. */
  runScenesWith(pluginIds: string[], joins?: string): void {
    for (const scene of liveScenes()) if (pluginIds.some((id) => mentionsPlugin(scene.code, id))) void this.runScene(scene.id, { live: true, joins });
  }

  private schedule(scriptId: string, joins: string) {
    this.afterPause(scriptId, () => void this.runScene(scriptId, { live: true, joins }));
  }

  /** Do something when typing pauses, unless the edit was undone: then the layers are already the right ones. */
  private afterPause(scriptId: string, fn: () => void) {
    const before = doc.project;
    clearTimeout(this.timers.get(scriptId));
    this.timers.set(
      scriptId,
      setTimeout(() => {
        this.timers.delete(scriptId);
        if (sameCode(before, doc.project)) fn();
      }, LIVE_DELAY_MS),
    );
  }

  private startOf(scriptId: string, project: Project): Start {
    const t = this.trial;
    if (t?.scriptId === scriptId && t.now === project.compositions) return t;
    return { compositions: project.compositions, released: project.scripts.find((s) => s.id === scriptId)?.released };
  }

  private endAt(scriptId: string, { compositions, released }: Start): void {
    this.trial = { scriptId, compositions, released, now: doc.project.compositions };
  }

  /**
   * Run a scene script and merge its layers. Returns true on success. `live` runs are
   * quiet. With `joins`, the layers belong to the code change with that undo key: they
   * become part of its step, and are dropped when the code is no longer the same.
   */
  async runScene(scriptId: string, opts: { live?: boolean; joins?: string } = {}): Promise<boolean> {
    await plugins.ready();
    const project = doc.project;
    const script = project.scripts.find((s) => s.id === scriptId);
    if (!script) return false;
    if (script.kind !== 'scene') {
      ui.toast(NOT_A_SCENE[script.kind], 'info');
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
    const res = await this.runtime.runScene({ ...project, compositions: this.startOf(scriptId, project).compositions }, script, { signal: ac.signal, onLog: (l) => logLine(l, script.name, scriptId) });
    if (this.running.get(scriptId) === ac) this.running.delete(scriptId);
    if (!res.ok && res.cancelled) return false;
    if (opts.joins && !sameCode(project, doc.project)) {
      // undone or edited in the meantime: whatever changed the code has its own run
      ui.setScript(scriptId, { running: false });
      return false;
    }
    if (!res.ok) {
      ui.setScript(scriptId, { running: false, ok: false, error: res.error, durationMs: res.durationMs, lastRun: Date.now() });
      logCode('error', res.error, script.name, scriptId);
      if (!opts.live) ui.toast(`${script.name}: ${res.error.message}`, 'error');
      return false;
    }
    const out = res.value;
    let stats = { added: 0, updated: 0, removed: 0 };
    const start = this.startOf(scriptId, doc.project);
    const trial = { released: start.released, seen: madeBy(scriptId, doc.project.compositions) };
    doc.apply(opts.live ? 'Edit script' : `Run ${script.name}`, (p) => void (stats = applyRun(p, scriptId, out, trial)), { joins: opts.joins, from: start.compositions });
    this.endAt(scriptId, start);
    this.succeeded(script, out, res);
    if (!opts.live) {
      ui.log('info', `${script.name}: ${counted(stats.added + stats.updated, 'layer')} (${stats.added} added, ${stats.updated} updated, ${stats.removed} removed) in ${Math.round(res.durationMs)} ms`, script.name, { tab: scriptId });
      if (useEditor.getState().compId !== script.compositionId && script.compositionId) editor.openComp(script.compositionId);
    }
    return true;
  }

  /** Hand layers back to their script, or one property of them: what was changed by hand is dropped. */
  resetEdits(layerIds: string[], path?: string): void {
    const made = doc.project.compositions.flatMap((c) => c.layers).filter((l) => l.script && layerIds.includes(l.id));
    if (!made.length) return;
    const joins = uid('reset');
    doc.apply(
      path ? `Reset ${getPropDescriptor(made[0], path)?.label ?? path} to the script` : 'Reset visual edits',
      (p) => {
        for (const c of p.compositions) for (const l of c.layers) if (l.script && layerIds.includes(l.id)) l.script.overrides = path ? l.script.overrides.filter((x) => x !== path) : [];
      },
      { merge: joins },
    );
    for (const id of new Set(made.map((l) => l.script!.scriptId))) void this.runScene(id, { joins });
  }

  /** Let a script make layers again that were deleted or detached by hand. */
  giveBack(scriptId: string, keys: string[]): void {
    const joins = uid('back');
    doc.apply(
      keys.length > 1 ? `Bring back ${keys.length} layers` : `Bring back ${keys[0]}`,
      (p) => {
        const s = p.scripts.find((x) => x.id === scriptId);
        if (s?.released) s.released = Object.fromEntries(Object.entries(s.released).filter(([key]) => !keys.includes(key)));
      },
      { merge: joins },
    );
    this.trial = null;
    void this.runScene(scriptId, { joins });
  }

  private succeeded(script: Script, out: SceneOutput, { logs, durationMs }: { logs: RunLog[]; durationMs: number }): void {
    // where they come from is known from the messages in the console
    const warnings = out.warnings.map((message): ScriptDiagnostic => {
      const { line, column, script } = logs.find((l) => l.level === 'warn' && l.text === message) ?? {};
      return { message, line, column, script };
    });
    ui.setScript(script.id, { running: false, ok: true, error: null, warnings, durationMs, lastRun: Date.now(), layers: madeBy(script.id, doc.project.compositions).length });
  }

  /* ------------------------------------------------------------ controls */

  /**
   * Change a value that a scene script offers with controls(), and the layers with it.
   * `undefined` goes back to the value in the code. While a value is dragged, the scene runs
   * on what is previewed; everything together is one undo step.
   */
  editControl(scriptId: string, control: { key: string; label: string }, value: PropValue | undefined, phase: EditPhase): void {
    const label = `Change ${control.label}`;
    const joins = `control:${scriptId}:${control.key}`;
    if (phase === 'begin') {
      doc.begin(label);
    } else if (phase === 'preview' && value !== undefined) {
      if (this.scrub?.scriptId === scriptId && this.scrub.key === control.key) this.scrub.value = value;
      else this.scrub = { scriptId, key: control.key, value, out: null, running: false };
      this.previewScrub(this.scrub);
      void this.runScrub(this.scrub);
    } else if (phase === 'commit' || phase === 'cancel') {
      const scrub = this.scrub;
      this.scrub = null;
      if (phase === 'cancel') doc.cancel();
      else {
        if (scrub) this.previewScrub({ ...scrub, value: value ?? scrub.value });
        const start = this.startOf(scriptId, useDoc.getState().txn?.base ?? doc.project);
        doc.commit(joins);
        if (scrub?.out) this.endAt(scriptId, start);
        if (scrub) void this.runScene(scriptId, { live: true, joins });
      }
    } else if (phase === 'set') {
      doc.apply(label, setControl(scriptId, control.key, value), { merge: joins });
      void this.runScene(scriptId, { live: true, joins });
    }
  }

  private previewScrub({ scriptId, key, value, out }: Scrub): void {
    const set = setControl(scriptId, key, value);
    // until the first run is done the layers stay as they are, and with them what is selected
    if (!out) return doc.preview(set);
    const start = this.startOf(scriptId, useDoc.getState().txn?.base ?? doc.project);
    const trial = { released: start.released, seen: madeBy(scriptId, doc.project.compositions) };
    doc.preview((p) => {
      set(p);
      applyRun(p, scriptId, out, trial);
    }, start.compositions);
  }

  /** One run at a time, on the newest value; a slow scene follows as fast as it can. */
  private async runScrub(s: Scrub): Promise<void> {
    if (s.running) return;
    s.running = true;
    try {
      await plugins.ready();
      let done: PropValue | undefined;
      while (this.scrub === s && done !== s.value) {
        const value = (done = s.value);
        const script = doc.project.scripts.find((x) => x.id === s.scriptId);
        if (!script) return;
        const { compositions } = this.startOf(s.scriptId, useDoc.getState().txn?.base ?? doc.project);
        const res = await this.runtime.runScene({ ...doc.project, compositions }, script);
        if (this.scrub !== s || !doc.inTransaction) return;
        if (!res.ok) {
          ui.setScript(s.scriptId, { running: false, ok: false, error: res.error, durationMs: res.durationMs, lastRun: Date.now() });
          continue;
        }
        s.out = res.value;
        this.previewScrub(s);
        if (value === s.value) this.succeeded(script, res.value, res);
      }
    } finally {
      s.running = false;
    }
  }

  /* ------------------------------------------------------------ macros and commands */

  /**
   * Edit the open project in the sandbox, without applying the result. That is a whole
   * project, so when something else changes meanwhile, it runs again on the new state.
   */
  async onProject<T>(run: (project: Project, onLog: (l: RunLog) => void) => Promise<RunResult<T>>): Promise<{ res: RunResult<T>; base: Project; logs: RunLog[] }> {
    await plugins.ready();
    for (let attempt = 1; ; attempt++) {
      const base = doc.project;
      const logs: RunLog[] = [];
      const res = await run(base, (l) => logs.push(l));
      if (res.ok && attempt < 4 && !sameContent(base, doc.project)) continue;
      return { res, base, logs };
    }
  }

  /** Run a macro on the open project without applying it. */
  async tryMacro(code: string, ctx: MacroContext, opts: { signal?: AbortSignal; scriptId?: string; quiet?: boolean } = {}): Promise<{ res: RunResult<Project>; base: Project }> {
    const { res, base, logs } = await this.onProject((p, onLog) => this.runtime.runMacro(p, code, ctx, { signal: opts.signal, onLog }));
    if (!opts.quiet) for (const l of logs) logLine(l, ctx.name, opts.scriptId);
    return { res, base };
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
      logCode('error', res.error, name, opts.scriptId);
      ui.toast(`${name}: ${res.error.message}`, 'error');
      return false;
    }
    this.applyProject(name, res.value);
    if (opts.scriptId) ui.setScript(opts.scriptId, { running: false, ok: true, error: null, durationMs: res.durationMs, lastRun: Date.now() });
    ui.log('info', `${name} finished in ${Math.round(res.durationMs)} ms`, name);
    return true;
  }

  /** Take over a project that was edited in the sandbox: one undo step, or none when nothing changed. */
  applyProject(label: string, edited: Project): boolean {
    const next = keepUnchanged(doc.project, edited);
    if (next === doc.project) return false;
    doc.replace(label, next);
    return true;
  }

  /** "Composition as code": evaluate declarative code and replace the composition. */
  async applyCompositionCode(compId: string, code: string): Promise<boolean> {
    await plugins.ready();
    const comp = findComposition(doc.project, compId);
    if (!comp) return false;
    const source = `${comp.name} (code)`;
    const tab = `comp-code:${compId}`;
    const res = await this.runtime.runDeclarative(doc.project, code, compId, { onLog: (l) => logLine({ ...l, script: source }, source, tab) });
    if (!res.ok) {
      logCode('error', { ...res.error, script: source }, source, tab);
      ui.toast(`Composition code: ${res.error.message}`, 'error');
      return false;
    }
    const next: Composition = { ...res.value, id: compId, folder: comp.folder ?? null };
    const before = { compositions: doc.project.compositions.filter((c) => c.id === compId) };
    doc.apply(`Apply code to ${comp.name}`, (p) => {
      const i = p.compositions.findIndex((c) => c.id === compId);
      if (i < 0) return;
      p.compositions[i] = next;
      // what the code changes on layers of scripts counts as changed by hand
      recordScriptOverrides(before, p as Project, sameAsCode);
    });
    ui.log('info', `Applied code to ${comp.name}: ${counted(next.layers.length, 'layer')}`, source);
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

const NOT_A_SCENE = {
  macro: 'Use Run Macro for macros',
  module: 'Modules are imported by scene scripts and macros',
  plugin: 'Plugins work as soon as their code does. Use what they add from the Plugins menu',
};

const liveScenes = () => doc.project.scripts.filter((s) => s.kind === 'scene' && s.live);

function setControl(scriptId: string, key: string, value: PropValue | undefined): Recipe {
  return (p) => {
    const c = p.scripts.find((s) => s.id === scriptId)?.controls?.find((x) => x.key === key);
    if (!c) return;
    if (value === undefined) delete c.value;
    else c.value = value as Draft<PropValue>;
  };
}

function importsModule(scene: Script, mod: Script): boolean {
  const name = mod.name.replace(/\.(t|j)s$/, '');
  return new RegExp(`from\\s+["']\\.?/?${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\.(t|j)s)?["']|require\\(\\s*["']\\.?/?${name}`).test(scene.code);
}

/** No script was edited, added, removed or attached elsewhere, and no control was changed. */
function sameCode(a: Project, b: Project): boolean {
  if (a.scripts === b.scripts) return true;
  const key = (p: Project) => JSON.stringify(p.scripts.map((s) => [s.id, s.code, s.compositionId, changedControls(s.controls)]));
  return key(a) === key(b);
}

/** Everything a macro can change is still the same object. */
const sameContent = (a: Project, b: Project) => a.compositions === b.compositions && a.assets === b.assets && a.scripts === b.scripts && a.folders === b.folders && a.settings === b.settings;

/** Keep untouched compositions the same objects, so renderers don't rebuild them. Returns `prev` when nothing changed. */
export function keepUnchanged(prev: Project, next: Project): Project {
  const prevComps = new Map(prev.compositions.map((c) => [c.id, c]));
  next.compositions = next.compositions.map((c) => {
    const old = prevComps.get(c.id);
    return old && sameData(old, c) ? old : c;
  });
  return sameData({ ...prev, modifiedAt: null }, { ...next, modifiedAt: null }) ? prev : next;
}

export const scripts = new ScriptService();

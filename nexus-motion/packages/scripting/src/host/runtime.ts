/**
 * ScriptRuntime — runs scene scripts, macros and declarative compositions in
 * disposable sandbox workers.
 *
 * Each run gets a fresh worker (a spare one is kept warm so runs start instantly) that
 * is terminated afterwards, so scripts cannot keep state, timers or loops alive.
 * Results are validated and repaired before they reach the project.
 */
import {
  getLayerType,
  migrateProject,
  PROJECT_FORMAT,
  PROJECT_VERSION,
  recordScriptOverrides,
  textKey,
  type Box,
  type Composition,
  type Layer,
  type Project,
  type Script,
  type TextLook,
} from '@nexus/core';
import { assetForSandbox, forSandbox } from '../changes';
import { mentionsPlugin, PLUGIN_CODE_LIMIT, readManifest, type ActivePlugin, type PluginManifest, type PluginSource } from '../plugins';
import type { CommandCall, Measured, PluginFile } from '../protocol';
import type { ScriptDiagnostic } from '../sandbox/compile';
import type { SceneOutput } from '../sandbox/sceneApi';
import { WorkerChannel, type LogListener, type RunLog, type RunResult, type WorkerFactory } from './channel';

export interface ScriptRuntimeOptions {
  createWorker: WorkerFactory;
  /** Wall-clock limit for scene scripts and macros. */
  timeoutMs?: number;
  /**
   * Called with all the code of a run before it starts: may wait until everything that it
   * asks for is known about the files of the project.
   */
  complete?: (project: Project, code: string[]) => Promise<Project>;
}

/** Measures the room that the letters of texts take, each from the place of its layer. */
export type TextMeasure = (looks: TextLook[]) => Promise<Box[]>;

export interface RunOptions {
  timeoutMs?: number;
  onLog?: (l: RunLog) => void;
  signal?: AbortSignal;
}

/** Where a macro or command runs. */
export interface EditContext {
  compId: string | null;
  selection: string[];
  time: number;
}

/** What a plugin's command did. */
export interface CommandOutput {
  project: Project;
  files: PluginFile[];
  /** Said to the user. */
  message?: string;
}

/** The whole project, for a worker that starts from nothing. */
export function projectForSandbox(project: Project): Project {
  return { ...project, ...forSandbox(project), assets: project.assets.map(assetForSandbox) };
}

function repairComposition(comp: Composition): Composition {
  const p = migrateProject({ format: PROJECT_FORMAT, version: PROJECT_VERSION, compositions: [comp], activeCompositionId: comp.id });
  return p.compositions[0];
}

/** Validate layers produced by a script against the composition they go into. */
export function sanitizeSceneOutput(output: SceneOutput, comp: Composition, scriptId?: string): SceneOutput {
  const layers = (Array.isArray(output?.layers) ? output.layers : []).filter((l): l is Layer => !!l && typeof l === 'object' && !!getLayerType((l as Layer).type));
  // repair against the layers the script output may reference (hand-made parents, groups, mattes)
  const others = comp.layers.filter((l) => !scriptId || l.script?.scriptId !== scriptId);
  const ids = new Set(layers.map((l) => l.id));
  const shell: Composition = { ...comp, layers: [...layers, ...others.filter((l) => !ids.has(l.id))] };
  const repaired = repairComposition(JSON.parse(JSON.stringify(shell)));
  const byId = new Map(repaired.layers.map((l) => [l.id, l]));
  const out = layers.map((l) => byId.get(l.id)!).filter(Boolean);
  const patch = output?.comp && typeof output.comp === 'object' ? output.comp : {};
  return {
    layers: out,
    comp: patch,
    warnings: Array.isArray(output?.warnings) ? output.warnings.map(String).slice(0, 200) : [],
    controls: Array.isArray(output?.controls) ? output.controls : [],
  };
}

/**
 * A project that was edited in the sandbox. Only what macros are there to change is taken
 * from it, and checked; files, code and settings stay as they were, whatever comes back.
 * Scripts are only told which of their layers they no longer have a say in.
 */
function takeBack(project: Project, data: Project): Project {
  const { name, compositions, activeCompositionId } = migrateProject({ format: PROJECT_FORMAT, version: PROJECT_VERSION, name: data.name, compositions: data.compositions, activeCompositionId: data.activeCompositionId });
  const edited: Project = { ...project, name, compositions, activeCompositionId };
  // edits to script-generated layers have to survive the next run of their script
  const scripted = project.compositions.filter((c) => c.layers.some((l) => l.script));
  if (scripted.length) {
    const before = migrateProject({ format: PROJECT_FORMAT, version: PROJECT_VERSION, compositions: JSON.parse(JSON.stringify(scripted)) });
    recordScriptOverrides(before, edited);
  }
  return edited;
}

/** How often code runs that asks for the sizes of more texts each time. After that it has to do with guesses. */
const TEXT_ROUNDS = 6;
/** Sizes that are kept for the next run. */
const TEXTS_KEPT = 2000;

export class ScriptRuntime {
  private readonly texts = new Map<string, Box>();
  private textBoxes: TextMeasure | null = null;
  private spare: WorkerChannel | null = null;
  private util: WorkerChannel | null = null;
  private readonly timeoutMs: number;
  private disposed = false;
  private plugins: ActivePlugin[] = [];

  constructor(private readonly opts: ScriptRuntimeOptions) {
    this.timeoutMs = opts.timeoutMs ?? 10_000;
  }

  /** Plugins that scripts, macros and commands can use from now on. */
  setPlugins(plugins: ActivePlugin[]): void {
    this.plugins = plugins;
  }

  /** Who knows how large texts are. Without it scripts have to guess. */
  setTextMeasure(measure: TextMeasure): void {
    this.textBoxes = measure;
    this.texts.clear();
  }

  /** Start a worker in the background so the next run does not wait for startup. */
  prewarm(): void {
    if (this.disposed || (this.spare && this.spare.alive)) return;
    this.spare = new WorkerChannel(this.opts.createWorker);
  }

  private take(): WorkerChannel {
    const w = this.spare && this.spare.alive ? this.spare : new WorkerChannel(this.opts.createWorker);
    this.spare = null;
    // keep the next one warm, off the critical path
    setTimeout(() => this.prewarm(), 50);
    return w;
  }

  private utilChannel(): WorkerChannel {
    if (!this.util || !this.util.alive) this.util = new WorkerChannel(this.opts.createWorker);
    return this.util;
  }

  private async once<T>(fn: (w: WorkerChannel) => Promise<RunResult<T>>): Promise<RunResult<T>> {
    const w = this.take();
    try {
      await w.ready;
      return await fn(w);
    } finally {
      w.terminate('run finished');
    }
  }

  /**
   * Run code that may ask how large texts are. When it had to guess, the texts are measured
   * and it runs again. It does the same every time, and nothing that a run did counts before
   * this has settled.
   */
  private async measured<T>(opts: RunOptions, run: (w: WorkerChannel, more: Measured, opts: { timeoutMs: number; onLog: LogListener; signal?: AbortSignal }) => Promise<RunResult<T>>): Promise<RunResult<T>> {
    const timeoutMs = opts.timeoutMs ?? this.timeoutMs;
    const { textBoxes } = this;
    let told = 0;
    for (let round = 1; ; round++) {
      const held: RunLog[] = [];
      let count = 0;
      const onLog: LogListener = (l, guess) => {
        if (guess) held.push(l);
        // every round begins with the same messages
        else if (++count > told) {
          told = count;
          opts.onLog?.(l);
        }
      };
      const texts = { known: Object.fromEntries(this.texts), ask: !!textBoxes && round < TEXT_ROUNDS };
      const res = await this.once((w) => run(w, { texts }, { timeoutMs, onLog, signal: opts.signal }));
      const boxes = res.wants && !opts.signal?.aborted ? await textBoxes?.(res.wants).catch(() => null) : null;
      if (!boxes) {
        held.forEach((l) => opts.onLog?.(l));
        return res;
      }
      res.wants!.forEach((look, i) => this.texts.set(textKey(look), boxes[i]));
      for (const key of this.texts.keys()) {
        if (this.texts.size <= TEXTS_KEPT) break;
        this.texts.delete(key);
      }
    }
  }

  /** The project as the code needs it: what is still being found out about its files may take a moment. */
  private async complete(project: Project, code: string): Promise<Project> {
    const modules = project.scripts.filter((s) => s.kind === 'module').map((s) => s.code);
    const plugins = this.plugins.filter((p) => mentionsPlugin(code, p.manifest.id)).map((p) => p.code);
    return (await this.opts.complete?.(project, [code, ...modules, ...plugins])) ?? project;
  }

  /** Run a scene script; returns the layers it generates (not yet merged). */
  async runScene(project: Project, script: Script, opts: RunOptions & { seed?: number | string } = {}): Promise<RunResult<SceneOutput>> {
    project = await this.complete(project, script.code);
    const compId = script.compositionId ?? project.activeCompositionId;
    const comp = project.compositions.find((c) => c.id === compId);
    if (!comp) return { ok: false, error: { message: 'This scene script is not attached to a composition' }, logs: [], durationMs: 0 };
    const res = await this.measured(opts, (w, more, options) =>
      w.request<'scene'>(
        { type: 'scene', ...more, project: projectForSandbox(project), compId: comp.id, scriptId: script.id, code: script.code, language: script.language, name: script.name, seed: opts.seed, plugins: this.plugins, controls: script.controls?.filter((c) => c.value !== undefined) },
        options,
      ),
    );
    if (!res.ok) return res;
    try {
      return { ...res, value: sanitizeSceneOutput(res.value, comp, script.id) };
    } catch (e) {
      return { ok: false, error: { message: `Script produced invalid layers: ${(e as Error).message}` }, logs: res.logs, durationMs: res.durationMs };
    }
  }

  /** Run a macro; returns the edited project (validated), ready to commit as one undo step. */
  async runMacro(
    project: Project,
    code: string,
    ctx: EditContext & { language?: Script['language']; name?: string },
    opts: RunOptions = {},
  ): Promise<RunResult<Project>> {
    project = await this.complete(project, code);
    const res = await this.measured(opts, (w, more, options) =>
      w.request<'macro'>(
        { type: 'macro', ...more, project: projectForSandbox(project), compId: ctx.compId, selection: ctx.selection, time: ctx.time, code, language: ctx.language ?? 'javascript', name: ctx.name ?? 'macro', plugins: this.plugins },
        options,
      ),
    );
    if (!res.ok) return res;
    try {
      return { ...res, value: takeBack(project, res.value.project) };
    } catch (e) {
      return { ok: false, error: { message: `Macro produced an invalid project: ${(e as Error).message}` }, logs: res.logs, durationMs: res.durationMs };
    }
  }

  /** Run a command or preset of a plugin on the project. */
  async runCommand(project: Project, call: CommandCall, ctx: EditContext, opts: RunOptions = {}): Promise<RunResult<CommandOutput>> {
    project = await this.complete(project, `"${call.plugin}/${call.key}"`);
    const res = await this.measured(opts, (w, more, options) =>
      w.request<'command'>(
        { type: 'command', ...more, project: projectForSandbox(project), compId: ctx.compId, selection: ctx.selection, time: ctx.time, plugins: this.plugins, call },
        options,
      ),
    );
    if (!res.ok) return res;
    try {
      const files = res.value.files.map((f) => ({ name: String(f.name), bytes: new Uint8Array(f.bytes) }));
      return { ...res, value: { project: takeBack(project, res.value.project), files, message: res.value.message } };
    } catch (e) {
      return { ok: false, error: { message: `The command left an invalid project behind: ${(e as Error).message}` }, logs: res.logs, durationMs: res.durationMs };
    }
  }

  /** Run a plugin's module in the sandbox once to find out what it adds. */
  async readPlugin(source: PluginSource, name: string, opts: RunOptions = {}): Promise<RunResult<PluginManifest>> {
    if (source.code.length > PLUGIN_CODE_LIMIT) return { ok: false, error: { message: `The plugin is larger than ${PLUGIN_CODE_LIMIT / 1e6} MB` }, logs: [], durationMs: 0 };
    const res = await this.once((w) => w.request<'plugin'>({ type: 'plugin', name, code: source.code, language: source.language }, { timeoutMs: opts.timeoutMs ?? 5000, onLog: opts.onLog, signal: opts.signal }));
    if (!res.ok) return res;
    try {
      return { ...res, value: readManifest(res.value) };
    } catch (e) {
      return { ok: false, error: { message: (e as Error).message, script: name }, logs: res.logs, durationMs: res.durationMs };
    }
  }

  /** Evaluate declarative composition code (see generateCompositionCode) into a Composition. */
  async runDeclarative(project: Project, code: string, compId: string, opts: RunOptions = {}): Promise<RunResult<Composition>> {
    const res = await this.once((w) => w.request<'declarative'>({ type: 'declarative', project: projectForSandbox(project), compId, code }, { timeoutMs: opts.timeoutMs ?? this.timeoutMs, onLog: opts.onLog, signal: opts.signal }));
    if (!res.ok) return res;
    try {
      return { ...res, value: repairComposition(res.value.composition) };
    } catch (e) {
      return { ok: false, error: { message: `Invalid composition: ${(e as Error).message}` }, logs: res.logs, durationMs: res.durationMs };
    }
  }

  /** Syntax check (no execution) for live editor diagnostics. */
  async check(code: string, language: Script['language'], name = 'script'): Promise<ScriptDiagnostic | null> {
    const w = this.utilChannel();
    await w.ready;
    const res = await w.request<'check'>({ type: 'check', code, language, name }, { timeoutMs: 3000 });
    return res.ok ? res.value : null;
  }

  async checkExpression(code: string): Promise<string | null> {
    const w = this.utilChannel();
    await w.ready;
    const res = await w.request<'checkExpression'>({ type: 'checkExpression', code }, { timeoutMs: 3000 });
    return res.ok ? res.value : res.error.message;
  }

  /** Try an expression on a property, at a few times. Null: it works. */
  async tryExpression(project: Project, on: { compId: string; layerId: string; path: string; times: number[] }, code: string, opts: RunOptions = {}): Promise<string | null> {
    const res = await this.once((w) => w.request<'checkExpression'>({ type: 'checkExpression', code, on: { ...on, project: projectForSandbox(project), plugins: this.plugins } }, { timeoutMs: opts.timeoutMs ?? 3000, signal: opts.signal }));
    return res.ok ? res.value : res.error.message;
  }

  dispose(): void {
    this.disposed = true;
    this.spare?.terminate('disposed');
    this.util?.terminate('disposed');
    this.spare = null;
    this.util = null;
  }
}

export type { RunLog, RunResult };

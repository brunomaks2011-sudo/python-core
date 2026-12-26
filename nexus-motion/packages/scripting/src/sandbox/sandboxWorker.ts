/**
 * Sandbox worker entry. Every scene script and macro runs in a fresh instance of this
 * worker (terminated afterwards); one long-lived instance evaluates expressions.
 *
 * The worker only ever receives plain project data and returns plain data. It has no
 * DOM, no storage, no network and cannot post arbitrary messages (see lockdown.ts).
 */
import { declarativeApi, getPropForEdit, type Composition, type Project, type Script } from '@nexus/core';
import { withChanges } from '../changes';
import { controlValues } from '../controls';
import type { WorkerRequest, WorkerResponse } from '../protocol';
import { checkSyntax, diagnose, placeIn, runScript, safeName, setCompileIntrinsics } from './compile';
import { checkExpression, ExpressionEngine, exprKey, setExpressionIntrinsics } from './expressions';
import { commandFiles } from './files';
import { formatArgs } from './format';
import { createHelpers } from './helpers';
import { lockdown } from './lockdown';
import { createMacroApi } from './macroApi';
import { describePlugin, PluginSet } from './plugins';
import { Ruler } from './ruler';
import { createSceneApi, plain, type LogLevel } from './sceneApi';
import { ScriptError } from './values';

const intrinsics = lockdown();
setExpressionIntrinsics(intrinsics.Function, intrinsics.eval);
setCompileIntrinsics(intrinsics.Function, intrinsics.AsyncFunction);

const post = (msg: WorkerResponse) => intrinsics.post(msg);
const engine = new ExpressionEngine();
let project: Project | null = null;
let engineVersion = -1;
let enginePlugins: PluginSet | null = null;

const MAX_LOGS = 1000;
/** Scripts can replace the global one. */
const PlainError = Error;

/** Messages go to the host along with the place in the code that they come from (see placeIn). */
function makeConsole(id: number, scripts: () => ReadonlyMap<string, string>, ruler?: Ruler) {
  let names: ReadonlyMap<string, string>;
  let count = 0;
  const emit = (level: LogLevel) => (...args: unknown[]) => {
    if (count > MAX_LOGS) return;
    count++;
    const text = count > MAX_LOGS ? `… more than ${MAX_LOGS} messages, output truncated` : formatArgs(args);
    post({ type: 'log', id, level, text, time: Date.now(), guess: !!ruler?.guesses, ...placeIn(String(new PlainError().stack), (names ??= scripts())) });
  };
  const log = emit('log');
  return { log, info: emit('info'), warn: emit('warn'), error: emit('error'), debug: log, trace: log, table: log, dir: log };
}

/** Everything a script can run, by the names in stack traces. */
const namesOf = (scripts: readonly Script[], main: string, plugins: PluginSet) => new Map([...plugins.names, ...[...scripts.map((s) => s.name), main].map((name): [string, string] => [safeName(name), name])]);

/** What goes wrong when a property has this expression. */
function tryExpression(code: string, { project, compId, layerId, path, times, plugins }: NonNullable<Extract<WorkerRequest, { type: 'checkExpression' }>['on']>): string | null {
  const layer = project.compositions.find((c) => c.id === compId)?.layers.find((l) => l.id === layerId);
  const prop = layer && getPropForEdit(layer, path);
  if (!prop) return null;
  Object.assign(prop, { expression: code, expressionEnabled: true });
  const set = new PluginSet(plugins);
  try {
    const own = new ExpressionEngine();
    own.setFunctions(set.functions());
    own.setProject(project);
    const key = exprKey(layerId, path);
    for (const t of times) {
      const { errors } = own.evaluateComp(compId, t, [key]);
      if (errors[key]) return errors[key];
    }
    return null;
  } finally {
    set.dispose();
  }
}

async function handle(msg: WorkerRequest, ruler: Ruler): Promise<unknown> {
  switch (msg.type) {
    case 'scene': {
      const comp = msg.project.compositions.find((c) => c.id === msg.compId);
      if (!comp) throw new ScriptError('The composition for this script no longer exists');
      const console = makeConsole(msg.id, () => namesOf(msg.project.scripts, msg.name, plugins), ruler);
      const plugins = new PluginSet(msg.plugins, console);
      const api = createSceneApi({ project: msg.project, comp, scriptId: msg.scriptId, seed: msg.seed as number | undefined, log: (level, args) => console[level](...args), plugins, ruler, controls: msg.controls });
      await runScript({
        code: msg.code,
        language: msg.language,
        name: msg.name,
        scripts: msg.project.scripts,
        globals: { ...api.globals, console },
        plugins,
      });
      return plain(api.builder.finish());
    }
    case 'macro': {
      const console = makeConsole(msg.id, () => namesOf(msg.project.scripts, msg.name, plugins), ruler);
      const plugins = new PluginSet(msg.plugins, console);
      const api = createMacroApi({ project: msg.project, compId: msg.compId, selection: msg.selection, time: msg.time, log: (level, args) => console[level](...args), plugins, ruler });
      const { Math: _same, ...helpers } = createHelpers('__macro__').helpers;
      await runScript({ code: msg.code, language: msg.language, name: msg.name, scripts: msg.project.scripts, globals: { ...helpers, ...api.globals, console }, plugins });
      return { project: plain(msg.project) };
    }
    case 'command': {
      const { plugin, kind, key, params, file } = msg.call;
      const console = makeConsole(msg.id, () => plugins.names, ruler);
      const plugins = new PluginSet(msg.plugins, console);
      const command = msg.plugins.find((p) => p.manifest.id === plugin)?.manifest[kind].find((c) => c.key === key);
      if (!command) throw new ScriptError(`The plugin ${plugin} has no "${key}"`);
      const api = createMacroApi({ project: msg.project, compId: msg.compId, selection: msg.selection, time: msg.time, log: (level, args) => console[level](...args), plugins, ruler });
      const files = commandFiles(file);
      const message = await plugins.run(plugin, kind, key, { ...api.globals, ...files.globals, params: controlValues(command.params, params ?? {}, command.name) });
      return { project: plain(msg.project), files: files.saved, message: typeof message === 'string' ? message.slice(0, 500) : undefined };
    }
    case 'plugin':
      return describePlugin(msg, msg.name, makeConsole(msg.id, () => new Map([[safeName(msg.name), msg.name]])));
    case 'declarative': {
      const console = makeConsole(msg.id, () => new Map());
      let built: Composition | null = null;
      const { buildComposition, ...helpers } = declarativeApi;
      const composition = (spec: Parameters<typeof buildComposition>[0]) => {
        built = buildComposition(spec ?? {});
        return built;
      };
      await runScript({ code: msg.code, language: 'javascript', name: 'composition', scripts: msg.project.scripts, globals: { ...helpers, composition, console } });
      if (!built) throw new ScriptError('The code must call composition({ ... }) to describe the composition');
      const c = built as Composition;
      if (msg.compId) c.id = msg.compId;
      return { composition: plain(c) };
    }
    case 'check':
      return checkSyntax(msg.code, msg.language, msg.name);
    case 'setProject':
      project = withChanges(project, msg.changes);
      engine.setProject(project);
      if (msg.plugins) {
        enginePlugins?.dispose();
        enginePlugins = new PluginSet(msg.plugins);
        engine.setFunctions(enginePlugins.functions());
      }
      engineVersion = msg.version;
      return { version: msg.version };
    case 'evaluate': {
      if (msg.version !== engineVersion) throw new ScriptError(`stale project version ${msg.version} (worker has ${engineVersion})`);
      engine.setSkip(msg.skip ?? []);
      const results = msg.requests.map((r) => ({ compId: r.compId, time: r.time, ...engine.evaluateComp(r.compId, r.time, msg.only) }));
      return { version: engineVersion, results };
    }
    case 'checkExpression':
      return checkExpression(msg.code) ?? (msg.on ? tryExpression(msg.code, msg.on) : null);
  }
}

intrinsics.listen((data) => {
  const msg = data as WorkerRequest | null;
  if (!msg || typeof msg !== 'object' || typeof msg.id !== 'number') return;
  const t0 = performance.now();
  const texts = 'texts' in msg ? msg.texts : undefined;
  const ruler = new Ruler(texts?.known, texts?.ask);
  const rest = () => ({ id: msg.id, durationMs: performance.now() - t0, wants: ruler.wants });
  handle(msg, ruler).then(
    (value) => post({ type: 'result', ok: true, value, ...rest() }),
    (e) => post({ type: 'result', ok: false, error: diagnose(e), ...rest() }),
  );
});

post({ type: 'ready' });

/**
 * Sandbox worker entry. Every scene script and macro runs in a fresh instance of this
 * worker (terminated afterwards); one long-lived instance evaluates expressions.
 *
 * The worker only ever receives plain project data and returns plain data. It has no
 * DOM, no storage, no network and cannot post arbitrary messages (see lockdown.ts).
 */
import { declarativeApi, type Composition } from '@nexus/core';
import type { WorkerRequest, WorkerResponse } from '../protocol';
import { checkSyntax, diagnose, runScript, setCompileIntrinsics } from './compile';
import { checkExpression, ExpressionEngine, setExpressionIntrinsics } from './expressions';
import { formatArgs } from './format';
import { lockdown } from './lockdown';
import { createMacroApi } from './macroApi';
import { createSceneApi, plain, type LogLevel } from './sceneApi';
import { ScriptError } from './values';

const intrinsics = lockdown();
setExpressionIntrinsics(intrinsics.Function, intrinsics.eval);
setCompileIntrinsics(intrinsics.Function, intrinsics.AsyncFunction);

const post = (msg: WorkerResponse) => intrinsics.post(msg);
const engine = new ExpressionEngine();
let engineVersion = -1;

const MAX_LOGS = 1000;

function makeConsole(id: number) {
  let count = 0;
  const emit = (level: LogLevel) => (...args: unknown[]) => {
    if (count > MAX_LOGS) return;
    count++;
    post({ type: 'log', id, level, text: count > MAX_LOGS ? `… more than ${MAX_LOGS} messages, output truncated` : formatArgs(args), time: Date.now() });
  };
  const log = emit('log');
  return { log, info: emit('info'), warn: emit('warn'), error: emit('error'), debug: log, trace: log, table: log, dir: log };
}

async function handle(msg: WorkerRequest): Promise<unknown> {
  switch (msg.type) {
    case 'scene': {
      const comp = msg.project.compositions.find((c) => c.id === msg.compId);
      if (!comp) throw new ScriptError('The composition for this script no longer exists');
      const console = makeConsole(msg.id);
      const api = createSceneApi({ project: msg.project, comp, scriptId: msg.scriptId, seed: msg.seed as number | undefined, log: (level, args) => console[level](...args) });
      await runScript({
        code: msg.code,
        language: msg.language,
        name: msg.name,
        scripts: msg.project.scripts,
        globals: { ...api.globals, console },
      });
      return plain(api.builder.finish());
    }
    case 'macro': {
      const console = makeConsole(msg.id);
      const api = createMacroApi({ project: msg.project, compId: msg.compId, selection: msg.selection, time: msg.time, log: (level, args) => console[level](...args) });
      const scene = createSceneApi({ project: msg.project, comp: msg.project.compositions.find((c) => c.id === msg.compId) ?? msg.project.compositions[0], scriptId: '__macro__', log: (level, args) => console[level](...args) });
      // the scene helpers (random, lerp, hsl...) are handy in macros too; `scene` itself is not
      const { scene: _scene, animate: _animate, timeline: _timeline, Math: _math, ...helpers } = scene.globals;
      void [_scene, _animate, _timeline, _math];
      await runScript({ code: msg.code, language: msg.language, name: msg.name, scripts: msg.project.scripts, globals: { ...helpers, ...api.globals, console } });
      return { project: plain(msg.project) };
    }
    case 'declarative': {
      const console = makeConsole(msg.id);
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
      engine.setProject(msg.project);
      engineVersion = msg.version;
      return { version: msg.version };
    case 'evaluate': {
      if (msg.version !== engineVersion) throw new ScriptError(`stale project version ${msg.version} (worker has ${engineVersion})`);
      engine.setSkip(msg.skip ?? []);
      const results = msg.requests.map((r) => ({ compId: r.compId, time: r.time, ...engine.evaluateComp(r.compId, r.time, msg.only) }));
      return { version: engineVersion, results };
    }
    case 'checkExpression':
      return checkExpression(msg.code);
  }
}

addEventListener('message', (ev: MessageEvent<WorkerRequest>) => {
  const msg = ev.data;
  if (!msg || typeof msg !== 'object' || typeof msg.id !== 'number') return;
  const t0 = performance.now();
  handle(msg).then(
    (value) => post({ type: 'result', id: msg.id, ok: true, value, durationMs: performance.now() - t0 }),
    (e) => post({ type: 'result', id: msg.id, ok: false, error: diagnose(e), durationMs: performance.now() - t0 }),
  );
});

post({ type: 'ready' });

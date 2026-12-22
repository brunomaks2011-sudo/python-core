/** The sandbox that runs scene scripts, macros and plugins. */
import { ScriptRuntime } from '@nexus/scripting';
import { sounds } from './sounds';
import { createSandboxWorker } from './workers';

export const runtime = new ScriptRuntime({
  createWorker: createSandboxWorker,
  timeoutMs: 10_000,
  complete: sounds.complete,
});

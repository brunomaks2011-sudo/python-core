/**
 * @nexus/scripting — code-first workflow: scene scripts, macros, declarative
 * compositions and per-frame expressions, all executed in an isolated sandbox worker.
 *
 * Host side (UI thread):  ScriptRuntime, ExpressionService, typings for the editor.
 * Sandbox side (worker):  src/sandbox/sandboxWorker.ts (entry), scene/macro/expression APIs.
 */
export { ScriptRuntime, sanitizeSceneOutput, projectForSandbox, type ScriptRuntimeOptions, type RunOptions } from './host/runtime';
export { ExpressionService, type AsyncExpressionResolver, type ExpressionServiceOptions } from './host/expressionService';
export { WorkerChannel, type RunLog, type RunResult, type WorkerFactory } from './host/channel';
export { createSandboxWorker } from './host/worker';
export type { WorkerRequest, WorkerResponse, ResultValues, EvaluateResult } from './protocol';
export type { ScriptDiagnostic } from './sandbox/compile';
export type { SceneOutput, CompPatch, LogLevel } from './sandbox/sceneApi';
export { exprKey, expressionSites, checkExpression, type ExpressionSite } from './sandbox/expressions';
export { sceneTypings, macroTypings, expressionTypings, declarativeTypings, SCRIPT_CHECK_IGNORED, SCRIPT_CHECK_OPTIONS } from './typings';

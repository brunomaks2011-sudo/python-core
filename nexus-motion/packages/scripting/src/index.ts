/**
 * @nexus/scripting — code-first workflow: scene scripts, macros, declarative
 * compositions and per-frame expressions, all executed in an isolated sandbox worker.
 *
 * Host side (UI thread):  ScriptRuntime, ExpressionService, typings for the editor.
 * Sandbox side (worker):  src/sandbox/sandboxWorker.ts (entry), scene/macro/expression APIs.
 */
export { ScriptRuntime, sanitizeSceneOutput, projectForSandbox, type CommandOutput, type EditContext, type ScriptRuntimeOptions, type RunOptions } from './host/runtime';
export { ExpressionService, type AsyncExpressionResolver, type ExpressionServiceOptions } from './host/expressionService';
export { WorkerChannel, type RunLog, type RunResult, type WorkerFactory } from './host/channel';
export { createSandboxWorker } from './host/worker';
export type { CommandCall, WorkerRequest, WorkerResponse, PluginFile, ResultValues, EvaluateResult } from './protocol';
export { changedControls, controlValue, controlValues, describeControls, humanize, mergeControls, valueInForce } from './controls';
export * from './plugins';
export type { ScriptDiagnostic } from './sandbox/compile';
export type { SceneOutput, CompPatch, LogLevel } from './sandbox/sceneApi';
export { exprKey, expressionSites, checkExpression, type ExpressionSite } from './sandbox/expressions';
export { sceneTypings, macroTypings, pluginTypings, expressionTypings, declarativeTypings, SCRIPT_CHECK_IGNORED, SCRIPT_CHECK_OPTIONS } from './typings';

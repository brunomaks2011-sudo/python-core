/** Messages between the host (UI thread) and the sandbox worker. */
import type { Composition, Project, PropValue, Script, ScriptControl } from '@nexus/core';
import type { ProjectChanges } from './changes';
import type { ActivePlugin, CommandKind, PluginSource } from './plugins';
import type { ScriptDiagnostic } from './sandbox/compile';
import type { CompExpressionResult } from './sandbox/expressions';
import type { LogLevel, SceneOutput } from './sandbox/sceneApi';

/** A file going into a plugin's command, or coming out of it. */
export interface PluginFile {
  name: string;
  bytes: Uint8Array;
}

export interface CommandCall {
  plugin: string;
  kind: CommandKind;
  key: string;
  params?: Record<string, PropValue>;
  file?: PluginFile;
}

export type WorkerRequest =
  | { id: number; type: 'scene'; project: Project; compId: string; scriptId: string; code: string; language: Script['language']; name: string; seed?: number | string; plugins?: ActivePlugin[]; controls?: ScriptControl[] }
  | { id: number; type: 'macro'; project: Project; compId: string | null; selection: string[]; time: number; code: string; language: Script['language']; name: string; plugins?: ActivePlugin[] }
  | { id: number; type: 'command'; project: Project; compId: string | null; selection: string[]; time: number; plugins: ActivePlugin[]; call: CommandCall }
  | ({ id: number; type: 'plugin'; name: string } & PluginSource)
  | { id: number; type: 'declarative'; project: Project; compId: string; code: string }
  | { id: number; type: 'check'; code: string; language: Script['language']; name: string }
  /** `plugins` is left out when they are the ones sent before. */
  | { id: number; type: 'setProject'; changes: ProjectChanges; version: number; plugins?: ActivePlugin[] }
  | { id: number; type: 'evaluate'; version: number; requests: Array<{ compId: string; time: number }>; skip?: string[]; only?: string[] }
  /** Without `on`, only the syntax. */
  | { id: number; type: 'checkExpression'; code: string; on?: { project: Project; compId: string; layerId: string; path: string; times: number[]; plugins?: ActivePlugin[] } };

export interface EvaluateResult extends CompExpressionResult {
  compId: string;
  time: number;
}

export interface ResultValues {
  scene: SceneOutput;
  macro: { project: Project };
  command: { project: Project; files: PluginFile[]; message?: string };
  /** The definition without its functions; see readManifest. */
  plugin: unknown;
  declarative: { composition: Composition };
  check: ScriptDiagnostic | null;
  setProject: { version: number };
  evaluate: { version: number; results: EvaluateResult[] };
  checkExpression: string | null;
}

export type WorkerResponse =
  | { type: 'ready' }
  | ({ type: 'log'; id: number; level: LogLevel; text: string; time: number } & Pick<ScriptDiagnostic, 'line' | 'column' | 'script'>)
  | { type: 'result'; id: number; ok: true; value: unknown; durationMs: number }
  | { type: 'result'; id: number; ok: false; error: ScriptDiagnostic; durationMs: number };

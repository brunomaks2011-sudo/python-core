/** Messages between the host (UI thread) and the sandbox worker. */
import type { Box, Composition, Project, PropValue, Script, ScriptControl, TextLook } from '@nexus/core';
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

/** The sizes of texts that were measured, by textKey(). `ask`: say which others are needed. */
export type Measured = { texts?: { known: Record<string, Box>; ask: boolean } };

export type WorkerRequest =
  | ({ id: number; type: 'scene'; project: Project; compId: string; scriptId: string; code: string; language: Script['language']; name: string; seed?: number | string; plugins?: ActivePlugin[]; controls?: ScriptControl[] } & Measured)
  | ({ id: number; type: 'macro'; project: Project; compId: string | null; selection: string[]; time: number; code: string; language: Script['language']; name: string; plugins?: ActivePlugin[] } & Measured)
  | ({ id: number; type: 'command'; project: Project; compId: string | null; selection: string[]; time: number; plugins: ActivePlugin[]; call: CommandCall } & Measured)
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
  /** `guess`: the size of a text had to be guessed before, so that the message may not be true. */
  | ({ type: 'log'; id: number; level: LogLevel; text: string; time: number; guess: boolean } & Pick<ScriptDiagnostic, 'line' | 'column' | 'script'>)
  /** `wants`: texts whose sizes were guessed. The same run with their true sizes may come to another result. */
  | { type: 'result'; id: number; ok: true; value: unknown; durationMs: number; wants?: TextLook[] }
  | { type: 'result'; id: number; ok: false; error: ScriptDiagnostic; durationMs: number; wants?: TextLook[] };

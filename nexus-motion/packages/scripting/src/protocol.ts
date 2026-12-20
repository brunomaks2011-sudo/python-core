/** Messages between the host (UI thread) and the sandbox worker. */
import type { Composition, Project, Script } from '@nexus/core';
import type { ScriptDiagnostic } from './sandbox/compile';
import type { CompExpressionResult } from './sandbox/expressions';
import type { LogLevel, SceneOutput } from './sandbox/sceneApi';

export type WorkerRequest =
  | { id: number; type: 'scene'; project: Project; compId: string; scriptId: string; code: string; language: Script['language']; name: string; seed?: number | string }
  | { id: number; type: 'macro'; project: Project; compId: string | null; selection: string[]; time: number; code: string; language: Script['language']; name: string }
  | { id: number; type: 'declarative'; project: Project; compId: string; code: string }
  | { id: number; type: 'check'; code: string; language: Script['language']; name: string }
  | { id: number; type: 'setProject'; project: Project; version: number }
  | { id: number; type: 'evaluate'; version: number; requests: Array<{ compId: string; time: number }>; skip?: string[]; only?: string[] }
  | { id: number; type: 'checkExpression'; code: string };

export interface EvaluateResult extends CompExpressionResult {
  compId: string;
  time: number;
}

export interface ResultValues {
  scene: SceneOutput;
  macro: { project: Project };
  declarative: { composition: Composition };
  check: ScriptDiagnostic | null;
  setProject: { version: number };
  evaluate: { version: number; results: EvaluateResult[] };
  checkExpression: string | null;
}

export type WorkerResponse =
  | { type: 'ready' }
  | { type: 'log'; id: number; level: LogLevel; text: string; time: number }
  | { type: 'result'; id: number; ok: true; value: unknown; durationMs: number }
  | { type: 'result'; id: number; ok: false; error: ScriptDiagnostic; durationMs: number };

/** Transient UI state: dialogs, toasts, console output, script status and diagnostics. */
import { create } from 'zustand';
import type { CommandKind, ScriptDiagnostic } from '@nexus/scripting';

export type DialogId =
  | { id: 'welcome' }
  | { id: 'new-comp' }
  | { id: 'comp-settings'; compId: string }
  | { id: 'export'; compId: string }
  | { id: 'settings'; tab?: 'general' | 'ai' | 'shortcuts' | 'about' }
  | { id: 'versions' }
  /** With `otherLabel` there is a second way to go on; null: cancelled. */
  | { id: 'confirm'; title: string; message: string; confirmLabel?: string; otherLabel?: string; danger?: boolean; resolve: (answer: boolean | null) => void }
  | { id: 'prompt'; title: string; label: string; value: string; resolve: (v: string | null) => void }
  | { id: 'unsaved'; name: string; resolve: (v: 'save' | 'discard' | 'cancel') => void }
  | { id: 'recovery'; savedAt: string; resolve: (ok: boolean) => void }
  /** Compare code before accepting it; `apply` gets the (possibly edited) new version. */
  | { id: 'diff'; title: string; before: string; after: string; language: string; apply: (code: string) => void }
  /** Settings of a plugin's tool before it runs. */
  | { id: 'plugin-tool'; plugin: string; kind: CommandKind; key: string; file?: File }
  | { id: 'shortcuts' };

export interface Toast {
  id: number;
  kind: 'info' | 'success' | 'error' | 'warn';
  text: string;
  detail?: string;
  action?: { label: string; run: () => void };
}

export type ConsoleLevel = 'log' | 'info' | 'warn' | 'error' | 'debug';

export interface ConsoleEntry {
  id: number;
  level: ConsoleLevel;
  text: string;
  /** Origin: script name, 'expressions', 'engine', 'ai', 'system'... */
  source: string;
  time: number;
  /** The tab of the code panel with the code that it comes from. */
  tab?: string;
  line?: number;
  column?: number;
  /** The script with that line, if it is another one than the source. */
  inside?: string;
}

export interface ScriptStatus {
  running: boolean;
  ok: boolean | null;
  error: ScriptDiagnostic | null;
  warnings: ScriptDiagnostic[];
  durationMs: number;
  lastRun: number;
  layers?: number;
}

export interface UIState {
  dialogs: DialogId[];
  toasts: Toast[];
  console: ConsoleEntry[];
  scripts: Record<string, ScriptStatus>;
  /** Expression errors keyed `${compId}|${layerId}|${path}`. */
  exprErrors: Record<string, string>;
  /** Grows when values of expressions have arrived from the sandbox. */
  exprTick: number;
  /** Engine diagnostics (missing media, shader errors) keyed by engine key. */
  engineDiagnostics: Record<string, string>;
  /** The graphics driver was restarted: nothing can be drawn for a moment, or it did not come back. */
  graphics: 'ok' | 'waiting' | 'gone';
  /** Grows when canvases have lost their picture and must be drawn again. */
  canvasTick: number;
  paletteOpen: boolean;
  /** A place in the code that the editor should show next. */
  reveal: { tab: string; line: number; column: number } | null;
  status: string;
  renderMs: number;
  fps: number;
}

export const useUI = create<UIState>(() => ({
  dialogs: [],
  toasts: [],
  console: [],
  scripts: {},
  exprErrors: {},
  exprTick: 0,
  engineDiagnostics: {},
  graphics: 'ok',
  canvasTick: 0,
  paletteOpen: false,
  reveal: null,
  status: 'Ready',
  renderMs: 0,
  fps: 0,
}));

let toastId = 1;
let logId = 1;
const MAX_LOG = 2000;

/** Questions wait for each other; a second dialog of the same kind would swallow the first answer. */
let asking: Promise<unknown> = Promise.resolve();
function ask<T>(dialog: (resolve: (answer: T) => void) => DialogId): Promise<T> {
  const answer = asking.then(() => new Promise<T>((resolve) => ui.open(dialog(resolve))));
  asking = answer;
  return answer;
}

export const ui = {
  open(d: DialogId): void {
    useUI.setState((s) => ({ dialogs: [...s.dialogs.filter((x) => x.id !== d.id), d] }));
  },
  close(id: DialogId['id']): void {
    useUI.setState((s) => ({ dialogs: s.dialogs.filter((x) => x.id !== id) }));
  },
  confirm(title: string, message: string, opts: { confirmLabel?: string; danger?: boolean } = {}): Promise<boolean> {
    return ui.choose(title, message, opts).then((answer) => answer === true);
  },
  /** True for `confirmLabel`, false for `otherLabel`, null when the question was closed. */
  choose(title: string, message: string, opts: { confirmLabel?: string; otherLabel?: string; danger?: boolean }): Promise<boolean | null> {
    return ask((resolve) => ({ id: 'confirm', title, message, ...opts, resolve }));
  },
  prompt(title: string, label: string, value = ''): Promise<string | null> {
    return ask((resolve) => ({ id: 'prompt', title, label, value, resolve }));
  },
  /** What to do with unsaved work before it goes away. */
  unsaved(name: string): Promise<'save' | 'discard' | 'cancel'> {
    return ask((resolve) => ({ id: 'unsaved', name, resolve }));
  },
  toast(text: string, kind: Toast['kind'] = 'info', opts: { detail?: string; action?: Toast['action']; ms?: number } = {}): void {
    const id = toastId++;
    useUI.setState((s) => ({ toasts: [...s.toasts.slice(-4), { id, kind, text, detail: opts.detail, action: opts.action }] }));
    setTimeout(() => ui.dismiss(id), opts.ms ?? (kind === 'error' ? 8000 : 3500));
  },
  dismiss(id: number): void {
    useUI.setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
  },
  log(level: ConsoleLevel, text: string, source = 'system', extra: Partial<ConsoleEntry> = {}): void {
    const entry: ConsoleEntry = { id: logId++, level, text, source, time: Date.now(), ...extra };
    useUI.setState((s) => ({ console: [...(s.console.length >= MAX_LOG ? s.console.slice(-MAX_LOG / 2) : s.console), entry] }));
  },
  clearConsole(): void {
    useUI.setState({ console: [] });
  },
  status(text: string): void {
    useUI.setState({ status: text });
  },
  setScript(id: string, patch: Partial<ScriptStatus>): void {
    useUI.setState((s) => ({
      scripts: { ...s.scripts, [id]: { ...(s.scripts[id] ?? { running: false, ok: null, error: null, warnings: [], durationMs: 0, lastRun: 0 }), ...patch } },
    }));
  },
};

/** Request/response channel to one sandbox worker, with timeouts and log streaming. */
import type { TextLook } from '@nexus/core';
import type { ScriptDiagnostic } from '../sandbox/compile';
import type { LogLevel } from '../sandbox/sceneApi';
import type { ResultValues, WorkerRequest, WorkerResponse } from '../protocol';

/** A message, and the place in a script that it comes from. */
export interface RunLog extends Pick<ScriptDiagnostic, 'line' | 'column' | 'script'> {
  level: LogLevel;
  text: string;
  time: number;
}

export type RunResult<T> =
  | { ok: true; value: T; logs: RunLog[]; durationMs: number; wants?: TextLook[] }
  | { ok: false; error: ScriptDiagnostic; logs: RunLog[]; durationMs: number; wants?: TextLook[]; timedOut?: boolean; cancelled?: boolean };

/** Told about every message of a run. `guess`: see Ruler. */
export type LogListener = (l: RunLog, guess: boolean) => void;

export type WorkerFactory = () => Worker;

type Pending = {
  resolve: (r: RunResult<unknown>) => void;
  logs: RunLog[];
  onLog?: LogListener;
  timer: ReturnType<typeof setTimeout> | null;
  started: number;
};

type Payload<T extends WorkerRequest['type']> = Omit<Extract<WorkerRequest, { type: T }>, 'id'>;

/** A sandbox that has not reported in after this long is treated as crashed. */
const START_TIMEOUT_MS = 30_000;

export class WorkerChannel {
  private worker: Worker | null;
  private nextId = 1;
  private pending = new Map<number, Pending>();
  private dead = false;
  /**
   * Settles once the worker has started, or once it is known that it never will. It always
   * settles: callers wait on it, and `request` reports the failure if the worker is gone.
   */
  readonly ready: Promise<void>;
  private markReady!: () => void;

  constructor(
    create: WorkerFactory,
    private readonly onCrash?: (reason: string) => void,
  ) {
    this.worker = create();
    const startTimer = setTimeout(() => this.fail('Sandbox worker did not start'), START_TIMEOUT_MS);
    this.ready = new Promise((resolve) => {
      this.markReady = () => {
        clearTimeout(startTimer);
        resolve();
      };
    });
    this.worker.addEventListener('message', (ev: MessageEvent<WorkerResponse>) => {
      const msg = ev.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'ready') this.markReady();
      else if (msg.type === 'log') {
        const p = this.pending.get(msg.id);
        if (!p) return;
        const { level, text, time, line, column, script } = msg;
        const entry: RunLog = { level, text: String(text).slice(0, 20_000), time, line, column, script };
        if (p.logs.length < 2000) p.logs.push(entry);
        p.onLog?.(entry, !!msg.guess);
      } else if (msg.type === 'result') {
        const p = this.pending.get(msg.id);
        if (!p) return;
        const { durationMs, wants } = msg;
        const run = { logs: p.logs, durationMs, ...(Array.isArray(wants) && wants.length && { wants }) };
        this.finish(msg.id, msg.ok ? { ok: true, value: msg.value, ...run } : { ok: false, error: msg.error, ...run });
      }
    });
    this.worker.addEventListener('error', (ev: ErrorEvent) => {
      ev.preventDefault?.();
      this.fail(`Sandbox worker crashed: ${ev.message || 'unknown error'}`);
    });
    this.worker.addEventListener('messageerror', () => this.fail('Sandbox returned data that could not be read'));
  }

  get alive(): boolean {
    return !this.dead;
  }

  get busy(): boolean {
    return this.pending.size > 0;
  }

  request<T extends WorkerRequest['type']>(payload: Payload<T>, opts: { timeoutMs?: number; onLog?: LogListener; signal?: AbortSignal } = {}): Promise<RunResult<ResultValues[T]>> {
    if (this.dead || !this.worker) return Promise.resolve({ ok: false, error: { message: 'Sandbox worker is not running' }, logs: [], durationMs: 0 });
    if (opts.signal?.aborted) return Promise.resolve({ ok: false, error: { message: 'Cancelled' }, logs: [], durationMs: 0, cancelled: true });
    const id = this.nextId++;
    return new Promise((resolve) => {
      const p: Pending = { resolve: resolve as (r: RunResult<unknown>) => void, logs: [], onLog: opts.onLog, timer: null, started: performance.now() };
      this.pending.set(id, p);
      if (opts.timeoutMs && opts.timeoutMs > 0) {
        p.timer = setTimeout(() => {
          const secs = (opts.timeoutMs! / 1000).toFixed(opts.timeoutMs! % 1000 ? 1 : 0);
          this.finish(id, { ok: false, error: { message: `Script did not finish within ${secs} s (infinite loop?). It was stopped.` }, logs: p.logs, durationMs: performance.now() - p.started, timedOut: true });
          this.terminate('timeout');
        }, opts.timeoutMs);
      }
      opts.signal?.addEventListener('abort', () => {
        if (!this.pending.has(id)) return;
        this.finish(id, { ok: false, error: { message: 'Cancelled' }, logs: p.logs, durationMs: performance.now() - p.started, cancelled: true });
        this.terminate('cancelled');
      });
      try {
        this.worker!.postMessage({ ...payload, id });
      } catch (e) {
        this.finish(id, { ok: false, error: { message: `Could not send data to the sandbox: ${(e as Error).message}` }, logs: [], durationMs: 0 });
      }
    });
  }

  private finish(id: number, r: RunResult<unknown>): void {
    const p = this.pending.get(id);
    if (!p) return;
    this.pending.delete(id);
    if (p.timer) clearTimeout(p.timer);
    p.resolve(r);
  }

  private fail(reason: string): void {
    for (const [id, p] of [...this.pending]) this.finish(id, { ok: false, error: { message: reason }, logs: p.logs, durationMs: performance.now() - p.started });
    this.terminate(reason);
    this.onCrash?.(reason);
  }

  terminate(reason = 'terminated'): void {
    if (this.dead) return;
    this.dead = true;
    this.worker?.terminate();
    this.worker = null;
    this.markReady();
    for (const [id, p] of [...this.pending]) this.finish(id, { ok: false, error: { message: `Sandbox stopped (${reason})` }, logs: p.logs, durationMs: performance.now() - p.started });
  }
}

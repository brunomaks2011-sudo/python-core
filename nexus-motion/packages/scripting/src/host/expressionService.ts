/**
 * ExpressionService — evaluates expressions in a long-lived sandbox worker and serves
 * the results synchronously to the renderer through the core ExpressionResolver.
 *
 *  - Values are cached per composition frame; a miss returns what was shown last (so
 *    nothing jumps while the project is edited), queues the frame, and `onUpdate` fires
 *    when the values arrive so the view re-renders.
 *  - Misses are batched per microtask, and playback can `prefetch` upcoming frames.
 *  - Exact renders (export) call `flush()` and wait (Engine.renderExact does this).
 *  - An expression that hangs the worker is found by probing, disabled until its code
 *    changes, and reported; the worker is restarted.
 */
import type { Composition, ExpressionResolver, Layer, Project, PropValue } from '@nexus/core';
import { exprKey, layerExpressions, type ExpressionSite } from '../sandbox/expressions';
import { changesSince } from '../changes';
import type { EvaluateResult } from '../protocol';
import type { ActivePlugin } from '../plugins';
import { WorkerChannel, type WorkerFactory } from './channel';

export type AsyncExpressionResolver = ExpressionResolver & {
  /** Resolves when every queued frame has been evaluated: from then on its values are exact. */
  flush(): Promise<void>;
  /** True while frames are queued or being evaluated. */
  pending(): boolean;
  /** Whether the values of a frame are there. */
  ready(compId: string, time: number): boolean;
};

export interface ExpressionServiceOptions {
  createWorker: WorkerFactory;
  /** New values arrived — re-render. */
  onUpdate?: () => void;
  /** The set of expression errors changed. Keys are `${compId}|${layerId}|${path}`. */
  onErrors?: (errors: ReadonlyMap<string, string>) => void;
  /** Per-batch time limit before the worker is considered hung. */
  timeoutMs?: number;
  /** Frames per worker message. */
  maxBatch?: number;
  /** Cached frames (all compositions). */
  cacheSize?: number;
}

type FrameReq = { compId: string; time: number };

/** Expressions of each composition. Projects are not changed in place, so they are looked for once. */
const sitesOfComps = new WeakMap<Composition, ExpressionSite[]>();
const sitesOfLayers = new WeakMap<Layer, ExpressionSite[]>();

function sitesOf(comp: Composition): ExpressionSite[] {
  let sites = sitesOfComps.get(comp);
  if (!sites) {
    sites = [];
    for (const l of comp.layers) {
      let own = sitesOfLayers.get(l);
      if (!own) sitesOfLayers.set(l, (own = layerExpressions(l)));
      sites.push(...own);
    }
    sitesOfComps.set(comp, sites);
  }
  return sites;
}

const tkey = (t: number) => Math.round(t * 1e4) / 1e4;
const frameKey = (compId: string, t: number) => `${compId}@${tkey(t)}`;

export class ExpressionService {
  readonly resolver: AsyncExpressionResolver;
  private project: Project | null = null;
  private version = 0;
  private compsWithExpr = new Set<string>();
  private channel: WorkerChannel | null = null;
  private uploaded = -1;
  private plugins: ActivePlugin[] = [];
  private sentPlugins: ActivePlugin[] | null = null;
  /** What the worker has. */
  private known: Project | null = null;
  private cache = new Map<string, Record<string, PropValue>>();
  /** The values of each composition that were asked for last. */
  private shown = new Map<string, Record<string, PropValue>>();
  private queue = new Map<string, FrameReq>();
  /** Frames that the worker is busy with. */
  private sent = new Set<string>();
  private inflight: Promise<void> | null = null;
  private scheduled = false;
  /** Disabled expressions: true when they are only too slow together with others. */
  private skip = new Map<string, boolean>();
  /** Every expression of the project. */
  private codes = new Map<string, string>();
  private failures = new Map<string, number>();
  private readonly errorMap = new Map<string, string>();
  private disposed = false;
  private readonly timeoutMs: number;
  private readonly maxBatch: number;
  private readonly cacheSize: number;

  constructor(private readonly opts: ExpressionServiceOptions) {
    this.timeoutMs = opts.timeoutMs ?? 4000;
    this.maxBatch = opts.maxBatch ?? 48;
    this.cacheSize = opts.cacheSize ?? 6000;
    const resolver = ((compId: string, layerId: string, path: string, t: number, aside?: boolean) => {
      if (!this.compsWithExpr.has(compId)) return undefined;
      const entry = this.cache.get(frameKey(compId, t));
      if (!entry) this.enqueue(compId, t);
      else if (!aside) this.shown.set(compId, entry);
      return (entry ?? this.shown.get(compId))?.[exprKey(layerId, path)];
    }) as AsyncExpressionResolver;
    resolver.flush = () => this.flush();
    resolver.pending = () => this.queue.size > 0 || this.inflight !== null;
    resolver.ready = (compId, t) => this.isCached(compId, t);
    this.resolver = resolver;
  }

  get errors(): ReadonlyMap<string, string> {
    return this.errorMap;
  }

  /** True when any composition of the current project uses expressions. */
  get active(): boolean {
    return this.compsWithExpr.size > 0;
  }

  setProject(project: Project): void {
    if (project === this.project) return;
    this.project = project;
    this.forget();
    const next = new Set<string>();
    const codes = new Map<string, string>();
    /** Compositions with an expression that is not the same as before. */
    const edited = new Set<string>();
    for (const c of project.compositions) {
      const sites = sitesOf(c);
      if (sites.length) next.add(c.id);
      for (const s of sites) {
        const key = `${c.id}|${exprKey(s.layerId, s.path)}`;
        codes.set(key, s.code);
        if (this.codes.get(key) !== s.code) edited.add(c.id);
      }
    }
    const before = this.codes;
    this.compsWithExpr = next;
    this.codes = codes;
    // try disabled expressions again when their code changed, and forget those that are gone
    let changed = false;
    for (const [k, together] of [...this.skip]) {
      if (codes.get(k) === before.get(k) && !(together && edited.has(k.slice(0, k.indexOf('|'))))) continue;
      this.skip.delete(k);
      changed = this.errorMap.delete(k) || changed;
    }
    for (const k of [...this.errorMap.keys()]) if (!codes.has(k)) changed = this.errorMap.delete(k) || changed;
    if (changed) this.opts.onErrors?.(this.errorMap);
    for (const id of [...this.shown.keys()]) if (!next.has(id)) this.shown.delete(id);
    if (!next.size) {
      // nothing to evaluate: release the worker
      this.channel?.terminate('no expressions');
      this.channel = null;
      this.uploaded = -1;
    }
  }

  /** Plugins that are switched on; expressions can call the functions they add. */
  setPlugins(plugins: ActivePlugin[]): void {
    const next = plugins.filter((p) => p.manifest.functions.length);
    if (next.length === this.plugins.length && next.every((p, i) => p === this.plugins[i])) return;
    this.plugins = next;
    this.skip.clear();
    this.forget();
    this.opts.onUpdate?.();
  }

  /** What was evaluated so far no longer holds. */
  private forget(): void {
    this.version++;
    this.cache.clear();
    this.queue.clear();
    this.sent.clear();
    this.failures.clear();
  }

  /** Queue frames ahead of playback. */
  prefetch(compId: string, times: number[]): void {
    if (!this.compsWithExpr.has(compId)) return;
    for (const t of times) if (!this.cache.has(frameKey(compId, t))) this.enqueue(compId, t);
  }

  isCached(compId: string, t: number): boolean {
    return !this.compsWithExpr.has(compId) || this.cache.has(frameKey(compId, t));
  }

  async flush(): Promise<void> {
    for (let i = 0; i < 10_000 && !this.disposed; i++) {
      if (this.queue.size && !this.inflight) this.pump();
      if (!this.inflight) return;
      await this.inflight;
    }
  }

  dispose(): void {
    this.disposed = true;
    this.channel?.terminate('disposed');
    this.channel = null;
    this.queue.clear();
  }

  /* ---------------------------------------------------------------- internals */

  private enqueue(compId: string, t: number): void {
    const k = frameKey(compId, t);
    if (this.queue.has(k) || this.sent.has(k)) return;
    this.queue.set(k, { compId, time: tkey(t) });
    if (!this.scheduled) {
      this.scheduled = true;
      queueMicrotask(() => {
        this.scheduled = false;
        this.pump();
      });
    }
  }

  private pump(): void {
    if (this.inflight || !this.queue.size || this.disposed) return;
    const batch: FrameReq[] = [];
    for (const [k, r] of this.queue) {
      batch.push(r);
      this.sent.add(k);
      this.queue.delete(k);
      if (batch.length >= this.maxBatch) break;
    }
    const version = this.version;
    this.inflight = this.send(batch, version)
      .catch((e) => console.error('[expressions]', e))
      .finally(() => {
        this.inflight = null;
        this.sent.clear();
        if (this.queue.size) this.pump();
      });
  }

  private ensureChannel(): WorkerChannel {
    if (!this.channel || !this.channel.alive) {
      this.channel = new WorkerChannel(this.opts.createWorker);
      this.known = null;
      this.uploaded = -1;
      this.sentPlugins = null;
    }
    return this.channel;
  }

  private async upload(ch: WorkerChannel, version: number): Promise<boolean> {
    if (this.uploaded === version) return true;
    await ch.ready;
    const { plugins, known } = this;
    const project = this.project!;
    this.known = null; // unknown until the worker has answered
    const res = await ch.request<'setProject'>({ type: 'setProject', changes: changesSince(known, project), version, plugins: plugins === this.sentPlugins ? undefined : plugins }, { timeoutMs: 15_000 });
    if (!res.ok) return false;
    this.known = project;
    this.sentPlugins = plugins;
    this.uploaded = version;
    return true;
  }

  private async send(batch: FrameReq[], version: number): Promise<void> {
    if (!this.project || version !== this.version) return;
    const ch = this.ensureChannel();
    if (!(await this.upload(ch, version)) || version !== this.version) return this.retry(batch, version);
    const res = await ch.request<'evaluate'>({ type: 'evaluate', version, requests: batch, skip: [...this.skip.keys()].map((k) => k.slice(k.indexOf('|') + 1)) }, { timeoutMs: this.timeoutMs });
    if (version !== this.version) return;
    if (!res.ok) {
      if (res.timedOut) {
        await this.findHungExpressions(batch, version);
        this.sent.clear();
        if (version === this.version) for (const r of batch) this.enqueue(r.compId, r.time);
        return;
      }
      return this.retry(batch, version, res.error.message);
    }
    if (res.value.version !== version) return this.retry(batch, version);
    this.store(res.value.results);
  }

  private retry(batch: FrameReq[], version: number, reason?: string): void {
    if (version !== this.version) return;
    this.sent.clear();
    for (const r of batch) {
      const k = frameKey(r.compId, r.time);
      const n = (this.failures.get(k) ?? 0) + 1;
      this.failures.set(k, n);
      if (n < 3) this.enqueue(r.compId, r.time);
      else {
        // give up on this frame: render keyframed values instead of looping forever
        this.cache.set(k, {});
        if (reason) console.warn(`[expressions] frame ${k} failed: ${reason}`);
      }
    }
    this.uploaded = -1;
  }

  private store(results: EvaluateResult[]): void {
    let errorsChanged = false;
    for (const r of results) {
      this.cache.set(frameKey(r.compId, r.time), r.values);
      const comp = this.project?.compositions.find((c) => c.id === r.compId);
      if (!comp) continue;
      for (const s of sitesOf(comp)) {
        const local = exprKey(s.layerId, s.path);
        const key = `${r.compId}|${local}`;
        if (this.skip.has(key)) continue;
        const msg = r.errors[local];
        if (msg !== undefined) {
          if (this.errorMap.get(key) !== msg) {
            this.errorMap.set(key, msg);
            errorsChanged = true;
          }
        } else if (local in r.values && this.errorMap.delete(key)) errorsChanged = true;
      }
    }
    while (this.cache.size > this.cacheSize) this.cache.delete(this.cache.keys().next().value!);
    if (errorsChanged) this.opts.onErrors?.(this.errorMap);
    this.opts.onUpdate?.();
  }

  /** The worker hung on a batch: evaluate expressions one at a time to find the culprit(s). */
  private async findHungExpressions(batch: FrameReq[], version: number): Promise<void> {
    const comps = new Set(batch.map((b) => b.compId));
    let found = false;
    for (const compId of comps) {
      const comp = this.project?.compositions.find((c: Composition) => c.id === compId);
      const time = batch.find((b) => b.compId === compId)!.time;
      if (!comp) continue;
      const sites = sitesOf(comp).slice(0, 64);
      for (const s of sites) {
        if (version !== this.version) return;
        const local = exprKey(s.layerId, s.path);
        const key = `${compId}|${local}`;
        if (this.skip.has(key)) continue;
        const ch = this.ensureChannel();
        if (!(await this.upload(ch, version))) return;
        const res = await ch.request<'evaluate'>({ type: 'evaluate', version, requests: [{ compId, time }], only: [local] }, { timeoutMs: Math.min(1500, this.timeoutMs) });
        if (!res.ok && res.timedOut) {
          this.skip.set(key, false);
          this.errorMap.set(key, 'This expression ran too long (infinite loop?) and was disabled. Edit it to try again.');
          found = true;
        }
      }
    }
    if (!found) {
      // every expression alone is fine: the combination is too slow; disable the whole batch's comps
      for (const compId of comps) {
        const comp = this.project?.compositions.find((c) => c.id === compId);
        for (const s of comp ? sitesOf(comp) : []) {
          const key = `${compId}|${exprKey(s.layerId, s.path)}`;
          this.skip.set(key, true);
          this.errorMap.set(key, 'Expressions in this composition are too slow to evaluate and were disabled.');
        }
      }
    }
    this.opts.onErrors?.(this.errorMap);
  }
}

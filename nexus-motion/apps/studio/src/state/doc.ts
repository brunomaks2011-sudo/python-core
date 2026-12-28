/**
 * Document store: the project plus undo/redo history.
 *
 * Every change goes through `apply` (one undo step) or a transaction
 * (`begin` → `preview`* → `commit`/`cancel`) used by drags, so a whole drag is one step and
 * every intermediate frame is computed from the same base (no drift). Projects are
 * immutable (immer), so history entries share structure and cost little memory.
 */
import { create } from 'zustand';
import { produce, type Draft } from 'immer';
import { createProject, type AIProjectConfig, type Asset, type Composition, type Project } from '@nexus/core';

export interface HistoryEntry {
  project: Project;
  label: string;
  at: number;
}

export interface DocState {
  project: Project;
  /** Increments on every change, including transient previews. */
  version: number;
  savedVersion: number;
  /** Storage id (web) or file path (desktop) of the open project. */
  fileId: string | null;
  filePath: string | null;
  past: HistoryEntry[];
  future: HistoryEntry[];
  txn: { base: Project; label: string } | null;
  mergeKey: string | null;
  mergeAt: number;
}

const HISTORY_LIMIT = 300;
const MERGE_WINDOW_MS = 1200;

/** AI settings and history are not undoable: every state in the undo stack gets the current ones. */
const withAI = (p: Project, ai: AIProjectConfig): Project => (p.ai === ai ? p : { ...p, ai });

const startingFrom = (p: Project, compositions = p.compositions): Project => (p.compositions === compositions ? p : { ...p, compositions });

export const useDoc = create<DocState>(() => ({
  project: createProject({ name: 'Untitled Project' }),
  version: 1,
  savedVersion: 1,
  fileId: null,
  filePath: null,
  past: [],
  future: [],
  txn: null,
  mergeKey: null,
  mergeAt: 0,
}));

export type Recipe = (draft: Draft<Project>) => void;

export const doc = {
  get project(): Project {
    return useDoc.getState().project;
  },

  /**
   * Apply a change as one undo step. Quick successions of changes with the same `merge` key
   * coalesce; `joins` adds to the last step if it has that key, however long ago it was
   * (results of something that took a while). With `from`, it starts from these compositions
   * instead of the present ones.
   */
  apply(label: string, recipe: Recipe, opts: { merge?: string; joins?: string; from?: Composition[] } = {}): boolean {
    const s = useDoc.getState();
    const next = produce(startingFrom(s.project, opts.from), recipe);
    if (s.txn) {
      if (next !== s.project) useDoc.setState({ project: next, version: s.version + 1 });
      return next !== s.project;
    }
    if (next === s.project) return false;
    const now = performance.now();
    const key = opts.joins ?? opts.merge ?? null;
    const merge = !!key && key === s.mergeKey && (!!opts.joins || now - s.mergeAt < MERGE_WINDOW_MS) && s.past.length > 0;
    const past = merge ? s.past : [...s.past, { project: s.project, label, at: Date.now() }].slice(-HISTORY_LIMIT);
    useDoc.setState({ project: next, version: s.version + 1, past, future: [], mergeKey: key, mergeAt: now });
    return true;
  },

  /** Several changes as one undo step. */
  together<T>(label: string, change: () => T): T {
    if (useDoc.getState().txn) return change();
    doc.begin(label);
    try {
      const result = change();
      doc.commit();
      return result;
    } catch (err) {
      doc.cancel();
      throw err;
    }
  },

  /** Replace the project wholesale as one undo step (macros, AI edits, version restore). */
  replace(label: string, project: Project): void {
    const s = useDoc.getState();
    if (s.txn) doc.cancel();
    const cur = useDoc.getState();
    useDoc.setState({
      project: withAI(project, cur.project.ai),
      version: cur.version + 1,
      past: [...cur.past, { project: cur.project, label, at: Date.now() }].slice(-HISTORY_LIMIT),
      future: [],
      mergeKey: null,
    });
  },

  /** Change AI settings or history: saved with the project, but not an undo step. */
  updateAI(recipe: (ai: Draft<AIProjectConfig>) => void): void {
    const s = useDoc.getState();
    const ai = produce(s.project.ai, recipe);
    if (ai === s.project.ai) return;
    useDoc.setState({ project: { ...s.project, ai }, version: s.version + 1, txn: s.txn && { ...s.txn, base: { ...s.txn.base, ai } } });
  },

  /**
   * Something was found out about a file (see services/sounds.ts). It was always true, so
   * every state in the history knows it from now on, and there is nothing new to save.
   */
  learn(uri: string, facts: Partial<Asset>): void {
    const know = (p: Project): Project => (p.assets.some((a) => a.uri === uri) ? { ...p, assets: p.assets.map((a) => (a.uri === uri ? { ...a, ...facts } : a)) } : p);
    const all = (entries: HistoryEntry[]) => entries.map((e) => ({ ...e, project: know(e.project) }));
    const s = useDoc.getState();
    const version = s.version + 1;
    useDoc.setState({
      project: know(s.project),
      past: all(s.past),
      future: all(s.future),
      txn: s.txn && { ...s.txn, base: know(s.txn.base) },
      version,
      savedVersion: s.savedVersion === s.version ? version : s.savedVersion,
    });
  },

  begin(label: string): void {
    const s = useDoc.getState();
    if (s.txn) doc.commit();
    useDoc.setState({ txn: { base: useDoc.getState().project, label } });
  },

  /** During a transaction: recompute the project from the transaction base, if need be with the compositions `from`. */
  preview(recipe: Recipe, from?: Composition[]): void {
    const s = useDoc.getState();
    if (!s.txn) return;
    const next = produce(startingFrom(s.txn.base, from), recipe);
    useDoc.setState({ project: next, version: s.version + 1 });
  },

  get inTransaction(): boolean {
    return !!useDoc.getState().txn;
  },

  /** With `key`, later changes can join this step (see apply). */
  commit(key: string | null = null): void {
    const s = useDoc.getState();
    if (!s.txn) return;
    if (s.project === s.txn.base) {
      useDoc.setState({ txn: null });
      return;
    }
    useDoc.setState({
      txn: null,
      past: [...s.past, { project: s.txn.base, label: s.txn.label, at: Date.now() }].slice(-HISTORY_LIMIT),
      future: [],
      mergeKey: key,
    });
  },

  cancel(): void {
    const s = useDoc.getState();
    if (!s.txn) return;
    useDoc.setState({ project: s.txn.base, txn: null, version: s.version + 1 });
  },

  undo(): string | null {
    const s = useDoc.getState();
    if (s.txn) {
      doc.cancel();
      return null;
    }
    const entry = s.past[s.past.length - 1];
    if (!entry) return null;
    useDoc.setState({
      project: withAI(entry.project, s.project.ai),
      past: s.past.slice(0, -1),
      future: [...s.future, { project: s.project, label: entry.label, at: Date.now() }],
      version: s.version + 1,
      mergeKey: null,
    });
    return entry.label;
  },

  redo(): string | null {
    const s = useDoc.getState();
    const entry = s.future[s.future.length - 1];
    if (!entry || s.txn) return null;
    useDoc.setState({
      project: withAI(entry.project, s.project.ai),
      future: s.future.slice(0, -1),
      past: [...s.past, { project: s.project, label: entry.label, at: Date.now() }],
      version: s.version + 1,
      mergeKey: null,
    });
    return entry.label;
  },

  /** Jump in history: n < 0 undoes, n > 0 redoes. */
  step(n: number): void {
    for (let i = 0; i < Math.abs(n); i++) if (!(n < 0 ? doc.undo() : doc.redo())) break;
  },

  /** Load a different project (clears history). */
  load(project: Project, file: { id?: string | null; path?: string | null } = {}, opts: { dirty?: boolean } = {}): void {
    const s = useDoc.getState();
    const version = s.version + 1;
    useDoc.setState({
      project,
      version,
      savedVersion: opts.dirty ? -1 : version,
      fileId: file.id ?? null,
      filePath: file.path ?? null,
      past: [],
      future: [],
      txn: null,
      mergeKey: null,
    });
  },

  markSaved(file: { id?: string | null; path?: string | null } = {}, name?: string): void {
    const s = useDoc.getState();
    useDoc.setState({
      savedVersion: s.version,
      fileId: file.id ?? s.fileId,
      filePath: file.path ?? s.filePath,
      project: name && name !== s.project.name ? { ...s.project, name } : s.project,
    });
  },

  get dirty(): boolean {
    const s = useDoc.getState();
    return s.version !== s.savedVersion;
  },
};

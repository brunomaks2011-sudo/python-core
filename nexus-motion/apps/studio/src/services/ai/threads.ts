/**
 * State of the AI Hub's conversations: one per mode, with what the panel shows (entries)
 * and what the services get (messages) kept apart. Conversations belong to the open
 * project and are cleared when another one is opened; the project itself keeps a list of
 * requests and results (`project.ai.history`).
 */
import { create } from 'zustand';
import type { AIErrorKind, ChatMessage, ChatMode, ImagePart, Usage } from '@nexus/ai';
import type { ScriptKind } from '@nexus/core';
import type { HistoryEntry } from '../../state/doc';

export type { ChatMode };
export const CHAT_MODES: ChatMode[] = ['scene', 'animation', 'effect', 'code'];

export interface Attachment {
  id: string;
  name: string;
  part: ImagePart;
}

export interface Frame {
  time: number;
  /** Data URL. */
  url: string;
}

/** New code for a tab of the code panel, or a new script. */
export interface CodeChange {
  id: string;
  name: string;
  code: string;
  /** Tab to change; null creates a script. */
  tab: string | null;
  kind: ScriptKind;
  /** The code of the tab when the change was made. */
  before: string;
  state: 'open' | 'applied' | 'rejected';
}

export type Result =
  | { type: 'scene'; title: string; scriptId: string; compId: string; layers: number; frames: Frame[]; warnings: string[]; undo: HistoryEntry | null }
  | { type: 'macro'; title: string; code: string; summary: string; undo: HistoryEntry | null }
  | { type: 'shader'; title: string; kind: 'effect' | 'generator'; compId: string; layerIds: string[]; /** Code tab. */ tab: string; params: number; frames: Frame[]; undo: HistoryEntry | null }
  | { type: 'changes'; changes: CodeChange[] }
  /** The last attempt of a request that never worked. */
  | { type: 'broken'; title: string; code: string; artifact: 'scene' | 'macro' | 'effect' | 'generator'; problem: string; compId: string | null; opened?: boolean };

export interface UserEntry {
  id: string;
  from: 'user';
  text: string;
  /** What was sent along: composition, selection, open file. */
  chips: string[];
  attachments: Attachment[];
}

export interface ReplyEntry {
  id: string;
  from: 'assistant';
  state: 'working' | 'done' | 'stopped' | 'failed';
  /** What is happening right now. */
  step: string;
  /** Problems that were found in earlier attempts and sent back. */
  fixes: string[];
  /** Answer so far (Markdown). */
  text: string;
  notices: string[];
  result: Result | null;
  error: { kind: AIErrorKind; message: string } | null;
  provider: string;
  model: string;
  usage: Usage | null;
  startedAt: number;
  ms: number;
}

export type Entry = UserEntry | ReplyEntry;

/** What follow-up requests in the effect conversation change. */
export type EffectSubject =
  | { kind: 'effect'; title: string; compId: string; targets: Array<{ layerId: string; effectId: string }> }
  | { kind: 'generator'; title: string; compId: string; layerId: string }
  | { kind: 'system'; title: string; scriptId: string };

export interface ThreadOptions {
  /** Scene: 'auto', 'new', 'comp' or `script:<id>`. */
  target: string;
  /** Scene: '' keeps the size of the open composition, else "1080x1920". */
  size: string;
  /** Scene: seconds, 0 leaves the length to the model. */
  length: number;
  /** Effect: what to make. */
  effectKind: 'auto' | 'effect' | 'generator' | 'system';
  /** Code: send the open file along. */
  attachCode: boolean;
}

export interface Thread {
  mode: ChatMode;
  entries: Entry[];
  /** The conversation as the services see it. It only grows. */
  messages: ChatMessage[];
  /** Fixed when the conversation starts. */
  system: string | null;
  running: boolean;
  draft: string;
  attachments: Attachment[];
  options: ThreadOptions;
  subject: EffectSubject | null;
  /** Code the model saw or wrote last, by script or tab id, to notice edits in between. */
  known: Record<string, string>;
}

export const DEFAULT_OPTIONS: ThreadOptions = { target: 'auto', size: '', length: 0, effectKind: 'auto', attachCode: true };

const fresh = (mode: ChatMode, keep: Partial<Thread> = {}): Thread => ({
  mode,
  entries: [],
  messages: [],
  system: null,
  running: false,
  draft: '',
  attachments: [],
  options: DEFAULT_OPTIONS,
  subject: null,
  known: {},
  ...keep,
});

interface ChatState {
  threads: Record<ChatMode, Thread>;
}

const all = (): Record<ChatMode, Thread> => ({ scene: fresh('scene'), animation: fresh('animation'), effect: fresh('effect'), code: fresh('code') });

export const useChat = create<ChatState>(() => ({ threads: all() }));

export const thread = (mode: ChatMode): Thread => useChat.getState().threads[mode];

export function patchThread(mode: ChatMode, patch: Partial<Thread> | ((t: Thread) => Partial<Thread>)): void {
  useChat.setState((s) => {
    const t = s.threads[mode];
    return { threads: { ...s.threads, [mode]: { ...t, ...(typeof patch === 'function' ? patch(t) : patch) } } };
  });
}

export function setOptions(mode: ChatMode, patch: Partial<ThreadOptions>): void {
  patchThread(mode, (t) => ({ options: { ...t.options, ...patch } }));
}

export function patchReply(mode: ChatMode, id: string, patch: Partial<ReplyEntry>): void {
  patchThread(mode, (t) => ({ entries: t.entries.map((e) => (e.id === id && e.from === 'assistant' ? { ...e, ...patch } : e)) }));
}

export function patchChange(mode: ChatMode, entryId: string, changeId: string, patch: Partial<CodeChange>): void {
  patchThread(mode, (t) => ({
    entries: t.entries.map((e) =>
      e.id === entryId && e.from === 'assistant' && e.result?.type === 'changes'
        ? { ...e, result: { ...e.result, changes: e.result.changes.map((c) => (c.id === changeId ? { ...c, ...patch } : c)) } }
        : e,
    ),
  }));
}

/** Start over in one mode. What someone is typing stays. */
export function resetThread(mode: ChatMode): void {
  patchThread(mode, (t) => fresh(mode, { draft: t.draft, attachments: t.attachments, options: { ...t.options, target: 'auto' } }));
}

export function resetAllThreads(): void {
  useChat.setState({ threads: all() });
}

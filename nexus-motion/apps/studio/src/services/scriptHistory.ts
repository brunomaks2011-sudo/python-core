/**
 * Undo and redo bring back the code of scripts, and with it goes what is known about that
 * code: an error must not stay on the screen when the code that had it is gone.
 */
import type { Script } from '@nexus/core';
import { useDoc } from '../state/doc';
import { useUI, type ScriptStatus } from '../state/ui';

export function followHistory(): void {
  // every state in the history has its own list of scripts, or shares it with the state before
  const known = new WeakMap<readonly Script[], Record<string, ScriptStatus>>();
  useUI.subscribe((now, before) => {
    if (now.scripts !== before.scripts) known.set(useDoc.getState().project.scripts, now.scripts);
  });
  useDoc.subscribe(({ project: now }, { project: before }) => {
    if (now.scripts === before.scripts) return;
    if (!known.has(before.scripts)) known.set(before.scripts, useUI.getState().scripts);
    const then = known.get(now.scripts);
    if (then) useUI.setState({ scripts: Object.fromEntries(Object.entries(then).map(([id, s]) => [id, { ...s, running: false }])) });
  });
}

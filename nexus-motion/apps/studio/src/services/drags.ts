/**
 * Dragging: items of the project and effects from one panel to another, and files from
 * outside. A panel that wants a drag calls `take`. Files that nobody takes are imported.
 */
import type { DragEvent as ReactDragEvent } from 'react';
import { ui, useUI } from '../state/ui';
import { importFiles } from './assets';

type AnyDrag = ReactDragEvent | DragEvent;
export type DragKind = 'items' | 'effect' | 'files';

const TYPES: Record<Exclude<DragKind, 'files'>, string> = { items: 'application/x-nexus-items', effect: 'application/x-nexus-effect' };

export function dragItems(e: ReactDragEvent, ids: string[]): void {
  e.dataTransfer.setData(TYPES.items, JSON.stringify(ids));
  e.dataTransfer.effectAllowed = 'copyMove';
}

export function dragEffect(e: ReactDragEvent, type: string): void {
  e.dataTransfer.setData(TYPES.effect, type);
  e.dataTransfer.effectAllowed = 'copy';
}

/** The contents of a drag can only be read when it is dropped; its kind is known before. */
export function dragKind(e: AnyDrag): DragKind | null {
  const types = e.dataTransfer?.types ?? [];
  return types.includes(TYPES.items) ? 'items' : types.includes(TYPES.effect) ? 'effect' : types.includes('Files') ? 'files' : null;
}

/** This panel deals with the drag, at `dragover` as well as at `drop`. */
export function take(e: AnyDrag, effect: 'copy' | 'move' = 'copy'): void {
  e.preventDefault();
  e.stopPropagation();
  if (e.type === 'dragover') e.dataTransfer!.dropEffect = effect;
}

export function dropped(e: ReactDragEvent): { items: string[]; effect: string | null; files: File[] } {
  const items = e.dataTransfer.getData(TYPES.items);
  return { items: items ? (JSON.parse(items) as string[]) : [], effect: e.dataTransfer.getData(TYPES.effect) || null, files: [...e.dataTransfer.files] };
}

/** Import what was dropped, and say so. */
export async function importDropped(files: File[], folder: string | null = null): Promise<string[]> {
  const ids = await importFiles(files, { folder });
  if (ids.length) ui.toast(`Imported ${ids.length} file${ids.length > 1 ? 's' : ''}`, 'success');
  return ids;
}

/* ------------------------------------------------------------------ what no panel takes */

/** Text fields can take links themselves. */
const isField = (e: DragEvent) => !!(e.target as HTMLElement | null)?.closest?.('input, textarea, .monaco-editor');
/** A dialog waits for an answer. The welcome screen only offers things to begin with, and files are one. */
const isBusy = () => useUI.getState().dialogs.some((d) => d.id !== 'welcome');

function verdict(e: DragEvent): 'import' | 'refuse' | null {
  if (dragKind(e) === 'files') return isBusy() ? 'refuse' : 'import';
  return e.dataTransfer?.types.includes('text/uri-list') && !isField(e) ? 'refuse' : null;
}

/**
 * Without this, nothing would happen to files over most panels, and next to them a browser
 * would leave the studio and show the file or the link in its place. That the default of an
 * event is prevented says nothing: the docking library does this with every drag.
 */
export function installFileDrops(): () => void {
  const over = (e: DragEvent) => {
    const v = verdict(e);
    if (!v) return;
    e.preventDefault();
    e.dataTransfer!.dropEffect = v === 'import' ? 'copy' : 'none';
  };
  // browsers let people drag every picture and every link, and pictures come back as files from outside
  const start = (e: DragEvent) => {
    const t = e.target;
    if (t instanceof HTMLImageElement || t instanceof HTMLAnchorElement) e.preventDefault();
  };
  const drop = (e: DragEvent) => {
    const v = verdict(e);
    if (!v) return;
    e.preventDefault();
    if (v !== 'import') return;
    ui.close('welcome');
    void importDropped([...e.dataTransfer!.files]);
  };
  window.addEventListener('dragstart', start);
  // when something new appears below the mouse, this is all there is before a quick drop
  window.addEventListener('dragenter', over);
  window.addEventListener('dragover', over);
  window.addEventListener('drop', drop);
  return () => {
    window.removeEventListener('dragstart', start);
    window.removeEventListener('dragenter', over);
    window.removeEventListener('dragover', over);
    window.removeEventListener('drop', drop);
  };
}

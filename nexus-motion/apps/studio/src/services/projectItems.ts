/** What people do with the items of the Project panel: drag, sort, delete and tidy up. */
import type { DragEvent } from 'react';
import { layersUsing, projectItems, usedAssetIds } from '@nexus/core';
import * as A from '../state/actions';
import { doc } from '../state/doc';
import { useEditor } from '../state/editor';
import { ui } from '../state/ui';

const TYPE = 'application/x-nexus-items';
const count = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;

/* ------------------------------------------------------------------ dragging */

export function dragItems(e: DragEvent, ids: string[]): void {
  e.dataTransfer.setData(TYPE, JSON.stringify(ids));
  e.dataTransfer.effectAllowed = 'copyMove';
}

/** The contents of a drag are only readable when it is dropped; its kind is known before. */
export const carriesItems = (e: DragEvent): boolean => e.dataTransfer.types.includes(TYPE);

export function droppedItems(e: DragEvent): string[] {
  const data = e.dataTransfer.getData(TYPE);
  return data ? (JSON.parse(data) as string[]) : [];
}

/* ------------------------------------------------------------------ deleting */

/** Delete items. Asks first when layers go with them. */
export async function deleteItems(ids = useEditor.getState().selection.items): Promise<void> {
  const p = doc.project;
  const set = new Set(ids);
  const items = projectItems(p).filter((x) => set.has(x.id));
  if (!items.length) return;
  const one = items.length === 1;
  // layers of compositions that are deleted themselves do not count
  const rest = { ...p, compositions: p.compositions.filter((c) => !set.has(c.id)) };
  const shown = layersUsing(rest, ids);
  const made = rest.compositions.flatMap((c) => c.layers).filter((l) => l.script && set.has(l.script.scriptId)).length;
  let layersToo = false;
  if (shown || made) {
    const about = [
      shown ? `${count(shown, 'layer')} that ${shown === 1 ? 'uses' : 'use'} ${one ? 'it' : 'them'} will be deleted too.` : '',
      made ? `${count(made, 'layer')} ${made === 1 ? 'was' : 'were'} made by ${one ? 'this script' : 'scripts'}. You can keep ${made === 1 ? 'it as an ordinary layer' : 'them as ordinary layers'}.` : '',
    ].filter(Boolean);
    const answer = await ui.choose(`Delete ${one ? `“${items[0].name}”` : `${items.length} items`}?`, about.join('\n'), {
      danger: true,
      confirmLabel: made ? 'Delete with Layers' : 'Delete',
      otherLabel: made ? 'Keep Layers' : undefined,
    });
    if (answer === null) return;
    layersToo = answer;
  }
  A.deleteItems(ids, { made: layersToo });
}

/** Take files out of the project that nothing uses. The files themselves are not touched. */
export function removeUnusedFiles(): void {
  const used = usedAssetIds(doc.project);
  const unused = doc.project.assets.filter((a) => !used.has(a.id));
  if (!unused.length) {
    ui.toast('Every file in this project is in use');
    return;
  }
  A.deleteItems(unused.map((a) => a.id));
  ui.toast(`Removed ${count(unused.length, 'file')} that nothing used`, 'info', { detail: unused.slice(0, 6).map((a) => a.name).join(', ') + (unused.length > 6 ? '…' : '') });
}

/* ------------------------------------------------------------------ folders */

/** Ask for a name and make a folder. With items, it takes them in where they are. */
export async function newFolder(opts: { parentId?: string | null; items?: string[] } = {}): Promise<void> {
  const name = await ui.prompt('New folder', 'Name', 'Folder');
  if (!name?.trim()) return;
  const { items = [] } = opts;
  const places = new Set(projectItems(doc.project).filter((x) => items.includes(x.id)).map((x) => x.folder ?? null));
  A.newFolder(name, { parentId: places.size === 1 ? [...places][0] : null, ...opts });
}

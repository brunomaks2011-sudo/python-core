/** What people do with the items of the Project panel: sort, delete and tidy up. */
import { projectItems, usedAssetIds, usesOf } from '@nexus/core';
import * as A from '../state/actions';
import { doc } from '../state/doc';
import { useEditor } from '../state/editor';
import { ui } from '../state/ui';
import { counted } from './format';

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
  const { whole, part } = usesOf(rest, ids);
  const made = rest.compositions.flatMap((c) => c.layers).filter((l) => l.script && set.has(l.script.scriptId)).length;
  let layersToo = false;
  if (whole || part || made) {
    const them = one ? 'it' : 'them';
    const about = [
      whole ? `${counted(whole, 'layer')} that ${whole === 1 ? 'uses' : 'use'} ${them} will be deleted too.` : '',
      part ? `${counted(part, 'layer')} ${part === 1 ? 'uses' : 'use'} ${them} for a 3D object, an effect or text and will do without.` : '',
      made ? `${counted(made, 'layer')} ${made === 1 ? 'was' : 'were'} made by ${one ? 'this script' : 'scripts'}. You can keep ${made === 1 ? 'it as an ordinary layer' : 'them as ordinary layers'}.` : '',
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
  ui.toast(`Removed ${counted(unused.length, 'file')} that nothing used`, 'info', { detail: unused.slice(0, 6).map((a) => a.name).join(', ') + (unused.length > 6 ? '…' : '') });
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

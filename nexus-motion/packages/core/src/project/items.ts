/**
 * The items of a project (compositions, scripts, files), the folders they are sorted into,
 * and what refers to them. The functions change what they get, like those in ops.ts.
 */
import { textValues } from '../model/query';
import type { Folder, ID, Layer, Project } from '../model/types';

/** Everything in a project that can be put into a folder, folders aside. */
export const projectItems = (p: Project): Array<{ id: ID; name: string; folder?: ID | null }> => [...p.compositions, ...p.scripts, ...p.assets];

/** Is `id` inside of `folderId`, or the same folder? */
export function isInFolder(p: Project, id: ID, folderId: ID): boolean {
  const seen = new Set<ID>();
  for (let at: ID | null | undefined = id; at && !seen.has(at); at = p.folders.find((f) => f.id === at)?.parentId) {
    if (at === folderId) return true;
    seen.add(at);
  }
  return false;
}

/** Put items and folders into a folder, or with null next to the folders. */
export function moveToFolder(p: Project, ids: Iterable<ID>, folderId: ID | null): void {
  if (folderId && !p.folders.some((f) => f.id === folderId)) return;
  const set = new Set(ids);
  for (const item of projectItems(p)) if (set.has(item.id) && (item.folder ?? null) !== folderId) item.folder = folderId;
  for (const f of p.folders) {
    // a folder cannot be put into itself
    if (set.has(f.id) && (f.parentId ?? null) !== folderId && !(folderId && isInFolder(p, folderId, f.id))) f.parentId = folderId;
  }
}

/** Remove a folder. What was in it takes its place. */
export function removeFolder(p: Project, id: ID): void {
  const folder = p.folders.find((f) => f.id === id);
  if (!folder) return;
  const outer = folder.parentId ?? null;
  for (const item of projectItems(p)) if (item.folder === id) item.folder = outer;
  for (const f of p.folders) if (f.parentId === id) f.parentId = outer;
  p.folders = p.folders.filter((f) => f !== folder);
}

/** Folders with their names from the outside in: "Shots / Intro". */
export function folderPaths(p: Project): Array<{ folder: Folder; path: string }> {
  const path = (f: Folder, depth = 0): string => {
    const outer = depth < 50 && f.parentId ? p.folders.find((x) => x.id === f.parentId) : undefined;
    return outer ? `${path(outer, depth + 1)} / ${f.name}` : f.name;
  };
  return p.folders.map((folder) => ({ folder, path: path(folder) })).sort((a, b) => a.path.localeCompare(b.path));
}

/**
 * Files that the project uses: layers, 3D objects, effects and settings hold their id;
 * scripts call them by name.
 */
export function usedAssetIds(p: Project): Set<ID> {
  const ids = new Set(p.assets.map((a) => a.id));
  const used = new Set<ID>();
  const look = (v: unknown): void => {
    if (typeof v === 'string') {
      if (ids.has(v)) used.add(v);
    } else if (v && typeof v === 'object') for (const x of Object.values(v)) look(x);
  };
  look(p.compositions);
  look(p.scripts);
  const code = p.scripts.map((s) => s.code).join('\n');
  for (const a of p.assets) if (!used.has(a.id) && code.includes(a.name)) used.add(a.id);
  return used;
}

/** Whether a layer shows or plays one of these files or compositions, and is nothing without it. */
export const isMadeOf = (layer: Layer, ids: ReadonlySet<ID>): boolean => [layer.source?.assetId, layer.source?.compositionId].some((id) => !!id && ids.has(id));

/** How many layers are made of these files or compositions, and how many others use them for a part: a 3D object, an effect, a font. */
export function usesOf(p: Project, ids: Iterable<ID>): { whole: number; part: number } {
  const set = new Set(ids);
  const layers = p.compositions.flatMap((c) => c.layers);
  const inPart = (l: Layer) => textValues(l).some(([, x]) => set.has(x.value));
  return { whole: layers.filter((l) => isMadeOf(l, set)).length, part: layers.filter((l) => !isMadeOf(l, set) && inPart(l)).length };
}

/** Files or compositions are going: a layer lets go of those that it uses for a part. */
export function letGo(layer: Layer, ids: ReadonlySet<ID>): void {
  for (const [key, x] of textValues(layer)) if (ids.has(x.value)) x.value = key === 'font' ? 'Inter' : '';
}

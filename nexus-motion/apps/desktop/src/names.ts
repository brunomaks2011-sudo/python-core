/** File names. */
import { access } from 'node:fs/promises';
import { extname } from 'node:path';

/** A project or composition name as a file name that every system accepts. */
export function safeFileName(name: string): string {
  const s = name
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_')
    .slice(0, 120)
    .replace(/[. ]+$/, '')
    .trim();
  return !s ? 'Untitled' : /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(s) ? `_${s}` : s;
}

export const exists = (path: string): Promise<boolean> => access(path).then(() => true, () => false);

/** `path`, or "name 2.ext", "name 3.ext"... when something is already there. Folders have no `ext`. */
export async function freeName(path: string, taken: (path: string) => boolean | Promise<boolean> = exists, ext = extname(path)): Promise<string> {
  const stem = path.slice(0, path.length - ext.length);
  for (let n = 1; ; n++) {
    const p = n === 1 ? path : `${stem} ${n}${ext}`;
    if (!(await taken(p))) return p;
  }
}

/**
 * Projects on disk: saving and opening, the recent list, the recovery copy and versions.
 *
 * In memory every media file has an absolute file:// address. In a saved project, files
 * next to the project are written as "./media/clip.mp4", so that a project folder can be
 * moved or given to someone else. Media made in the studio (AI pictures, snapshots) lives
 * in the app's data folder until the project is saved, which copies it next to the project.
 */
import { createHash, randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, mkdir, readdir, readFile, rm, stat } from 'node:fs/promises';
import { basename, dirname, extname, join, posix, relative, resolve, sep, win32 } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { gunzip, gzip } from 'node:zlib';
import { PROJECT_FORMAT } from '../../../packages/core/src/model/types';
import { versionsToDrop } from '../../../packages/core/src/project/versions';
import { mediaType, PROJECT_EXTENSIONS, type FileAccess } from './access';
import { exists, freeName, safeFileName } from './names';
import { JsonFile, writeAtomic } from './store';

export interface ProjectDialogs {
  /** Where to save a file; null when cancelled. */
  save(opts: { path: string; extension: string; title: string }): Promise<string | null>;
  /** `path`: the folder to begin with. */
  openProject(path: string): Promise<string | null>;
  folder(opts: { title: string; button: string; path: string }): Promise<string | null>;
}

export interface RecentProject {
  id: string;
  path: string;
  name: string;
  modifiedAt: string;
  thumbnail?: string;
}

export interface WireProject {
  json: string;
  path: string;
  /** Media that was not found. */
  missing: string[];
}

interface AssetRef {
  name?: string;
  uri?: unknown;
}
interface ProjectData {
  name?: string;
  assets?: AssetRef[];
}

interface VersionEntry {
  id: string;
  label: string;
  createdAt: string;
  bytes: number;
  hash: string;
}

const MAX_RECENT = 30;
/** Pictures and videos from AI services cost money: they stay for a week even if nothing uses them. */
const KEEP_UNUSED = 7 * 24 * 3600 * 1000;
const zip = promisify(gzip);
const unzip = promisify(gunzip);

/** The project in a file, or an error a person can understand. */
function readData(text: string): ProjectData {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    throw new Error('This file is not a NEXUS MOTION project, or it is damaged');
  }
  const p = v as { format?: unknown; compositions?: unknown };
  if (!p || typeof p !== 'object' || (p.format !== PROJECT_FORMAT && (p.format !== undefined || !Array.isArray(p.compositions)))) throw new Error('This file is not a NEXUS MOTION project');
  return v as ProjectData;
}

const assetsOf = (p: ProjectData): AssetRef[] => (Array.isArray(p.assets) ? p.assets.filter((a) => a && typeof a === 'object') : []);

/** Path of a file:// address; null when it belongs to another system or is no file. */
export function filePath(uri: unknown): string | null {
  if (typeof uri !== 'string' || !uri.startsWith('file:')) return null;
  try {
    return fileURLToPath(uri);
  } catch {
    return null;
  }
}

/** "./media/a%20b.png" for a file inside `dir`, else null. */
export function relativeReference(path: string, dir: string): string | null {
  const rel = relative(dir, path);
  if (!rel || rel.startsWith('..') || resolve(dir, rel) !== resolve(path)) return null;
  return `./${rel.split(sep).map(encodeURIComponent).join('/')}`;
}

/** Last part of an address that may come from any system. */
const fileNameOf = (uri: string): string => {
  let s = uri;
  try {
    s = decodeURIComponent(uri);
  } catch {
    /* not encoded */
  }
  return posix.basename(win32.basename(s));
};

export class ProjectFiles {
  private readonly recentFile: JsonFile<RecentProject[]>;
  /** Media made in the studio, named by content. */
  readonly mediaDir: string;
  private readonly versionIndex = new Map<string, JsonFile<VersionEntry[]>>();

  constructor(
    private readonly opts: { dataDir: string; documents: string; access: FileAccess; dialogs: ProjectDialogs; opened?: (path: string) => void },
  ) {
    this.recentFile = new JsonFile(join(opts.dataDir, 'recent.json'), () => []);
    this.mediaDir = join(opts.dataDir, 'media');
  }

  /* ------------------------------------------------------------ open */

  async recent(): Promise<RecentProject[]> {
    const list = await this.recentFile.read();
    const there = await Promise.all(list.map((r) => exists(r.path)));
    return list.filter((_, i) => there[i]);
  }

  async forget(path: string): Promise<void> {
    await this.recentFile.update((list) => list.filter((r) => r.path !== path));
  }

  private async remember(entry: Omit<RecentProject, 'id'>): Promise<void> {
    await this.recentFile.update((list) => {
      const old = list.find((r) => r.path === entry.path);
      return [{ ...old, ...entry, thumbnail: entry.thumbnail ?? old?.thumbnail, id: entry.path }, ...list.filter((r) => r !== old)].slice(0, MAX_RECENT);
    });
    this.opts.opened?.(entry.path);
  }

  /** Where dialogs begin: next to the project used last. */
  private async lastFolder(): Promise<string> {
    const [last] = await this.recent();
    return last ? dirname(last.path) : this.opts.documents;
  }

  async openWithDialog(): Promise<WireProject | null> {
    const path = await this.opts.dialogs.openProject(await this.lastFolder());
    if (!path) return null;
    this.opts.access.allowProject(path);
    return this.load(path);
  }

  /** Open a project from the recent list, or a file someone dropped or double-clicked. */
  async load(id: string): Promise<WireProject | null> {
    const path = resolve(id);
    const { access } = this.opts;
    if (!PROJECT_EXTENSIONS.includes(extname(path).toLowerCase())) throw new Error('This file is not a NEXUS MOTION project');
    if (!access.isProject(path) && !access.wasPicked(path) && !(await this.recentFile.read()).some((r) => resolve(r.path) === path)) throw new Error('Open this project with File ▸ Open');
    const info = await stat(path).catch(() => null);
    if (!info?.isFile()) return null;
    const data = readData(await readFile(path, 'utf8'));
    const missing = await this.resolveMedia(data, dirname(path), basename(path, extname(path)));
    access.allowProject(path);
    await this.remember({ path, name: data.name || basename(path, extname(path)), modifiedAt: info.mtime.toISOString() });
    return { json: JSON.stringify(data), path, missing };
  }

  /** Turn the media references of a file into absolute ones, and allow them to be shown. */
  private async resolveMedia(data: ProjectData, dir: string, stem: string): Promise<string[]> {
    const missing: string[] = [];
    for (const a of assetsOf(data)) {
      const uri = a.uri;
      if (typeof uri !== 'string') continue;
      let path: string | null;
      if (/^\.\.?\//.test(uri)) path = resolve(dir, ...uri.split('/').map((s) => safeDecode(s)));
      else if (uri.startsWith('file:')) path = filePath(uri);
      else continue;
      if (!path || !(await exists(path))) {
        // the folder was moved, or the project comes from another computer
        const name = fileNameOf(uri);
        const near = [join(dir, name), join(dir, 'media', name), join(dir, `${stem} media`, name)];
        const found = await Promise.all(near.map(exists));
        path = near.find((_, i) => found[i]) ?? path;
        if (!found.includes(true)) missing.push(a.name || name);
      }
      if (!path) continue;
      a.uri = pathToFileURL(path).href;
      this.opts.access.allowMedia(path);
    }
    return missing;
  }

  /* ------------------------------------------------------------ save */

  async save(req: { json: string; path: string | null; name: string; thumbnail?: string }): Promise<{ path: string; name: string } | null> {
    const { access, dialogs } = this.opts;
    const data = readData(req.json);
    let path = req.path ? resolve(req.path) : null;
    let name = req.name;
    if (!path || !access.isProject(path)) {
      const chosen = await dialogs.save({ path: path ?? join(await this.lastFolder(), `${safeFileName(name)}.nexus`), extension: 'nexus', title: 'Save project' });
      if (!chosen) return null;
      path = resolve(chosen);
      name = basename(path, extname(path));
    }
    const dir = dirname(path);
    const stem = basename(path, extname(path));
    data.name = name;
    for (const a of assetsOf(data)) {
      let media = filePath(a.uri);
      if (!media) continue;
      if (this.isOwnMedia(media) && (await exists(media))) media = await this.copyBeside(media, join(dir, `${stem} media`));
      a.uri = relativeReference(media, dir) ?? pathToFileURL(media).href;
    }
    await writeAtomic(path, `${JSON.stringify(data, null, 2)}\n`);
    access.allowProject(path);
    await this.remember({ path, name, modifiedAt: new Date().toISOString(), thumbnail: thumbnailOf(req.thumbnail) });
    return { path, name };
  }

  private isOwnMedia(path: string): boolean {
    return relativeReference(path, this.mediaDir) !== null;
  }

  /** Copy a file whose name identifies its content. */
  private async copyBeside(path: string, dir: string): Promise<string> {
    const target = join(dir, basename(path));
    const [from, to] = await Promise.all([stat(path), stat(target).catch(() => null)]);
    if (from.size !== to?.size) {
      await mkdir(dir, { recursive: true });
      await copyFile(path, target, constants.COPYFILE_FICLONE);
    }
    this.opts.access.allowMedia(target);
    return target;
  }

  /** Copy the project and all of its media into one new folder. */
  async collect(json: string): Promise<{ name: string; left: string[] } | null> {
    const data = readData(json);
    const parent = await this.opts.dialogs.folder({ title: 'Choose where to put the project folder', button: 'Collect here', path: await this.lastFolder() });
    if (!parent) return null;
    const name = safeFileName(data.name || 'Untitled');
    const dir = await freeName(join(parent, name), exists, '');
    const media = join(dir, 'media');
    await mkdir(media, { recursive: true });
    const copies = new Map<string, string>();
    const left: string[] = [];
    for (const a of assetsOf(data)) {
      if (typeof a.uri === 'string' && a.uri.startsWith('data:')) continue;
      const from = filePath(a.uri);
      if (!from || !this.opts.access.mayShow(from) || !(await exists(from))) {
        left.push(a.name || fileNameOf(String(a.uri)));
        continue;
      }
      let to = copies.get(from);
      if (!to) {
        const used = new Set(copies.values());
        to = await freeName(join(media, basename(from)), (p) => used.has(p));
        await copyFile(from, to, constants.COPYFILE_FICLONE);
        copies.set(from, to);
      }
      a.uri = relativeReference(to, dir)!;
    }
    await writeAtomic(join(dir, `${name}.nexus`), `${JSON.stringify(data, null, 2)}\n`);
    return { name: dir, left };
  }

  /* ------------------------------------------------------------ media */

  /** A file someone picked becomes media of the project, in place. */
  register(path: string): string {
    const full = resolve(path);
    if (!this.opts.access.wasPicked(full)) throw new Error('Import files with File ▸ Import, or drop them on the window');
    if (!this.opts.access.allowMedia(full)) throw new Error('This type of file cannot be imported');
    return pathToFileURL(full).href;
  }

  /** Keep media that was made in the studio. */
  async store(name: string, bytes: Uint8Array): Promise<{ uri: string; bytes: number }> {
    const file = safeFileName(basename(name));
    const ext = extname(file);
    if (!mediaType(file)) throw new Error(`"${name}" is no media file`);
    const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 12);
    const path = join(this.mediaDir, `${file.slice(0, file.length - ext.length).slice(0, 60)}-${hash}${ext}`);
    if (!(await exists(path))) await writeAtomic(path, bytes);
    this.opts.access.allowMedia(path);
    return { uri: pathToFileURL(path).href, bytes: bytes.byteLength };
  }

  /**
   * Remove media from the data folder that nothing uses: of projects that were never saved, and
   * of those that were, because they have copies of their own. The recovery copy and versions
   * still need theirs, and so does everything that was opened since the app started.
   */
  async removeStrayMedia(now = Date.now()): Promise<string[]> {
    /** By the end of the name that store() gives: it is unique, and the same in every address. */
    const old = new Map<string, string>();
    for (const name of await readdir(this.mediaDir).catch(() => [] as string[])) {
      const end = /-[0-9a-f]{12}\.\w+$/.exec(name)?.[0];
      const path = join(this.mediaDir, name);
      const info = end && (await stat(path).catch(() => null));
      if (info && info.isFile() && now - info.mtimeMs > KEEP_UNUSED) old.set(end, path);
    }
    const look = (json: string) => {
      for (const end of old.keys()) if (json.includes(end)) old.delete(end);
    };
    if (old.size) look(await readFile(this.recoveryPath, 'utf8').catch(() => ''));
    const versions = join(this.opts.dataDir, 'versions');
    for (const dir of old.size ? await readdir(versions).catch(() => [] as string[]) : []) {
      for (const file of await readdir(join(versions, dir)).catch(() => [] as string[])) {
        // a version that cannot be read could need any of them
        if (file.endsWith('.gz')) look((await unzip(await readFile(join(versions, dir, file)))).toString('utf8'));
      }
    }
    const removed = [...old.values()].filter((path) => !this.opts.access.mayShow(path));
    await Promise.all(removed.map((path) => rm(path, { force: true })));
    return removed;
  }

  /** Media of a project the app stored itself (absolute references). */
  private allowStored(json: string): void {
    for (const a of assetsOf(readData(json))) {
      const path = filePath(a.uri);
      if (path) this.opts.access.allowMedia(path);
    }
  }

  /* ------------------------------------------------------------ recovery */

  private get recoveryPath() {
    return join(this.opts.dataDir, 'recovery.nexus');
  }

  async writeRecovery(r: { json: string; id: string | null; path: string | null }): Promise<void> {
    readData(r.json);
    const known = r.path && this.opts.access.isProject(r.path) ? r.path : null;
    await writeAtomic(this.recoveryPath, `${JSON.stringify({ savedAt: new Date().toISOString(), id: r.id, path: known })}\n${r.json}`, 0o600);
  }

  async readRecovery(): Promise<{ json: string; savedAt: string; id: string | null; path: string | null } | null> {
    try {
      const text = await readFile(this.recoveryPath, 'utf8');
      const line = text.indexOf('\n');
      const meta = JSON.parse(text.slice(0, line)) as { savedAt: string; id: string | null; path: string | null };
      const json = text.slice(line + 1);
      this.allowStored(json);
      if (meta.path) this.opts.access.allowProject(meta.path);
      return { json, savedAt: meta.savedAt, id: meta.id, path: meta.path };
    } catch {
      return null;
    }
  }

  async clearRecovery(): Promise<void> {
    await rm(this.recoveryPath, { force: true });
  }

  /* ------------------------------------------------------------ versions */

  private versionDir(projectId: string): string {
    return join(this.opts.dataDir, 'versions', createHash('sha256').update(projectId).digest('hex').slice(0, 24));
  }

  private versions(projectId: string): JsonFile<VersionEntry[]> {
    const dir = this.versionDir(projectId);
    let f = this.versionIndex.get(dir);
    if (!f) this.versionIndex.set(dir, (f = new JsonFile<VersionEntry[]>(join(dir, 'index.json'), () => [])));
    return f;
  }

  async saveVersion(v: { projectId: string; json: string; label: string }): Promise<void> {
    readData(v.json);
    const dir = this.versionDir(v.projectId);
    const index = this.versions(v.projectId);
    const hash = createHash('sha256').update(v.json).digest('hex');
    const id = `${Date.now().toString(36)}-${randomBytes(4).toString('hex')}`;
    await writeAtomic(join(dir, `${id}.json.gz`), await zip(v.json));
    let dropped: VersionEntry[] = [];
    await index.update((list) => {
      const next = [{ id, label: v.label, createdAt: new Date().toISOString(), bytes: v.json.length, hash }, ...list];
      dropped = versionsToDrop(next);
      return next.filter((x) => !dropped.includes(x));
    });
    await index.flush();
    await Promise.all(dropped.map((x) => rm(join(dir, `${x.id}.json.gz`), { force: true })));
  }

  async listVersions(projectId: string): Promise<Array<Omit<VersionEntry, 'hash'>>> {
    return (await this.versions(projectId).read()).map(({ hash: _, ...v }) => v);
  }

  async loadVersion(projectId: string, versionId: string): Promise<string | null> {
    const entry = (await this.versions(projectId).read()).find((v) => v.id === versionId);
    if (!entry) return null;
    const json = (await unzip(await readFile(join(this.versionDir(projectId), `${entry.id}.json.gz`)))).toString('utf8');
    this.allowStored(json);
    return json;
  }

  async flush(): Promise<void> {
    await Promise.allSettled([this.recentFile.flush(), ...[...this.versionIndex.values()].map((v) => v.flush())]);
  }
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** Small pictures only: the recent list is one file. */
const thumbnailOf = (s: string | undefined) => (s?.startsWith('data:image/') && s.length < 200_000 ? s : undefined);

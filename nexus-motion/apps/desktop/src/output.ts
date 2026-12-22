/**
 * Where renders go. Files are written next to their final name ("Main.mp4.part") and take
 * its place when they are complete, so a failed render never destroys an earlier one.
 */
import { randomUUID } from 'node:crypto';
import { mkdir, open, rm, stat, type FileHandle } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, join, resolve } from 'node:path';
import type { FileAccess } from './access';
import { exists, freeName, safeFileName } from './names';
import { moveInto, writeAtomic } from './store';

/** `extension` is empty for a folder of frames. */
export interface OutputItem {
  name: string;
  extension: string;
}

export interface OutputDialogs {
  save(opts: { path: string; extension: string; title: string }): Promise<string | null>;
  folder(opts: { title: string; button: string; path: string }): Promise<string | null>;
}

export class Outputs {
  /** Frames written in this session, by folder. */
  private readonly frames = new Map<string, Set<string>>();
  private readonly files = new Map<string, { file: FileHandle; part: string; path: string; size: number }>();

  constructor(
    private readonly opts: { access: FileAccess; dialogs: OutputDialogs; startDir: () => Promise<string>; used?: (dir: string) => void },
  ) {}

  /** Destinations for some renders. Asks once, however many there are. */
  async choose(items: OutputItem[]): Promise<string[] | null> {
    const { access, dialogs, startDir } = this.opts;
    const result = items.map((i) => (isAbsolute(i.name) && access.isOutput(i.name) ? resolve(i.name) : null));
    const open = items.map((item, i) => ({ item, i })).filter(({ i }) => !result[i]);
    if (open.length) {
      const start = await startDir();
      if (open.length === 1) {
        const [{ item, i }] = open;
        const known = isAbsolute(item.name) && (await exists(dirname(item.name)));
        const path = await dialogs.save({ path: known ? item.name : join(start, fileName(item)), extension: item.extension, title: item.extension ? 'Render to file' : 'Render frames into a new folder' });
        if (!path) return null;
        // the dialog has asked about a file; frames never go into somebody else's folder
        result[i] = item.extension ? resolve(path) : await freeName(resolve(path), exists, '');
      } else {
        const dir = await dialogs.folder({ title: `Choose a folder for ${open.length} renders`, button: 'Render here', path: start });
        if (!dir) return null;
        const taken = new Set(result.filter((p) => p !== null));
        for (const { item, i } of open) {
          const path = await freeName(join(resolve(dir), fileName(item)), async (p) => taken.has(p) || (await exists(p)), item.extension ? undefined : '');
          taken.add(path);
          result[i] = path;
        }
      }
      for (const { i } of open) access.allowOutput(result[i]!);
      this.opts.used?.(dirname(result[open[0].i]!));
    }
    // a folder that is rendered again starts empty: old frames must not mix with new ones
    for (const [i, item] of items.entries()) if (!item.extension) await this.clearFrames(result[i]!);
    return result as string[];
  }

  private check(path: unknown): string {
    if (typeof path !== 'string' || !this.opts.access.isOutput(path)) throw new Error('Choose where to save the render first');
    return resolve(path);
  }

  private async clearFrames(folder: string): Promise<void> {
    for (const name of this.frames.get(folder) ?? []) await rm(join(folder, name), { force: true });
    this.frames.delete(folder);
  }

  async writeFrame(folder: string, name: string, data: Uint8Array): Promise<void> {
    const dir = this.check(folder);
    if (basename(name) !== name || name !== safeFileName(name)) throw new Error('Unsuitable file name');
    let written = this.frames.get(dir);
    if (!written) {
      this.frames.set(dir, (written = new Set()));
      await mkdir(dir, { recursive: true });
    }
    await writeAtomic(join(dir, name), data);
    written.add(name);
  }

  /** Save finished data; asks for a place when there is none yet. */
  async save(req: { data: Uint8Array; name: string; path: string | null }): Promise<string | null> {
    const path = req.path ? this.check(req.path) : (await this.choose([{ name: basename(req.name), extension: extname(req.name).slice(1) }]))?.[0];
    if (!path) return null;
    await writeAtomic(path, req.data);
    return path;
  }

  /* ------------------------------------------------------------ files written while they are encoded */

  async open(path: string): Promise<string> {
    const target = this.check(path);
    const part = `${target}.part`;
    await mkdir(dirname(target), { recursive: true });
    const id = randomUUID();
    this.files.set(id, { file: await open(part, 'w'), part, path: target, size: 0 });
    return id;
  }

  async write(id: string, data: Uint8Array, position: number): Promise<void> {
    const f = this.files.get(id);
    if (!f) throw new Error('This render has ended');
    if (!Number.isSafeInteger(position) || position < 0) throw new Error('Invalid position');
    for (let done = 0; done < data.byteLength; ) done += (await f.file.write(data, done, data.byteLength - done, position + done)).bytesWritten;
    f.size = Math.max(f.size, position + data.byteLength);
  }

  async close(id: string, complete: boolean): Promise<{ path: string; bytes: number } | null> {
    const f = this.files.get(id);
    if (!f) return null;
    this.files.delete(id);
    if (complete) await f.file.sync();
    await f.file.close();
    if (!complete) {
      await rm(f.part, { force: true });
      return null;
    }
    await moveInto(f.part, f.path);
    return { path: f.path, bytes: (await stat(f.path)).size };
  }

  /** A path the native encoder may write to. */
  encoderTarget(path: unknown): string {
    return this.check(path);
  }

  async abortAll(): Promise<void> {
    await Promise.allSettled([...this.files.keys()].map((id) => this.close(id, false)));
  }
}

function fileName(item: OutputItem): string {
  const base = basename(item.name.replace(/\\/g, '/'));
  const ext = extname(base);
  if (!item.extension) return safeFileName(ext === '.zip' ? base.slice(0, -4) : base);
  return safeFileName(ext.toLowerCase() === `.${item.extension}` ? base : `${base}.${item.extension}`);
}

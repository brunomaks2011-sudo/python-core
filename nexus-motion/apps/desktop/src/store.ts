/** Small files of the app: written completely or not at all, one write after another. */
import { constants } from 'node:fs';
import { copyFile, mkdir, open, readFile, realpath, rename, rm, stat } from 'node:fs/promises';
import { dirname } from 'node:path';

let counter = 0;

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Virus scanners and sync tools on Windows hold files for a moment. */
export async function moveInto(from: string, to: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await rename(from, to);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'EXDEV') {
        await copyFile(from, to);
        return rm(from, { force: true });
      }
      if (attempt >= 5 || !['EPERM', 'EACCES', 'EBUSY'].includes(code ?? '')) throw err;
      await wait(40 * 2 ** attempt);
    }
  }
}

/** Replace a file without ever leaving half of it behind. Links and permissions are kept. */
export async function writeAtomic(path: string, data: string | Uint8Array, mode?: number): Promise<void> {
  const target = await realpath(path).catch(() => path);
  await mkdir(dirname(target), { recursive: true });
  const keep = mode ?? (await stat(target).then((s) => s.mode & 0o777, () => undefined));
  const tmp = `${target}.${process.pid}-${counter++}.tmp`;
  try {
    const file = await open(tmp, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY, keep);
    try {
      await file.writeFile(data);
      await file.sync();
    } finally {
      await file.close();
    }
    await moveInto(tmp, target);
  } catch (err) {
    await rm(tmp, { force: true });
    throw err;
  }
}

/** A JSON file kept in memory; changes are written soon, and in order. */
export class JsonFile<T extends object> {
  private value: Promise<T> | null = null;
  private queue: Promise<void> = Promise.resolve();
  private scheduled = false;

  constructor(
    private readonly path: string,
    private readonly initial: () => T,
    private readonly mode = 0o600,
  ) {}

  read(): Promise<T> {
    this.value ??= readFile(this.path, 'utf8')
      .then((text) => {
        const v: unknown = JSON.parse(text);
        // a list where an object is expected (or the reverse) is as bad as no file
        return v && typeof v === 'object' && Array.isArray(v) === Array.isArray(this.initial()) ? (v as T) : this.initial();
      })
      .catch(() => this.initial());
    return this.value;
  }

  update(change: (value: T) => T | void): Promise<T> {
    const before = this.read();
    // each change starts from the one before it, also when they come at the same moment
    const next = before.then((value) => change(value) ?? value);
    this.value = next.catch(() => before);
    if (!this.scheduled) {
      this.scheduled = true;
      this.queue = this.queue
        .catch(() => {})
        .then(async () => {
          this.scheduled = false;
          await writeAtomic(this.path, JSON.stringify(await this.value, null, 2), this.mode);
        });
      this.queue.catch(() => {}); // flush() reports it
    }
    return next;
  }

  /** Resolves when everything is on disk; rejects when the last write failed. */
  flush(): Promise<void> {
    return this.queue;
  }
}

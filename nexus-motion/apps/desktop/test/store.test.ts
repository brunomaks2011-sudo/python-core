import { chmod, mkdir, readdir, readFile, stat, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { JsonFile, writeAtomic } from '../src/store';
import { tempDir } from './helpers';

let dir: string;
beforeAll(async () => {
  dir = await tempDir();
});

describe('writeAtomic', () => {
  it('replaces a file, keeps its permissions and leaves nothing else behind', async () => {
    const d = join(dir, 'a');
    await mkdir(d);
    const f = join(d, 'project.nexus');
    await writeFile(f, 'old');
    await chmod(f, 0o640);
    await writeAtomic(f, 'new');
    expect(await readFile(f, 'utf8')).toBe('new');
    expect((await stat(f)).mode & 0o777).toBe(0o640);
    expect(await readdir(d)).toEqual(['project.nexus']);
  });

  it('writes through a link instead of replacing it', async () => {
    const real = join(dir, 'real.json');
    const link = join(dir, 'link.json');
    await writeFile(real, 'old');
    await symlink(real, link);
    await writeAtomic(link, 'new');
    expect(await readFile(real, 'utf8')).toBe('new');
  });

  it('keeps the old file when the new one cannot be written', async () => {
    const d = join(dir, 'taken');
    await mkdir(join(d, 'target', 'inside'), { recursive: true });
    await expect(writeAtomic(join(d, 'target'), 'x')).rejects.toThrow();
    expect(await readdir(d)).toEqual(['target']);
  });
});

describe('JsonFile', () => {
  it('keeps every change of a quick series', async () => {
    const path = join(dir, 'numbers.json');
    const f = new JsonFile<number[]>(path, () => []);
    await Promise.all([1, 2, 3, 4].map((n) => f.update((l) => [...l, n])));
    await f.flush();
    expect(JSON.parse(await readFile(path, 'utf8'))).toEqual([1, 2, 3, 4]);
    expect(await new JsonFile<number[]>(path, () => []).read()).toEqual([1, 2, 3, 4]);
    expect((await stat(path)).mode & 0o777).toBe(0o600);
  });

  it('starts over when the file is damaged or something else', async () => {
    const path = join(dir, 'damaged.json');
    await writeFile(path, '{"a":');
    expect(await new JsonFile(path, () => ({ fresh: true })).read()).toEqual({ fresh: true });
    await writeFile(path, '{"a":1}');
    expect(await new JsonFile<number[]>(path, () => []).read()).toEqual([]);
  });

  it('reports a failed write, and works again afterwards', async () => {
    const blocked = join(dir, 'blocked');
    await writeFile(blocked, 'a file where a folder is needed');
    const f = new JsonFile<{ n?: number }>(join(blocked, 'x.json'), () => ({}));
    await f.update(() => ({ n: 1 }));
    await expect(f.flush()).rejects.toThrow();
    expect(await f.read()).toEqual({ n: 1 });
  });
});

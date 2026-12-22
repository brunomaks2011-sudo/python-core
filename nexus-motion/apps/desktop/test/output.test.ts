import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { FileAccess } from '../src/access';
import { freeName, safeFileName } from '../src/names';
import { Outputs } from '../src/output';
import { bytes, tempDir } from './helpers';

let dir: string;
let answer: string | null;
let asked: Array<{ path: string; title: string }>;
let used: string[];
let out: Outputs;

beforeEach(async () => {
  dir = await tempDir();
  asked = [];
  used = [];
  answer = null;
  const ask = async (o: { path: string; title: string }) => (asked.push({ path: o.path, title: o.title }), answer);
  out = new Outputs({ access: new FileAccess(), dialogs: { save: ask, folder: ask }, startDir: async () => dir, used: (d) => void used.push(d) });
});

describe('names', () => {
  it('are accepted by every system', () => {
    expect(safeFileName('a/b\\c:d*?"<>|e')).toBe('a_b_c_d_e');
    expect(safeFileName('  ... ')).toBe('Untitled');
    expect(safeFileName('con.mp4')).toBe('_con.mp4');
    expect(safeFileName('Ends with dot.')).toBe('Ends with dot');
    expect(safeFileName('Übung – 日本')).toBe('Übung – 日本');
  });
  it('get a number when they are taken', async () => {
    const taken = new Set(['/x/a.mp4', '/x/a 2.mp4', '/x/v1.2']);
    expect(await freeName('/x/a.mp4', (p) => taken.has(p))).toBe('/x/a 3.mp4');
    expect(await freeName('/x/v1.2', (p) => taken.has(p), '')).toBe('/x/v1.2 2');
  });
});

describe('choosing', () => {
  it('asks for a file name for one render, and remembers the folder', async () => {
    answer = join(dir, 'final.mp4');
    expect(await out.choose([{ name: 'Main', extension: 'mp4' }])).toEqual([answer]);
    expect(asked).toEqual([{ path: join(dir, 'Main.mp4'), title: 'Render to file' }]);
    expect(used).toEqual([dir]);
    // known destinations are not asked for again
    expect(await out.choose([{ name: answer, extension: 'mp4' }])).toEqual([answer]);
    expect(asked).toHaveLength(1);
  });

  it('asks once for a whole queue, and overwrites nothing', async () => {
    await writeFile(join(dir, 'Main.mp4'), 'earlier render');
    answer = dir;
    const r = await out.choose([
      { name: 'Main.mp4', extension: 'mp4' },
      { name: 'Main.mp4', extension: 'mp4' },
      { name: 'Main_frames.zip', extension: '' },
      { name: 'Intro/Outro', extension: 'webm' },
    ]);
    expect(r).toEqual([join(dir, 'Main 2.mp4'), join(dir, 'Main 3.mp4'), join(dir, 'Main_frames'), join(dir, 'Outro.webm')]);
    expect(asked).toHaveLength(1);
  });

  it('gives up when the dialog is cancelled', async () => {
    expect(await out.choose([{ name: 'a', extension: 'mp4' }])).toBeNull();
    expect(await out.choose([{ name: 'a', extension: 'mp4' }, { name: 'b', extension: 'mp4' }])).toBeNull();
    await expect(out.open(join(dir, 'a.mp4'))).rejects.toThrow('Choose where to save');
  });

  it('asks again for a path that comes from a project file', async () => {
    expect(await out.choose([{ name: '/etc/important.mp4', extension: 'mp4' }])).toBeNull();
    expect(asked).toHaveLength(1);
  });
});

describe('frames', () => {
  it('go into a folder of their own; rendering again removes the old ones', async () => {
    const folder = join(dir, 'frames');
    await mkdir(folder);
    await writeFile(join(folder, 'holiday.png'), 'not ours');
    answer = folder;
    const [target] = (await out.choose([{ name: 'frames', extension: '' }]))!;
    expect(target).toBe(join(dir, 'frames 2'));
    for (const n of ['f_0000.png', 'f_0001.png', 'f_0002.png']) await out.writeFrame(target, n, bytes(1));
    await writeFile(join(target, 'mine.txt'), 'added by hand');
    await out.choose([{ name: target, extension: '' }]);
    await out.writeFrame(target, 'f_0000.png', bytes(2));
    expect((await readdir(target)).sort()).toEqual(['f_0000.png', 'mine.txt']);
    expect(await readdir(folder)).toEqual(['holiday.png']);
  });

  it('cannot leave their folder', async () => {
    answer = join(dir, 'frames');
    const [target] = (await out.choose([{ name: 'frames', extension: '' }]))!;
    for (const n of ['../x.png', 'a/b.png', '..', 'C:\\x.png']) await expect(out.writeFrame(target, n, bytes(1))).rejects.toThrow('Unsuitable');
    await expect(out.writeFrame(dir, 'a.png', bytes(1))).rejects.toThrow('Choose where');
  });
});

describe('files written while they are encoded', () => {
  const start = async (name: string) => {
    answer = join(dir, name);
    const [path] = (await out.choose([{ name, extension: 'mp4' }]))!;
    return { path, id: await out.open(path) };
  };

  it('takes parts in any order', async () => {
    const { path, id } = await start('a.mp4');
    await Promise.all([out.write(id, bytes(4, 5), 4), out.write(id, bytes(0, 1, 2, 3), 0)]);
    await out.write(id, bytes(9), 0);
    expect(await readdir(dir)).toEqual(['a.mp4.part']);
    expect(await out.close(id, true)).toEqual({ path, bytes: 6 });
    expect([...(await readFile(path))]).toEqual([9, 1, 2, 3, 4, 5]);
    await expect(out.write(id, bytes(1), 0)).rejects.toThrow('ended');
  });

  it('keeps an earlier render when this one fails', async () => {
    await writeFile(join(dir, 'b.mp4'), 'earlier');
    const { path, id } = await start('b.mp4');
    await out.write(id, bytes(1), 0);
    await out.abortAll();
    expect(await readdir(dir)).toEqual(['b.mp4']);
    expect(await readFile(path, 'utf8')).toBe('earlier');
  });

  it('checks positions', async () => {
    const { id } = await start('c.mp4');
    for (const p of [-1, 1.5, NaN, 2 ** 60]) await expect(out.write(id, bytes(1), p)).rejects.toThrow('position');
    await out.close(id, false);
  });

  it('saves finished data to the chosen place, or asks', async () => {
    answer = join(dir, 'still.png');
    expect(await out.save({ data: bytes(1, 2), name: 'Main_0001.png', path: null })).toBe(answer);
    expect(asked[0].path).toBe(join(dir, 'Main_0001.png'));
    expect([...(await readFile(answer))]).toEqual([1, 2]);
    answer = null;
    expect(await out.save({ data: bytes(1), name: 'x.png', path: null })).toBeNull();
  });
});

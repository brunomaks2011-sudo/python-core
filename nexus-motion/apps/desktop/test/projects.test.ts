import { createAsset, createProject, parseProject, serializeProject, type Project } from '@nexus/core';
import { mkdir, readdir, readFile, rename, rm, utimes, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { beforeEach, describe, expect, it } from 'vitest';
import { FileAccess } from '../src/access';
import { ProjectFiles } from '../src/projects';
import { bytes, tempDir } from './helpers';

const uriOf = (path: string) => pathToFileURL(path).href;
const PNG = bytes(0x89, 0x50, 0x4e, 0x47);

let root: string;
let docs: string;
/** What the person answers in the next dialogs. */
let answer: string | null;
let asked: string[];

function start(name = 'data') {
  const access = new FileAccess();
  const files = new ProjectFiles({
    dataDir: join(root, name),
    documents: docs,
    access,
    dialogs: {
      save: async (o) => (asked.push(o.path), answer),
      openProject: async (path) => (asked.push(path), answer),
      folder: async (o) => (asked.push(o.path), answer),
    },
  });
  return { access, files };
}

/** A project that uses these files. */
const projectWith = (...paths: string[]): string => {
  const p: Project = { ...createProject({ name: 'Demo' }), assets: paths.map((f) => createAsset({ name: basename(f), kind: 'image', uri: uriOf(f) })) };
  return serializeProject(p);
};
const uris = (json: string) => parseProject(json).assets.map((a) => a.uri);
const pathsIn = (json: string) => uris(json).map((u) => fileURLToPath(u));

beforeEach(async () => {
  root = await tempDir();
  docs = join(root, 'documents');
  await mkdir(join(docs, 'media'), { recursive: true });
  asked = [];
  answer = null;
});

describe('saving and opening', () => {
  it('begins every dialog next to the project used last', async () => {
    const { files } = start();
    const other = join(root, 'elsewhere');
    await mkdir(other);
    answer = join(other, 'film.nexus');
    await files.save({ json: projectWith(), path: null, name: 'film' });
    answer = null;
    await files.openWithDialog();
    await files.save({ json: projectWith(), path: null, name: 'next' });
    await files.collect(projectWith());
    expect(asked).toEqual([join(docs, 'film.nexus'), other, join(other, 'next.nexus'), other]);
  });

  it('asks once, then saves to the same place', async () => {
    const { files } = start();
    answer = join(docs, 'My: film.nexus');
    const json = projectWith();
    expect(await files.save({ json, path: null, name: 'What/ever?' })).toEqual({ path: answer, name: 'My: film' });
    expect(asked).toEqual([join(docs, 'What_ever_.nexus')]);
    expect(await files.save({ json, path: answer, name: 'My: film' })).toEqual({ path: answer, name: 'My: film' });
    expect(asked).toHaveLength(1);
    expect(parseProject(await readFile(answer, 'utf8')).name).toBe('My: film');
    answer = null;
    expect(await files.save({ json, path: null, name: 'x' })).toBeNull();
  });

  it('does not write to a path that nobody chose', async () => {
    const { files } = start();
    const target = join(docs, 'other.nexus');
    await writeFile(target, 'precious');
    expect(await files.save({ json: projectWith(), path: target, name: 'x' })).toBeNull();
    expect(asked).toEqual([target]);
    expect(await readFile(target, 'utf8')).toBe('precious');
  });

  it('refuses data that is no project, and opens only what was chosen', async () => {
    const { files, access } = start();
    await expect(files.save({ json: '{"a":1}', path: null, name: 'x' })).rejects.toThrow('not a NEXUS MOTION project');
    const f = join(docs, 'a.nexus');
    await writeFile(f, projectWith());
    await expect(files.load(f)).rejects.toThrow('File ▸ Open');
    access.pick(f);
    expect((await files.load(f))!.path).toBe(f);
    // from now on it is in the recent list, also after a restart
    await files.flush();
    expect((await start().files.load(f))!.path).toBe(f);

    const bad = join(docs, 'bad.nexus');
    await writeFile(bad, 'PK\u0003\u0004');
    access.pick(bad);
    await expect(files.load(bad)).rejects.toThrow('damaged');
    access.pick('/etc/passwd');
    await expect(files.load('/etc/passwd')).rejects.toThrow('not a NEXUS MOTION project');
  });

  it('keeps media inside the project folder relative, so that the folder can move', async () => {
    const { files, access } = start();
    const inside = join(docs, 'media', 'a pic #1.png');
    const outside = join(root, 'elsewhere.png');
    await Promise.all([inside, outside].map((f) => writeFile(f, PNG)));
    answer = join(docs, 'film.nexus');
    await files.save({ json: projectWith(inside, outside), path: null, name: 'film' });
    expect(uris(await readFile(answer, 'utf8'))).toEqual(['./media/a%20pic%20%231.png', uriOf(outside)]);

    const moved = join(root, 'moved');
    await rename(docs, moved);
    const again = join(moved, 'film.nexus');
    access.pick(again);
    const r = (await files.load(again))!;
    expect(pathsIn(r.json)).toEqual([join(moved, 'media', 'a pic #1.png'), outside]);
    expect(r.missing).toEqual([]);
    expect(access.mayShow(join(moved, 'media', 'a pic #1.png'))).toBe(true);
  });

  it('finds media next to the project, names what is missing, and leaves other files alone', async () => {
    const { files, access } = start();
    await writeFile(join(docs, 'media', 'clip.mp4'), 'x');
    await writeFile(join(docs, 'notes.txt'), 'x');
    const p = { ...createProject({ name: 'From Windows' }), assets: [
      createAsset({ name: 'Clip', kind: 'video', uri: 'file:///C:/Users/me/clip.mp4' }),
      createAsset({ name: 'Gone', kind: 'image', uri: 'file:///nowhere/gone.png' }),
      createAsset({ name: 'Text', kind: 'other', uri: uriOf(join(docs, 'notes.txt')) }),
      createAsset({ name: 'Inline', kind: 'image', uri: 'data:image/png;base64,AAAA' }),
    ] };
    const f = join(docs, 'b.nexus');
    await writeFile(f, serializeProject(p));
    access.pick(f);
    const r = (await files.load(f))!;
    expect(r.missing).toEqual(['Gone']);
    expect(uris(r.json)).toEqual([uriOf(join(docs, 'media', 'clip.mp4')), 'file:///nowhere/gone.png', uriOf(join(docs, 'notes.txt')), 'data:image/png;base64,AAAA']);
    expect(access.mayShow(join(docs, 'notes.txt'))).toBe(false);
  });

  it('lists recent projects that still exist, the newest first', async () => {
    const { files } = start();
    for (const n of ['a', 'b', 'a']) {
      answer = join(docs, `${n}.nexus`);
      await files.save({ json: projectWith(), path: null, name: n, thumbnail: n === 'b' ? undefined : 'data:image/png;base64,AA' });
    }
    expect((await files.recent()).map((r) => [r.name, r.thumbnail])).toEqual([['a', 'data:image/png;base64,AA'], ['b', undefined]]);
    await rm(join(docs, 'a.nexus'));
    expect((await files.recent()).map((r) => r.name)).toEqual(['b']);
    await files.forget(join(docs, 'b.nexus'));
    expect(await files.recent()).toEqual([]);
  });
});

describe('media', () => {
  it('copies pictures made in the studio next to the project', async () => {
    const { files, access } = start();
    const a = await files.store('AI/../sky.png', PNG);
    const same = await files.store('sky.png', PNG);
    const other = await files.store('sky.png', bytes(1, 2, 3));
    expect(same.uri).toBe(a.uri);
    expect(other.uri).not.toBe(a.uri);
    expect(access.mayShow(fileURLToPath(a.uri))).toBe(true);
    answer = join(docs, 'film.nexus');
    const p = { ...createProject({ name: 'film' }), assets: [a, other].map((x, i) => createAsset({ name: `sky ${i}`, kind: 'image', uri: x.uri })) };
    await files.save({ json: serializeProject(p), path: null, name: 'film' });
    const saved = uris(await readFile(answer, 'utf8'));
    expect(saved.every((u) => /^\.\/film%20media\/sky-[0-9a-f]{12}\.png$/.test(u))).toBe(true);
    expect(await readdir(join(docs, 'film media'))).toHaveLength(2);
    // the project works without the data folder of the app
    await files.flush();
    await rm(join(root, 'data'), { recursive: true });
    access.pick(answer);
    expect((await files.load(answer))!.missing).toEqual([]);
  });

  it('takes only media, and only files that were picked', async () => {
    const { files, access } = start();
    await expect(files.store('evil.sh', bytes(1))).rejects.toThrow('no media file');
    const pic = join(docs, 'pic.png');
    expect(() => files.register(pic)).toThrow('File ▸ Import');
    access.pick(pic);
    expect(files.register(pic)).toBe(uriOf(pic));
    access.pick('/etc/passwd');
    expect(() => files.register('/etc/passwd')).toThrow('cannot be imported');
  });

  it('collects a project with all of its media', async () => {
    const { files, access } = start();
    const [a, b] = [join(root, 'x', 'pic.png'), join(root, 'y', 'pic.png')];
    for (const [i, f] of [a, b].entries()) {
      await mkdir(join(f, '..'), { recursive: true });
      await writeFile(f, bytes(i));
      access.allowMedia(f);
    }
    const secret = join(root, 'secret.png');
    await writeFile(secret, 'never opened');
    answer = docs;
    const json = projectWith(a, b, a, secret);
    const dir = join(docs, 'Demo');
    expect(await files.collect(json)).toEqual({ name: dir, left: ['secret.png'] });
    expect((await readdir(join(dir, 'media'))).sort()).toEqual(['pic 2.png', 'pic.png']);
    expect(uris(await readFile(join(dir, 'Demo.nexus'), 'utf8'))).toEqual(['./media/pic.png', './media/pic%202.png', './media/pic.png', uriOf(secret)]);
    expect(await files.collect(json)).toMatchObject({ name: join(docs, 'Demo 2') });
    answer = null;
    expect(await files.collect(json)).toBeNull();
  });
});

describe('media that nothing uses', () => {
  const DAY = 24 * 3600 * 1000;

  it('is removed after a week, but not what a version, the recovery copy or this session needs', async () => {
    const first = start();
    const keep = async (name: string, days: number) => {
      const path = fileURLToPath((await first.files.store(name, bytes(...Buffer.from(name)))).uri);
      const then = new Date(Date.now() - days * DAY);
      await utimes(path, then, then);
      return path;
    };
    const stray = await keep('stray.png', 8);
    const fresh = await keep('fresh.png', 6);
    const versioned = await keep('a (1) ä.png', 90);
    const recovered = await keep('recovered.png', 90);
    const shown = await keep('shown.png', 90);
    const saved = await keep('saved.png', 90);
    const foreign = join(root, 'data', 'media', 'by-hand.png');
    await writeFile(foreign, 'not from the app');
    await utimes(foreign, new Date(0), new Date(0));
    await first.files.saveVersion({ projectId: 'p1', json: projectWith(versioned), label: 'Autosave' });
    await first.files.writeRecovery({ json: projectWith(recovered), id: null, path: null });
    answer = join(docs, 'film.nexus');
    await first.files.save({ json: projectWith(saved), path: null, name: 'film' });
    // all of them were made since this app was started
    expect(await first.files.removeStrayMedia()).toEqual([]);

    const next = start();
    next.access.allowMedia(shown);
    expect((await next.files.removeStrayMedia()).sort()).toEqual([saved, stray].sort());
    expect((await readdir(join(root, 'data', 'media'))).sort()).toEqual([foreign, fresh, recovered, shown, versioned].map((p) => basename(p)).sort());
    // the saved project has a copy of its own
    const opened = (await next.files.load(answer))!;
    expect(opened.missing).toEqual([]);
    expect(await readFile(pathsIn(opened.json)[0], 'utf8')).toBe('saved.png');
  });

  it('stays when a version cannot be read', async () => {
    const first = start();
    const path = fileURLToPath((await first.files.store('old.png', PNG)).uri);
    await utimes(path, new Date(0), new Date(0));
    await first.files.saveVersion({ projectId: 'p1', json: projectWith(path), label: 'Autosave' });
    const [dir] = await readdir(join(root, 'data', 'versions'));
    const [file] = (await readdir(join(root, 'data', 'versions', dir))).filter((f) => f.endsWith('.gz'));
    await writeFile(join(root, 'data', 'versions', dir, file), 'damaged');
    await expect(start().files.removeStrayMedia()).rejects.toThrow();
    expect(await readFile(path)).toEqual(Buffer.from(PNG));
  });

  it('is no problem without any', async () => {
    expect(await start('empty').files.removeStrayMedia()).toEqual([]);
  });
});

describe('recovery and versions', () => {
  it('brings unsaved work back with its media', async () => {
    const first = start();
    const pic = await first.files.store('pic.png', PNG);
    const json = projectWith(fileURLToPath(pic.uri));
    await first.files.writeRecovery({ json, id: null, path: join(docs, 'never-opened.nexus') });
    const next = start();
    const r = (await next.files.readRecovery())!;
    expect(r.json).toBe(json);
    expect(r.path).toBeNull();
    expect(next.access.mayShow(fileURLToPath(pic.uri))).toBe(true);
    await next.files.clearRecovery();
    expect(await next.files.readRecovery()).toBeNull();
    await next.files.clearRecovery();
  });

  it('remembers which file recovered work belongs to', async () => {
    const first = start();
    answer = join(docs, 'film.nexus');
    await first.files.save({ json: projectWith(), path: null, name: 'film' });
    await first.files.writeRecovery({ json: projectWith(), id: answer, path: answer });
    const next = start();
    expect((await next.files.readRecovery())!.path).toBe(answer);
    asked = [];
    expect(await next.files.save({ json: projectWith(), path: answer, name: 'film' })).not.toBeNull();
    expect(asked).toEqual([]);
  });

  it('keeps versions of each project, named ones for good', async () => {
    const { files } = start();
    await files.saveVersion({ projectId: '../../p1', json: projectWith('/m/first.png'), label: 'Before the client call' });
    for (let i = 0; i < 53; i++) await files.saveVersion({ projectId: '../../p1', json: projectWith(`/m/${i}.png`), label: 'Autosave' });
    await files.saveVersion({ projectId: 'p2', json: projectWith(), label: 'Saved' });
    const list = await files.listVersions('../../p1');
    expect(list).toHaveLength(51);
    expect(list.at(-1)!.label).toBe('Before the client call');
    expect(list[0]).not.toHaveProperty('hash');
    expect(pathsIn((await files.loadVersion('../../p1', list[0].id))!)).toEqual(['/m/52.png']);
    expect(pathsIn((await files.loadVersion('../../p1', list.at(-1)!.id))!)).toEqual(['/m/first.png']);
    expect(await files.loadVersion('p2', list[0].id)).toBeNull();
    const dirs = await readdir(join(root, 'data', 'versions'));
    expect(dirs).toHaveLength(2);
    const counts = await Promise.all(dirs.map(async (d) => (await readdir(join(root, 'data', 'versions', d))).length));
    expect(counts.sort((a, b) => a - b)).toEqual([2, 52]);
    // a new start reads the same list
    expect(await start().files.listVersions('../../p1')).toEqual(list);
  });
});

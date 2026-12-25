import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { nearAll } from '../lib.mjs';
import { hasFfmpeg, png } from '../media.mjs';

const json = (file) => JSON.parse(readFileSync(file, 'utf8'));

/** Import files with the picker, as a person does. */
async function pick(app, ...files) {
  const before = await app.studio((s) => s.project().assets.length);
  const chooser = app.page.waitForEvent('filechooser');
  await app.menu('file', 'Import');
  await (await chooser).setFiles(files);
  await app.waitFor((s, n) => s.project().assets.length === n, before + files.length, 'the imported files');
  return app.studio((s, n) => s.project().assets.slice(n), before);
}

const place = async (app, asset) => {
  await app.studio((s, id) => void s.actions.addAssetLayer(id), asset.id);
  await app.settle();
};
const middle = async (app) => (await app.sample([[320, 180]]))[0];

export default {
  name: 'desktop files',
  tests: {
    'uses media in place, and a project can move with it': async (app) => {
      await app.blank({ width: 640, height: 360 });
      const dir = app.file('My film');
      mkdirSync(path.join(dir, 'pictures'), { recursive: true });
      const picture = path.join(dir, 'pictures', 'orange 100%.png');
      writeFileSync(picture, png(200, 100, [255, 128, 0]));
      const [asset] = await pick(app, picture);
      assert.ok(asset.uri.startsWith('file:///'), asset.uri);
      assert.deepEqual([asset.width, asset.height], [200, 100]);
      await place(app, asset);
      assert.deepEqual(await middle(app), [255, 128, 0, 255]);

      const file = path.join(dir, 'My film.nexus');
      await app.answer(file);
      await app.page.locator('[data-panel=viewer]').hover();
      await app.page.keyboard.press('Control+s');
      await app.waitFor((s) => !s.doc.dirty, null, 'the project to be saved');
      assert.equal(json(file).assets[0].uri, './pictures/orange%20100%25.png');
      assert.equal(json(file).name, 'My film');
      assert.ok(!readFileSync(file, 'utf8').includes(app.dir), 'no path of this computer in the file');
      await app.quit();

      const moved = app.file('Archive');
      renameSync(dir, moved);
      await app.launch([path.join(moved, 'My film.nexus')]);
      assert.deepEqual(await middle(app), [255, 128, 0, 255]);
      assert.deepEqual(await app.toasts(), []);
    },

    'says which media is missing, and takes a replacement': async (app) => {
      await app.blank({ width: 640, height: 360 });
      const picture = app.file('lost.png');
      writeFileSync(picture, png(200, 100, [255, 128, 0]));
      await place(app, (await pick(app, picture))[0]);
      const file = app.file('film.nexus');
      await app.answer(file);
      assert.ok(await app.studio((s) => s.projects.save()));
      rmSync(picture);
      app.allowErrors(/Failed to load resource|404/);
      await app.studio((s, f) => s.projects.open(f), file);
      await app.waitFor((s) => s.uiState().toasts.some((t) => t.text.includes('“lost.png” was not found')), null, 'the message');

      const other = app.file('found.png');
      writeFileSync(other, png(300, 100, [0, 128, 255]));
      const chooser = app.page.waitForEvent('filechooser');
      await app.page.locator('[data-asset]').first().click({ button: 'right' });
      await app.page.locator('.menu .menu-item', { hasText: 'Replace File' }).click();
      await (await chooser).setFiles(other);
      await app.waitFor((s) => s.project().assets[0].width === 300, null, 'the new file');
      await app.settle();
      assert.deepEqual(await middle(app), [0, 128, 255, 255]);
      assert.equal(await app.studio((s) => s.project().assets[0].name), 'lost.png', 'scripts still find it by its name');
    },

    'keeps generated media with the project, and collects everything into one folder': async (app) => {
      await app.blank({ width: 640, height: 360 });
      await app.page.evaluate(async (b64) => {
        const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
        const [id] = await window.studio.importFiles([new File([bytes], 'made here.png', { type: 'image/png' })]);
        window.studio.actions.addAssetLayer(id);
      }, png(200, 100, [10, 200, 90]).toString('base64'));
      await app.settle();
      assert.deepEqual(await middle(app), [10, 200, 90, 255]);
      const outside = app.file('elsewhere', 'photo.png');
      mkdirSync(path.dirname(outside));
      writeFileSync(outside, png(20, 10, [9, 9, 9]));
      await pick(app, outside);

      mkdirSync(app.file('work'));
      const file = app.file('work', 'film.nexus');
      await app.answer(file);
      assert.ok(await app.studio((s) => s.projects.save()));
      const [made, photo] = json(file).assets.map((a) => a.uri);
      assert.match(made, /^\.\/film%20media\/made%20here-[0-9a-f]{12}\.png$/);
      assert.ok(photo.startsWith('file:///'), 'files from elsewhere stay where they are');
      assert.equal(readdirSync(app.file('work', 'film media')).length, 1);

      mkdirSync(app.file('usb'));
      await app.answer(app.file('usb'));
      await app.menu('file', 'Collect Project and Media');
      await app.waitFor((s) => s.uiState().toasts.some((t) => t.text.startsWith('Exported')), null, 'the copy');
      const copy = app.file('usb', 'film');
      assert.deepEqual(readdirSync(copy).sort(), ['film.nexus', 'media']);
      assert.equal(readdirSync(path.join(copy, 'media')).length, 2);
      assert.ok(json(path.join(copy, 'film.nexus')).assets.every((a) => a.uri.startsWith('./media/')));
    },

    'opens the showreel, and saves it with its music': async (app) => {
      await app.menu('file', 'Open the Showreel');
      const opened = () => app.waitFor((s) => s.project().name.includes('howreel') && !s.uiState().dialogs.length, null, 'the film', 15000);
      await opened();
      assert.ok((await app.studio((s) => s.project().assets[0].uri)).startsWith('file:///'), 'the music is a file like imported media');
      const tiles = async () => {
        await app.time(5);
        return new Set((await app.sample([200, 600, 1000, 1400, 1800].flatMap((x) => [200, 540, 880].map((y) => [x, y])))).map(String));
      };
      assert.ok((await tiles()).size >= 4);

      mkdirSync(app.file('films'));
      const file = app.file('films', 'My showreel.nexus');
      await app.answer(file);
      assert.ok(await app.studio((s) => s.projects.save()));
      assert.match(json(file).assets[0].uri, /^\.\/My%20showreel%20media\/[^/]+\.mp3$/);
      await app.quit();
      await app.launch([file]);
      await opened();
      assert.ok((await tiles()).size >= 4);
      assert.deepEqual(await app.toasts(), []);
      assert.ok(await app.page.evaluate(async (url) => (await fetch(url)).ok, await app.studio((s) => s.assetUrl(s.project().assets[0]))), 'the music is there');
    },

    'plays video files from the disk and finds any moment in them': async (app) => {
      if (!hasFfmpeg) return;
      const clip = app.file('clip.mp4');
      // 24 seconds: red, then green from 8 s, blue from 16 s; large enough to be read in parts
      const color = (c) => ['-f', 'lavfi', '-t', '8', '-i', `color=${c}:s=640x360:r=30`];
      execFileSync('ffmpeg', ['-v', 'error', ...color('red'), ...color('0x00ff00'), ...color('blue'), '-f', 'lavfi', '-t', '24', '-i', 'sine=440', '-filter_complex', '[0][1][2]concat=n=3:v=1:a=0,noise=alls=6:allf=t[v]', '-map', '[v]', '-map', '3:a', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-g', '60', '-c:a', 'aac', clip]);
      await app.blank({ width: 640, height: 360, duration: 24 });
      const [asset] = await pick(app, clip);
      assert.equal(Math.round(asset.duration), 24);
      assert.ok(asset.hasAudio);
      await place(app, asset);
      for (const [t, rgb] of [[20, [0, 0, 255]], [2, [255, 0, 0]], [12.5, [0, 255, 0]], [23.5, [0, 0, 255]]]) {
        await app.time(t);
        nearAll((await middle(app)).slice(0, 3), rgb, 24, `colour at ${t} s`);
      }
    },

    'keeps versions of a project': async (app) => {
      await app.answer(app.file('film.nexus'));
      await app.studio((s) => s.projects.newProject({ name: 'film', skipConfirm: true }));
      assert.ok(await app.studio((s) => s.projects.save()));
      await app.studio((s) => void s.actions.addLayer('solid', { name: 'Later' }));
      assert.ok(await app.studio((s) => s.projects.save()));
      const id = await app.studio((s) => s.docState().fileId);
      const list = await app.page.evaluate((x) => window.nexus.invoke('version:list', x), id);
      assert.deepEqual(list.map((v) => v.label), ['Saved', 'Saved']);
      await app.studio((s, v) => s.projects.restoreVersion(v), list[1].id);
      assert.deepEqual(await app.studio((s) => s.editor.comp().layers.map((l) => l.name)), []);
      assert.ok(existsSync(app.file('app-data', 'versions')));
      // the start screen lists it
      assert.deepEqual((await app.page.evaluate(() => window.nexus.invoke('project:recent'))).map((p) => [p.name, !!p.thumbnail]), [['film', true]]);
    },
  },
};

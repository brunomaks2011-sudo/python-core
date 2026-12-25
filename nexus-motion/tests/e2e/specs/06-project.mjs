import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { nearAll } from '../lib.mjs';
import { png, read } from '../media.mjs';

/** A project with an imported image in the middle of the frame. */
async function withImage(app) {
  await app.blank({ width: 640, height: 360 });
  await app.page.evaluate(async (b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const s = window.studio;
    const [id] = await s.importFiles([new File([bytes], 'orange.png', { type: 'image/png' })]);
    s.actions.addAssetLayer(id);
  }, png(200, 100, [255, 128, 0]).toString('base64'));
  await app.settle();
  assert.deepEqual((await app.sample([[320, 180]]))[0], [255, 128, 0, 255], 'the imported image is drawn');
}

/** A project with three pictures, two compositions and a script; none of them is in use. */
async function withItems(app) {
  await app.blank({ width: 640, height: 360 });
  const pictures = [['red.png', [255, 0, 0]], ['green.png', [0, 255, 0]], ['blue.png', [0, 0, 255]]].map(([name, color]) => [name, png(64, 40, color).toString('base64')]);
  await app.page.evaluate(async (list) => {
    const s = window.studio;
    await s.importFiles(list.map(([name, b64]) => new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], name, { type: 'image/png' })));
    s.actions.newComposition({ name: 'Second', open: false });
  }, pictures);
  const panel = app.page.locator('[data-panel=project]');
  return { panel, item: (name) => panel.locator('[data-item]', { hasText: name }).first() };
}

/** Names of the items in every folder; '' holds those in none. */
const folders = (app) =>
  app.studio((s) => {
    const p = s.project();
    const inside = (id) => [...p.compositions, ...p.scripts, ...p.assets].filter((x) => (x.folder ?? null) === id).map((x) => x.name);
    return Object.fromEntries([['', inside(null)], ...p.folders.map((f) => [f.name, inside(f.id)])]);
  });

async function save(app, name) {
  await app.page.locator('[data-panel=viewer]').hover();
  await app.page.keyboard.press('Control+s');
  const input = app.page.locator('[data-testid=prompt-input]');
  await input.waitFor();
  await input.fill(name);
  await input.press('Enter');
  await app.waitFor((s) => s.doc.dirty === false && s.docState().fileId, null, 'the project to be saved');
}

export default {
  name: 'project',
  tests: {
    'files can be dropped anywhere in the window': async (app) => {
      const dir = mkdtempSync(path.join(tmpdir(), 'nexus-drop-'));
      try {
        const file = path.join(dir, 'spot.png');
        writeFileSync(file, png(20, 20, [255, 128, 0]));
        const state = () => app.studio((s) => [s.project().assets.length, s.editor.comp().layers.length]);
        const middleOf = async (sel) => {
          const b = await app.page.locator(sel).first().boundingBox();
          return [b.x + b.width / 2, b.y + b.height / 2];
        };
        const drop = async (sel, assets) => {
          await app.dropFrom({ files: [file] }, await middleOf(sel));
          await app.waitFor((s, n) => s.project().assets.length === n, assets, `the file on ${sel}`);
          await app.settle();
          return (await state())[1];
        };
        const layers = (await state())[1];
        // over panels and next to them it is imported, over the picture and the timeline it becomes a layer too
        assert.equal(await drop('[data-panel=inspector]', 1), layers);
        assert.equal(await drop('[data-testid=code-editor]', 2), layers);
        assert.equal(await drop('header', 3), layers);
        assert.equal(await drop('[data-panel=project] .panel-body', 4), layers);
        await app.time(1);
        assert.equal(await drop('.tl-left', 5), layers + 1);
        assert.equal(await app.studio((s) => s.editor.comp().layers.find((l) => l.type === 'image').inPoint), 1, 'at the playhead');
        assert.equal(await drop('[data-testid=viewer]', 6), layers + 2);

        // a question comes first, and links are not for the studio
        await app.studio((s) => s.ui.open({ id: 'settings' }));
        await app.dropFrom({ files: [file] }, [10, 400]);
        await app.page.keyboard.press('Escape');
        await app.dropFrom({ link: 'https://example.com/' }, await middleOf('header'));
        await app.page.waitForTimeout(300);
        assert.equal((await state())[0], 6);
        assert.ok(app.page.url().startsWith(app.url), 'the page is still the studio');

        // the welcome screen steps aside
        await app.studio((s) => s.ui.open({ id: 'welcome' }));
        await app.dropFrom({ files: [file] }, [800, 480]);
        await app.waitFor((s) => s.project().assets.length === 7 && !s.uiState().dialogs.length, null, 'the file on the welcome screen');
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },

    'saves a project with its media and reopens it after a restart': async (app) => {
      await withImage(app);
      await save(app, 'Orange film');
      assert.equal(await app.studio((s) => s.project().name), 'Orange film');
      await app.page.reload();
      await app.ready();
      const welcome = app.page.locator('[data-testid=dialog-welcome]');
      await welcome.waitFor();
      await app.shot('06-welcome');
      const thumbnail = await welcome.locator('button, .list-item', { hasText: 'Orange film' }).locator('img').first().evaluate(async (img) => {
        await img.decode();
        const c = Object.assign(document.createElement('canvas'), { width: img.naturalWidth, height: img.naturalHeight }).getContext('2d');
        c.drawImage(img, 0, 0);
        return [...c.getImageData(img.naturalWidth / 2, img.naturalHeight / 2, 1, 1).data];
      });
      nearAll(thumbnail, [255, 128, 0, 255], 6, 'its picture shows the project');
      await welcome.getByText('Orange film').click();
      await app.waitFor((s) => s.project().name === 'Orange film', null, 'the project to open');
      assert.equal((await app.layers())[0].type, 'image');
      assert.deepEqual((await app.sample([[320, 180]]))[0], [255, 128, 0, 255], 'media survives the restart');
      assert.equal(await app.studio((s) => s.doc.dirty), false);
    },

    'opens the showreel from the welcome screen': async (app) => {
      await app.page.reload();
      await app.ready();
      await app.page.click('[data-testid=welcome-showreel]');
      await app.waitFor((s) => s.project().name === 'Showreel' && !s.uiState().dialogs.length, null, 'the film', 15000);
      assert.deepEqual(
        await app.studio((s) => [s.doc.dirty, s.docState().fileId, s.editor.comp().name, s.project().compositions.length, s.project().assets[0].uri.slice(0, 6)]),
        [false, null, 'Showreel', 8, 'idb://'],
        'a project without a file, whose music is stored like imported media',
      );
      // tiles in several colors, from a nested composition
      await app.time(5);
      const colors = new Set((await app.sample([200, 600, 1000, 1400, 1800].flatMap((x) => [200, 540, 880].map((y) => [x, y])))).map(String));
      assert.ok(colors.size >= 4, [...colors].join(' '));
      // the code on display belongs to it, and what is changed there arrives in the film
      await app.studio(async (s) => {
        const style = s.project().scripts.find((x) => x.name === 'Style');
        s.actions.updateScript(style.id, { code: style.code.replace(/coral = "[^"]+"/, 'coral = "#123456"') });
        await s.scripts.runScene(s.project().scripts.find((x) => x.name === '01 Code').id);
        s.editor.openComp(s.project().compositions.find((c) => c.name === 'Showreel').id);
      });
      await app.time(3.99);
      assert.deepEqual((await app.sample([[960, 200]]))[0], [0x12, 0x34, 0x56, 255]);
      // saved copies do not replace each other
      const ids = [];
      for (const name of ['First', 'Second']) {
        await app.studio((s) => void (s.doc.markSaved(), s.projects.openShowreel()));
        await app.waitFor((s) => s.project().name === 'Showreel' && !s.docState().fileId && !s.doc.dirty, null, 'another copy');
        await app.studio((s) => s.actions.addLayer('null', { name: 'Mine' }));
        await save(app, name);
        ids.push(await app.studio((s) => s.docState().fileId));
      }
      assert.notEqual(ids[0], ids[1]);
    },

    'recovers unsaved work after a crash': async (app) => {
      await app.blank();
      await app.studio((s) => s.actions.addLayer('solid', { name: 'Precious' }));
      await app.studio((s) => s.projects.writeRecovery());
      // a crash: the page goes away without a chance to run its unload handlers
      const url = app.page.url();
      app.page.on('dialog', (d) => void d.accept().catch(() => {}));
      await app.page.goto('about:blank');
      await app.page.goto(url);
      const dialog = app.page.locator('[data-testid=dialog-recovery]');
      await dialog.waitFor({ timeout: 15000 });
      await dialog.getByRole('button', { name: 'Recover' }).click();
      await app.ready();
      await app.waitFor((s) => s.editor.comp()?.layers.some((l) => l.name === 'Precious'), null, 'the recovered layer');
      assert.equal(await app.studio((s) => s.doc.dirty), true, 'recovered work still needs saving');
    },

    'keeps versions and restores them as an undoable step': async (app) => {
      await app.blank();
      await app.studio((s) => s.actions.addLayer('solid', { name: 'First' }));
      await save(app, 'Versions');
      await app.studio((s) => s.run('edit.selectAll'));
      await app.studio((s) => s.run('edit.delete'));
      await app.studio((s) => s.actions.addLayer('solid', { name: 'Second' }));
      await app.page.keyboard.press('Control+s');
      await app.waitFor((s) => !s.doc.dirty, null, 'the second save');
      await app.studio((s) => s.run('file.versions'));
      const dialog = app.page.locator('[data-testid=dialog-versions]');
      await dialog.locator('.list-item').nth(1).waitFor();
      await dialog.locator('.list-item').last().getByRole('button', { name: 'Restore' }).click();
      await app.waitFor((s) => s.editor.comp().layers.map((l) => l.name).join() === 'First', null, 'the first version');
      await app.studio((s) => s.run('edit.undo'));
      assert.deepEqual((await app.layers()).map((l) => l.name), ['Second']);
    },

    'exports a self-contained project file and opens it elsewhere': async (app) => {
      await withImage(app);
      const download = app.page.waitForEvent('download');
      await app.studio((s) => s.run('file.exportProject'));
      const file = await (await download).path();
      const json = JSON.parse(read(file).toString('utf8'));
      assert.equal(json.format, 'nexus-motion');
      assert.ok(json.assets[0].uri.startsWith('data:image/png'), 'media is embedded');
      assert.doesNotMatch(read(file).toString('utf8'), /api[_-]?key|sk-ant/i, 'no credentials in project files');

      // wipe the stored media, then open the file through the picker
      await app.page.evaluate(() => new Promise((ok) => {
        const r = indexedDB.deleteDatabase('nexus-motion');
        r.onsuccess = r.onerror = r.onblocked = () => ok();
      }));
      const chooser = app.page.waitForEvent('filechooser');
      await app.studio((s) => void s.projects.openFile());
      await app.page.locator('[data-testid=dialog-unsaved] button', { hasText: 'Don’t Save' }).click();
      await (await chooser).setFiles({ name: 'film.nexus', mimeType: 'application/json', buffer: read(file) });
      await app.waitFor((s) => s.editor.comp().layers[0]?.type === 'image' && s.docState().past.length === 0, null, 'the opened project');
      assert.deepEqual((await app.sample([[320, 180]]))[0], [255, 128, 0, 255]);
      assert.match(await app.studio((s) => s.project().assets[0].uri), /^idb:/, 'its media is stored, and no part of the project any more');
      assert.equal(await app.studio((s) => s.doc.dirty), true, 'it is not stored in this browser yet');
    },

    'frees the storage of media that no project has any more': async (app) => {
      const stored = () => app.page.evaluate(() => new Promise((ok) => {
        const r = indexedDB.open('nexus-motion');
        r.onsuccess = () => {
          const keys = r.result.transaction('blobs').objectStore('blobs').getAllKeys();
          keys.onsuccess = () => (r.result.close(), ok(keys.result.length));
        };
      }));
      const restart = async () => {
        app.page.on('dialog', (d) => void d.accept().catch(() => {}));
        await app.page.reload();
        await app.ready();
      };
      await withImage(app);
      await save(app, 'Orange film');
      await restart();
      assert.equal(await stored(), 1, 'media of saved projects stays');

      // a second window, with work that is not saved, keeps the first one from tidying up
      const other = await app.page.context().newPage();
      await other.goto(app.page.url());
      await other.waitForFunction(() => window.studio?.engine);
      await other.evaluate(async (b64) => {
        const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
        await window.studio.importFiles([new File([bytes], 'unsaved.png', { type: 'image/png' })]);
      }, png(20, 20, [1, 2, 3]).toString('base64'));
      await restart();
      assert.equal(await stored(), 2);
      await other.close({ runBeforeUnload: false });

      // deleted from the list of recent projects
      const recent = app.page.locator('[data-testid=dialog-welcome]');
      await recent.locator('.list-item, .recent-item', { hasText: 'Orange film' }).first().hover();
      await recent.getByTitle(/Delete|Remove/).first().click();
      await app.page.click('[data-testid=confirm-ok]');
      await recent.getByText('Orange film').waitFor({ state: 'detached' });
      await restart();
      await app.page.waitForFunction(() => navigator.locks.query().then((l) => l.held.some((x) => x.mode === 'shared')));
      assert.equal(await stored(), 0, 'nothing refers to them any more');
    },

    'sorts compositions and files into folders': async (app) => {
      const { panel, item } = await withItems(app);
      await item('red.png').click();
      await item('blue.png').click({ modifiers: ['Shift'] });
      assert.equal(await app.studio((s) => s.editorState().selection.items.length), 3, 'Shift selects everything in between');
      await item('green.png').click({ modifiers: ['Control'] });
      await panel.locator('[data-testid=new-folder]').click();
      await app.page.fill('[data-testid=prompt-input]', 'Colors');
      await app.page.click('[data-testid=prompt-ok]');
      assert.deepEqual(await folders(app), { '': ['Main', 'Second', 'green.png'], Colors: ['red.png', 'blue.png'] });

      const folder = panel.locator('[data-folder]', { hasText: 'Colors' });
      await item('Second').dragTo(folder);
      assert.deepEqual((await folders(app)).Colors, ['Second', 'red.png', 'blue.png'], 'items are dropped into folders');
      await folder.locator('.list-item').first().click();
      assert.equal(await item('red.png').count(), 0, 'a closed folder hides its contents');
      await panel.locator('input').fill('blue');
      assert.equal(await item('blue.png').count(), 1, 'a search looks into closed folders');
      assert.equal(await item('Main').count(), 0);
      await panel.locator('input').fill('');

      await folder.locator('.list-item').first().click({ button: 'right' });
      await app.page.locator('.menu-item', { hasText: 'Remove Folder' }).click();
      assert.deepEqual(await folders(app), { '': ['Main', 'Second', 'red.png', 'green.png', 'blue.png'] }, 'nothing is lost with the folder');
    },

    'adds several files at once and deletes what was selected last': async (app) => {
      const { item } = await withItems(app);
      await item('red.png').click();
      await item('blue.png').click({ modifiers: ['Control'] });
      const steps = await app.studio((s) => s.docState().past.length);
      await item('red.png').dragTo(app.page.locator('[data-testid=viewer]'));
      assert.deepEqual((await app.layers()).map((l) => l.name), ['red', 'blue']);
      assert.equal(await app.studio((s) => s.docState().past.length), steps + 1, 'one step to undo');

      // a used file takes its layer along, so there is a question first
      await item('red.png').click();
      await app.page.keyboard.press('Delete');
      const dialog = app.page.locator('[data-testid=dialog-confirm]');
      await dialog.getByText('1 layer that uses it will be deleted too').waitFor();
      await app.page.click('[data-testid=confirm-ok]');
      await app.waitFor((s) => s.project().assets.length === 2, null, 'the file to go');
      assert.deepEqual((await app.layers()).map((l) => l.name), ['blue']);

      // in the timeline and in the viewer, Delete means the layer, also when it was selected before
      for (const click of [() => app.page.locator('.tl-row.layer', { hasText: 'blue' }).click(), async () => app.clickInViewer(await app.studio((s) => s.editor.comp().layers[0].transform.position.value))]) {
        await app.select('blue');
        await item('green.png').click();
        await click();
        await app.page.keyboard.press('Delete');
        assert.deepEqual(await app.layers(), []);
        assert.equal(await app.studio((s) => s.project().assets.length), 2, 'files stay');
        await app.studio((s) => s.run('edit.undo'));
      }

      await app.studio((s) => s.run('file.removeUnused'));
      assert.deepEqual(await app.studio((s) => s.project().assets.map((a) => a.name)), ['blue.png'], 'only files that nothing uses are removed');
      await app.studio((s) => s.run('edit.undo'));
      assert.equal(await app.studio((s) => s.project().assets.length), 2);
    },

    'asks what happens to the layers of a deleted script': async (app) => {
      await app.blank();
      const run = async () => {
        await app.studio(async (s) => {
          const id = s.actions.newScript('scene', { name: 'Boxes', code: 'scene.create("rect", { name: "A" }); scene.create("rect", { name: "B" });' });
          await s.scripts.runScene(id);
        });
        await app.waitFor((s) => s.editor.comp().layers.length === 2, null, 'the layers of the script');
        await app.page.locator('[data-panel=project] [data-script]').click();
        await app.page.keyboard.press('Delete');
        await app.page.locator('[data-testid=dialog-confirm]').waitFor();
      };
      await run();
      await app.page.click('[data-testid=confirm-other]');
      await app.waitFor((s) => s.project().scripts.length === 0, null, 'the script to go');
      assert.deepEqual(await app.studio((s) => s.editor.comp().layers.map((l) => l.script ?? null)), [null, null], 'the layers stay and are ordinary ones');

      await app.blank();
      await run();
      await app.page.click('[data-testid=confirm-ok]');
      await app.waitFor((s) => s.project().scripts.length === 0, null, 'the script to go');
      assert.deepEqual(await app.layers(), []);
    },

    'rejects files that are not projects': async (app) => {
      const before = await app.studio((s) => s.project().id);
      await app.page.evaluate(() => window.studio.importFiles([new File(['{"hello": 1}'], 'broken.nexus', { type: 'application/json' })]));
      await app.waitFor((s) => s.uiState().toasts.some((t) => t.kind === 'error'), null, 'an error message');
      assert.equal(await app.studio((s) => s.project().id), before, 'the open project is untouched');
    },
  },
};

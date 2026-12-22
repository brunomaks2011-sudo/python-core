import assert from 'node:assert/strict';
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
    'saves a project with its media and reopens it after a restart': async (app) => {
      await withImage(app);
      await save(app, 'Orange film');
      assert.equal(await app.studio((s) => s.project().name), 'Orange film');
      await app.page.reload();
      await app.ready();
      const welcome = app.page.locator('[data-testid=dialog-welcome]');
      await welcome.waitFor();
      await app.shot('06-welcome');
      await welcome.getByText('Orange film').click();
      await app.waitFor((s) => s.project().name === 'Orange film', null, 'the project to open');
      assert.equal((await app.layers())[0].type, 'image');
      assert.deepEqual((await app.sample([[320, 180]]))[0], [255, 128, 0, 255], 'media survives the restart');
      assert.equal(await app.studio((s) => s.doc.dirty), false);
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
    },

    'rejects files that are not projects': async (app) => {
      const before = await app.studio((s) => s.project().id);
      await app.page.evaluate(() => window.studio.importFiles([new File(['{"hello": 1}'], 'broken.nexus', { type: 'application/json' })]));
      await app.waitFor((s) => s.uiState().toasts.some((t) => t.kind === 'error'), null, 'an error message');
      assert.equal(await app.studio((s) => s.project().id), before, 'the open project is untouched');
    },
  },
};

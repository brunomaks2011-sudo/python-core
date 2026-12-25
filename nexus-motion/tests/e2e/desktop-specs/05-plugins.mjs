import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const json = (file) => JSON.parse(readFileSync(file, 'utf8'));
const confirm = (app) => app.page.getByTestId('confirm-ok').click();
const middle = async (app) => (await app.sample([[320, 180]]))[0];
const effects = (app) => app.studio((s) => s.effectTypes());

const PAINT = `export default definePlugin({
  id: "test.paint", name: "Paint", version: "1.0.0",
  effects: { flat: { name: "Flat Color", category: "Plugins", glsl: "vec4 effect(vec2 uv) { return vec4(0.0, 0.0, 1.0, 1.0) * sampleTexture(uv).a; }" } },
});`;

export default {
  name: 'desktop plugins',
  tests: {
    'a plugin that is dropped on the window stays, and projects carry it': async (app) => {
      await app.blank({ width: 640, height: 360 });
      await app.studio((s) => s.actions.addLayer('shape', { name: 'Box', props: { shape: 'rect', size: [300, 200], fill: '#ff0000' } }));
      writeFileSync(app.file('paint.js'), PAINT);
      const panel = await app.page.locator('[data-panel=inspector]').boundingBox();
      await app.dropFrom({ files: [app.file('paint.js')] }, [panel.x + 100, panel.y + 200]);
      await app.page.locator('[role=dialog]').getByText('Install Paint?').waitFor();
      await confirm(app);
      await app.waitFor((s) => s.effectTypes().includes('test.paint/flat'), null, 'the effect');
      await app.studio((s) => s.actions.addEffect('test.paint/flat', [s.editor.comp().layers[0].id]));
      assert.deepEqual(await middle(app), [0, 0, 255, 255]);
      const film = app.file('Film.nexus');
      await app.answer(film);
      assert.ok(await app.studio((s) => s.projects.save()));
      assert.deepEqual(Object.keys(json(film).plugins), ['test.paint']);

      // it is there again in another project after a restart
      await app.quit();
      await app.launch();
      await app.blank();
      assert.ok((await effects(app)).includes('test.paint/flat'), 'installed for all projects');

      // without it, the project uses its own copy
      await app.menu('Window', 'Plugins');
      await app.page.locator('[data-copy="library:test.paint"] [data-testid=plugin-more]').click();
      await app.page.locator('.menu .menu-item', { hasText: 'Remove' }).click();
      await confirm(app);
      await app.waitFor((s) => !s.effectTypes().includes('test.paint/flat'), null, 'the plugin to go');
      await app.answer(film);
      await app.studio((s) => s.projects.openFile());
      await app.waitFor((s) => s.project().name === 'Film', null, 'the project');
      await app.waitFor((s) => s.effectTypes().includes('test.paint/flat'), null, 'the copy in the project');
      assert.deepEqual(await middle(app), [0, 0, 255, 255]);
    },

    'tools of plugins read files that are dropped and write files where they are told': async (app) => {
      await app.blank({ duration: 5 });
      const srt = '1\n00:00:00,500 --> 00:00:02,000\nHello there\n\n2\n00:00:02,500 --> 00:00:04,000\nTwo\nlines\n';
      writeFileSync(app.file('film.srt'), srt);
      await app.dropFrom({ files: [app.file('film.srt')] }, [500, 12]);
      await app.page.locator('[role=dialog]').getByText('Add Subtitles?').waitFor();
      await confirm(app);
      await app.page.getByTestId('tool-run').click();
      await app.waitFor((s) => s.editor.comp().layers.length === 3, null, 'the subtitles');
      await app.answer(app.file('again.srt'));
      await app.page.click('[data-menu=plugins]');
      await app.page.locator('.menu .menu-item', { hasText: 'Subtitles' }).first().hover();
      await app.page.locator('.menu .menu-item', { hasText: 'Export' }).first().click();
      const run = app.page.getByTestId('tool-run');
      if (await run.waitFor({ timeout: 1000 }).then(() => true, () => false)) await run.click();
      const end = Date.now() + 8000;
      while (!existsSync(app.file('again.srt')) && Date.now() < end) await app.page.waitForTimeout(100);
      assert.equal(readFileSync(app.file('again.srt'), 'utf8').trim(), srt.trim());
    },
  },
};

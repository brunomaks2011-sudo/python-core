import assert from 'node:assert/strict';

const panel = (app) => app.page.locator('[data-panel=docs]');
const title = (app) => panel(app).locator('article h1').textContent();
const atPage = (app, name) => app.waitFor((_, name) => document.querySelector('[data-panel=docs] article h1')?.textContent === name, name, `the page ${name}`);
/** The first heading that can be seen below the toolbar. */
const heading = (app) =>
  app.studio(() => {
    const top = document.querySelector('.docs').getBoundingClientRect().top;
    return [...document.querySelectorAll('.docs [data-slug]')].find((h) => h.getBoundingClientRect().top >= top - 1)?.textContent;
  });

export default {
  name: 'documentation',
  tests: {
    'opens with F1, follows links and finds the way back': async (app) => {
      await app.page.keyboard.press('F1');
      await atPage(app, 'User guide');
      // a link to a place on another page
      await panel(app).locator('a', { hasText: 'Text' }).first().click();
      await app.waitFor(() => document.querySelector('.docs').scrollTop > 500, null, 'the section to be shown');
      assert.equal(await heading(app), 'Text');
      await panel(app).locator('a', { hasText: /^Plugin SDK$/ }).last().click();
      await atPage(app, 'Plugin SDK');
      await panel(app).getByTitle('Back', { exact: true }).click();
      await atPage(app, 'User guide');
      await app.waitFor(() => document.querySelector('.docs').scrollTop > 500, null, 'the place where the reader was');
      // links to the web are left to the browser, in a tab of their own
      await app.menu('Help', 'Guides', 'Software and Fonts');
      await atPage(app, 'Software and fonts');
      const web = panel(app).locator('a', { hasText: 'PixiJS' }).first();
      assert.equal(await web.getAttribute('target'), '_blank');
      assert.match(await web.getAttribute('href'), /^https:/);
    },

    'finds words in all pages': async (app) => {
      await app.studio((s) => s.run('help.docs'));
      await atPage(app, 'User guide');
      const search = app.page.getByTestId('docs-search');
      await search.fill('mask matte');
      const hits = panel(app).locator('.docs-hits button');
      await hits.first().waitFor();
      assert.ok((await hits.count()) > 1);
      await hits.filter({ hasText: 'Groups, parents, masks and mattes' }).click();
      await atPage(app, 'Scripting');
      assert.equal(await heading(app), 'Groups, parents, masks and mattes');
      assert.equal(await search.inputValue(), '');
      await search.fill('xylophone');
      await panel(app).getByText('Nothing found').waitFor();
    },

    'tries an example, and opens another as a macro': async (app) => {
      await app.studio((s) => (s.run('help.docs'), s.openDocs('SCRIPTING.md')));
      await atPage(app, 'Scripting');
      const before = await app.studio((s) => s.docState().past.length);
      const examples = panel(app).locator('.snippet');
      await examples.first().getByRole('button', { name: 'Try It' }).click();
      const made = await app.waitFor((s) => {
        const c = s.editor.comp();
        return c.name === 'A first scene' && { layers: c.layers.length, script: s.project().scripts.some((x) => x.name === 'A first scene' && x.compositionId === c.id) };
      });
      assert.deepEqual(made, { layers: 1, script: true });
      assert.equal(await app.studio((s) => s.docState().past.length), before + 1, 'one step to undo');
      await app.studio((s) => s.run('edit.undo'));
      assert.equal(await app.studio((s) => s.project().compositions.length), 1);
      await examples.getByRole('button', { name: 'Open as Macro' }).first().click();
      assert.equal(await app.studio((s) => s.project().scripts.at(-1).kind), 'macro');
      // what needs a file of the reader can only be copied
      const sound = examples.filter({ hasText: 'audio(' });
      assert.ok((await sound.count()) > 0);
      assert.equal(await sound.getByRole('button', { name: 'Try It' }).count(), 0);
    },

    'the code panel and the welcome screen lead to their guides': async (app) => {
      await app.page.getByTitle('API reference').click();
      await app.page.getByTestId('api-guide').click();
      await atPage(app, 'Scripting');
      await panel(app).locator('select').first().selectOption('GUIDE.md');
      await atPage(app, 'User guide');
      await app.page.reload();
      await app.ready();
      await app.page.getByTestId('welcome-guide').click();
      await atPage(app, 'User guide');
      assert.equal(await app.page.locator('.dialog').count(), 0);
    },

    'lists the software in the app with its licenses': async (app) => {
      await app.menu('Help', 'About NEXUS MOTION');
      await app.page.getByTestId('licenses').click();
      const list = app.page.getByTestId('license-list');
      await list.waitFor();
      assert.ok((await list.locator('button').count()) > 40);
      await list.getByRole('button', { name: 'mediabunny' }).click();
      await list.getByText('Mozilla Public License Version 2.0').first().waitFor();
      // the way to the documentation closes the settings
      await app.page.locator('.dialog').getByRole('button', { name: 'Documentation' }).click();
      await atPage(app, 'User guide');
      assert.equal(await app.page.locator('.dialog').count(), 0);
    },
  },
};

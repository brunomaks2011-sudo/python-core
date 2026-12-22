import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';

/** Something that makes the project worth saving. */
const change = (app, name = 'Box') => app.studio((s, n) => void s.actions.addLayer('solid', { name: n }), name);

export default {
  name: 'desktop shell',
  tests: {
    'runs the studio without Node, network or generated code': async (app) => {
      app.allowErrors(/Refused to|Failed to load resource|Fetch API cannot load|Not allowed to load|violates the following Content Security/);
      const r = await app.page.evaluate(async () => {
        const later = (fn) => new Promise((done) => setTimeout(async () => done(await Promise.resolve().then(fn).then(String, (e) => `refused: ${e.name}`)), 0));
        return {
          origin: location.origin,
          globals: ['require', 'process', 'module', 'Buffer', 'ipcRenderer'].filter((k) => k in window),
          bridge: Object.keys(window.nexus).sort(),
          eval: await later(() => new Function('return 1')()),
          web: await later(() => fetch('https://example.com/')),
          file: await later(() => fetch('file:///etc/passwd')),
          media: await later(() => fetch(`nexus-asset://local/${encodeURIComponent('file:///etc/passwd')}`).then((x) => x.status)),
          outside: await later(() => fetch('app://studio/%2e%2e/%2e%2e/%2e%2e/package.json').then((x) => x.status)),
          channel: await later(() => window.nexus.invoke('shell:run', 'ls')),
          project: await later(() => window.nexus.invoke('project:load', '/etc/hosts.nexus').catch((e) => e.message)),
          output: await later(() => window.nexus.invoke('output:open', '/tmp/x.mp4').catch((e) => e.message)),
          asset: await later(() => window.nexus.invoke('asset:register', '/etc/hosts').catch((e) => e.message)),
          reveal: await later(() => window.nexus.invoke('shell:reveal', '/etc/hosts').catch((e) => e.message)),
          location: await later(() => navigator.permissions.query({ name: 'geolocation' }).then((p) => p.state)),
          popup: window.open('https://example.com/x') === null,
        };
      });
      assert.equal(r.origin, 'app://studio');
      assert.deepEqual(r.globals, []);
      assert.deepEqual(r.bridge, ['invoke', 'on', 'pathForFile', 'platform', 'send', 'version']);
      assert.equal(r.eval, 'refused: EvalError');
      assert.match(r.web, /^refused/);
      assert.match(r.file, /^refused/);
      assert.equal(r.media, '403');
      assert.equal(r.outside, '404');
      assert.match(r.channel, /^refused/);
      assert.match(r.project, /File ▸ Open/);
      assert.match(r.output, /Choose where to save/);
      assert.match(r.asset, /File ▸ Import/);
      assert.match(r.reveal, /does not belong/);
      assert.equal(r.location, 'denied');
      assert.ok(r.popup, 'no second window');
      await app.shot('desktop-start');
    },

    'keeps the page where it is, and asks before opening a link': async (app) => {
      await app.main(({ shell }) => {
        globalThis.opened = [];
        shell.openExternal = async (u) => void globalThis.opened.push(u);
      });
      const url = app.page.url();
      await app.page.evaluate(() => void (location.href = 'https://example.com/'));
      await app.page.waitForTimeout(300);
      assert.equal(app.page.url(), url);
      await app.answer(1, 0);
      await app.page.evaluate(() => void window.open('https://evil.example/?data=1'));
      await app.page.evaluate(() => void window.open('https://example.org/docs'));
      await app.page.evaluate(() => void window.open('https://platform.openai.com/api-keys'));
      await app.page.evaluate(() => void window.open('file:///etc/passwd'));
      await app.page.waitForTimeout(300);
      assert.deepEqual((await app.main(() => globalThis.opened)).sort(), ['https://example.org/docs', 'https://platform.openai.com/api-keys']);
      assert.match((await app.asked())[0].message, /evil\.example/);
      app.allowErrors(/Not allowed to load local resource/);
    },

    'asks before closing with unsaved work': async (app) => {
      await change(app);
      await app.main(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
      const dialog = app.page.locator('[data-testid=dialog-unsaved]');
      await dialog.waitFor();
      // asking twice does not open it twice, and "Cancel" really cancels
      await app.main(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
      await dialog.getByRole('button', { name: 'Cancel' }).click();
      await app.page.waitForTimeout(200);
      assert.equal(await dialog.count(), 0);

      const file = app.file('film.nexus');
      await app.answer(file);
      const ended = app.quit();
      await dialog.getByRole('button', { name: 'Save', exact: true }).click();
      assert.equal(await ended, 0);
      assert.ok(existsSync(file));
      await app.launch();
      assert.equal(await app.page.locator('[data-testid=dialog-recovery]').count(), 0, 'nothing to recover');
    },

    'closes at once when nothing is unsaved, and forgets what was dropped': async (app) => {
      assert.equal(await app.quit(), 0);
      await app.launch();
      await app.page.keyboard.press('Escape');
      await change(app);
      await app.studio((s) => s.projects.writeRecovery());
      const ended = app.quit();
      await app.page.locator('[data-testid=dialog-unsaved]').getByRole('button', { name: 'Don’t Save' }).click();
      assert.equal(await ended, 0);
      assert.ok(!existsSync(app.file('app-data', 'recovery.nexus')));
    },

    'offers unsaved work after a crash': async (app) => {
      await app.studio((s) => s.projects.newProject({ name: 'Long night', skipConfirm: true }));
      await change(app, 'Precious');
      await app.studio((s) => s.projects.writeRecovery());
      await app.kill();
      await app.launch([], { ready: false });
      const dialog = app.page.locator('[data-testid=dialog-recovery]');
      await dialog.waitFor({ timeout: 20000 });
      await app.page.keyboard.press('Escape');
      await dialog.getByRole('button', { name: 'Recover' }).click();
      await app.ready();
      assert.deepEqual(await app.studio((s) => [s.project().name, s.editor.comp().layers.map((l) => l.name), s.doc.dirty]), ['Long night', ['Precious'], true]);
    },

    'comes back when the page crashes': async (app) => {
      await change(app, 'Precious');
      await app.studio((s) => s.projects.writeRecovery());
      await app.answer(0);
      await app.main(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.forcefullyCrashRenderer());
      const end = Date.now() + 25000;
      let text = '';
      while (Date.now() < end && !text.includes('Recover unsaved work')) {
        await new Promise((r) => setTimeout(r, 300));
        text = await app.main(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.executeJavaScript('document.body.innerText').catch(() => ''));
      }
      assert.match(text, /Recover unsaved work/);
      assert.equal((await app.asked())[0].message, 'The studio stopped unexpectedly');
      app.errors.length = 0;
    },

    'opens projects from the file manager, also in the running app': async (app) => {
      const save = async (name) => {
        await app.studio((s, n) => s.projects.newProject({ name: n, skipConfirm: true }), name);
        const path = app.file(`${name}.nexus`);
        await app.answer(path);
        assert.ok(await app.studio((s) => s.projects.save()));
        return path;
      };
      const [one, two] = [await save('One'), await save('Two')];
      await app.quit();
      await app.launch([one]);
      assert.equal(await app.studio((s) => s.project().name), 'One');
      assert.match(await app.main(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getTitle()), /^One/);

      // a second start hands its file over and ends
      const p = app.electron.process();
      const second = spawn(p.spawnfile, [...p.spawnargs.slice(1).filter((a) => !a.startsWith('--inspect') && !a.startsWith('--remote-debugging') && a !== one), two], { env: { ...process.env, NEXUS_DATA_DIR: app.data }, stdio: 'ignore' });
      assert.equal(await new Promise((done) => second.once('exit', done)), 0);
      await app.waitFor((s) => s.project().name === 'Two', null, 'the second project');
      assert.equal(await app.main(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), 1);
    },

    'remembers its window': async (app) => {
      await app.main(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setBounds({ x: 40, y: 50, width: 1210, height: 803 }));
      await app.page.waitForTimeout(600);
      await app.quit();
      await app.launch();
      const b = await app.main(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getNormalBounds());
      assert.deepEqual([b.width, b.height], [1210, 803]);
    },

    'refuses a damaged project file': async (app) => {
      await writeFile(app.file('bad.nexus'), 'not json');
      const before = await app.studio((s) => s.project().id);
      await app.answer(app.file('bad.nexus'));
      await app.studio((s) => s.projects.openFile());
      assert.ok((await app.toasts()).some((t) => /damaged/.test(t)));
      assert.equal(await app.studio((s) => s.project().id), before);
    },
  },
};

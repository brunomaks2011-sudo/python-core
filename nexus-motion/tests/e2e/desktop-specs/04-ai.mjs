import assert from 'node:assert/strict';
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { png } from '../media.mjs';
import { mockAI } from '../mockAI.mjs';

const KEY = 'test-key-that-must-stay-private';

const SCENE = `Here it is.

\`\`\`js
// title: Dot
scene.background("#101018");
scene.create("circle", { name: "Dot", x: 320, y: 180, radius: 40, color: "#ff0000" });
\`\`\`
`;

/** Everything the page can reach without debugging tools. */
const pageMemory = (app) =>
  app.page.evaluate(async () => JSON.stringify([window.studio.ai.connect.useConnect?.getState?.() ?? null, window.studio.docState(), window.studio.uiState(), { ...localStorage }, await window.nexus.invoke('secrets:status', ['NEXUS_COMPATIBLE_API_KEY', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY'])], (_k, v) => (typeof v === 'function' ? undefined : v)));

const filesIn = (dir) => readdirSync(dir, { recursive: true }).map((f) => path.join(dir, f)).filter((f) => lstatSync(f).isFile());

async function openHub(app) {
  await app.blank({ width: 640, height: 360, duration: 2 });
  await app.panel('AI Hub');
}
async function askScene(app, text) {
  await app.page.click('[data-hub-tab=scene]');
  await app.page.fill('[data-testid=prompt-scene]', text);
  await app.page.keyboard.press('Enter');
  await app.waitFor((s) => !s.ai.threads.thread('scene').running && s.ai.threads.thread('scene').entries.length > 0, null, 'the answer', 25000);
  return app.studio((s) => {
    const e = s.ai.threads.thread('scene').entries.at(-1);
    return { state: e.state, error: e.error };
  });
}

/** A test that starts the app again with an AI server. */
const withAI = (env, fn) => async (app) => {
  const ai = await mockAI();
  try {
    await app.quit();
    app.env = env(ai);
    await app.launch();
    await app.page.keyboard.press('Escape');
    await fn(app, ai);
  } finally {
    ai.close();
  }
};

export default {
  name: 'desktop ai',
  tests: {
    'uses a key from the environment that the page never sees': withAI(
      (ai) => ({ NEXUS_COMPATIBLE_BASE_URL: ai.url, NEXUS_COMPATIBLE_API_KEY: KEY }),
      async (app, ai) => {
        await openHub(app);
        ai.reply(SCENE);
        assert.deepEqual(await askScene(app, 'a red dot'), { state: 'done', error: null });
        assert.equal(ai.requests[0].auth, `Bearer ${KEY}`);
        await app.settle();
        assert.deepEqual((await app.sample([[320, 180]]))[0], [255, 0, 0, 255]);
        assert.ok(!(await pageMemory(app)).includes(KEY));

        ai.image(png(64, 64, [0, 90, 255]));
        await app.studio((s) => s.ai.connect.choose('image', { provider: 'compatible', model: 'mock-image' }));
        await app.page.click('[data-hub-tab=asset]');
        await app.page.fill('[data-testid=prompt-asset]', 'a blue tile');
        await app.page.click('[data-testid=generate-asset]');
        await app.page.locator('[data-job=done]').waitFor({ timeout: 20000 });
        const uri = await app.studio((s) => s.project().assets.find((a) => a.origin === 'ai').uri);
        assert.ok(uri.startsWith('file:///'), 'generated files are on the disk');
        for (const f of filesIn(app.data)) assert.ok(!readFileSync(f).includes(KEY), `no key in ${f}`);
      },
    ),

    'asks before it talks to a server someone typed in, once': withAI(
      () => ({}),
      async (app, ai) => {
        await openHub(app);
        const save = (url) => app.studio((s, u) => s.ai.connect.saveCompatible({ baseUrl: u, model: 'mock-coder' }), url);
        await app.answer(1);
        assert.match(await save(ai.url), /was not allowed/);
        assert.match((await app.asked())[0].message, /Use the AI server at 127\.0\.0\.1:\d+\?/);
        ai.reply(SCENE);
        // without permission a request does not leave the computer
        const refused = await app.page.evaluate((url) => window.nexus.invoke('ai:fetch', { id: 'x', provider: 'compatible', url: `${url}/models`, method: 'GET', headers: {}, body: null }), ai.url);
        assert.equal(refused.error.code, 'host_not_allowed');
        assert.equal(ai.visits.length, 0);

        await app.answer(0);
        assert.equal(await save(ai.url), null);
        assert.equal((await askScene(app, 'a red dot')).state, 'done');
        assert.equal(ai.requests[0].auth, null, 'no key was entered');

        await app.studio((s) => s.projects.newProject({ skipConfirm: true }));
        await app.quit();
        await app.launch();
        await app.waitFor((s) => s.ai.connect.isReady('compatible'), null, 'the server to be remembered');
        assert.deepEqual(await app.asked(), [], 'without asking again');
      },
    ),

    'stops a request in the main process': withAI(
      (ai) => ({ NEXUS_COMPATIBLE_BASE_URL: ai.url }),
      async (app, ai) => {
        await openHub(app);
        ai.reply({ text: 'half an answer', hold: true });
        await app.page.click('[data-hub-tab=scene]');
        await app.page.fill('[data-testid=prompt-scene]', 'something long');
        await app.page.keyboard.press('Enter');
        await app.waitFor((s) => /half an/.test(s.ai.threads.thread('scene').entries.at(-1)?.text ?? ''), null, 'the first words');
        await app.studio((s) => s.ai.chat.stop('scene'));
        const end = Date.now() + 5000;
        while (!ai.requests[0].aborted && Date.now() < end) await app.page.waitForTimeout(50);
        assert.ok(ai.requests[0].aborted, 'the server noticed it');
      },
    ),

    'takes a key and does not write it down unprotected': withAI(
      (ai) => ({ NEXUS_COMPATIBLE_BASE_URL: ai.url }),
      async (app, ai) => {
        await app.studio((s) => s.ui.open({ id: 'settings', tab: 'ai' }));
        const card = app.page.locator('[data-provider=compatible]');
        const field = card.locator('[data-testid=key-compatible]');
        await field.fill(KEY);
        await field.press('Enter');
        await app.waitFor(() => window.nexus.invoke('secrets:status', ['NEXUS_COMPATIBLE_API_KEY']).then(([s]) => s.set), null, 'the key to be taken');
        assert.equal(await field.inputValue(), '');
        const [status] = await app.page.evaluate(() => window.nexus.invoke('secrets:status', ['NEXUS_COMPATIBLE_API_KEY']));
        assert.ok(['keychain', 'session'].includes(status.source), status.source);
        assert.deepEqual(Object.keys(status).sort(), ['name', 'set', 'source']);
        assert.ok(!(await pageMemory(app)).includes(KEY));
        for (const f of filesIn(app.data)) assert.ok(!readFileSync(f).includes(KEY), `no key in ${f}`);
        // it goes to the server it was entered for: the studio asks for the models to check it
        await card.getByText('Connected').waitFor();
        assert.deepEqual(ai.visits.at(-1), ['/models', `Bearer ${KEY}`]);
        await card.getByRole('button', { name: 'Remove' }).click();
        await app.waitFor(() => window.nexus.invoke('secrets:status', ['NEXUS_COMPATIBLE_API_KEY']).then(([s]) => !s.set), null, 'the key to be removed');
      },
    ),
  },
};

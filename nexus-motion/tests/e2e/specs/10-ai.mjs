import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { near } from '../lib.mjs';
import { hasFfmpeg, png } from '../media.mjs';
import { mockAI } from '../mockAI.mjs';

const js = (code, before = 'Here it is.', after = '') => `${before}\n\n\`\`\`js\n${code}\n\`\`\`\n${after}`;
const glsl = (code) => `Here is the shader.\n\n\`\`\`glsl\n${code}\n\`\`\``;

const DOT = `// title: Moving dot
scene.background("#101018");
const dot = scene.create("circle", { name: "Dot", x: 100, y: 180, radius: 40, color: "#ff0000" });
animate(dot, { x: 540, duration: 2, easing: "linear" });`;

/** A test with a connected AI service. */
const withAI = (fn) => async (app) => {
  const ai = await mockAI();
  try {
    await app.blank({ width: 640, height: 360, duration: 4 });
    await app.studio((s, url) => s.ai.connect.saveCompatible({ baseUrl: url, model: 'mock-coder' }), ai.url);
    await app.panel('AI Hub');
    await fn(app, ai);
  } finally {
    ai.close();
  }
};

const write = async (app, mode, text) => {
  await app.page.click(`[data-hub-tab=${mode}]`);
  await app.page.fill(`[data-testid=prompt-${mode}]`, text);
  await app.page.keyboard.press('Enter');
};

const settled = (app, mode) => app.waitFor((s, m) => !s.ai.threads.thread(m).running && s.ai.threads.thread(m).entries.length > 0, mode, `the ${mode} answer`, 25000);

/** Send a request like a person and wait for the end of the answer. */
async function ask(app, mode, text) {
  await write(app, mode, text);
  await settled(app, mode);
  await app.settle();
  return app.studio((s, m) => {
    const e = s.ai.threads.thread(m).entries.at(-1);
    return { state: e.state, text: e.text, fixes: e.fixes, error: e.error, result: e.result && { ...e.result, frames: e.result.frames?.length, undo: undefined } };
  }, mode);
}

const scripts = (app) => app.studio((s) => s.project().scripts.map(({ id, name, kind, code, origin }) => ({ id, name, kind, code, origin })));

export default {
  name: 'ai',
  tests: {
    'connects a service and turns a prompt into an editable scene': async (app) => {
      const ai = await mockAI();
      try {
        const { page } = app;
        await app.blank({ width: 640, height: 360, duration: 4 });
        await app.panel('AI Hub');
        await page.click('[data-testid=connect-service]');
        await page.fill('[data-testid=compatible-url]', ai.url);
        await page.fill('[data-testid=compatible-model]', 'mock-coder');
        await page.click('[data-testid=compatible-save]');
        await page.fill('[data-testid=key-compatible]', 'sk-test-4711');
        await page.keyboard.press('Enter');
        await app.waitFor((s) => s.ai.connect.useConnect.getState().keys.compatible === 'session', null, 'the key');
        await page.keyboard.press('Escape');

        const before = (await scripts(app)).length;
        ai.reply(js(DOT, 'A dot crosses the picture.', 'Change `duration` to make it slower.'));
        const answer = await ask(app, 'scene', 'A red dot moves from left to right');
        assert.equal(answer.state, 'done');
        assert.equal(ai.requests[0].auth, 'Bearer sk-test-4711', 'the key goes to the service');
        assert.match(ai.requests[0].text, /A red dot moves from left to right/);
        assert.match(ai.requests[0].system, /scene\.create/, 'the model knows the scripting API');

        const dot = await app.layer('Dot');
        assert.equal(dot.transform.positionX.keyframes.length, 2, 'ordinary keyframes');
        const made = (await scripts(app)).at(-1);
        assert.deepEqual([made.name, made.kind, made.origin], ['Moving dot', 'scene', 'ai']);
        await app.time(1);
        const [px] = await app.sample([[320, 180]]);
        assert.ok(px[0] > 230 && px[1] < 30, `the dot is half way after one second (${px})`);

        // the key is nowhere but in memory
        const stored = await app.page.evaluate(async () => {
          const all = [JSON.stringify(window.studio.project()), JSON.stringify({ ...localStorage }), JSON.stringify({ ...sessionStorage })];
          for (const { name } of await indexedDB.databases()) {
            const db = await new Promise((ok, no) => Object.assign(indexedDB.open(name), { onsuccess: (e) => ok(e.target.result), onerror: no }));
            for (const store of db.objectStoreNames) all.push(JSON.stringify(await new Promise((ok, no) => Object.assign(db.transaction(store).objectStore(store).getAll(), { onsuccess: (e) => ok(e.target.result), onerror: no }))));
            db.close();
          }
          return all.join('\n');
        });
        assert.ok(stored.includes(ai.url), 'the address is remembered');
        assert.ok(!stored.includes('sk-test-4711'), 'the key is not stored');

        // the whole scene is one step
        await app.studio((s) => s.run('edit.undo'));
        assert.equal((await app.layers()).length, 0);
        assert.equal((await scripts(app)).length, before);
        await app.studio((s) => s.run('edit.redo'));
        await app.layer('Dot');
      } finally {
        ai.close();
      }
    },

    'sends errors back to the model until the scene works': withAI(async (app, ai) => {
      ai.reply(js('const dot = scene.create("circle", { x: 320, y: 180, radius: 60 });\nanimate(dot, { wobble: 4, duration: 1 });'), js('scene.create("nothing", {});'), js(DOT));
      const answer = await ask(app, 'scene', 'A dot');
      assert.equal(answer.state, 'done');
      assert.equal(ai.requests.length, 3);
      assert.match(ai.requests[1].text, /wobble/, 'the message');
      assert.match(ai.requests[1].text, /line 2/i, 'the line');
      assert.equal(ai.requests[2].body.messages.length, 6, 'the conversation goes on');
      assert.equal(answer.fixes.length, 2);
      assert.equal(await app.page.locator('.msg.assistant .step', { hasText: 'wobble' }).count(), 1, 'people see what was corrected');
      assert.deepEqual((await app.layers()).map((l) => l.name), ['Dot'], 'nothing is left of the failed attempts');
    }),

    'keeps a script that never worked, for repair by hand': withAI(async (app, ai) => {
      const broken = 'scene.create("circle", { x: 320, y: 180, radius: 60 });\nnowhere();';
      ai.reply(js(broken), js(broken), js(broken));
      const answer = await ask(app, 'scene', 'A dot');
      assert.equal(answer.state, 'failed');
      assert.equal((await app.layers()).length, 0, 'the project is untouched');
      await app.page.locator('[data-result=broken] button').first().click();
      assert.match((await scripts(app)).at(-1).code, /nowhere\(\)/);
    }),

    'follow-up changes keep what was edited by hand': withAI(async (app, ai) => {
      ai.reply(js(DOT), js(DOT.replace('#ff0000', '#00ff00').replace('duration: 2', 'duration: 3')));
      await ask(app, 'scene', 'A red dot');
      const id = (await app.layer('Dot')).id;
      await app.studio((s, l) => s.actions.setProp([l], 'transform.opacity', 0.5), id);
      const answer = await ask(app, 'scene', 'Make it green and slower');
      assert.equal(answer.state, 'done');
      const messages = ai.requests[1].body.messages;
      assert.deepEqual(messages.map((m) => m.role), ['system', 'user', 'assistant', 'user'], 'the same conversation');
      assert.ok(!ai.requests[1].text.includes('scene.create'), 'code the model wrote itself is not sent twice');
      const dot = await app.layer('Dot');
      assert.equal(dot.id, id, 'the same layer');
      assert.equal(dot.props.fill.value, '#00ff00');
      assert.equal(dot.transform.opacity.value, 0.5, 'the edit survives');
      assert.equal((await app.layers()).length, 1);
    }),

    'animates the selected layers with ordinary keyframes': withAI(async (app, ai) => {
      await app.studio((s) => {
        s.actions.addLayer('shape', { name: 'Box', transform: { position: [320, 180] }, props: { shape: 'rect', size: [80, 80], fill: '#ffffff' } });
        s.actions.addLayer('shape', { name: 'Other', transform: { position: [100, 180] }, props: { shape: 'rect', size: [40, 40], fill: '#ffffff' } });
      });
      await app.select('Box');
      // the first answer does nothing, which is a mistake as well
      ai.reply(js('const x = selection.length;'), js('// title: Turn around\nanimate(selection, { rotation: 360, duration: 2 });'));
      const answer = await ask(app, 'animation', 'Turn it once');
      assert.equal(answer.state, 'done', JSON.stringify(answer.error));
      assert.match(ai.requests[0].text, /"Box"/, 'the model knows what is selected');
      assert.match(ai.requests[1].text, /changed nothing/);
      assert.deepEqual((await app.layer('Box')).transform.rotation.keyframes.map((k) => [k.time, k.value]), [[0, 0], [2, 360]]);
      assert.equal((await app.layer('Other')).transform.rotation.keyframes, undefined);
      await app.studio((s) => s.run('edit.undo'));
      assert.equal((await app.layer('Box')).transform.rotation.keyframes, undefined, 'one step');
    }),

    'writes effects whose settings can be keyframed': withAI(async (app, ai) => {
      app.allowErrors(/shader|GLSL|compile/i);
      await app.studio((s) => s.actions.addLayer('shape', { name: 'Box', transform: { position: [320, 180] }, props: { shape: 'rect', size: [200, 200], fill: '#ffffff' } }));
      await app.select('Box');
      const good = '// title: Tint\nuniform vec3 uTint; // @param label="Tint" type=color default=#0000FF\nuniform float uMix; // @param label="Mix" min=0 max=1 default=1\nvec4 effect(vec2 uv) {\n  vec4 c = sampleTexture(uv);\n  return vec4(mix(c.rgb, uTint * c.a, uMix), c.a);\n}';
      ai.reply(glsl(good.replace('return vec4', 'return vec5')), glsl(good));
      const answer = await ask(app, 'effect', 'Tint it blue');
      assert.equal(answer.state, 'done', JSON.stringify(answer.error));
      assert.equal(ai.requests.length, 2);
      assert.match(ai.requests[1].text, /vec5/, 'the compiler message goes back');
      const box = await app.layer('Box');
      assert.deepEqual([box.effects.length, box.effects[0].name], [1, 'Tint']);
      assert.equal(box.effects[0].params.uMix.value, 1);
      let [px] = await app.sample([[320, 180]]);
      assert.ok(px[2] > 230 && px[0] < 20, `blue (${px})`);
      const path = `effects.${box.effects[0].id}.uMix`;
      await app.studio((s, [id, p]) => {
        s.actions.toggleStopwatch(id, p);
        s.editor.setTime(1);
        s.actions.setProp([id], p, 0);
      }, [box.id, path]);
      [px] = await app.sample([[320, 180]]);
      assert.ok(px[0] > 230, `white again after a second (${px})`);

      // without a selection, a picture becomes a layer of its own
      await app.studio((s) => s.editor.selectLayers([]));
      await app.studio((s) => s.ai.chat.detach('effect'));
      ai.reply(glsl('// title: Wall\n// place: back\nvoid mainImage(out vec4 fragColor, in vec2 fragCoord) { fragColor = vec4(1.0, 0.5, 0.0, 1.0); }'));
      await ask(app, 'effect', 'An orange wall behind everything');
      assert.deepEqual((await app.layers()).map((l) => [l.name, l.type]), [['Box', 'shape'], ['Wall', 'shader']]);
      [px] = await app.sample([[20, 20]]);
      assert.ok(px[0] > 230 && px[1] > 110 && px[1] < 145 && px[2] < 20, `orange (${px})`);
    }),

    'proposes code changes, which are applied after a look at them': withAI(async (app, ai) => {
      const { page } = app;
      const id = await app.studio((s, code) => {
        const sid = s.actions.newScript('scene', { name: 'Dot scene', code, live: true });
        s.editor.openTab(sid);
        return sid;
      }, DOT);
      await app.studio((s, sid) => s.scripts.runScene(sid), id);
      const changed = DOT.replace('radius: 40', 'radius: 90');
      ai.reply(js(`// file: Dot scene\n${changed}`, 'The dot is larger now.'));
      const answer = await ask(app, 'code', 'Make the dot larger');
      assert.equal(answer.state, 'done', JSON.stringify(answer.error));
      assert.match(ai.requests[0].text, /radius: 40/, 'the open file goes along');
      const code = async () => (await scripts(app)).find((s) => s.id === id).code;
      assert.equal(await code(), DOT, 'nothing changes by itself');
      await page.click('[data-testid=review-change]');
      await page.locator('.diff-host .line-insert').first().waitFor();
      await app.shot('10-ai-diff');
      await page.click('[data-testid=diff-apply]');
      await app.waitFor((s) => s.editor.comp().layers.find((l) => l.name === 'Dot')?.props.size.value[0] === 180, null, 'the larger dot');
      assert.equal((await code()).trim(), changed.trim());
      await app.studio((s) => s.run('edit.undo'));
      assert.equal(await code(), DOT, 'undo brings the old code back');
    }),

    'repairs a failing script from the code editor': withAI(async (app, ai) => {
      const { page } = app;
      const broken = 'const dot = scene.create("circle", { name: "Dot", x: 100, y: 180, radius: 40 });\nanimat(dot, { x: 540, duration: 2 });';
      await app.studio(async (s, code) => {
        const sid = s.actions.newScript('scene', { name: 'Dot scene', code, live: false });
        s.editor.openTab(sid);
        await s.scripts.runScene(sid);
      }, broken);
      ai.reply(js(`// file: Dot scene\n${broken.replace('animat(', 'animate(')}`, '`animat` is a typing mistake.'));
      await page.click('[data-testid=fix-with-ai]');
      await settled(app, 'code');
      assert.match(ai.requests[0].text, /animat is not defined/, 'the error goes along');
      await page.click('[data-testid=apply-change]');
      await app.studio((s) => s.scripts.runScene(s.project().scripts.at(-1).id));
      assert.equal((await app.layer('Dot')).transform.positionX.keyframes.length, 2);
    }),

    'stops a request and gives the prompt back': withAI(async (app, ai) => {
      ai.reply({ text: 'I am thinking about a very long', hold: true });
      await write(app, 'scene', 'Something enormous');
      await app.page.locator('.msg.assistant', { hasText: 'very long' }).waitFor();
      await app.page.click('[data-testid=ai-stop]');
      await settled(app, 'scene');
      assert.equal(await app.page.inputValue('[data-testid=prompt-scene]'), 'Something enormous');
      for (let i = 0; i < 40 && !ai.requests[0].aborted; i++) await app.page.waitForTimeout(50);
      assert.ok(ai.requests[0].aborted, 'the service is told to stop');
      // and the conversation is still usable
      ai.reply(js(DOT));
      assert.equal((await ask(app, 'scene', 'A dot')).state, 'done');
      assert.equal(ai.requests[1].body.messages.length, 2, 'the stopped exchange is forgotten');
    }),

    'explains a rejected key and tries again': withAI(async (app, ai) => {
      app.allowErrors(/401|Unauthorized/);
      ai.reply({ status: 401, error: 'Incorrect API key provided' });
      const answer = await ask(app, 'scene', 'A dot');
      assert.equal(answer.state, 'failed');
      const note = app.page.locator('[data-testid=ai-error]');
      assert.match(await note.innerText(), /key/i);
      ai.reply(js(DOT));
      await note.locator('button').first().click();
      await settled(app, 'scene');
      await app.layer('Dot');
    }),

    'generates pictures as project files and places them': withAI(async (app, ai) => {
      const { page } = app;
      ai.image(png(64, 64, [255, 0, 255]));
      await page.click('[data-hub-tab=asset]');
      await page.fill('[data-testid=prompt-asset]', 'A magenta square');
      await page.click('[data-testid=generate-asset]');
      await page.locator('[data-job=done]').waitFor({ timeout: 20000 });
      assert.match(ai.requests.at(-1).text, /A magenta square/);
      const asset = await app.studio((s) => s.project().assets.at(-1));
      assert.deepEqual([asset.kind, asset.origin, asset.width, asset.ai.prompt], ['image', 'ai', 64, 'A magenta square']);
      await page.click('[data-testid=place-asset]');
      await app.settle();
      const [px] = await app.sample([[320, 180]]);
      assert.ok(px[0] > 230 && px[1] < 25 && px[2] > 230, `the picture is in the composition (${px})`);
      // it can also be dragged there. A browser would hand the picture over as a file from outside
      const drop = { targetPosition: { x: 200, y: 150 } };
      const viewer = page.locator('[data-testid=viewer]');
      await page.locator('.job-media img').dragTo(viewer, drop);
      await page.locator('.job-asset .ellipsis').dragTo(viewer, drop);
      const [layers, assets] = await app.studio((s) => [s.editor.comp().layers.map((l) => l.source?.assetId), s.project().assets.length]);
      assert.deepEqual(layers, [asset.id, asset.id, asset.id]);
      assert.equal(assets, 1, 'nothing was imported');
    }),

    'cleans drawings written by a model': withAI(async (app, ai) => {
      const { page } = app;
      // the browser reports the handlers it refuses to attach while the drawing is read
      app.allowErrors(/inline event handler/);
      const strange = [];
      page.on('request', (r) => r.url().includes('evil.example') && strange.push(r.url()));
      ai.reply(`\`\`\`svg
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 100 100" onload="window.hacked = 1">
  <style>@import url(https://evil.example/a.css); @\\69mport "https://evil.example/b.css"; .a { fill: u\\72l(https://evil.example/c.svg#x) } circle { fill: #00ff00 }</style>
  <script>window.hacked = 1</script>
  <foreignObject width="100" height="100"><iframe xmlns="http://www.w3.org/1999/xhtml" src="javascript:parent.hacked = 1"/></foreignObject>
  <image href="https://evil.example/d.png" width="10" height="10"/>
  <a xlink:href="javascript:alert(1)"><text>x</text></a>
  <use href="https://evil.example/e.svg#x"/>
  <circle cx="50" cy="50" r="50" onclick="window.hacked = 1" style="filter: url(https://evil.example/f.svg#x)"/>
</svg>
\`\`\``);
      await page.click('[data-hub-tab=asset]');
      await page.click('[data-preset=vector]');
      await page.fill('[data-testid=prompt-asset]', 'A green circle');
      await page.click('[data-testid=generate-asset]');
      await page.locator('[data-job=done]').waitFor({ timeout: 20000 });
      const svg = await page.evaluate(async () => {
        const url = await window.studio.assetUrl(window.studio.project().assets.at(-1));
        return (await fetch(url)).text();
      });
      assert.ok(svg.includes('<circle'), svg);
      for (const bad of ['evil', 'script', 'hacked', 'foreignObject', 'iframe', '<image', 'import', 'onload', 'onclick', '\\']) assert.ok(!svg.toLowerCase().includes(bad.toLowerCase()), `no ${bad} in ${svg}`);
      await page.click('[data-testid=place-asset]');
      await app.settle();
      const [px] = await app.sample([[320, 180]]);
      assert.ok(px[1] > 230 && px[0] < 25, `the drawing itself is there (${px})`);
      assert.deepEqual(strange, [], 'nothing is loaded from elsewhere');
      assert.equal(await page.evaluate(() => window.hacked), undefined);
    }),

    'waits for a video from a service behind the local server': async (app) => {
      if (!hasFfmpeg) return;
      const { page } = app;
      const file = path.join(os.tmpdir(), `nexus-ai-${process.pid}.webm`);
      execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=0x00ff00:s=320x180:r=24:d=1', '-c:v', 'libvpx', file]);
      const clip = readFileSync(file);
      rmSync(file);
      const calls = [];
      await page.route('**/__nexus/ai/**', async (route) => {
        const r = route.request();
        const what = new URL(r.url()).pathname.split('/').pop();
        if (what === 'status') return route.fulfill({ json: { version: 1, providers: { runway: 'env' }, compatibleBaseUrl: null } });
        const headers = r.headers();
        const url = new URL(decodeURIComponent(headers['x-nexus-url']));
        calls.push(`${what} ${headers['x-nexus-method'] ?? 'GET'} ${url.pathname}`);
        assert.equal(headers['x-nexus-key'], undefined, 'the page has no key to send');
        if (what === 'download') return route.fulfill({ body: clip, contentType: 'video/webm' });
        if (url.pathname === '/v1/text_to_video') return route.fulfill({ json: { id: 'task-1' } });
        if (url.pathname === '/v1/tasks/task-1') return route.fulfill({ json: { id: 'task-1', status: 'SUCCEEDED', output: ['https://files.example/clip.webm'] } });
        return route.fulfill({ status: 404, json: { error: 'Not found' } });
      });
      app.allowErrors(/404/);
      await page.reload();
      await app.start();
      await app.blank({ width: 640, height: 360, duration: 4 });
      await app.panel('AI Hub');
      await page.click('[data-hub-tab=video]');
      await page.fill('[data-testid=prompt-video]', 'A green wall');
      await page.click('[data-testid=generate-video]');
      await page.locator('[data-job=done]').waitFor({ timeout: 30000 });
      assert.ok(calls.includes('request POST /v1/text_to_video'), calls.join(', '));
      const asset = await app.studio((s) => s.project().assets.at(-1));
      assert.deepEqual([asset.kind, asset.origin, asset.width, asset.ai.provider], ['video', 'ai', 320, 'runway']);
      await page.click('[data-testid=place-asset]');
      await app.settle();
      const [px] = await app.sample([[320, 180]]);
      assert.ok(px[1] > 200 && px[0] < 60, `the clip plays in the composition (${px})`);
      near(await app.studio((s) => s.editor.comp().layers[0].transform.scale.value[0]), 2, 0.01, 'it covers the frame');
    },

    'writes plugins, which have to work before they are proposed': withAI(async (app, ai) => {
      const plugin = (line) => `// new: Paint kit (plugin)
export default definePlugin({
  id: "paint.kit", name: "Paint kit", version: "1.0.0",
  effects: { green: { name: "Green", category: "Color", glsl: \`
vec4 effect(vec2 uv) {
  ${line}
}\` } },
});`;
      ai.reply(js(plugin('retrun vec4(0.0, 1.0, 0.0, 1.0);'), 'Paints a layer green.'));
      ai.reply(js(plugin('return vec4(0.0, 1.0, 0.0, 1.0);'), 'Corrected.'));
      const answer = await ask(app, 'code', 'Make a plugin with an effect that paints layers green');
      assert.equal(answer.state, 'done', JSON.stringify(answer.error));
      assert.equal(ai.requests.length, 2);
      assert.match(ai.requests[1].text, /effects\.green: /, 'the mistake in the shader is reported');
      assert.match(ai.requests[1].text, /retrun vec4/, 'with its line');
      await app.page.click('[data-testid=apply-change]');
      await app.waitFor((s) => s.effectTypes().includes('paint.kit/green'), null, 'the effect of the plugin');
      assert.equal((await scripts(app)).at(-1).kind, 'plugin');
    }),

    'ready-made scenes have settings outside their code': async (app) => {
      const { page } = app;
      await app.blank({ width: 640, height: 360, duration: 4 });
      await app.panel('AI Hub');
      await page.click('[data-template=title-reveal]');
      await app.waitFor((s) => s.editor.comp().layers.length > 2, null, 'the title');
      await app.studio((s) => s.editor.selectLayers([]));
      await app.panel('Properties');
      const field = page.locator('[data-control=headline] input');
      await field.fill('CHANGED');
      await field.press('Enter');
      const says = (text) => app.waitFor((s, t) => s.editor.comp().layers.find((l) => l.name === 'Headline')?.props.text.value === t, text, `the headline ${text}`);
      await says('CHANGED');
      // other changes of the code leave it alone, a new value in the code wins
      const edit = (from, to) =>
        app.studio((s, [a, b]) => {
          const x = s.project().scripts.at(-1);
          s.actions.updateScript(x.id, { code: x.code.replace(a, b) });
          s.scripts.codeChanged(x.id);
        }, [from, to]);
      await edit('subtitle: "Motion graphics, written in code"', 'subtitle: "Below"');
      await app.waitFor((s) => s.editor.comp().layers.find((l) => l.name === 'Subtitle').props.text.value === 'Below', null, 'the subtitle');
      await says('CHANGED');
      await edit('headline: "NEXUS MOTION"', 'headline: "FROM CODE"');
      await says('FROM CODE');
      assert.equal(await field.inputValue(), 'FROM CODE');
    },

    'builds ready-made scenes without any service': async (app) => {
      const { page } = app;
      await app.blank({ width: 1280, height: 720, duration: 4 });
      await app.panel('AI Hub');
      await page.click('[data-template=title-reveal]');
      await app.waitFor((s) => s.editor.comp().layers.length > 2, null, 'the title');
      await app.time(2.5);
      assert.ok((await app.coverage()) > 0.05);
      assert.equal((await scripts(app)).at(-1).origin, 'template');
      // a second one gets a composition of its own
      const comp = await app.studio((s) => s.editor.comp().id);
      await page.click('[data-template=countdown]');
      await app.waitFor((s, id) => s.editor.comp().id !== id && s.editor.comp().layers.length > 5, comp, 'the countdown');
      await app.studio((s) => s.run('edit.undo'));
      assert.equal(await app.studio((s) => s.project().compositions.length), 1);
    },
  },
};

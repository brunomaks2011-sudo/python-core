import assert from 'node:assert/strict';
import { unzipSync } from 'fflate';
import { near } from '../lib.mjs';
import { read } from '../media.mjs';

/** Start writing a plugin, the way the panel offers it, and wait until it is in use. */
async function newPlugin(app) {
  await app.menu('Window', 'Plugins');
  await app.page.click('[data-testid=plugin-new]');
  await app.waitFor((s) => s.plugins.state().active.length === 1, null, 'the new plugin');
}

/** Change the code of the plugin that is being written. */
const editPlugin = (app, from, to) =>
  app.studio(
    (s, [a, b]) => {
      const script = s.project().scripts.find((x) => x.kind === 'plugin');
      if (!script.code.includes(a)) throw new Error(`the plugin has no ${a}`);
      s.doc.apply('Edit', (p) => {
        const x = p.scripts.find((y) => y.id === script.id);
        x.code = x.code.replace(a, b);
      });
    },
    [from, to],
  );

/** An item of the Plugins menu: name of the plugin, then of the thing it adds. */
async function pluginMenu(app, plugin, item) {
  await app.page.click('[data-menu=plugins]');
  await app.page.locator('.menu .menu-item', { hasText: plugin }).first().hover();
  await app.page.locator('.menu .menu-item', { hasText: item }).first().click();
}

const drop = (app, name, text) =>
  app.page.evaluate(([n, t]) => void window.studio.importFiles([new File([t], n, { type: '' })]), [name, text]);

const confirm = (app) => app.page.click('[data-testid=confirm-ok]');

/** Type a number into a field that is dragged or clicked. */
async function type(app, row, value) {
  await row.locator('.num').first().click();
  await row.locator('.num input').fill(String(value));
  await app.page.keyboard.press('Enter');
}

const SMALL = (version, color) => `export default definePlugin({
  id: "test.paint", name: "Paint", version: "${version}", description: "Paints things.",
  effects: { flat: { name: "Flat Color", category: "Plugins", glsl: \`
uniform float uAmount; // @param label="Amount" min=0 max=1 default=1
vec4 effect(vec2 uv) { vec4 c = sampleTexture(uv); return mix(c, vec4(${color}, 1.0) * c.a, uAmount); }\` } },
});`;

/** Choose a file in "Install from file…". */
async function installFile(app, code) {
  const chooser = app.page.waitForEvent('filechooser');
  await app.page.click('[data-testid=plugin-install]');
  await (await chooser).setFiles({ name: 'paint.js', mimeType: 'text/javascript', buffer: Buffer.from(code) });
}

const square = (app) =>
  app.studio((s) => s.actions.addLayer('shape', { name: 'Box', transform: { position: [320, 160] }, props: { shape: 'rect', size: [200, 200], fill: '#ffffff' } }));

export default {
  name: 'plugins',
  tests: {
    'a new plugin adds layers whose settings are in the panels': async (app) => {
      await app.blank();
      await newPlugin(app);
      await pluginMenu(app, 'My Plugin', 'New Burst');
      await app.waitFor((s) => s.editor.comp().layers.length === 13, null, 'a group with twelve dots');
      assert.equal(await app.page.locator('.tl-row.layer').count(), 1, 'the group is closed in the timeline');
      const count = app.page.locator('[data-control=count]');
      await type(app, count, 20);
      await app.waitFor((s) => s.editor.comp().layers.length === 21, null, 'twenty dots');
      // dragging runs the script again and again, and is one step
      const steps = await app.studio((s) => s.docState().past.length);
      const at = await app.page.locator('[data-control=radius] .num').boundingBox();
      await app.drag([at.x + 10, at.y + 8], [at.x + 110, at.y + 8], { steps: 12 });
      const radius = await app.waitFor((s) => s.project().scripts.find((x) => x.controls?.length)?.controls.find((c) => c.key === 'radius').value, null, 'another radius');
      assert.ok(radius > 300, `radius ${radius}`);
      await app.waitFor((s, r) => s.editor.comp().layers.some((l) => Math.abs((l.transform.position.keyframes?.at(-1).value[0] ?? 0) - r) < 0.01), radius, 'the dots to go that far');
      assert.equal(await app.studio((s) => s.docState().past.length), steps + 1, 'one undo step');
      await app.studio((s) => s.run('edit.undo'));
      assert.equal((await app.layers()).length, 21, 'only the radius is undone');
    },

    'a tool asks for its settings and is one step to undo': async (app) => {
      await app.blank();
      await newPlugin(app);
      await app.studio((s) => {
        for (const name of ['A', 'B', 'C']) s.actions.addLayer('shape', { name });
        s.editor.selectLayers([]);
      });
      await app.page.click('[data-menu=plugins]');
      await app.page.locator('.menu .menu-item', { hasText: 'My Plugin' }).first().hover();
      assert.ok(await app.page.locator('.menu .menu-item.disabled, .menu .menu-item:disabled', { hasText: 'Cascade Layers' }).count(), 'it needs selected layers');
      await app.page.keyboard.press('Escape');
      await app.studio((s) => s.editor.selectLayers(s.editor.comp().layers.map((l) => l.id)));
      await pluginMenu(app, 'My Plugin', 'Cascade Layers');
      const dialog = app.page.locator('[data-testid=dialog-plugin-tool]');
      await type(app, dialog.locator('[data-param=step]'), 0.5);
      await dialog.locator('[data-testid=tool-run]').click();
      const starts = await app.waitFor((s) => {
        const t = s.editor.comp().layers.map((l) => l.startTime);
        return t.some(Boolean) && t;
      }, null, 'the layers to move');
      assert.deepEqual([...starts].sort(), [0, 0.5, 1]);
      assert.match((await app.toasts()).join(), /3 layers, 0\.5 s apart/);
      await app.studio((s) => s.run('edit.undo'));
      assert.deepEqual(await app.studio((s) => s.editor.comp().layers.map((l) => l.startTime)), [0, 0, 0]);
      // it asks with the same settings again
      await pluginMenu(app, 'My Plugin', 'Cascade Layers');
      assert.match(await dialog.locator('[data-param=step]').innerText(), /0\.5/);
    },

    'an effect changes with its code, and mistakes leave the last one that worked': async (app) => {
      app.allowErrors(/./);
      await app.blank({ width: 640, height: 320 });
      await square(app);
      await newPlugin(app);
      await app.select('Box');
      await app.panel('Effects & Presets');
      await app.page.fill('[data-testid=fx-search]', 'stripes');
      await app.page.locator('[data-effect="my.plugin/stripes"]').dblclick();
      // stripes of 24 px from the top edge at 60: bright, then half as bright
      const rows = () => app.sample([66, 78, 90, 102].map((y) => [320, y])).then((px) => px.map(([r]) => r));
      const [a, b, c, d] = await rows();
      assert.ok(a > 245 && b < 140 && c > 245 && d < 140, `stripes (${[a, b, c, d]})`);
      await type(app, app.page.locator('[data-fx="my.plugin/stripes"] .prop-row').first(), 60);
      assert.ok(Math.min(...(await rows()).slice(0, 2)) > 245, 'wide stripes');
      await editPlugin(app, 'step(0.5, fract(y / uSize))', '1.0');
      await app.waitFor(async (s) => {
        const c2 = await s.engine.exactFrame(0);
        const x = document.createElement('canvas').getContext('2d');
        x.drawImage(c2, -c2.width / 2, -(66 / 320) * c2.height);
        return x.getImageData(0, 0, 1, 1).data[0] < 140;
      }, null, 'the new shader');
      await editPlugin(app, 'definePlugin({', 'definePlugin({ oops oops');
      await app.waitFor((s) => s.plugins.state().copies.some((x) => x.error), null, 'the error');
      assert.ok((await rows())[0] < 140, 'the effect goes on working');
      await app.menu('Window', 'Plugins');
      await app.page.locator('[data-panel=plugins] .card-head').first().click();
      assert.match(await app.page.locator('[data-panel=plugins]').innerText(), /Syntax error|Unexpected/i);
    },

    'a mistake in a shader is shown at its line in the plugin': async (app) => {
      app.allowErrors(/./);
      await app.blank();
      await newPlugin(app);
      await editPlugin(app, 'float y = uv.y', 'flaot y = uv.y');
      const error = await app.waitFor((s) => s.plugins.state().copies.find((x) => x.from === 'script')?.error, null, 'the mistake');
      const code = await app.studio((s) => s.project().scripts.find((x) => x.kind === 'plugin').code);
      assert.match(error.message, /^effects\.stripes: /);
      assert.equal(code.split('\n')[error.line - 1].trim(), 'flaot y = uv.y * uResolution.y;');
      await app.page.click('[data-testid=show-problem]');
      await app.page.locator('[data-testid=code-editor] .squiggly-error').first().waitFor();
      assert.ok(await app.studio((s) => s.effectTypes().includes('my.plugin/stripes')), 'the last one that worked stays');
      await editPlugin(app, 'flaot y', 'float y');
      await app.waitFor((s) => s.plugins.state().copies.every((x) => !x.error), null, 'the mistake to go');
    },

    'effects and layers of plugins are in what is rendered': async (app) => {
      await app.blank({ width: 320, height: 160, fps: 10, duration: 0.5 });
      await app.menu('Window', 'Plugins');
      await installFile(app, SMALL('1.0.0', '0.0, 1.0, 0.0'));
      await confirm(app);
      await app.waitFor((s) => s.effectTypes().includes('test.paint/flat'), null, 'the effect');
      await app.studio((s) => {
        const id = s.actions.addLayer('shape', { name: 'Box', transform: { position: [160, 80] }, props: { shape: 'rect', size: [100, 100], fill: '#ffffff' } });
        s.actions.addEffect('test.paint/flat', [id]);
      });
      const download = app.page.waitForEvent('download', { timeout: 45000 });
      await app.studio(async (s) => {
        const comp = s.editor.comp();
        await s.render.renderJob(s.render.addJob(comp.id, { ...s.render.defaultSettings(comp.id), format: 'png-sequence', transparent: true }, 'frames.zip'));
      });
      const files = unzipSync(read(await (await download).path()));
      assert.equal(Object.keys(files).length, 5);
      const [inside, outside] = await app.page.evaluate(async (b64) => {
        const picture = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
        const c = new OffscreenCanvas(picture.width, picture.height).getContext('2d');
        c.drawImage(picture, 0, 0);
        return [[160, 80], [20, 80]].map(([x, y]) => [...c.getImageData(x, y, 1, 1).data]);
      }, Buffer.from(Object.values(files)[2]).toString('base64'));
      assert.deepEqual([inside, outside[3]], [[0, 255, 0, 255], 0]);
    },

    'plugins are installed from files, replaced, switched off and removed': async (app) => {
      app.allowErrors(/./);
      await app.blank({ width: 640, height: 320 });
      await square(app);
      await app.menu('Window', 'Plugins');
      await installFile(app, 'export default definePlugin({ id: "Not an id" });');
      await app.waitFor((s) => s.uiState().toasts.some((t) => t.kind === 'error'), null, 'a refusal');
      await installFile(app, SMALL('1.0.0', '1.0, 0.0, 0.0'));
      const dialog = app.page.locator('[role=dialog]');
      await dialog.waitFor();
      assert.match(await dialog.innerText(), /Install Paint\?[\s\S]*adds 1 effect[\s\S]*Paints things\.[\s\S]*sandbox/);
      await confirm(app);
      await app.waitFor((s) => s.effectTypes().includes('test.paint/flat'), null, 'the effect');
      await app.studio((s) => s.actions.addEffect('test.paint/flat', [s.editor.comp().layers[0].id]));
      const color = async () => (await app.sample([[320, 160]]))[0].slice(0, 3);
      assert.deepEqual(await color(), [255, 0, 0]);

      await installFile(app, SMALL('2.0.0', '0.0, 0.0, 1.0'));
      await dialog.waitFor();
      assert.match(await dialog.innerText(), /Replace Paint\?[\s\S]*takes the place of version 1\.0\.0/);
      await confirm(app);
      await app.waitFor((s) => s.plugins.state().active[0]?.manifest.version === '2.0.0', null, 'version 2');
      assert.deepEqual(await color(), [0, 0, 255], 'the layer looks like the new version');

      // the project keeps what it uses, another one has to do without
      const card = app.page.locator('[data-copy="library:test.paint"]');
      await card.locator('[title="Switch off"]').click();
      await app.waitFor((s) => s.plugins.state().copies.some((c) => c.key === 'library:test.paint' && !c.enabled), null, 'the switch');
      assert.deepEqual(await color(), [0, 0, 255], 'it goes on with the copy in the project');
      await app.blank({ width: 640, height: 320 });
      assert.ok(!(await app.studio((s) => s.effectTypes())).includes('test.paint/flat'), 'switched off');
      await card.locator('[title="Switch on"]').click();
      await app.waitFor((s) => s.effectTypes().includes('test.paint/flat'), null, 'the effect again');
      await card.locator('[data-testid=plugin-more]').click();
      await app.page.locator('.menu .menu-item', { hasText: 'Remove' }).click();
      await confirm(app);
      await app.waitFor((s) => !s.plugins.state().copies.length, null, 'the plugin to go');
      assert.ok(!(await app.studio((s) => s.effectTypes())).includes('test.paint/flat'), 'removed');
    },

    'projects carry the plugins they use to other computers': async (app) => {
      await app.blank({ width: 640, height: 320 });
      await square(app);
      await app.menu('Window', 'Plugins');
      await installFile(app, SMALL('1.0.0', '0.0, 1.0, 0.0'));
      await confirm(app);
      await app.waitFor((s) => s.effectTypes().includes('test.paint/flat'), null, 'the effect');
      await app.studio((s) => s.actions.addEffect('test.paint/flat', [s.editor.comp().layers[0].id]));
      const download = app.page.waitForEvent('download');
      await app.studio((s) => s.run('file.exportProject'));
      const file = read(await (await download).path());
      assert.deepEqual(Object.keys(JSON.parse(file.toString('utf8')).plugins), ['test.paint']);
      const picture = await app.sample([[320, 160]]);

      // another computer: nothing is installed there
      await app.page.evaluate(() => localStorage.clear());
      await app.page.evaluate(() => new Promise((ok) => {
        const r = indexedDB.deleteDatabase('nexus-motion');
        r.onsuccess = r.onerror = r.onblocked = () => ok();
      }));
      app.page.once('dialog', (d) => void d.accept());
      await app.page.reload();
      await app.ready();
      assert.equal(await app.studio((s) => s.plugins.state().copies.length), 0, 'nothing installed');
      await drop(app, 'film.nexus', file.toString('utf8'));
      await app.waitFor((s) => s.editor.comp()?.layers[0]?.name === 'Box', null, 'the project');
      assert.deepEqual(await app.sample([[320, 160]]), picture, 'it looks the same');
      await app.menu('Window', 'Plugins');
      assert.match(await app.page.locator('[data-panel=plugins]').innerText(), /Comes with this project/i);

      // without its copy the effect waits on the layer, with its settings
      await app.studio((s) => s.doc.apply('Lose', (p) => void (p.plugins = {})));
      await app.waitFor((s) => !s.effectTypes().includes('test.paint/flat'), null, 'the effect to go');
      await app.select('Box');
      await app.panel('Properties');
      assert.match(await app.page.locator('[data-fx="test.paint/flat"]').innerText(), /needs the plugin test\.paint/);
      assert.deepEqual((await app.sample([[320, 160]]))[0], [255, 255, 255, 255], 'the layer is shown without it');
      await app.studio((s) => s.run('edit.undo'));
      await app.waitFor((s) => s.effectTypes().includes('test.paint/flat'), null, 'the effect again');
      assert.deepEqual(await app.sample([[320, 160]]), picture);
    },

    'subtitles and tables that are dropped become layers': async (app) => {
      await app.blank({ duration: 3 });
      const srt = '1\n00:00:00,500 --> 00:00:02,000\nHello <i>there</i>\n\n2\n00:00:02,500 --> 00:00:05,000\nTwo\nlines\n';
      await drop(app, 'film.srt', srt);
      const dialog = app.page.locator('[role=dialog]');
      await dialog.waitFor();
      assert.match(await dialog.innerText(), /Add Subtitles\?[\s\S]*film\.srt/);
      await confirm(app);
      await app.page.click('[data-testid=tool-run]');
      await app.waitFor((s) => s.editor.comp().layers.length === 3, null, 'the subtitles');
      const lines = await app.studio((s) => s.editor.comp().layers.filter((l) => l.type === 'text').map((l) => [l.props.text.value, l.inPoint, l.outPoint]).sort((a, b) => a[1] - b[1]));
      assert.deepEqual(lines, [['Hello there', 0.5, 2], ['Two\nlines', 2.5, 5]]);
      assert.equal(await app.studio((s) => s.editor.comp().duration), 5, 'the composition is long enough');
      const download = app.page.waitForEvent('download');
      await app.page.click('[data-menu=plugins]');
      await app.page.locator('.menu .menu-item', { hasText: 'Subtitles' }).first().hover();
      await app.page.locator('.menu .menu-item', { hasText: 'Export' }).first().click();
      const run = app.page.locator('[data-testid=tool-run]');
      if (await run.waitFor({ timeout: 1000 }).then(() => true, () => false)) await run.click();
      assert.match(read(await (await download).path()).toString('utf8'), /1\n00:00:00,500 --> 00:00:02,000\nHello there\n\n2\n00:00:02,500 --> 00:00:05,000\nTwo\nlines/);

      await app.blank();
      await drop(app, 'sales.csv', 'Month,Sold\nJan,10\nFeb,30\nMar,20\n');
      await dialog.waitFor();
      await confirm(app);
      await app.page.click('[data-testid=tool-run]');
      await app.waitFor((s) => s.editor.comp().layers.length > 5, null, 'the chart');
      await app.time(3);
      assert.ok((await app.coverage()) > 0.05, 'the chart is seen');
      await app.shot('11-chart');
    },

    'a custom shader becomes a plugin': async (app) => {
      await app.blank({ width: 640, height: 320 });
      await square(app);
      await app.studio((s) => {
        const id = s.editor.comp().layers[0].id;
        s.editor.selectLayers([id]);
        s.actions.addEffect('customShader', [id]);
        const fx = s.editor.comp().layers[0].effects[0];
        s.actions.setShaderCode(id, `effects.${fx.id}.code`, 'uniform float uTint; // @param label="Tint" min=0 max=1 default=1\nvec4 effect(vec2 uv) {\n  // `quotes` and ${braces} survive\n  vec4 c = sampleTexture(uv);\n  return vec4(c.r * (1.0 - uTint), c.g, 0.0, c.a);\n}');
      });
      const before = await app.sample([[320, 160]]);
      await app.panel('Properties');
      await app.page.locator('[data-fx=customShader] [title=More]').click();
      await app.page.locator('.menu .menu-item', { hasText: 'Save as Plugin' }).click();
      await app.page.fill('[data-testid=prompt-input]', 'Green Glass');
      await app.page.click('[data-testid=prompt-ok]');
      await app.waitFor((s) => s.effectTypes().includes('my.green-glass/greenGlass'), null, 'the new effect');
      await app.studio((s) => {
        const l = s.editor.comp().layers[0];
        s.actions.removeEffect(l.id, l.effects[0].id);
        s.actions.addEffect('my.green-glass/greenGlass', [l.id]);
      });
      assert.deepEqual(await app.sample([[320, 160]]), before, 'it looks the same');
      near(before[0][0], 0, 1, 'red');
      assert.ok(before[0][1] > 250, 'green');
    },

    'presets and easings of plugins are where the built-in ones are': async (app) => {
      await app.blank();
      await square(app);
      await app.menu('Window', 'Plugins');
      const card = app.page.locator('[data-plugin="nexus.motion"]');
      await card.locator('[data-testid=plugin-add]').click();
      await app.waitFor((s) => s.plugins.state().active.length === 1, null, 'Motion Tools');
      assert.equal(await app.page.locator('.toast button', { hasText: 'Show' }).count(), 0, 'no button to a panel that is open');
      await app.select('Box');
      await app.panel('Effects & Presets');
      await app.page.fill('[data-testid=fx-search]', 'jelly');
      await app.page.locator('[data-preset="nexus.motion/jelly"]').dblclick();
      const run = app.page.locator('[data-testid=tool-run]');
      if (await run.waitFor({ timeout: 1000 }).then(() => true, () => false)) await run.click();
      const keys = await app.waitFor((s) => s.editor.comp().layers[0].transform.scale.keyframes?.length, null, 'keyframes');
      assert.equal(keys, 2);
      await app.studio((s) => s.run('edit.undo'));

      await app.studio((s) => {
        const { id } = s.editor.comp().layers[0];
        s.editor.setTime(1);
        s.actions.toggleStopwatch(id, 'transform.opacity');
        s.editor.setTime(2);
        s.actions.setProp([id], 'transform.opacity', 0);
      });
      await app.page.click('[title^="Reveal animated properties"]');
      await app.settle();
      // below the layer and its group "Transform"
      await app.page.mouse.click(...(await app.trackPoint(1, 2)), { button: 'right' });
      await app.page.locator('.menu .menu-item', { hasText: 'Motion Tools' }).hover();
      await app.page.locator('.menu .menu-item', { hasText: 'Settle' }).click();
      const [first] = await app.studio((s) => s.editor.comp().layers[0].transform.opacity.keyframes);
      // kept as a curve, so that the project does not need the plugin for it
      assert.equal(first.easing.type, 'sampled');
      assert.ok(Math.max(...first.easing.values) > 1.1, 'it goes too far and settles');
    },
  },
};

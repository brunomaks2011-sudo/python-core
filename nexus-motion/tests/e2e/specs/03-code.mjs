import assert from 'node:assert/strict';
import { near } from '../lib.mjs';

/** Replace the active script through the editor, the way a person would. */
async function typeScript(app, code) {
  await app.page.click('[data-testid=code-editor] .view-lines');
  await app.page.keyboard.press('Control+a');
  await app.page.keyboard.press('Delete');
  // insertText delivers one input event, so auto-closing brackets don't double up
  await app.page.keyboard.insertText(code);
}

const SCENE = `scene.background("#101018");
const box = scene.create("rect", { name: "Box", x: 300, y: 300, width: 200, height: 200, fill: "#ff2040" });
animate(box, { x: 900, rotation: 90, duration: 2, easing: "linear" });
`;

export default {
  name: 'code',
  tests: {
    'runs a scene script live as it is typed': async (app) => {
      await typeScript(app, SCENE);
      await app.waitFor((s) => s.editor.comp().layers.length === 1 && s.editor.comp().layers[0].name === 'Box', null, 'the script to rebuild the scene');
      await app.time(1);
      const [center] = await app.sample([[600, 300]]);
      assert.ok(center[0] > 200 && center[1] < 90, `red box half way (${center})`);
      await app.shot('03-code');
    },

    'keeps visual edits when the script changes, and the script when things are edited visually': async (app) => {
      await typeScript(app, SCENE);
      await app.waitFor((s) => s.editor.comp().layers[0]?.name === 'Box' && s.editor.comp().layers.length === 1, null, 'the scene');
      const code = await app.studio((s) => s.project().scripts[0].code);
      // visual edit on a generated layer
      await app.studio((s) => s.actions.setProp([s.editor.comp().layers[0].id], 'props.fill', '#00ff66'));
      assert.equal(await app.studio((s) => s.project().scripts[0].code), code, 'the visual edit leaves the script text alone');
      // now edit the script: size changes come through, the overridden color stays
      await typeScript(app, SCENE.replace('width: 200', 'width: 420'));
      const layer = await app.waitFor((s) => {
        const l = s.editor.comp().layers.find((x) => x.name === 'Box');
        return l && JSON.stringify(l.props).includes('420') ? l : null;
      }, null, 'the new width');
      assert.equal(String(layer.props.fill.value).toLowerCase(), '#00ff66', 'visual color kept');
      assert.ok(layer.script.overrides.includes('props.fill'));
      // the stack: a layer of my own between two of the script, then one of the script moved by hand
      const stack = () => app.layers().then((all) => all.map((l) => l.name));
      const again = async (radius) => {
        await typeScript(app, `${SCENE}\nscene.create("circle", { name: "Dot", radius: ${radius} });`);
        await app.waitFor((s, r) => JSON.stringify(s.editor.comp().layers.find((l) => l.name === 'Dot')?.props.size.value) === `[${r * 2},${r * 2}]`, radius, `a dot of ${radius}`);
      };
      await again(30);
      await app.studio((s) => s.actions.moveLayers([s.actions.addLayer('solid', { name: 'Mine' })], 2));
      assert.deepEqual(await stack(), ['Dot', 'Mine', 'Box']);
      await again(40);
      assert.deepEqual(await stack(), ['Dot', 'Mine', 'Box'], 'my layer stays where it is');
      await app.studio((s) => s.actions.arrangeLayers('front', [s.editor.comp().layers[2].id]));
      await again(50);
      assert.deepEqual(await stack(), ['Box', 'Dot', 'Mine'], 'and so does a new order');
    },

    'leaves out what was deleted or detached, and follows pre-composed layers': async (app) => {
      const dots = (count, fill = '#ff5533') => `const fill = "${fill}";
const dot = (i) => scene.create("circle", { name: "Dot " + i, x: 99 + i * 99, fill });
range(${count}).forEach(dot);`;
      const all = (names) => app.waitFor((s, names) => s.project().compositions.map((c) => c.layers.map((l) => l.name + (l.script ? '' : '*')).join(' ')).join(' | ') === names, names, names);
      const of = async (name) => (await app.layer(name)).id;
      await typeScript(app, dots(5));
      await all('Dot 4 Dot 3 Dot 2 Dot 1 Dot 0');
      await app.studio((s, id) => s.actions.setProp([id], 'transform.position', [400, 100]), await of('Dot 3'));
      const moved = async () => assert.deepEqual((await app.layer('Dot 3')).transform.position.value, [400, 100], 'the edit by hand');
      // another number, and for a while there is none
      await typeScript(app, dots(0));
      await all('');
      await typeScript(app, dots(6));
      await all('Dot 5 Dot 4 Dot 3 Dot 2 Dot 1 Dot 0');
      await moved();
      await app.studio((s, id) => s.actions.deleteLayers([id]), await of('Dot 0'));
      await app.studio((s, id) => s.actions.detachFromScript([id]), await of('Dot 1'));
      await app.studio((s, id) => s.actions.precompose([id], 'Pre'), await of('Dot 2'));
      await all('Dot 5 Dot 4 Dot 3 Pre* Dot 1* | Dot 2');
      await typeScript(app, dots(7, '#33ff55'));
      await all('Dot 6 Dot 5 Dot 4 Dot 3 Pre* Dot 1* | Dot 2');
      await moved();
      const fills = await app.studio((s) => s.project().compositions.flatMap((c) => c.layers.filter((l) => l.type === 'shape').map((l) => l.props.fill.value)));
      assert.deepEqual(fills.map((c) => c.toLowerCase()), ['#33ff55', '#33ff55', '#33ff55', '#33ff55', '#ff5533', '#33ff55'], 'only the detached one keeps its color');
      // they can be had back
      const back = app.page.locator('[data-testid=left-out]');
      assert.equal(await back.textContent(), '2 left out');
      await back.click();
      await app.page.locator('.menu-item', { hasText: 'Dot 0' }).click();
      await all('Dot 6 Dot 5 Dot 4 Dot 3 Dot 0 Pre* Dot 1* | Dot 2');
      assert.equal(await back.textContent(), '1 left out');
      await app.studio((s) => (s.run('edit.undo'), s.run('edit.undo')));
      await all('Dot 5 Dot 4 Dot 3 Pre* Dot 1* | Dot 2');
    },

    'keeps what was edited by hand while a control is dragged': async (app) => {
      await typeScript(app, `const { count } = controls({ count: { value: 6, min: 0, max: 9 } });
const dot = (i) => scene.create("circle", { name: "Dot " + i, x: 99 + i * 99 });
range(count).forEach((i) => dot(i).effect("glow"));`);
      const count = (n) => app.waitFor((s, n) => s.editor.comp().layers.length === n, n, `${n} layers`);
      await count(6);
      const glow = await app.studio((s) => {
        const l = s.editor.comp().layers.find((x) => x.name === 'Dot 4');
        s.actions.setProp([l.id], `effects.${l.effects[0].id}.outerStrength`, 7);
        s.editor.clearSelection();
        return l.effects[0].id;
      });
      const box = await app.page.locator('[data-control=count] .num').boundingBox();
      const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
      await app.page.mouse.move(x, y);
      await app.page.mouse.down();
      for (const [dx, n] of [[-2, null], [-300, 0]]) {
        await app.page.mouse.move(x + dx, y, { steps: 4 });
        if (n !== null) await count(n);
      }
      await app.page.mouse.move(x + 300, y, { steps: 6 });
      await count(9);
      await app.page.mouse.up();
      const dot = await app.layer('Dot 4');
      assert.deepEqual([dot.effects[0].id, dot.effects[0].params.outerStrength.value], [glow, 7]);
      await app.studio((s) => s.run('edit.undo'));
      await count(6);
    },

    'resets a property, links it to another layer and hands it back to the script': async (app) => {
      await typeScript(app, `const a = scene.create("rect", { name: "One", x: 300, y: 200, opacity: 0.5 });\nscene.create("rect", { name: "Two", x: 600, y: 200, rotation: 30 });`);
      await app.waitFor((s) => s.editor.comp().layers.length === 2, null, 'the layers');
      const prop = (name, path) => app.studio((s, [n, p]) => s.editor.comp().layers.find((l) => l.name === n).transform[p], [name, path]);
      const choose = async (row, ...items) => {
        await app.page.locator(`[data-panel=inspector] [data-prop="transform.${row}"] .label`).click({ button: 'right' });
        for (const text of items) await app.page.locator('.menu .menu-item', { hasText: text }).last().click();
      };
      await app.select('One');
      await choose('opacity', 'Add Keyframe');
      assert.equal((await prop('One', 'opacity')).keyframes.length, 1);
      await choose('opacity', 'Reset');
      assert.deepEqual(await prop('One', 'opacity'), { value: 1 });
      await choose('rotation', 'Same as Layer', 'Two');
      assert.equal((await prop('One', 'rotation')).expression, 'thisComp.layer("Two").rotation');

      // the script has the last word again, in one step to undo
      await choose('opacity', 'Back to the Script');
      await app.waitFor((s) => s.editor.comp().layers.find((l) => l.name === 'One').transform.opacity.value === 0.5, null, 'the value of the script');
      assert.deepEqual((await app.layer('One')).script.overrides, ['transform.rotation']);
      await app.studio((s) => s.run('edit.undo'));
      assert.deepEqual(await prop('One', 'opacity'), { value: 1 });
      assert.deepEqual((await app.layer('One')).script.overrides.sort(), ['transform.opacity', 'transform.rotation']);
    },

    'reports syntax and runtime errors without losing the scene': async (app) => {
      app.allowErrors(/./);
      await typeScript(app, SCENE);
      await app.waitFor((s) => s.editor.comp().layers.length === 1, null, 'the scene');
      await typeScript(app, SCENE + '\nmissingFunction();\n');
      await app.waitFor((s) => Object.values(s.uiState().scripts).some((x) => /missingFunction/.test(x.error?.message ?? '')), null, 'the runtime error');
      assert.equal((await app.layers()).length, 1, 'the last good scene stays');
      const err = await app.studio((s) => Object.values(s.uiState().scripts).find((x) => x.error)?.error);
      assert.equal(err.line, 5, 'the error points at the right line');
    },

    'shows where a mistake is, and takes the message back with undo': async (app) => {
      app.allowErrors(/./);
      const { page } = app;
      await app.studio((s) => s.actions.newScript('module', { name: 'Parts', code: 'export const dot = () =>\n  scene.create("circle", { name: "Dot", raduis: 20 });\n' }, { open: false }));
      await typeScript(app, `import { dot } from "Parts";
const wide = scene.create("rect", {
  name: "Wide",
  widht: 40,
});
console.log("made", wide.name);
dot();
`);
      await app.waitFor((s) => s.editor.comp().layers.map((l) => l.name).sort().join() === 'Dot,Wide', null, 'the scene');
      // once each, with the name that was meant and the line
      const said = await app.studio((s) => s.uiState().console.filter((e) => /made Wide|not a property/.test(e.text)).map((e) => [e.level, e.text, e.inside ?? '', e.line]));
      assert.deepEqual(said, [
        ['warn', '"widht" is not a property of shape layer "Wide". Did you mean "width"?', '', 2],
        ['log', 'made Wide', '', 6],
        ['warn', '"raduis" is not a property of shape layer "Dot". Did you mean "radius"?', 'Parts', 2],
      ]);
      // the word itself is underlined
      const word = (text) =>
        app.waitFor(
          (s, text) => {
            const box = document.querySelector('.squiggly-warning')?.getBoundingClientRect();
            const at = [...document.querySelectorAll('.view-line')].find((l) => l.textContent.replace(/\u00a0/g, ' ').includes(text))?.getBoundingClientRect();
            return box && at && Math.abs(box.y - at.y) < 3 && box.width > 20 && box.width < 80;
          },
          text,
          `the line under "${text}"`,
        );
      await word('widht: 40');
      const line = () => page.locator('.active-line-number').first().innerText();
      await page.click('[data-testid=show-problem]');
      await app.waitFor(() => document.querySelector('.active-line-number')?.textContent === '2', null, 'the line of the first warning');
      // a line of the console leads to the module
      await app.panel('Console');
      await page.locator('.console-line', { hasText: 'raduis' }).click();
      await app.waitFor((s) => s.project().scripts.find((x) => x.id === s.editorState().activeTab)?.name === 'Parts', null, 'the module');
      await word('raduis: 20');
      assert.equal(await line(), '2');

      // an error goes away with the code that had it, and comes back with it
      const intro = await app.studio((s) => s.project().scripts.find((x) => x.name === 'Intro').id);
      await app.studio((s, id) => s.editor.openTab(id), intro);
      await app.settle();
      await typeScript(app, SCENE);
      await app.waitFor((s) => s.editor.comp().layers.length === 1, null, 'a scene that works');
      await page.waitForTimeout(1300); // what comes later is a step of its own
      await typeScript(app, `${SCENE}\nmissingFunction();\n`);
      const status = () => page.locator('.code-status').innerText();
      await app.waitFor(() => /missingFunction/.test(document.querySelector('.code-status').textContent), null, 'the error');
      await app.studio((s) => s.run('edit.undo'));
      assert.match(await status(), /^✓ 1 layer · \d+ ms$/);
      await app.waitFor(() => !document.querySelector('.squiggly-error'), null, 'the line under it to go');
      await app.studio((s) => s.run('edit.redo'));
      assert.match(await status(), /line 5: ReferenceError: missingFunction is not defined/);
    },

    'stops a runaway script and stays responsive': async (app) => {
      app.allowErrors(/./);
      await typeScript(app, 'while (true) {}\n');
      await app.waitFor((s) => Object.values(s.uiState().scripts).some((x) => x.error), null, 'the infinite loop to be stopped', 20000);
      const t0 = Date.now();
      await app.settle();
      assert.ok(Date.now() - t0 < 2000, 'the interface kept running');
    },

    'sandboxes scripts away from the page and the network': async (app) => {
      app.allowErrors(/./);
      await typeScript(app, `const probe = (name, fn) => { let r; try { r = typeof fn(); } catch { r = "blocked"; } console.log("probe:" + name + "=" + r); };
probe("fetch", () => fetch);
probe("XMLHttpRequest", () => XMLHttpRequest);
probe("WebSocket", () => WebSocket);
probe("indexedDB", () => indexedDB);
probe("importScripts", () => importScripts);
probe("document", () => document);
probe("window", () => window.parent);
probe("constructor", () => (function () {}).constructor("return fetch")());
`);
      await app.waitFor((s) => s.uiState().console.some((e) => e.text.includes('probe:constructor')), null, 'the probes to run');
      const lines = await app.studio((s) => s.uiState().console.map((e) => e.text).filter((t) => t.includes('probe:')));
      for (const l of lines) assert.match(l, /=(undefined|blocked)$/, l);
    },

    'round-trips a composition through code': async (app) => {
      await app.blank();
      await app.studio((s) => {
        s.actions.addLayer('shape', { name: 'Star', transform: { position: [400, 300] }, props: { shape: 'star', fill: '#ffcc00' } });
        const id = s.editor.comp().layers[0].id;
        s.actions.setProp([id], 'transform.scale', [0.5, 0.5], { compTime: 0, forceKey: true });
        s.actions.setProp([id], 'transform.scale', [2, 2], { compTime: 1, forceKey: true });
        s.run('comp.code');
      });
      await app.page.waitForSelector('[data-testid=apply-comp-code]');
      await app.page.waitForFunction(() => document.querySelector('[data-testid=code-editor] .view-lines')?.textContent.includes('Star'));
      const before = await app.layer('Star');
      await app.page.click('[data-testid=apply-comp-code]');
      await app.page.waitForTimeout(500);
      const after = await app.layer('Star');
      assert.deepEqual(after.transform.scale.keyframes.map((k) => [k.time, k.value]), before.transform.scale.keyframes.map((k) => [k.time, k.value]));
      assert.equal(after.props.fill.value, before.props.fill.value);
    },

    'evaluates expressions in the sandbox': async (app) => {
      await app.blank();
      await app.studio((s) => {
        s.actions.addLayer('shape', { name: 'Spinner' });
        s.actions.setExpression(s.editor.comp().layers[0].id, 'transform.rotation', 'time * 90');
      });
      await app.time(1);
      const angle = await app.waitFor((s) => {
        const m = s.engine.geometry(s.editor.comp().layers[0].id)?.matrix;
        const a = m && (Math.atan2(m.b, m.a) * 180) / Math.PI;
        return a > 1 ? a : null;
      }, null, 'the expression value');
      near(angle, 90, 0.5, 'rotation at 1 s');
    },

    'edits an expression in its own tab': async (app) => {
      app.allowErrors(/./);
      await app.blank();
      await app.studio((s) => {
        s.actions.addLayer('null', { name: 'Controller', transform: { rotation: 5 } });
        s.actions.addLayer('shape', { name: 'Spinner' });
      });
      await app.select('Spinner');
      await app.time(1);
      const { page } = app;
      const status = page.locator('.code-status');
      const type = async (code) => {
        await page.keyboard.press('Control+a');
        await page.keyboard.insertText(code);
      };
      const angle = (deg) =>
        app.waitFor((s, want) => {
          const m = s.engine.geometry(s.editor.comp().layers.find((l) => l.name === 'Spinner').id)?.matrix;
          return m && Math.abs((Math.atan2(m.b, m.a) * 180) / Math.PI - want) < 0.5;
        }, deg, `the spinner at ${deg}°`);

      // from the property into the editor, ready to type
      await page.click('[data-prop="transform.rotation"] .expr-toggle');
      await page.click('[data-testid=expr-in-code]');
      await page.waitForFunction(() => document.activeElement?.closest('[data-testid=code-editor]'));
      const steps = await app.studio((s) => s.docState().past.length);
      await type('const c = thisComp.layer("Controller");\ntime * 30 + c.rotation');
      await angle(35);
      await status.filter({ hasText: '✓ 35 at 1.00 s' }).waitFor();
      assert.match(await page.innerText('.code-tab.active'), /Spinner › Rotation/);

      // a mistake is shown at its line, also in the console, and the property has its own value
      await type('const a = 1;\nconst b = 2;\nc + a');
      await status.filter({ hasText: 'line 3: ReferenceError: c is not defined' }).waitFor();
      await angle(0);
      await app.studio((s) => s.run('window.console'));
      await page.click('.console-line.error:has-text("Spinner › Rotation")');
      await page.waitForFunction(() => document.activeElement?.closest('[data-testid=code-editor]'));

      // one that never ends is stopped, and works again when it has been edited
      await type('while (true) {}\n1');
      await status.filter({ hasText: 'ran too long' }).waitFor({ timeout: 15000 });
      await type('time * 40');
      await angle(40);

      // off stays off while it is edited
      await page.click('[data-testid=expr-on]');
      await angle(0);
      await page.click('[data-testid=code-editor] .view-lines');
      const past = await app.studio((s) => s.docState().past.length);
      await type('');
      await page.keyboard.type('time * 50', { delay: 40 });
      await app.waitFor((s) => s.editor.comp().layers.find((l) => l.name === 'Spinner').transform.rotation.expression === 'time * 50', null, 'the edit');
      await status.filter({ hasText: 'Off' }).waitFor();
      await angle(0);
      assert.equal(await app.studio((s) => s.docState().past.length), past + 1, 'typing is one step to undo');
      await page.click('[data-testid=expr-on]');
      await angle(50);

      // undo reaches the editor too, back to the start
      await app.studio((s, steps) => {
        while (s.docState().past.length > steps) s.doc.undo();
      }, steps);
      await page.waitForFunction(() => document.querySelector('[data-testid=code-editor] .view-lines').textContent.trim() === '');
      assert.equal((await app.layer('Spinner')).transform.rotation.expression, undefined);
      await angle(0);
    },
  },
};

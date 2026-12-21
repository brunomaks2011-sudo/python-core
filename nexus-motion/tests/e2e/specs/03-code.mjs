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
      // now edit the script: size changes come through, the overridden colour stays
      await typeScript(app, SCENE.replace('width: 200', 'width: 420'));
      const layer = await app.waitFor((s) => {
        const l = s.editor.comp().layers.find((x) => x.name === 'Box');
        return l && JSON.stringify(l.props).includes('420') ? l : null;
      }, null, 'the new width');
      assert.equal(String(layer.props.fill.value).toLowerCase(), '#00ff66', 'visual colour kept');
      assert.ok(layer.script.overrides.includes('props.fill'));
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
  },
};

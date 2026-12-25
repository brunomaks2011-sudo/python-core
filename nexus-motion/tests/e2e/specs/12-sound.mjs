import assert from 'node:assert/strict';
import { drumsWav, frameOf, hasFfmpeg } from '../media.mjs';
import { near } from '../lib.mjs';

/** Import a sound and put it into the composition. */
const addSound = (app, bytes, name) =>
  app.studio(
    async (s, [b64, n]) => {
      const [id] = await s.importFiles([new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], n, { type: 'audio/wav' })]);
      s.actions.addAssetLayer(id, { time: 0 });
      return id;
    },
    [bytes.toString('base64'), name],
  );
const heard = (app, id) => app.waitFor((s, id) => s.project().assets.find((a) => a.id === id)?.sound, id, 'the sound to be listened to');
const steps = (app) => app.studio((s) => s.docState().past.map((e) => e.label));

export default {
  name: 'sound',
  tests: {
    'the beat of an imported sound is found, shown and snapped to': async (app) => {
      await app.blank({ width: 640, height: 360, fps: 30, duration: 9 });
      const id = await addSound(app, drumsWav(), 'drums.wav');
      const { tempo, beats } = await heard(app, id);
      near(tempo, 120, 0.5, 'tempo');
      const times = beats.split(' ').map(Number);
      assert.equal(times.length, 16);
      times.forEach((t, i) => near(t, 0.25 + i / 2, 0.012, `beat ${i + 1}`));
      assert.deepEqual(await steps(app), ['Import drums.wav', 'Add drums'], 'listening is no step to undo');
      await app.page.locator(`[data-asset="${id}"]`).click();
      await app.waitFor(() => document.querySelector('[data-panel=project]').textContent.includes('120 bpm'), null, 'the tempo in the project panel');
      // the playhead goes to the beat at 2.75 s, not to where the pointer is
      const ruler = await app.page.locator('[data-testid=ruler]').boundingBox();
      await app.page.mouse.click(await app.timeX(2.72), ruler.y + 18);
      near(await app.studio((s) => s.editor.time()), 2.75, 0.018, 'playhead');
      // undo and redo keep what is known
      await app.studio((s) => (s.run('edit.undo'), s.run('edit.undo'), s.run('edit.redo')));
      assert.equal((await heard(app, id)).tempo, tempo);
    },

    'the speaker of a sound layer mutes it': async (app) => {
      await app.blank({ width: 400, height: 200, fps: 30, duration: 9 });
      await addSound(app, drumsWav(), 'drums.wav');
      const muted = () => app.studio((s) => !!s.editor.comp().layers[0].muted);
      const timeline = app.page.locator('[data-panel=timeline]');
      await timeline.getByTitle('Mute', { exact: true }).click();
      assert.equal(await muted(), true);
      await timeline.getByTitle('Unmute', { exact: true }).click();
      assert.equal(await muted(), false);
      // hiding a sound is the same
      await app.studio((s) => (s.run('edit.selectAll'), s.run('layer.hide')));
      assert.equal(await muted(), true);
      assert.equal(await app.studio((s) => s.editor.comp().layers[0].visible), true);
      assert.deepEqual((await steps(app)).slice(2), ['Turn layers off', 'Turn layers on', 'Turn layers off']);
    },

    'scripts and expressions follow a sound': async (app) => {
      await app.blank({ width: 400, height: 200, fps: 30, duration: 9 });
      const id = await addSound(app, drumsWav(), 'drums.wav');
      // at once: the script waits until the beat is known
      const made = await app.studio(async (s) => {
        const id = s.actions.newScript('scene', {
          name: 'Dancer',
          code: `
            const { beats, tempo } = audio("drums");
            console.log(beats.length + " beats, " + tempo + " bpm");
            const dot = scene.create("rect", { x: 100, y: 100, width: 100, height: 100, color: "#ff0000" });
            dot.expression("opacity", 'audio().pulse(0.2)');
            const bar = scene.create("rect", { name: "Bar", x: 300, y: 100, width: 100, height: 100, color: "#00ff00" });
            beats.forEach((t, i) => bar.key("opacity", t, i % 2, "hold"));
          `,
        });
        await s.scripts.runScene(id);
        return s.uiState().console.map((l) => l.text).find((t) => /beats/.test(t));
      });
      assert.match(made, /^16 beats, 1(20|19\.\d|20\.\d) bpm$/);
      await heard(app, id);
      const at = async (t) => {
        await app.time(t);
        await app.settle(3);
        const [dot, bar] = await app.sample([[100, 100], [300, 100]]);
        return [dot[0] > 128, bar[1] > 128];
      };
      assert.deepEqual(await at(0.77), [true, true], 'on the second beat');
      assert.deepEqual(await at(1.1), [false, true], 'after it');
      assert.deepEqual(await at(1.27), [true, false], 'on the third');
    },

    'an export waits until a sound has been listened to': async (app) => {
      if (!hasFfmpeg) return 'ffmpeg is not installed';
      await app.blank({ width: 64, height: 64, fps: 10, duration: 2 });
      const id = await addSound(app, drumsWav({ beats: 4 }), 'drums.wav');
      await app.studio((s) => {
        const layer = s.actions.addLayer('solid', { name: 'Light' });
        s.actions.setProp([layer], 'props.color', '#ffffff');
        s.actions.setExpression(layer, 'transform.opacity', 'audio().pulse(0.2) > 0.1 ? 1 : 0');
      });
      const { file } = await app.render({ format: 'webm' }, 'light.webm');
      // beats at 0.25, 0.75, 1.25 and 1.75 s
      const light = Array.from({ length: 20 }, (_, i) => (frameOf(file, i, { width: 64, height: 64 }).at(32, 32)[0] > 128 ? '#' : '.')).join('');
      assert.equal(light, '...#....#....#....#.');
      await heard(app, id);
    },

    'the Music plugin shows layers on the beat': async (app) => {
      await app.blank({ width: 400, height: 200, fps: 30, duration: 9 });
      const id = await addSound(app, drumsWav(), 'drums.wav');
      await heard(app, id);
      const ids = await app.studio((s) => ['#ff0000', '#00ff00', '#0000ff'].map((color) => {
        const id = s.actions.addLayer('solid', { name: color });
        s.actions.setProp([id], 'props.color', color);
        return id;
      }));
      await app.menu('Window', 'Plugins');
      const card = app.page.locator('[data-plugin="nexus.music"]');
      await card.locator('[data-testid=plugin-add]').click();
      await app.studio((s, ids) => (s.editor.setTime(1.25), s.editor.selectLayers(ids)), ids);
      await app.studio((s) => void s.run('plugin.nexus.music/commands/cut'));
      await app.setNumber(app.page.locator('[data-testid=dialog-plugin-tool] [data-param=every]'), 2);
      await app.page.click('[data-testid=tool-run]');
      await app.waitFor((s) => s.docState().past.at(-1)?.label.includes('Cut to the Beat'), null, 'the command');
      const timing = await app.studio((s, ids) => ids.map((id) => s.project().compositions[0].layers.find((l) => l.id === id)).map((l) => [l.inPoint, l.outPoint]).sort((a, b) => a[0] - b[0]), ids);
      timing.flat().forEach((t, i) => near(t, 1.25 + Math.ceil(i / 2), 0.012, `edge ${i}`));
    },
  },
};

import assert from 'node:assert/strict';
import { drumsWav, frameOf, hasFfmpeg, tonesWav, toneIn, toneWav } from '../media.mjs';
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

    'files are heard at once, also when they are added or replaced while it plays': async (app) => {
      app.allowErrors(/Failed to load resource|404|not found/i);
      await app.blank({ width: 400, height: 200, fps: 30, duration: 9 });
      const level = (from, to, what) => app.waitFor((s, [a, b]) => s.engine.audio.levels()[0] >= a && s.engine.audio.levels()[0] <= b, [from, to], what);
      /** Import a sound, add it, and more, before the next picture is drawn. */
      const add = (bytes, play) =>
        app.studio(
          async (s, [b64, play]) => {
            const [id] = await s.importFiles([new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], 'tone.wav', { type: 'audio/wav' })]);
            s.actions.addAssetLayer(id, { time: 0 });
            if (play) s.run('play.toggle');
          },
          [bytes.toString('base64'), play],
        );
      await add(toneWav(9), true);
      // half as loud on each side by the panning of a mono file, and the mean is lower than the peak
      await level(0.2, 0.3, 'the first sound');
      await app.studio((s) => s.actions.deleteLayers(s.editor.comp().layers.map((l) => l.id)));
      await level(0, 0.001, 'silence');
      await add(tonesWav(Array(9).fill([600, 0.3])), false);
      await level(0.1, 0.18, 'the second sound');

      const chooser = app.page.waitForEvent('filechooser');
      await app.page.locator('[data-asset]').last().click({ button: 'right' });
      await app.page.locator('.menu .menu-item', { hasText: 'Replace File' }).click();
      await (await chooser).setFiles({ name: 'other.wav', mimeType: 'audio/wav', buffer: tonesWav(Array(9).fill([300, 0.9])) });
      await level(0.38, 0.5, 'the file that took its place');
      // a file that is gone is silent, until it is found again
      await app.studio((s) => s.doc.apply('Lose it', (p) => void (p.assets.at(-1).uri = 'idb://nothing')));
      await level(0, 0.001, 'silence without the file');
      await app.studio((s) => s.run('edit.undo'));
      await level(0.38, 0.5, 'the file again');
      assert.ok(await app.studio((s) => s.engine.audio.peaks(s.project().assets.at(-1).id)), 'it has a waveform');
    },

    'the preview can be quieter without a change to the project': async (app) => {
      await app.blank({ width: 400, height: 200, fps: 30, duration: 9 });
      await heard(app, await addSound(app, toneWav(9), 'tone.wav'));
      await app.studio((s) => void (globalThis.projectBefore = s.project()));
      const page = app.page;
      const sound = () => app.studio((s) => s.editorState().sound);
      await page.keyboard.press('Space');
      await app.waitFor((s) => s.engine.audio.levels()[0] > 0.1, null, 'a tone');
      await page.click('[data-testid=mute-preview]');
      await app.waitFor((s) => s.engine.audio.out.gain.value < 0.001, null, 'silence');
      assert.ok(await app.studio((s) => s.engine.audio.levels()[0] > 0.1), 'the meter still shows what is there');
      const { x, y, width, height } = await page.locator('[data-testid=volume]').boundingBox();
      await page.mouse.click(x + width / 2, y + height / 2);
      const { volume, muted } = await sound();
      near(volume, 0.5, 0.04, 'volume');
      assert.equal(muted, false, 'who moves the slider wants to hear something');
      await app.waitFor((s, v) => Math.abs(s.engine.audio.out.gain.value - v * v) < 0.01, volume, 'the new volume');
      // the slider has let go of the keyboard
      await page.keyboard.press('Space');
      assert.equal(await app.studio((s) => s.editorState().playing), false);
      assert.ok(await app.studio((s) => s.project() === globalThis.projectBefore), 'the project is the same');
      await page.waitForFunction((v) => JSON.parse(localStorage.getItem('nexus:preview.sound') ?? '{}').volume === v, volume);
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

    'sound follows remapped time and expressions while playing and in an export': async (app) => {
      await app.blank({ width: 64, height: 64, fps: 10, duration: 4 });
      await addSound(app, tonesWav([[300, 0.2], [600, 0.4], [900, 0.6]]), 'tones.wav');
      await app.studio((s) => {
        const [layer] = s.editor.comp().layers;
        s.editor.selectLayers([layer.id]);
        s.run('layer.reverse');
      });
      /** How loud it is, over and over, from a time of the composition on. `act` happens after `wait` ms. */
      const listen = (from, ms, wait = 0, act = null) =>
        app.studio(
          async (s, [from, ms, wait, act]) => {
            const out = [];
            s.editor.setTime(from);
            s.run('play.toggle');
            const start = performance.now();
            let acted = !act;
            for (let now = 0; now < ms; now = performance.now() - start) {
              if (!acted && now >= wait) {
                acted = true;
                s.actions.setProp([s.editor.comp().layers[0].id], 'props.volume', act.volume);
              }
              await new Promise((r) => setTimeout(r, 30));
              out.push([s.editor.time(), Math.max(...s.engine.audio.levels())]);
            }
            s.run('play.toggle');
            return out;
          },
          [from, ms, wait, act],
        );
      const during = (heard, from, to) => heard.filter(([t]) => t > from && t < to).map(([, level]) => level).sort((a, b) => a - b);
      const loud = (heard, from, to) => {
        const v = during(heard, from, to);
        assert.ok(v.length, `something was measured from ${from} to ${to}`);
        return v[v.length >> 1];
      };
      const back = await listen(0, 3400);
      // peaks 0.6, 0.4 and 0.2 are about 0.7 of that on average, and 0.7 of that on each of two channels
      [0.3, 0.2, 0.1, 0].forEach((level, i) => near(loud(back, i + 0.25, i + 0.95), level, 0.03, `second ${i + 1}, backwards`));
      // a change is heard at once
      let changed = [];
      // a busy machine may have missed one of the short moments
      for (let i = 0; i < 4 && !(during(changed, 0.1, 0.35).length && during(changed, 0.7, 0.95).length); i++) {
        await app.studio((s) => s.actions.setProp([s.editor.comp().layers[0].id], 'props.volume', 1));
        changed = await listen(0, 900, 400, { volume: 0.5 });
      }
      near(loud(changed, 0.1, 0.35), 0.3, 0.03, 'before the change');
      near(loud(changed, 0.7, 0.95), 0.15, 0.03, 'after it');
      if (!hasFfmpeg) return;
      await app.studio((s) => {
        const [layer] = s.editor.comp().layers;
        s.actions.setProp([layer.id], 'props.volume', 1);
        s.actions.setExpression(layer.id, 'props.volume', 'time < 0.5 ? 0 : 1');
      });
      const { file } = await app.render({ format: 'webm' }, 'tones.webm');
      const tones = [[0.1, 0.3], [0.6, 0.3], [1.2, 0.6], [2.2, 0.6], [3.2, 0.6]].map((part) => toneIn(file, ...part));
      [0, 900, 600, 300, 0].forEach((freq, i) => near(tones[i].freq, freq, 3, `tone ${i + 1}`));
      [0.42, 0.28, 0.14].forEach((peak, i) => near(tones[i + 1].peak, peak, 0.05, `loudness ${i + 1}`));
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

import assert from 'node:assert/strict';
import { near } from '../lib.mjs';

/** Where a layer is at a time. */
const place = (app, name, time) =>
  app.studio(
    async (s, [n, t]) => {
      s.editor.setTime(t);
      await s.engine.exactFrame(64);
      const { tx, ty } = s.engine.geometry(s.editor.comp().layers.find((l) => l.name === n).id).matrix;
      return [tx, ty];
    },
    [name, time],
  );

/** The first row and the last row of the picture with a color, in pixels of the composition. */
const rows = (app, time, [r, g, b]) =>
  app.studio(
    async (s, [t, color]) => {
      s.editor.setTime(t);
      const { width, height } = s.editor.comp();
      const canvas = Object.assign(document.createElement('canvas'), { width, height });
      const g2d = canvas.getContext('2d', { willReadFrequently: true });
      g2d.drawImage(await s.engine.exactFrame(width), 0, 0, width, height);
      const { data } = g2d.getImageData(0, 0, width, height);
      const found = [];
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const k = (y * width + x) * 4;
          if (color.every((v, c) => Math.abs(data[k + c] - v) < 60)) {
            found.push(y);
            break;
          }
        }
      }
      return [found[0], found[found.length - 1] + 1];
    },
    [time, [r, g, b]],
  );

export default {
  name: 'physics',
  tests: {
    'selected layers fall onto what is there, and one undo takes it back': async (app) => {
      await app.blank({ width: 1280, height: 720, fps: 30, duration: 5 });
      await app.menu('Window', 'Plugins');
      await app.page.locator('[data-plugin="nexus.motion"] [data-testid=plugin-add]').click();
      await app.waitFor((s) => s.plugins.state().active.length === 1, null, 'the plugin');
      const before = await app.studio((s) => {
        const shape = (name, position, props) => s.actions.addLayer('shape', { name, transform: { position }, props });
        shape('Table', [400, 500], { shape: 'rectangle', size: [500, 40], fill: '#ffffff' });
        const balls = [shape('On it', [400, 100], { shape: 'ellipse', size: [80, 80], fill: '#ff0000' }), shape('Past it', [1000, 100], { shape: 'ellipse', size: [80, 80], fill: '#00ff00' })];
        s.editor.selectLayers(balls);
        s.editor.setTime(1);
        return s.docState().past.length;
      });
      await app.page.click('[data-menu=plugins]');
      await app.page.locator('.menu .menu-item', { hasText: 'Motion Tools' }).first().hover();
      await app.page.locator('.menu .menu-item', { hasText: 'Fall and Collide' }).first().click();
      const dialog = app.page.locator('[data-testid=dialog-plugin-tool]');
      await app.setNumber(dialog.locator('[data-param=bounce]'), 0);
      await dialog.locator('[data-testid=tool-run]').click();
      await app.waitFor((s) => s.docState().past.at(-1)?.label.includes('Fall and Collide'), null, 'the movement');
      assert.match((await app.toasts()).join(), /2 layers, 2 collisions/);

      // they wait for the playhead, fall as things do, and come to rest on the table and on the edge of the picture
      near((await place(app, 'On it', 0.9))[1], 100, 0.01);
      near((await place(app, 'On it', 1.3))[1], 100 + 1000 * 0.3 ** 2, 1);
      near((await place(app, 'On it', 4.5))[1], 440, 0.5);
      near((await place(app, 'Past it', 4.5))[1], 680, 0.5);
      assert.deepEqual(await place(app, 'Table', 4.5), [400, 500]);

      assert.equal(await app.studio((s) => s.docState().past.length), before + 1, 'one step');
      await app.studio((s) => s.run('edit.undo'));
      assert.deepEqual(await place(app, 'On it', 4.5), [400, 100]);
    },

    'a script lets things fall onto the letters of a text, wherever their font puts them': async (app) => {
      await app.blank({ width: 1280, height: 720, fps: 30, duration: 4 });
      await app.studio(async (s) => {
        s.actions.newScript('scene', {
          name: 'Falling',
          code: `
            scene.background("#000000");
            const word = scene.create("text", { name: "Word", text: "HE", font: "Archivo Black", fontSize: 220, color: "#0000FF", x: 640, y: 480 });
            const ball = scene.create("circle", { name: "Ball", radius: 40, x: word.bounds().left + 60, y: 60, color: "#FF0000" });
            const hits = physics({ bounce: 0 }).add(word, { fixed: true }).add(ball).run();
            console.log(hits.length, hits[0].other.name);
          `,
        }, { open: false });
        await s.scripts.runScene(s.project().scripts.at(-1).id);
      });
      const [top] = await rows(app, 3, [0, 0, 255]);
      const [, bottom] = await rows(app, 3, [255, 0, 0]);
      near(bottom, top, 1.5, 'the ball lies on the letters');
      const said = await app.studio((s) => s.uiState().console.map((l) => l.text).filter((t) => /Word/.test(t)));
      assert.deepEqual(said, ['1 Word'], 'said once, although the text was measured first');
      // another font is as high as it is
      await app.studio(async (s) => {
        const script = s.project().scripts.find((x) => x.name === 'Falling');
        s.actions.updateScript(script.id, { code: script.code.replace('Archivo Black', 'Pacifico').replace('"HE"', '"xo"') });
        await s.scripts.runScene(script.id);
      });
      const [low] = await rows(app, 3, [0, 0, 255]);
      assert.ok(low > top + 20, 'small letters are lower');
      near((await rows(app, 3, [255, 0, 0]))[1], low, 6, 'and the ball lies on those');
    },

    'the marble run is calculated again when its settings change': async (app) => {
      await app.blank({ width: 640, height: 360, fps: 30, duration: 4 });
      await app.studio((s) => void s.run('template.marble-run'));
      const marbles = (n) => app.waitFor((s, want) => s.editor.comp().layers.filter((l) => /^Marble \d/.test(l.name)).length === want, n, `${n} marbles`);
      await marbles(24);
      assert.ok((await place(app, 'Marble 1', 9.9))[1] > 130, 'the first one has left the first track');
      await app.studio((s) => s.editor.selectLayers([]));
      await app.setNumber(app.page.locator('[data-control=marbles]'), 6);
      await marbles(6);
      const way = await app.studio((s) => JSON.stringify(s.editor.comp().layers.find((l) => l.name === 'Marble 1').transform));
      await app.setNumber(app.page.locator('[data-control=take]'), 2);
      await app.waitFor((s, before) => JSON.stringify(s.editor.comp().layers.find((l) => l.name === 'Marble 1').transform) !== before, way, 'another run');
    },
  },
};

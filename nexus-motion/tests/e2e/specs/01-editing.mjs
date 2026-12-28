import assert from 'node:assert/strict';
import { near, nearAll } from '../lib.mjs';

export default {
  name: 'editing',
  tests: {
    'opens with a rendered starter scene and all panels': async (app) => {
      assert.ok((await app.coverage()) > 0.01, 'there is something to see at once');
      await app.time(2);
      assert.ok((await app.coverage()) > 0.01, 'and later');
      const panels = await app.page.locator('[data-panel]').evaluateAll((els) => els.map((e) => e.dataset.panel));
      for (const p of ['project', 'viewer', 'code', 'inspector', 'timeline']) assert.ok(panels.includes(p), `panel ${p}`);
      // the dock must fit the window exactly
      const right = await app.page.locator('[data-panel=inspector]').evaluate((e) => e.getBoundingClientRect().right);
      assert.ok(right <= 1600 && right > 1580, `inspector ends at ${right}`);
      await app.shot('01-starter');
    },

    'everything fits into the window of a small laptop': async (app) => {
      await app.studio(async (s) => {
        s.projects.newProject({ width: 1920, height: 1080, skipConfirm: true });
        const id = s.actions.newScript('scene', { name: 'Rows', live: false, code: `
const card = scene.create("rect", { name: "Card", radius: 20 });
card.effect("glow");
card.keys("position", [[0, [200, 560]], [1, [1700.7, 1304.8]]]);
card.keys("scale", [[0, 0.4], [1, 1.255]]);
const room = scene.create("scene3d", { name: "Room" });
room.object("box", { name: "Box" }).keys("position", [[0, [0, 0, 0]], [1, [-1110.25, 120.75, -1010.5]]]);` });
        if (!(await s.scripts.runScene(id))) throw new Error(JSON.stringify(s.uiState().scripts[id]));
        s.editor.setTime(1);
      });
      for (const [width, height] of [[1366, 768], [1280, 720]]) {
        await app.page.setViewportSize({ width, height });
        await app.settle(12);
        await app.studio((s) => s.run('window.reset'));
        await app.settle(12);
        for (const name of ['Card', 'Room']) {
          const layer = await app.select(name);
          if (layer.objects) await app.studio((s, l) => s.editor.select({ object: { layerId: l.id, objectId: l.objects[0].id } }), layer);
          await app.settle();
          const cut = await app.page.evaluate(() => {
            const of = (el) => `${el.closest('[data-panel]')?.dataset.panel ?? 'dock'} ${el.dataset.prop ?? el.className}`;
            const bars = [...document.querySelectorAll('.panel-toolbar, .transport, .tl-left-head, .panel-body .row, .dv-tabs-container')].filter((el) => el.clientWidth && (el.scrollWidth > el.clientWidth + 1 || (!el.closest('.panel-body') && el.clientHeight > 40)));
            const rows = [...document.querySelectorAll('[data-panel=inspector] .prop-row')].filter((el) => {
              const value = el.querySelector('.value');
              const right = value.getBoundingClientRect().right;
              return right > el.closest('.section').getBoundingClientRect().right || [...value.children].some((c) => c.getBoundingClientRect().right > right + 0.5);
            });
            return [...bars, ...rows].map(of).concat([...document.querySelectorAll('.dv-tabs-overflow-dropdown-default')].map((el) => `hidden tabs ${el.textContent}`));
          });
          assert.deepEqual(cut, [], `${name} at ${width} × ${height}`);
        }
        await app.shot(`01-window-${width}`);
      }
      // a panel that somebody makes very narrow keeps its buttons, in more rows
      await app.page.setViewportSize({ width: 960, height: 640 });
      await app.settle(12);
      await app.studio((s) => s.run('window.reset'));
      await app.settle(12);
      const lost = await app.page.locator('[data-panel=viewer] button, [data-panel=viewer] select').evaluateAll((els) => {
        const panel = els[0].closest('[data-panel]').getBoundingClientRect();
        return els.filter((el) => el.getBoundingClientRect().right > panel.right || el.getBoundingClientRect().bottom > panel.bottom).map((el) => el.title);
      });
      assert.deepEqual(lost, [], 'no button is out of reach');
    },

    'draws, moves, undoes and redoes a rectangle': async (app) => {
      await app.blank();
      await app.page.click('[data-tool=rect]');
      await app.dragInViewer([200, 150], [500, 350]);
      const [shape] = await app.layers();
      assert.equal(shape.type, 'shape');
      let l = await app.layer(shape.name);
      nearAll(l.transform.position.value, [350, 250], 3, 'position');
      const px = await app.sample([[350, 250], [900, 600]]);
      assert.notDeepEqual(px[0], px[1], 'the rectangle is visible');

      await app.page.keyboard.press('v');
      await app.dragInViewer([350, 250], [650, 400]);
      l = await app.layer(shape.name);
      nearAll(l.transform.position.value, [650, 400], 4, 'moved position');

      await app.page.keyboard.press('Control+z');
      nearAll((await app.layer(shape.name)).transform.position.value, [350, 250], 3, 'after undo');
      await app.page.keyboard.press('Control+Shift+Z');
      nearAll((await app.layer(shape.name)).transform.position.value, [650, 400], 4, 'after redo');
      await app.page.keyboard.press('Control+z');
      await app.page.keyboard.press('Control+z');
      assert.equal((await app.layers()).length, 0, 'undo removes the layer');
    },

    'scales with a corner handle and rotates with the knob': async (app) => {
      await app.blank();
      await app.studio((s) => s.actions.addLayer('shape', { name: 'Box', transform: { position: [640, 360] }, props: { shape: 'rect', size: [200, 200], fill: '#ff0000' } }));
      await app.select('Box');
      await app.dragInViewer([740, 460], [840, 560]);
      const l = await app.layer('Box');
      assert.ok(l.transform.scale.value[0] > 1.3, `scaled up (${l.transform.scale.value})`);
      const reach = 100 * l.transform.scale.value[1];
      const knob = await app.page.evaluate(() => {
        const el = document.querySelector('[data-handle^="rotate:"]');
        const b = el?.getBoundingClientRect();
        return b && [b.x + b.width / 2, b.y + b.height / 2];
      });
      assert.ok(knob, 'rotation knob is shown');
      await app.drag(knob, await app.toPage([640 + reach + 80, 360]));
      near((await app.layer('Box')).transform.rotation.value, 90, 4, 'rotation');
    },

    'moves the anchor point with its own tool, without moving the layer': async (app) => {
      await app.blank();
      await app.studio((s) => s.actions.addLayer('shape', { name: 'Box', transform: { position: [640, 360] }, props: { shape: 'rect', size: [200, 200], fill: '#ff0000' } }));
      await app.select('Box');
      await app.page.locator('[data-panel=viewer] .viewer-stage, [data-panel=viewer]').first().hover();
      await app.page.keyboard.press('y');
      const before = await app.sample([[560, 280], [720, 440], [500, 200]]);
      await app.dragInViewer([640, 360], [543, 262]);
      const l = await app.layer('Box');
      nearAll(l.transform.anchor.value, [-100, -100], 1, 'the anchor snaps to the corner');
      nearAll(l.transform.position.value, [540, 260], 1, 'the position follows the anchor');
      assert.deepEqual(await app.sample([[560, 280], [720, 440], [500, 200]]), before, 'the picture does not change');
      await app.page.keyboard.press('Control+z');
      nearAll((await app.layer('Box')).transform.anchor.value, [0, 0], 0.01, 'one undo step');
    },

    'animates with the stopwatch and interpolates between keyframes': async (app) => {
      await app.blank();
      await app.studio((s) => s.actions.addLayer('shape', { name: 'Ball', transform: { position: [100, 360] }, props: { shape: 'ellipse', size: [80, 80], fill: '#00ff00' } }));
      await app.select('Ball');
      const row = app.page.locator('[data-panel=inspector] [data-prop="transform.position"]');
      await row.locator('.stopwatch').click();
      await app.time(2);
      await app.dragInViewer([100, 360], [900, 360]);
      const l = await app.layer('Ball');
      assert.equal(l.transform.position.keyframes.length, 2, 'moving at another time adds a keyframe');
      await app.time(1);
      const [mid] = await app.sample([[500, 360]]);
      assert.ok(mid[1] > 200 && mid[0] < 80, `the ball is half way at 1 s (${mid})`);
    },

    'shortcuts go on working after a dropdown was used': async (app) => {
      await app.blank();
      const id = await app.studio((s) => s.actions.addLayer('shape', { name: 'Box' }));
      await app.studio((s, id) => s.editor.selectLayers([id]), id);
      const mode = () => app.studio((s) => s.editor.comp().layers[0].blendMode);
      const blend = app.page.locator('[data-panel=inspector]').getByTitle('Blend mode').or(app.page.locator('[data-panel=inspector] select')).first();
      await blend.click();
      await blend.selectOption('screen');
      assert.equal(await mode(), 'screen');
      await app.page.keyboard.press('Control+z');
      assert.equal(await mode(), 'normal');
      await app.page.keyboard.press('Space');
      assert.equal(await app.studio((s) => s.editorState().playing), true, 'Space plays');
      await app.page.keyboard.press('Space');
      // somebody who works with the keyboard stays in the dropdown, and can undo as well
      await blend.focus();
      await app.page.keyboard.press('ArrowDown');
      assert.notEqual(await mode(), 'normal');
      assert.equal(await app.page.evaluate(() => document.activeElement.tagName), 'SELECT');
      await app.page.keyboard.press('Control+z');
      assert.equal(await mode(), 'normal');
    },

    'duplicates, reorders, groups and deletes from the keyboard': async (app) => {
      await app.blank();
      await app.studio((s) => {
        s.actions.addLayer('solid', { name: 'A' });
        s.actions.addLayer('solid', { name: 'B' });
      });
      await app.select('A');
      await app.page.locator('[data-panel=timeline]').hover();
      await app.page.keyboard.press('Control+d');
      assert.equal((await app.layers()).length, 3);
      await app.page.keyboard.press('Control+a');
      await app.page.keyboard.press('Control+g');
      const names = (await app.layers()).map((l) => l.type);
      assert.ok(names.includes('group'), `group created (${names})`);
      await app.page.keyboard.press('Control+a');
      await app.page.keyboard.press('Delete');
      assert.equal((await app.layers()).length, 0);
    },

    'opens menus, the command palette and settings': async (app) => {
      await app.page.click('[data-menu=layer]');
      await app.page.waitForSelector('.menu .menu-item');
      await app.page.keyboard.press('Escape');
      await app.page.locator('[data-panel=viewer]').hover();
      await app.page.keyboard.press('Control+k');
      await app.page.waitForSelector('[data-testid=palette]');
      await app.page.keyboard.type('new solid');
      await app.page.keyboard.press('Enter');
      await app.waitFor((s) => s.editor.comp().layers.some((l) => l.type === 'solid'), null, 'the palette to run New Solid');
      // from inside the code editor the palette is Ctrl+Shift+P (Ctrl+K starts editor chords)
      await app.page.click('[data-testid=code-editor] .view-lines');
      await app.page.keyboard.press('Control+Shift+P');
      await app.page.waitForSelector('[data-testid=palette]');
      await app.page.keyboard.press('Escape');
      await app.studio((s) => s.run('file.settings'));
      await app.page.waitForSelector('[data-testid=dialog-settings]');
      await app.shot('01-settings');
    },
  },
};

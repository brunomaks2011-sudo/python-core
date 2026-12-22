import assert from 'node:assert/strict';
import { near } from '../lib.mjs';

/** One shape with position X keyframes at 0 s (0) and 2 s (100). */
async function animated(app) {
  await app.blank();
  await app.studio((s) => {
    s.actions.addLayer('shape', { name: 'Box' });
    const id = s.editor.comp().layers[0].id;
    s.actions.setProp([id], 'transform.rotation', 0, { compTime: 0, forceKey: true });
    s.actions.setProp([id], 'transform.rotation', 100, { compTime: 2, forceKey: true });
    s.editor.selectLayers([id]);
  });
  await app.settle();
}
const rotationKeys = async (app) => (await app.layer('Box')).transform.rotation.keyframes;

export default {
  name: 'timeline',
  tests: {
    'scrubs on the ruler and steps frames': async (app) => {
      await app.blank();
      const ruler = await app.page.locator('[data-testid=ruler]').boundingBox();
      await app.page.mouse.click(await app.timeX(1.5), ruler.y + 18);
      near(await app.studio((s) => s.editor.time()), 1.5, 0.05, 'time');
      await app.page.locator('[data-panel=viewer]').hover();
      const t = await app.studio((s) => s.editor.time());
      await app.page.keyboard.press('PageDown');
      near((await app.studio((s) => s.editor.time())) - t, 1 / 30, 1e-6, 'one frame');
    },

    'plays in real time and stops on the frame grid': async (app) => {
      await app.blank();
      await app.page.locator('[data-panel=viewer]').hover();
      await app.page.keyboard.press('Space');
      await app.page.waitForTimeout(700);
      await app.page.keyboard.press('Space');
      const t = await app.studio((s) => s.editor.time());
      assert.ok(t > 0.3 && t < 1.6, `advanced to ${t}`);
      near(t * 30, Math.round(t * 30), 1e-6, 'on a frame');
    },

    'moves and trims a layer bar, snapping to the playhead': async (app) => {
      await app.blank();
      await app.studio((s) => s.actions.addLayer('solid', { name: 'Bar', inPoint: 0, outPoint: 1 }));
      await app.settle();
      await app.time(2);
      // the pointer lands 4 px short of the playhead: snapping closes the gap exactly
      await app.drag(await app.trackPoint(0.5, 0), [(await app.timeX(2.5)) - 4, (await app.trackPoint(0, 0))[1]]);
      let l = await app.layer('Bar');
      near(l.inPoint, 2, 1e-6, 'in point snapped to the playhead');
      near(l.outPoint, 3, 1e-6, 'duration kept');
      await app.drag(await app.trackPoint(3, 0), await app.trackPoint(3.5, 0));
      l = await app.layer('Bar');
      near(l.outPoint, 3.5, 1 / 30 + 1e-6, 'trimmed out point');
      near(l.inPoint, 2, 1e-6, 'in point unchanged');
      await app.page.keyboard.press('Control+z');
      await app.page.keyboard.press('Control+z');
      near((await app.layer('Bar')).inPoint, 0, 1e-6, 'each drag is one undo step');
    },

    'moves keyframes and snaps them where they were dropped': async (app) => {
      await animated(app);
      await app.studio((s) => {
        s.actions.addMarker(1.2);
        s.editor.toggleExpanded(s.editor.comp().layers[0].id, true);
      });
      await app.settle();
      const row = await app.page.locator('[data-panel=timeline] [data-prop="transform.rotation"]').boundingBox();
      const y = row.y + 12;
      await app.drag([await app.timeX(2), y], [(await app.timeX(1.2)) + 4, y], { steps: 12 });
      const keys = await rotationKeys(app);
      assert.equal(keys.length, 2);
      near(keys[1].time, 1.2, 1e-6, 'keyframe snapped to the marker');
      near(keys[0].time, 0, 1e-6, 'other keyframe unchanged');
    },

    'shows only animated properties with U': async (app) => {
      await app.blank({ width: 400, height: 300, fps: 30, duration: 2 });
      await app.studio((s) => {
        const moving = s.actions.addLayer('shape', { name: 'moving' });
        s.actions.addLayer('shape', { name: 'still' });
        s.actions.toggleStopwatch(moving, 'transform.rotation');
      });
      const names = () => app.page.locator('.tl-row.prop[data-prop]').evaluateAll((rows) => rows.map((r) => r.dataset.prop));
      await app.page.locator('[data-testid=tracks]').hover();
      await app.page.keyboard.press('u');
      await app.settle();
      assert.deepEqual(await names(), ['transform.rotation']);
      await app.page.keyboard.press('u');
      await app.settle();
      assert.deepEqual(await names(), []);
    },

    'edits values and easing in the graph editor': async (app) => {
      await animated(app);
      await app.page.click('[data-testid=graph-toggle]');
      await app.settle();
      const g = await app.page.locator('[data-testid=graph-editor]').boundingBox();
      // auto-fit pads the 0..100 range by 12% and the plot by 30 px top / 14 px bottom
      const plot = g.height - 44;
      const y = (v) => g.y + 30 + plot - ((v + 12) / 124) * plot;
      const from = [await app.timeX(2), y(100)];
      const to = [await app.timeX(2), y(40)];
      await app.drag(from, to, { steps: 15 });
      let keys = await rotationKeys(app);
      near(keys[1].value, 40, 2.5, 'the key follows the pointer without drifting');
      near(keys[1].time, 2, 1e-6, 'time unchanged');

      // drag the outgoing handle of the first key: the segment becomes a bezier
      await app.studio((s) => {
        const l = s.editor.comp().layers[0];
        s.editor.select({ keys: [`${l.id}|transform.rotation|${l.transform.rotation.keyframes[0].id}`] });
      });
      await app.settle();
      const y2 = (v) => g.y + 30 + plot - ((v + 4.8) / 49.6) * plot; // refitted to 0..40
      await app.drag([await app.timeX(2 / 3), y2(40 / 3)], [await app.timeX(1), y2(0)], { steps: 10 });
      keys = await rotationKeys(app);
      assert.equal(keys[0].easing.type, 'bezier');
      near(keys[0].easing.x1, 0.5, 0.03, 'handle time');
      near(keys[0].easing.y1, 0, 0.06, 'handle value');
      await app.shot('02-graph');
    },

    'applies easing from the keyboard and keeps named curves editable': async (app) => {
      await animated(app);
      await app.studio((s) => {
        const l = s.editor.comp().layers[0];
        s.editor.select({ keys: l.transform.rotation.keyframes.map((k) => `${l.id}|transform.rotation|${k.id}`) });
      });
      await app.page.locator('[data-panel=viewer]').hover();
      await app.page.keyboard.press('F9');
      assert.equal((await rotationKeys(app))[0].easing.type, 'bezier');
      await app.time(0.2);
      const early = await app.studio((s) => s.engine.geometry(s.editor.comp().layers[0].id)?.matrix);
      assert.ok(early, 'geometry available');
      // 10% of the way in time is well under 10% of the way in value
      assert.ok(Math.atan2(early.b, early.a) * (180 / Math.PI) < 6, 'eases in slowly');
    },
  },
};

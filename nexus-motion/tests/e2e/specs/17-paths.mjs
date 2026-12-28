import assert from 'node:assert/strict';
import { near, nearAll } from '../lib.mjs';

/** The middle of a handle on the page. */
async function handle(app, name) {
  const box = await app.page.locator(`.viewer [data-handle="${name}"]`).boundingBox();
  assert.ok(box, `handle ${name} is shown`);
  return [box.x + box.width / 2, box.y + box.height / 2];
}

/** Where a distance in the composition leads from a point of the page. */
async function moved(app, from, [dx, dy]) {
  const [a, b] = [await app.toPage([0, 0]), await app.toPage([dx, dy])];
  return [from[0] + b[0] - a[0], from[1] + b[1] - a[1]];
}

/** A box that goes to the right in two seconds and then down in two more. */
async function moving(app, init = {}) {
  await app.blank({ width: 1280, height: 720, fps: 30, duration: 4 });
  const id = await app.studio((s, o) => {
    const layer = s.actions.addLayer('shape', { name: 'Box', transform: { position: [200, 200] }, props: { shape: 'rectangle', size: [120, 40], fill: '#ff0000' }, ...o });
    for (const [t, p] of [[0, [200, 200]], [2, [700, 200]], [4, [700, 600]]]) s.actions.setProp([layer], 'transform.position', p, { compTime: t, forceKey: true });
    s.editor.selectLayers([layer]);
    s.editor.setTime(1);
    return layer;
  }, init);
  await app.settle();
  return id;
}

const keyframes = async (app) => (await app.layer('Box')).transform.position.keyframes;
const steps = (app) => app.studio((s) => s.docState().past.map((x) => x.label));

export default {
  name: 'paths',
  tests: {
    'shows and changes the way of a layer in the picture': async (app) => {
      const id = await moving(app);
      const at = (k, part = 'p') => handle(app, `motion:${id}:${k}:${part}`);
      const begun = (await steps(app)).length;

      // a keyframe that is not at the playhead moves alone
      const p = await at(1);
      await app.drag(p, await moved(app, p, [100, -50]));
      let k = await keyframes(app);
      assert.deepEqual(k.map((x) => x.value.map(Math.round)), [[200, 200], [800, 150], [700, 600]]);
      nearAll((await app.sample([[500, 175]]))[0].slice(0, 3), [255, 0, 0], 40, 'the picture follows');

      // Alt+click bends the way there, the handles stay in line and are pulled apart with Alt
      await app.page.keyboard.down('Alt');
      await app.page.mouse.click(...(await at(1)));
      await app.page.keyboard.up('Alt');
      await app.settle();
      k = await keyframes(app);
      assert.ok(k[1].inTangent[0] < -20 && k[1].outTangent, 'a corner becomes a curve');
      const cross = ([ax, ay], [bx, by]) => (ax * by - ay * bx) / (Math.hypot(ax, ay) * Math.hypot(bx, by));
      near(cross(k[1].inTangent, k[1].outTangent), 0, 0.001, 'in line');
      let h = await at(1, 'o');
      await app.drag(h, await moved(app, h, [60, 40]));
      const bent = (await keyframes(app))[1];
      nearAll(bent.outTangent, [k[1].outTangent[0] + 60, k[1].outTangent[1] + 40], 3, 'handle');
      near(cross(bent.inTangent, bent.outTangent), 0, 0.001, 'still in line');
      near(Math.hypot(...bent.inTangent), Math.hypot(...k[1].inTangent), 0.1, 'as long as before');
      h = await at(1, 'o');
      await app.drag(h, await moved(app, h, [0, 100]), { modifiers: ['Alt'] });
      nearAll((await keyframes(app))[1].inTangent, bent.inTangent, 0.01, 'the other handle stays');

      // a double-click on the line adds a keyframe and changes nothing else
      const place = async (t) => {
        await app.time(t);
        const { tx, ty } = await app.studio((s, layer) => s.engine.geometry(layer).matrix, id);
        return [tx, ty];
      };
      const before = [];
      for (const t of [0.5, 1.5, 2.5, 3.5, 1]) before.push(await place(t));
      const line = await app.page.locator(`.viewer [data-line="motion:${id}"]`).evaluate((el) => {
        const m = el.getScreenCTM();
        const q = new DOMPoint(...el.getAttribute('points').split(' ').at(Math.round(el.points.numberOfItems * 0.75)).split(',').map(Number)).matrixTransform(m);
        return [q.x, q.y];
      });
      await app.page.mouse.dblclick(...line);
      await app.settle();
      k = await keyframes(app);
      assert.equal(k.length, 4);
      assert.ok(k[2].time > 2.5 && k[2].time < 3.5, `added at ${k[2].time}`);
      assert.deepEqual(await app.studio((s) => s.editorState().selection.keys.map((key) => key.split('|')[2])), [k[2].id], 'the new one is selected');
      for (const [i, t] of [0.5, 1.5, 2.5, 3.5, 1].entries()) nearAll(await place(t), before[i], 0.6, `the way at ${t}`);

      // Ctrl+click takes one away
      await app.page.keyboard.down('Control');
      await app.page.mouse.click(...(await at(2)));
      await app.page.keyboard.up('Control');
      await app.settle();
      assert.equal((await keyframes(app)).length, 3);
      assert.equal((await steps(app)).length, begun + 6, 'every gesture is one step');

      // Escape lets go
      h = await at(2);
      await app.page.mouse.move(...h);
      await app.page.mouse.down();
      await app.page.mouse.move(h[0] - 60, h[1] - 60, { steps: 4 });
      assert.notDeepEqual((await keyframes(app))[2].value, [700, 600]);
      await app.page.keyboard.press('Escape');
      await app.page.mouse.up();
      await app.settle();
      assert.deepEqual((await keyframes(app))[2].value, [700, 600]);
      assert.equal((await steps(app)).length, begun + 6);
      await app.shot('17-motion-path');
    },

    'moves the whole layer by the keyframe at the playhead': async (app) => {
      const id = await moving(app);
      await app.time(2);
      const p = await handle(app, `motion:${id}:1:p`);
      await app.drag(p, await moved(app, p, [40, 40]));
      assert.deepEqual((await keyframes(app))[1].value.map(Math.round), [740, 240]);
      assert.equal((await steps(app)).at(-1), 'Move Box');
      assert.deepEqual(await app.studio((s) => s.editorState().selection.layers), [id]);
      // where it rests after the last one, dragging it goes on from there
      await app.studio((s) => s.actions.setProp(s.editorState().selection.layers, 'transform.position', [600, 500], { compTime: 3, forceKey: true }));
      await app.studio((s) => s.actions.deleteKeys(s.editor.comp().layers[0].transform.position.keyframes.slice(-1).map((k) => `${s.editor.comp().layers[0].id}|transform.position|${k.id}`)));
      await app.time(3.5);
      await app.dragInViewer([600, 500], [500, 560]);
      assert.deepEqual((await keyframes(app)).slice(-2).map((x) => [x.time, ...x.value.map(Math.round)]), [[3, 600, 500], [3.5, 500, 560]]);
      await app.page.keyboard.press('Control+z');
      // a click selects the keyframe, and the arrow keys and Delete then belong to it
      await app.time(1);
      await app.page.mouse.click(...(await handle(app, `motion:${id}:1:p`)));
      await app.settle();
      assert.equal(await app.studio((s) => s.editorState().selection.keys.length), 1);
      await app.page.keyboard.press('Delete');
      assert.deepEqual((await keyframes(app)).map((x) => x.time), [0, 3]);
    },

    'smooths, straightens and evens out a motion path': async (app) => {
      await moving(app);
      const run = async (id) => {
        await app.studio((s, c) => s.run(c), id);
        return keyframes(app);
      };
      let k = await run('key.smoothPath');
      assert.ok(k[1].inTangent && k[1].outTangent, 'smooth');
      await app.shot('17-smooth');
      k = await run('key.straightPath');
      assert.ok(!k.some((x) => x.inTangent || x.outTangent), 'straight');
      // 500 pixels and then 400
      k = await run('key.evenSpeed');
      near(k[1].time, (4 * 500) / 900, 0.01, 'time of the middle one');
      const menu = app.page.locator('.menubar');
      await menu.getByText('Animation', { exact: true }).click();
      await app.page.getByText('Motion Path', { exact: true }).hover();
      await app.page.getByText('Smooth Motion Path', { exact: true }).click();
      assert.ok((await keyframes(app))[1].inTangent, 'also from the menu');
    },

    'turns a layer the way it moves': async (app) => {
      await moving(app);
      // 120 × 40: above and below the middle it is empty as long as it lies flat
      await app.time(3);
      const down = [[700, 445], [745, 400]];
      let [tip, side] = await app.sample(down);
      nearAll(tip.slice(0, 3), side.slice(0, 3).map(() => tip[0]), 60, 'background above');
      assert.ok(side[0] > 200, 'lies flat');
      await app.page.locator('[data-panel=inspector]').getByRole('button', { name: 'Orient to path' }).click();
      await app.settle();
      [tip, side] = await app.sample(down);
      assert.ok(tip[0] > 200 && side[0] < 100, 'stands upright on the way down');
      assert.equal((await app.layer('Box')).orient, true);
      await app.page.keyboard.press('Control+Alt+o');
      await app.settle();
      assert.ok(!(await app.layer('Box')).orient);
      await app.page.keyboard.press('Control+z');
      assert.equal((await app.layer('Box')).orient, true);
      await app.settle();
      // its box and the knob turn along
      const knob = await handle(app, `rotate:${(await app.layer('Box')).id}`);
      const middle = await app.toPage([700, 400]);
      assert.ok(Math.abs(knob[1] - middle[1]) < 8 && knob[0] > middle[0], 'the knob is at the side');
    },

    'edits the points of a drawn path and of a mask': async (app) => {
      await app.blank({ width: 1280, height: 720, fps: 30, duration: 4 });
      await app.page.keyboard.press('g');
      for (const p of [[300, 500], [500, 200], [700, 500]]) await app.clickInViewer(p);
      await app.page.keyboard.press('Enter');
      await app.page.keyboard.press('v');
      await app.settle();
      const [{ id, name }] = await app.layers();
      const path = async () => (await app.layer(name)).props.path.value;
      const at = (k, part = 'p') => handle(app, `vertex:${id}:props.path:${k}:${part}`);
      assert.equal((await path()).vertices.length, 3);

      // a corner becomes round, and corners again
      await app.page.keyboard.down('Alt');
      await app.page.mouse.click(...(await at(1)));
      await app.settle();
      assert.ok((await path()).vertices[1].o[0] > 20);
      await app.page.mouse.click(...(await at(1)));
      await app.page.keyboard.up('Alt');
      await app.settle();
      assert.deepEqual((await path()).vertices[1].o, [0, 0]);

      const p = await at(1);
      await app.drag(p, await moved(app, p, [0, 60]));
      const { vertices } = await path();
      near(vertices[1].p[1] - vertices[0].p[1], -240, 2, 'dragged point');

      // a double-click on the line adds a point there, Ctrl+click removes one
      const [a, b] = [await at(1), await at(2)];
      await app.page.mouse.dblclick(a[0] * 0.4 + b[0] * 0.6, a[1] * 0.4 + b[1] * 0.6);
      await app.settle();
      assert.equal((await path()).vertices.length, 4);
      const q = (await path()).vertices;
      near((q[2].p[0] - q[1].p[0]) / (q[3].p[0] - q[1].p[0]), 0.6, 0.03, 'place of the new point');
      await app.page.keyboard.down('Control');
      await app.page.mouse.click(...(await at(2)));
      await app.page.keyboard.up('Control');
      await app.settle();
      assert.equal((await path()).vertices.length, 3);

      // the same for a mask that is animated: every keyframe gets the point
      await app.studio((s) => {
        const layer = s.actions.addLayer('solid', { name: 'Sky', props: { color: '#0000ff' } });
        s.editor.selectLayers([layer]);
        s.run('layer.mask');
        const mask = s.editor.comp().layers.find((l) => l.id === layer).masks[0];
        const at = `masks.${mask.id}.path`;
        s.actions.setProp([layer], at, mask.path.value, { compTime: 0, forceKey: true });
        s.actions.setProp([layer], at, { ...mask.path.value, vertices: mask.path.value.vertices.map((v) => ({ ...v, p: [v.p[0] / 2, v.p[1] / 2] })) }, { compTime: 2, forceKey: true });
        s.editor.setTime(0);
      });
      await app.settle();
      const sky = await app.layer('Sky');
      const mask = `vertex:${sky.id}:masks.${sky.masks[0].id}.path`;
      const [c, d] = [await handle(app, `${mask}:0:p`), await handle(app, `${mask}:1:p`)];
      await app.page.mouse.dblclick((c[0] + d[0]) / 2, (c[1] + d[1]) / 2);
      await app.settle();
      assert.deepEqual((await app.layer('Sky')).masks[0].path.keyframes.map((k) => k.value.vertices.length), [5, 5]);
      await app.shot('17-mask');
    },
  },
};

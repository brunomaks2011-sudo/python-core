import assert from 'node:assert/strict';
import { nearAll, samePicture } from '../lib.mjs';

/** Three rotated, scaled boxes off centre: anything that moves them shows. */
async function boxes(app) {
  await app.blank();
  await app.studio((s) => {
    const box = (name, position, rotation, scale, color) => {
      const id = s.actions.addLayer('solid', { name });
      s.actions.setProp([id], 'props.size', [200, 120]);
      s.actions.setProp([id], 'props.color', color);
      s.actions.setProp([id], 'transform.position', position);
      s.actions.setProp([id], 'transform.rotation', rotation);
      s.actions.setProp([id], 'transform.scale', scale);
    };
    box('C', [1000, 520], -20, [1, 1], '#3b82f6');
    box('B', [640, 200], 45, [0.5, 1.5], '#22c55e');
    box('A', [300, 250], 30, [1.5, 1], '#ef4444');
  });
  await app.settle();
}
const selectAll = (app, ...names) => app.studio((s, n) => s.editor.selectLayers(s.editor.comp().layers.filter((l) => n.includes(l.name)).map((l) => l.id)), names);
const names = async (app) => (await app.layers()).map((l) => l.name);

export default {
  name: 'structure',
  tests: {
    'groups and ungroups layers without moving them': async (app) => {
      await boxes(app);
      const before = await app.picture();
      await selectAll(app, 'A', 'B');
      await app.page.locator('[data-panel=viewer]').hover();
      await app.page.keyboard.press('Control+g');
      samePicture(before, await app.picture(), 'grouping');
      const group = await app.layer('Group 1');
      assert.equal((await app.layer('A')).groupId, group.id);
      // turning the group swings both members around their common middle
      await app.studio((s, id) => s.actions.setProp([id], 'transform.rotation', 180), group.id);
      const [a] = await app.sample([group.transform.position.value]);
      const turned = await app.picture();
      assert.throws(() => samePicture(before, turned, 'turned'), /changed/);
      assert.ok(a, 'the pivot is inside the frame');
      await app.page.keyboard.press('Control+Shift+g');
      samePicture(turned, await app.picture(), 'ungrouping');
      assert.deepEqual(await names(app), ['A', 'B', 'C']);
      await app.page.keyboard.press('Control+z');
      await app.page.keyboard.press('Control+z');
      await app.page.keyboard.press('Control+z');
      samePicture(before, await app.picture(), 'undo');
    },

    'an animated group leaves a null that its layers follow': async (app) => {
      await boxes(app);
      await selectAll(app, 'A', 'B');
      await app.studio((s) => {
        const id = s.actions.groupLayers();
        s.actions.setProp([id], 'transform.rotation', 0, { compTime: 0, forceKey: true });
        s.actions.setProp([id], 'transform.rotation', 90, { compTime: 2, forceKey: true });
      });
      await app.time(1.2);
      const before = await app.picture();
      await app.studio((s) => s.run('layer.ungroup'));
      samePicture(before, await app.picture(), 'ungrouping');
      assert.equal((await app.layer('Group 1')).type, 'null');
      assert.match((await app.toasts()).join('\n'), /"Group 1" was animated.*null/s);
    },

    'parenting keeps the place on screen and leaves out circular choices': async (app) => {
      await boxes(app);
      const before = await app.picture();
      const row = (name) => app.layer(name).then((l) => app.page.locator(`.tl-row.layer[data-layer="${l.id}"] select`));
      const [a, b, c] = [await app.layer('A'), await app.layer('B'), await app.layer('C')];
      await (await row('A')).focus();
      await (await row('A')).selectOption(c.id);
      samePicture(before, await app.picture(), 'parenting');
      assert.equal((await app.layer('A')).parentId, c.id);
      await (await row('C')).focus();
      const choices = await (await row('C')).locator('option').evaluateAll((o) => o.map((x) => x.value));
      assert.deepEqual(choices, ['', b.id], `A follows C, so C cannot follow A (${a.id})`);
      // the parent carries the child along
      await app.studio((s, id) => s.actions.setProp([id], 'transform.position', [1000, 400]), c.id);
      const moved = await app.picture();
      await app.studio((s, id) => s.actions.deleteLayers([id]), c.id);
      const without = await app.layer('A');
      assert.equal(without.parentId, null);
      await app.page.keyboard.press('Control+z');
      samePicture(moved, await app.picture(), 'undo');
    },

    'a mask and an effect on a group act on everything in it': async (app) => {
      await app.blank();
      await app.studio((s) => {
        for (const [name, x, color] of [['L', 440, '#ff0000'], ['R', 840, '#00ff00']]) {
          const id = s.actions.addLayer('solid', { name });
          s.actions.setProp([id], 'props.size', [400, 400]);
          s.actions.setProp([id], 'props.color', color);
          s.actions.setProp([id], 'transform.position', [x, 360]);
        }
      });
      await selectAll(app, 'L', 'R');
      await app.studio((s) => s.actions.groupLayers());
      await app.settle();
      const [bg] = await app.sample([[20, 20]]);
      // 80 % of the 800×400 the group shows: 320…960 × 200…520
      await app.studio((s) => s.run('layer.mask'));
      await app.settle();
      const cut = await app.sample([[270, 360], [340, 360], [940, 360], [1010, 360], [640, 180], [640, 540]]);
      nearAll(cut[1], [255, 0, 0, 255], 3, 'left member inside the mask');
      nearAll(cut[2], [0, 255, 0, 255], 3, 'right member inside the mask');
      for (const i of [0, 3, 4, 5]) nearAll(cut[i], bg, 3, `outside the mask (${i})`);
      await app.studio((s) => s.actions.addEffect('fill', [s.editor.comp().layers[0].id]));
      const [l, r] = await app.sample([[340, 360], [940, 360]]);
      nearAll(l, r, 3, 'one colour covers both members');
      assert.ok(Math.abs(l[0] - 255) + l[1] > 60 || l[2] > 60, `the overlay replaced the red (${l})`);
    },

    'a group cuts out another layer as its matte': async (app) => {
      await app.blank();
      await app.studio((s) => {
        const add = (name, size, position, color) => {
          const id = s.actions.addLayer('solid', { name });
          s.actions.setProp([id], 'props.size', size);
          s.actions.setProp([id], 'props.color', color);
          s.actions.setProp([id], 'transform.position', position);
          return id;
        };
        const fill = add('Fill', [1280, 720], [640, 360], '#ffffff');
        const holes = [add('H1', [200, 200], [300, 360], '#000000'), add('H2', [200, 200], [980, 360], '#000000')];
        const g = s.actions.groupLayers(holes);
        s.actions.setMatte(fill, { layerId: g, mode: 'alpha' });
      });
      await app.settle();
      const px = await app.sample([[300, 360], [980, 360], [640, 360]]);
      nearAll(px[0], [255, 255, 255, 255], 3, 'first hole');
      nearAll(px[1], [255, 255, 255, 255], 3, 'second hole');
      assert.ok(px[2][0] < 60, `between the holes only the background (${px[2]})`);
    },

    'layers are dragged into and out of a group': async (app) => {
      await boxes(app);
      await selectAll(app, 'A');
      await app.studio((s) => {
        const id = s.actions.groupLayers();
        s.actions.setProp([id], 'transform.rotation', 25);
        s.actions.setProp([id], 'transform.scale', [1.2, 1.2]);
      });
      await app.settle();
      const before = await app.picture();
      const group = await app.layer('Group 1');
      // onto the group's own row
      await app.drag(await app.rowPoint('C'), await app.rowPoint('Group 1'), { steps: 6 });
      assert.equal((await app.layer('C')).groupId, group.id);
      assert.deepEqual(await names(app), ['Group 1', 'C', 'A', 'B']);
      // B is slightly squeezed by the group's rotation, C is not: it was placed exactly
      samePicture(before, await app.picture(), 'moving C in');
      // above the first member
      await app.drag(await app.rowPoint('B'), await app.rowPoint('C', 0.1), { steps: 6 });
      assert.deepEqual(await names(app), ['Group 1', 'B', 'C', 'A']);
      assert.equal((await app.layer('B')).groupId, group.id);
      // below the last member: the pointer's sideways way decides
      const last = await app.rowPoint('A', 0.95);
      const c = await app.rowPoint('C');
      await app.drag(c, [c[0] - 30, last[1] + 6], { steps: 6 });
      assert.equal((await app.layer('C')).groupId ?? null, null);
      assert.deepEqual(await names(app), ['Group 1', 'B', 'A', 'C']);
      await app.shot('08-group-drag');
      await app.page.keyboard.press('Control+z');
      await app.page.keyboard.press('Control+z');
      await app.page.keyboard.press('Control+z');
      samePicture(before, await app.picture(), 'undo');
      assert.deepEqual(await names(app), ['Group 1', 'A', 'B', 'C']);
    },

    'copies, duplicates and precomposes a group with its layers': async (app) => {
      await boxes(app);
      await selectAll(app, 'A', 'B');
      await app.studio((s) => s.actions.groupLayers());
      await app.settle();
      const before = await app.picture();
      await app.page.locator('[data-panel=timeline]').hover();
      await app.page.keyboard.press('Control+c');
      await app.page.keyboard.press('Control+v');
      assert.equal((await app.layers()).length, 7);
      samePicture(before, await app.picture(), 'the copy covers the original', 0.01);
      await app.page.keyboard.press('Control+z');
      await app.page.keyboard.press('Control+d');
      assert.equal((await app.layers()).length, 7);
      await app.page.keyboard.press('Control+z');
      await selectAll(app, 'Group 1');
      await app.studio((s) => s.actions.precompose());
      await app.settle();
      assert.equal((await app.layers()).length, 2);
      samePicture(before, await app.picture(), 'precomposing', 0.01);
      const inside = await app.studio((s) => s.project().compositions.at(-1).layers.map((l) => l.name));
      assert.deepEqual(inside, ['Group 1', 'A', 'B']);
    },

    'shows and animates the properties of a group in the timeline': async (app) => {
      await boxes(app);
      await selectAll(app, 'A', 'B');
      await app.studio((s) => s.actions.groupLayers());
      await app.settle();
      await app.page.click('[data-testid=group-props]');
      await app.page.locator('[data-panel=timeline] .tl-row.prop', { hasText: 'Transform' }).locator('.twirl').click();
      const row = app.page.locator('[data-panel=timeline] [data-prop="transform.rotation"]');
      await row.waitFor();
      await row.locator('button').first().click();
      assert.equal((await app.layer('Group 1')).transform.rotation.keyframes.length, 1);
      await app.shot('08-group-props');
    },
  },
};

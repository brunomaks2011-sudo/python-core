/** Objects, lights and the camera of 3D layers, worked on in the viewer with the mouse. */
import assert from 'node:assert/strict';
import { near } from '../lib.mjs';

const ROOM = `
scene.background("#101218");
scene.create("rect", { name: "Card", x: 70, y: 60, width: 90, height: 80, color: "#3355ff" });
const room = scene.create("scene3d", { name: "Room", cameraPosition: [0, 0, 8], cameraTarget: [0, 0, 0], environment: "none", shadows: false });
room.object("box", { name: "Box", size: [1.6, 1.6, 1.6], color: "#ff8a3d" });
room.object("sphere", { name: "Ball", position: [3, 1, 0], radius: 0.6, color: "#3ddc97" });
room.object("directionalLight", { name: "Sun", position: [-1.5, 2, 3], target: [0, 0, 0] });
`;

/** A 3D layer over a card. Its camera looks straight ahead, so that a unit is as long everywhere on the plane z = 0. */
async function build(app, code = ROOM) {
  await app.blank({ width: 640, height: 360, duration: 2 });
  await app.studio(async (s, code) => {
    const id = s.actions.newScript('scene', { name: 'Room', live: false, code }, { open: false });
    if (!(await s.scripts.runScene(id))) throw new Error(JSON.stringify(s.uiState().scripts[id]));
    s.editor.selectLayers([]);
  }, code);
  await app.waitFor((s) => {
    const room = s.editor.comp().layers.find((l) => l.name === 'Room');
    const scene = s.engine.scene3d(room.id);
    return !!scene && room.objects.every((o) => scene.place(o.id));
  }, null, 'the 3D scene');
  await app.settle();
}

/** Where something is on the page: the middle of an object of the 3D layer "Room". */
const middle = (app, name) =>
  app.studio((s, name) => {
    const layer = s.editor.comp().layers.find((l) => l.name === 'Room');
    const scene = s.engine.scene3d(layer.id);
    const { matrix } = scene.place(layer.objects.find((o) => o.name === name).id);
    const [x, y] = scene.view.project([matrix[12], matrix[13], matrix[14]]);
    const m = s.engine.geometry(layer.id).matrix;
    const comp = s.editor.comp();
    const stage = document.querySelector('.viewer-stage').getBoundingClientRect();
    return [stage.x + ((m.a * x + m.c * y + m.tx) / comp.width) * stage.width, stage.y + ((m.b * x + m.d * y + m.ty) / comp.height) * stage.height];
  }, name);

/** A point of a handle on the page: `part` of the way along its line. */
const grip = async (app, name, part = 0.7) => {
  const at = await app.page.evaluate(
    ([name, part]) => {
      const g = document.querySelector(`.viewer-overlay [data-object] [data-handle$=":${name}"]`);
      const line = g?.querySelector('.reach');
      if (!g) return null;
      if (!line) {
        const b = (g.querySelector('rect') ?? g.querySelector('circle')).getBoundingClientRect();
        return [b.x + b.width / 2, b.y + b.height / 2];
      }
      const p = line.getPointAtLength(line.getTotalLength() * part).matrixTransform(line.getScreenCTM());
      return [p.x, p.y];
    },
    [name, part],
  );
  assert.ok(at, `there is a handle "${name}"`);
  return at;
};

/** Pixels of the page in one unit of the scene, eight units in front of the camera. */
const unit = (app) =>
  app.studio((s) => {
    const { fieldOfView, fov } = s.editor.comp().layers.find((l) => l.name === 'Room').props;
    const angle = ((fov ?? fieldOfView)?.value * Math.PI) / 180;
    return document.querySelector('.viewer-stage').getBoundingClientRect().height / (2 * 8 * Math.tan(angle / 2));
  });

const selected = (app) =>
  app.studio((s) => {
    const { layers, object } = s.editorState().selection;
    const comp = s.editor.comp();
    const name = (id) => comp.layers.find((l) => l.id === id)?.name;
    return { layers: layers.map(name), object: comp.layers.find((l) => l.id === object?.layerId)?.objects.find((o) => o.id === object.objectId)?.name ?? null };
  });

/** The values of an object at the playhead. */
const object = (app, name) =>
  app.studio((s, name) => {
    const o = s.editor.comp().layers.find((l) => l.name === 'Room').objects.find((o) => o.name === name);
    return o && Object.fromEntries(Object.entries(o.props).map(([k, p]) => [k, p.keyframes ? p.keyframes.map((k) => [k.time, k.value]) : (p.value ?? p)]));
  }, name);

const move = (at, dx, dy) => [at[0] + dx, at[1] + dy];
const undoSteps = (app) => app.studio((s) => s.docState().past.length);

export default {
  name: 'objects in 3D',
  tests: {
    'clicks select objects, and drags move them': async (app) => {
      await build(app);
      await app.page.mouse.click(...(await middle(app, 'Box')));
      await app.settle();
      assert.deepEqual(await selected(app), { layers: ['Room'], object: 'Box' });
      assert.equal(await app.page.locator('.viewer-overlay [data-object]').count(), 1, 'its handles are shown');
      assert.equal(await app.page.locator('[data-handle^="scale:"]').count(), 0, 'those of the layer are not');
      assert.ok(await app.page.locator('[data-panel=inspector] .card[aria-current]', { hasText: 'Box' }).isVisible(), 'and its properties');
      await app.shot('16-box');

      // another object, dragged at once. What is under the pointer stays there: the front of the ball, which is nearer than its middle
      const k = (await unit(app)) * (8 / 7.44);
      const steps = await undoSteps(app);
      const ball = await middle(app, 'Ball');
      await app.drag(ball, move(ball, -60, 45));
      assert.deepEqual(await selected(app), { layers: ['Room'], object: 'Ball' });
      const [x, y, z] = (await object(app, 'Ball')).position;
      near(x, 3 - 60 / k, 0.03, 'x');
      near(y, 1 - 45 / k, 0.03, 'y');
      near(z, 0, 0.001, 'it stays on its plane');
      assert.equal(await undoSteps(app), steps + 1, 'one step to undo');
      await app.page.keyboard.press('Control+z');
      assert.deepEqual((await object(app, 'Ball')).position, [3, 1, 0]);

      // beside the objects: the whole layer again, and through its empty parts what is below
      await app.clickInViewer([320, 340]);
      assert.deepEqual(await selected(app), { layers: ['Room'], object: null });
      await app.clickInViewer([70, 60]);
      assert.deepEqual(await selected(app), { layers: ['Card'], object: null });
    },

    'a drag moves the layer as long as no object is selected': async (app) => {
      await build(app);
      const box = await middle(app, 'Box');
      const position = () => app.studio((s) => s.editor.comp().layers.find((l) => l.name === 'Room').transform.position.value);
      const before = await position();
      await app.drag(box, move(box, 40, 20));
      assert.deepEqual(await selected(app), { layers: ['Room'], object: null });
      const after = await position();
      assert.ok(after[0] > before[0] + 20 && after[1] > before[1] + 8, `the layer moved (${before} → ${after})`);
      assert.deepEqual((await object(app, 'Box')).position, [0, 0, 0]);
      // a hand that shakes a little still clicks
      const now = await middle(app, 'Box');
      await app.drag(now, move(now, 2, 1), { steps: 2 });
      assert.deepEqual(await selected(app), { layers: ['Room'], object: 'Box' });
      assert.deepEqual(await position(), after);
      await app.page.keyboard.press('Escape');
      assert.deepEqual(await selected(app), { layers: ['Room'], object: null });
    },

    'arrows, squares and rings change one number': async (app) => {
      await build(app);
      await app.page.mouse.click(...(await middle(app, 'Box')));
      await app.settle();
      const k = await unit(app);
      const arrow = await grip(app, 'position:0', 0.95);
      await app.drag(arrow, move(arrow, 70, 25));
      let box = await object(app, 'Box');
      near(box.position[0], 70 / k, 0.03, 'x');
      assert.deepEqual(box.position.slice(1), [0, 0], 'the other numbers stay');

      const square = await grip(app, 'scale:1');
      await app.drag(square, move(square, 9, -24));
      box = await object(app, 'Box');
      near(box.scale[1], 1.5, 0.03, 'half of the way to the middle more');
      assert.deepEqual([box.scale[0], box.scale[2]], [1, 1]);
      const again = await grip(app, 'scale:0');
      await app.drag(again, move(again, 48, 0), { modifiers: ['Shift'] });
      const all = (await object(app, 'Box')).scale;
      near(all[0], 2, 0.05, 'with Shift all three');
      near(all[1], 3, 0.08);
      near(all[2], 2, 0.05);

      // the ring around z is seen from the front: from its right to its top is a quarter
      const c = await middle(app, 'Box');
      await app.drag(move(c, 94, 0), move(c, 0, -94), { steps: 20, modifiers: ['Shift'] });
      box = await object(app, 'Box');
      assert.deepEqual(box.rotation, [0, 0, 90], 'in steps of 15 degrees with Shift');
      const turned = await middle(app, 'Box');
      await app.drag(move(turned, 0, 94), move(turned, 0, -94), { steps: 1 });
      assert.equal((await object(app, 'Box')).rotation[0], 0, 'only one number');
      await app.shot('16-turned');
    },

    'the rotate tool turns objects, and only selects others': async (app) => {
      await build(app);
      await app.page.mouse.click(...(await middle(app, 'Box')));
      await app.page.keyboard.press('w');
      await app.settle();
      assert.equal(await app.page.locator('.viewer-overlay [data-handle*=":position:"]').count(), 0, 'only rings');
      assert.equal(await app.page.locator('.viewer-overlay [data-handle*=":rotation:"]').count(), 3);
      const ball = await middle(app, 'Ball');
      await app.drag(ball, move(ball, 50, 50));
      assert.deepEqual(await selected(app), { layers: ['Room'], object: 'Ball' });
      assert.deepEqual((await object(app, 'Ball')).position, [3, 1, 0]);
      await app.studio((s) => s.editor.setTool('select'));
    },

    'lights are moved and aimed': async (app) => {
      await build(app);
      const layer = await app.select('Room');
      const sun = layer.objects.find((o) => o.name === 'Sun');
      const icon = app.page.locator(`[data-handle="object:${layer.id}:${sun.id}:free"]`);
      const b = await icon.boundingBox();
      const at = [b.x + b.width / 2, b.y + b.height / 2];
      await app.drag(at, move(at, 50, 0));
      assert.deepEqual(await selected(app), { layers: ['Room'], object: 'Sun' });
      let { position, target } = await object(app, 'Sun');
      assert.ok(position[0] > -1.2 && Math.abs(position[1] - 2) < 0.01 && Math.abs(position[2] - 3) < 0.01, `it moved to the right: ${position}`);
      assert.deepEqual(target, [0, 0, 0], 'it still shines at the same place');
      const k = await unit(app);
      const aim = await grip(app, 'target');
      await app.drag(aim, move(aim, 60, -30));
      ({ target } = await object(app, 'Sun'));
      near(target[0], 60 / k, 0.03, 'target x');
      near(target[1], 30 / k, 0.03, 'target y');
      await app.shot('16-light');
    },

    'keys and menus act on the selected object': async (app) => {
      await build(app);
      await app.page.mouse.click(...(await middle(app, 'Box')));
      await app.settle();
      await app.page.keyboard.press('ArrowRight');
      await app.page.keyboard.press('Shift+ArrowUp');
      assert.deepEqual((await object(app, 'Box')).position, [0.01, 0.1, 0]);
      const names = () => app.studio((s) => s.editor.comp().layers.find((l) => l.name === 'Room').objects.map((o) => o.name));
      await app.page.keyboard.press('Control+d');
      assert.deepEqual(await names(), ['Box', 'Ball', 'Sun', 'Box 2']);
      assert.equal((await selected(app)).object, 'Box 2');
      await app.page.keyboard.press('Delete');
      assert.deepEqual(await names(), ['Box', 'Ball', 'Sun']);
      assert.deepEqual(await selected(app), { layers: ['Room'], object: null }, 'the layer stays, and is selected');
      await app.page.keyboard.press('Control+z');
      assert.deepEqual(await names(), ['Box', 'Ball', 'Sun', 'Box 2']);
      // aim the camera at something
      await app.page.mouse.click(...(await middle(app, 'Ball')));
      await app.settle();
      await app.menu('Layer', 'Aim 3D Camera at Selected Object');
      assert.deepEqual(await app.studio((s) => s.editor.comp().layers.find((l) => l.name === 'Room').props.cameraTarget.value), [3, 1, 0]);
    },

    'dragging an animated object sets a keyframe at the playhead': async (app) => {
      await build(app, `${ROOM}
const mover = room.object("box", { name: "Mover", position: [-3, -1, 0], size: [1, 1, 1] });
mover.keys("position", [[0, [-3, -1, 0]], [2, [-3, 1, 0]]]);
`);
      await app.time(1);
      await app.page.mouse.click(...(await middle(app, 'Mover')));
      await app.settle();
      const k = await unit(app);
      const arrow = await grip(app, 'position:0', 0.95);
      await app.drag(arrow, move(arrow, 54, 0));
      const keys = (await object(app, 'Mover')).position;
      assert.deepEqual(keys.map(([t]) => t), [0, 1, 2]);
      near(keys[1][1][0], -3 + 54 / k, 0.03, 'x at the playhead');
      assert.deepEqual([keys[0][1], keys[2][1]], [[-3, -1, 0], [-3, 1, 0]], 'the others stay');
    },

    'the camera tool turns, moves and nears': async (app) => {
      await build(app);
      await app.select('Room');
      await app.page.keyboard.press('o');
      const camera = () => app.studio((s) => { const p = s.editor.comp().layers.find((l) => l.name === 'Room').props; return [p.cameraPosition.value, p.cameraTarget.value]; });
      const far = ([p, t]) => Math.hypot(p[0] - t[0], p[1] - t[1], p[2] - t[2]);
      const box = await middle(app, 'Box');
      await app.drag(box, move(box, 80, 0), { modifiers: ['Shift'] });
      let now = await camera();
      const k = await unit(app);
      near(now[1][0], -80 / k, 0.05, 'the camera moves the other way, so that the scene follows the pointer');
      near(now[0][0], now[1][0], 0.01, 'it keeps its direction');
      const moved = await middle(app, 'Box');
      near(moved[0], box[0] + 80, 1, 'on the page');
      await app.drag(box, move(box, 100, 0));
      now = await camera();
      near(far(now), 8, 0.05, 'turned around what it looks at');
      assert.ok(Math.abs(now[0][0] - now[1][0]) > 1, `from the side: ${now[0]}`);
      await app.page.mouse.move(...box);
      await app.page.mouse.wheel(0, -300);
      await app.settle();
      assert.ok(far(await camera()) < 7.5, 'the wheel brings it closer');
      await app.studio((s) => s.editor.setTool('select'));
    },

    'handles fit a layer that is turned and scaled itself': async (app) => {
      await build(app);
      await app.studio((s) => {
        const l = s.editor.comp().layers.find((l) => l.name === 'Room');
        s.actions.setProp([l.id], 'transform.rotation', 30);
        s.actions.setProp([l.id], 'transform.scale', [0.7, 0.7]);
      });
      await app.settle();
      const box = await middle(app, 'Box');
      await app.page.mouse.click(...box);
      await app.settle();
      assert.deepEqual(await selected(app), { layers: ['Room'], object: 'Box' });
      const arrow = await grip(app, 'position:0', 0.95);
      const way = [arrow[0] - box[0], arrow[1] - box[1]];
      near((Math.atan2(way[1], way[0]) * 180) / Math.PI, 30, 1, 'the arrow follows the layer');
      near(Math.hypot(...way), 76 * 0.95, 4, 'and is as long as always');
      await app.drag(arrow, move(arrow, 40 * Math.cos(Math.PI / 6), 40 * Math.sin(Math.PI / 6)));
      const k = (await unit(app)) * 0.7;
      const { position } = await object(app, 'Box');
      near(position[0], 40 / k, 0.04, 'x');
      assert.deepEqual(position.slice(1), [0, 0]);
    },

    'the grid is the floor of the selected 3D layer': async (app) => {
      await build(app);
      await app.studio((s) => s.editor.viewer({ grid: true }));
      await app.settle();
      assert.equal(await app.page.locator('[data-floor]').count(), 0);
      await app.select('Room');
      assert.equal(await app.page.locator('[data-floor]').count(), 1);
      await app.studio((s) => s.editor.viewer({ grid: false }));
    },
  },
};

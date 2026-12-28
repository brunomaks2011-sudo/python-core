/** Images, videos and compositions inside of other things: on 3D objects, as maps of effects and in shaders. */
import assert from 'node:assert/strict';
import { readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { audioPeak, countFrames, countingClip, hasFfmpeg, toneWav } from '../media.mjs';
import { near, nearAll, samePicture } from '../lib.mjs';

const RED = [230, 40, 40];
const GREEN = [40, 180, 70];
const BLUE = [50, 80, 230];
const YELLOW = [250, 210, 30];

/** An image of four colors: red and green above blue and yellow. */
const importCorners = (app, width = 400, height = 200, name = 'corners.png') =>
  app.studio(
    async (s, [w, h, name, colors]) => {
      const c = new OffscreenCanvas(w, h);
      const g = c.getContext('2d');
      colors.forEach((rgb, i) => {
        g.fillStyle = `rgb(${rgb})`;
        g.fillRect((i % 2) * (w / 2), Math.floor(i / 2) * (h / 2), w / 2, h / 2);
      });
      const [id] = await s.importFiles([new File([await c.convertToBlob()], name, { type: 'image/png' })]);
      return id;
    },
    [width, height, name, [RED, GREEN, BLUE, YELLOW]],
  );

/** Run a scene script in the open composition. `$` in it stands for a camera that looks straight ahead and changes no colors. */
async function scene(app, code) {
  await app.studio(async (s, code) => {
    const id = s.actions.newScript('scene', { name: 'Scene', live: false, code }, { open: false });
    if (!(await s.scripts.runScene(id))) throw new Error(JSON.stringify(s.uiState().scripts[id]));
    s.editor.selectLayers([]);
  }, code.replace('$', 'cameraPosition: [0, 0, 8], cameraTarget: [0, 0, 0], fov: 45, environment: "none", shadows: false, toneMapping: "none"'));
  await app.waitFor((s) => s.editor.comp().layers.every((l) => l.type !== 'scene3d' || s.engine.scene3d(l.id)), null, 'the 3D scene');
  await app.settle();
}

/** Units of the scene that fit into the height of the picture, on the plane z = 0. */
const TALL = 2 * 8 * Math.tan((22.5 * Math.PI) / 180);
/** Pixels in a unit there. */
const unit = 360 / TALL;

const colors = (px) => px.map((p) => p.slice(0, 3));
const compId = (app, name) => app.studio((s, n) => s.project().compositions.find((c) => c.name === n).id, name);

export default {
  name: 'pictures in other things',
  tests: {
    'images lie upright on 3D objects, facing the front, in their own colors': async (app) => {
      await app.blank({ width: 640, height: 360, duration: 2 });
      await importCorners(app);
      await scene(
        app,
        `const room = scene.create("scene3d", { size: [640, 360], $ });
         const look = { map: "corners.png", material: "basic" };
         room.object("plane", { ...look, position: [-3, 1.2, 0] });
         room.object("box", { ...look, size: [2, 2, 0.01], position: [3, 1.2, 0] });
         room.object("sphere", { ...look, radius: 1, position: [-3, -1.8, -1] });
         room.object("cylinder", { ...look, radiusTop: 0.8, radiusBottom: 0.8, height: 2, position: [0, -1.8, -0.8] });
         room.object("plane", { ...look, position: [3, -1.8, 0], rotation: [0, 180, 0] });`,
      );
      const { props } = await app.studio((s) => s.editor.comp().layers[0].objects[0]);
      assert.deepEqual([props.size.value, props.color.value], [[4, 2], '#FFFFFF'], 'a plane takes the proportions of its picture, and nothing tints it');
      /** The four corners around a point of the scene. */
      const around = async (x, y, dx, dy) => colors(await app.sample([[-dx, dy], [dx, dy], [-dx, -dy], [dx, -dy]].map(([a, b]) => [320 + (x + a) * unit, 180 - (y + b) * unit])));
      const upright = (px, what, tolerance = 3) => [RED, GREEN, BLUE, YELLOW].forEach((c, i) => nearAll(px[i], c, tolerance, `${what}, corner ${i}`));
      upright(await around(-3, 1.2, 1, 0.5), 'plane');
      upright(await around(3, 1.2, 0.5, 0.5), 'box');
      // the point nearest to the camera is the middle of the picture
      upright(await around(-3, -1.8, 0.3, 0.3), 'sphere');
      upright(await around(0, -1.8, 0.4, 0.4), 'cylinder');
      // from behind it can be seen as well, the other way around
      const behind = await around(3, -1.8, 1, 0.5);
      upright([behind[1], behind[0], behind[3], behind[2]], 'the back of a plane');
    },

    'compositions run on 3D objects, and what is transparent in them is open': async (app) => {
      await app.blank({ width: 640, height: 360, duration: 4 });
      await app.studio((s) => {
        s.actions.newComposition({ name: 'Sign', width: 400, height: 200, duration: 2, transparent: true });
        // a white bar that moves from the left half to the right half
        const bar = s.actions.addLayer('solid', { name: 'Bar', props: { size: [200, 200], color: '#ffffff' }, transform: { position: [100, 100] } });
        s.actions.setProp([bar], 'transform.position', [100, 100], { compTime: 0, forceKey: true });
        s.actions.setProp([bar], 'transform.position', [300, 100], { compTime: 1, forceKey: true });
        s.editor.openComp(s.project().compositions[0].id);
      });
      await scene(
        app,
        `scene.create("solid", { name: "Card", color: "#3355ff", width: 640, height: 360 });
         const room = scene.create("scene3d", { size: [640, 360], $ });
         room.object("plane", { map: "Sign", material: "basic" });`,
      );
      const sides = async () => colors(await app.sample([[320 - unit, 180], [320 + unit, 180]]));
      const card = [51, 85, 255];
      const white = [255, 255, 255];
      const at = async (t, left, right) => {
        await app.time(t);
        const px = await sides();
        nearAll(px[0], left, 3, `left at ${t} s`);
        nearAll(px[1], right, 3, `right at ${t} s`);
      };
      await at(0, white, card);
      await at(1.5, card, white);
      await at(2, white, card); // it is two seconds long and starts over
      await at(3.5, card, white);
    },

    'videos run on 3D objects, picture by picture in a render': async (app) => {
      if (!hasFfmpeg) return;
      const clip = path.join(os.tmpdir(), `nexus-pictures-${process.pid}.webm`);
      countingClip(clip, ['-c:v', 'libvpx', '-b:v', '2M', '-c:a', 'libopus']);
      await app.blank({ width: 320, height: 180, fps: 30, duration: 1.5 });
      await app.studio(
        async (s, b64) => void (await s.importFiles([new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], 'clip.webm', { type: 'video/webm' })])),
        readFileSync(clip).toString('base64'),
      );
      rmSync(clip);
      // the plane fills the frame
      await scene(app, `scene.create("scene3d", { size: [320, 180], $ }).object("plane", { size: [${(TALL * 16) / 9}, ${TALL}], map: "clip.webm", material: "basic" });`);
      const shown = async () => (await app.sample([0, 1, 2, 3, 4].map((bit) => [32 + bit * 64, 90]))).reduce((n, px, bit) => n + (px[0] > 128 ? 1 << bit : 0), 0);
      for (const n of [0, 7, 22]) {
        await app.time((n + 0.5) / 30);
        assert.equal(await shown(), n, `picture ${n} in the viewer`);
      }
      const { file } = await app.render({ format: 'webm', videoBitrate: 4_000_000 }, 'wall');
      const numbers = countFrames(file);
      assert.deepEqual(numbers.slice(0, 30), Array.from({ length: 30 }, (_, i) => i));
      // it starts over when its sound has ended, which is a little longer than its pictures
      assert.equal(numbers.length, 45);
      assert.ok([13, 14].includes(numbers[44]), `it starts over: ${numbers}`);
    },

    'a displacement map can be a composition, and moves nothing where it is transparent': async (app) => {
      await app.blank({ width: 400, height: 200, duration: 2 });
      await app.studio((s) => {
        const map = s.actions.newComposition({ name: 'Map', width: 400, height: 200, duration: 2, transparent: true });
        // white at the top of the left half: as far as it goes in both directions
        s.actions.addLayer('solid', { name: 'White', props: { size: [200, 200], color: '#ffffff' }, transform: { position: [100, 100] } });
        s.editor.openComp(s.project().compositions[0].id);
        s.actions.addLayer('solid', { name: 'Line', props: { size: [400, 20], color: '#ffffff' }, transform: { position: [200, 100] } });
        s.actions.addLayer('adjustment', { name: 'All' });
        const [all] = s.editor.comp().layers;
        s.actions.addEffect('displacementMap', [all.id]);
        const { id } = s.editor.comp().layers[0].effects[0];
        s.actions.setProp([all.id], `effects.${id}.scale`, [0, 50]);
        s.actions.setProp([all.id], `effects.${id}.map`, map);
      });
      const px = await app.sample([[100, 100], [100, 50], [300, 100], [300, 50]]);
      assert.deepEqual(px.map((p) => p[0] > 128), [false, true, true, false], `the line on the left is 50 px higher: ${JSON.stringify(px)}`);
    },

    'shaders take pictures: their own uniforms, and the channels of Shadertoy code': async (app) => {
      await app.blank({ width: 400, height: 200, duration: 2 });
      const image = await importCorners(app);
      const four = async () => colors(await app.sample([[100, 50], [300, 50], [100, 150], [300, 150]]));
      const upright = async (what) => (await four()).forEach((px, i) => nearAll(px, [RED, GREEN, BLUE, YELLOW][i], 2, `${what}, corner ${i}`));
      const shader = await app.studio((s) => s.actions.addLayer('shader', { name: 'Shader', props: { size: [400, 200] } }));
      const code = (c) => app.studio((s, [id, c]) => s.actions.setShaderCode(id, 'props.code', c), [shader, c]);
      await code('void mainImage(out vec4 o, in vec2 p) { o = texture(iChannel1, p / iResolution.xy); }');
      nearAll((await four())[0], [0, 0, 0], 40, 'nothing was chosen yet');
      await app.studio((s, [id, image]) => s.actions.setProp([id], 'props.iChannel1', image), [shader, image]);
      await upright('a channel');
      // handed to a function, and beyond its edges
      await code('vec4 far(sampler2D s, vec2 uv) { return texture(s, uv + 3.0); }\nvoid mainImage(out vec4 o, in vec2 p) { o = far(iChannel1, p / iResolution.xy); }');
      await upright('a channel in a function');
      // an effect reads its layer as channel 0
      await code('vec4 effect(vec2 uv) { return vec4(uv.x < 0.5 ? 1.0 : 0.0, 0.0, 0.0, 1.0); }');
      const path = await app.studio((s, id) => {
        s.actions.addEffect('customShader', [id]);
        return `effects.${s.editor.comp().layers[0].effects[0].id}`;
      }, shader);
      const effect = (c) => app.studio((s, [id, p, c]) => s.actions.setShaderCode(id, `${p}.code`, c), [shader, path, c]);
      await effect('void mainImage(out vec4 o, in vec2 p) { vec2 uv = p / iResolution.xy; o = uv.y > 0.5 ? texture(iChannel0, uv) : texture(iChannel1, uv); }');
      await app.studio((s, [id, p, image]) => s.actions.setProp([id], `${p}.iChannel1`, image), [shader, path, image]);
      const mixed = await four();
      [[255, 0, 0], [0, 0, 0], BLUE, YELLOW].forEach((c, i) => nearAll(mixed[i], c, 2, `layer above, picture below, corner ${i}`));
      await effect('uniform sampler2D uPhoto; // @param label="Photo"\nvec4 effect(vec2 uv) { return texture(uPhoto, uv); }');

      // chosen in the interface
      await app.select('Shader');
      const row = app.page.locator(`[data-prop="${path}.uPhoto"]`);
      await row.scrollIntoViewIfNeeded();
      assert.match(await row.innerText(), /Photo/);
      await row.locator('select').selectOption({ label: 'corners.png' });
      await upright('a picture chosen in the inspector');
    },

    'the picker imports, opens and undoes, and keeps compositions out of themselves': async (app) => {
      await app.blank({ width: 640, height: 360, duration: 2 });
      await importCorners(app, 300, 600, 'tall.png');
      const wall = await app.studio((s) => {
        const main = s.editor.comp().id;
        s.actions.newComposition({ name: 'Other', width: 100, height: 50, duration: 2 });
        const inner = s.actions.newComposition({ name: 'Around', width: 100, height: 50, duration: 2 });
        s.actions.addPrecompLayer(main); // the first one is in here
        s.editor.openComp(main);
        const layer = s.actions.addLayer('scene3d', { name: 'Room' });
        const object = s.actions.addObject3D(layer, 'plane');
        s.editor.select({ object: { layerId: layer, objectId: object } });
        return { layer, object, inner };
      });
      const props = () => app.studio((s, w) => { const { map, size, color } = s.editor.comp().layers[0].objects.find((o) => o.id === w.object).props; return [s.project().assets.find((a) => a.id === map.value)?.name ?? s.project().compositions.find((c) => c.id === map.value)?.name ?? '', size.value, color.value]; }, wall);
      const row = app.page.locator(`[data-prop="objects.${wall.object}.map"]`);
      await row.scrollIntoViewIfNeeded();
      assert.deepEqual(await row.locator('option').allInnerTexts(), ['— none —', 'tall.png', 'Other'], 'neither the open composition nor one that shows it');
      await row.locator('select').selectOption({ label: 'tall.png' });
      assert.deepEqual(await props(), ['tall.png', [2, 4], '#FFFFFF']);
      await app.studio((s) => s.run('edit.undo'));
      assert.deepEqual(await props(), ['', [4, 4], '#00E5FF'], 'one step back takes all of it');

      const chooser = app.page.waitForEvent('filechooser');
      await row.getByTitle('Import a file for this').click();
      const wide = await app.studio(async () => { const c = new OffscreenCanvas(200, 100); c.getContext('2d').fillRect(0, 0, 200, 100); const b = new Uint8Array(await (await c.convertToBlob()).arrayBuffer()); return btoa(String.fromCharCode(...b)); });
      await (await chooser).setFiles({ name: 'wide.png', mimeType: 'image/png', buffer: Buffer.from(wide, 'base64') });
      await app.waitFor((s, w) => s.project().assets.some((a) => a.name === 'wide.png' && a.id === s.editor.comp().layers[0].objects.find((o) => o.id === w.object).props.map.value), wall, 'the file on the object');
      assert.deepEqual(await props(), ['wide.png', [4, 2], '#FFFFFF']);

      await row.locator('select').selectOption({ label: 'Other' });
      await row.getByTitle('Open Other').click();
      assert.equal(await app.studio((s) => s.editor.comp().name), 'Other');
    },

    'layers on a 3D plane look and sound as before until it is turned': async (app) => {
      await app.blank({ width: 640, height: 360, fps: 30, duration: 2 });
      await app.studio(async (s, tone) => {
        const [sound] = await s.importFiles([new File([Uint8Array.from(atob(tone), (c) => c.charCodeAt(0))], 'tone.wav', { type: 'audio/wav' })]);
        const card = s.actions.addLayer('shape', { name: 'Card', transform: { position: [200, 150], rotation: 12 }, props: { size: [240, 160], fill: '#E62828' } });
        const title = s.actions.addLayer('text', { name: 'Title', transform: { position: [420, 240] }, props: { text: 'Space', fontSize: 90, color: '#FFFFFF' } });
        s.actions.addEffect('glow', [title]);
        s.editor.selectLayers([card, title, s.actions.addAssetLayer(sound)]);
      }, toneWav(1).toString('base64'));
      const flat = await app.picture(320);
      await app.menu('Layer', 'Put on a 3D Plane');
      const { layerId, objectId } = await app.studio((s) => s.editorState().selection.object);
      await app.waitFor((s, id) => s.engine.geometry(id), layerId, 'the scene');
      assert.deepEqual(await app.studio((s) => s.project().compositions.map((c) => c.layers.map((l) => `${l.name} ${l.type}`))), [['3D Plane 1 scene3d'], ['tone audio', 'Title text', 'Card shape']]);
      samePicture(await app.picture(320), flat, 'the plane that nobody has turned');
      if (hasFfmpeg) {
        const { file } = await app.render({ format: 'wav' }, 'plane.wav');
        assert.ok(audioPeak(file, 0.2, 0.6) > 0.3, 'the tone is heard');
        assert.ok(audioPeak(file, 1.2, 0.6) < 0.01, 'and ends');
      }
      const turn = (y) => app.studio((s, [layer, object, y]) => s.actions.setProp([layer], `objects.${object}.rotation`, [0, y, 0]), [layerId, objectId, y]);
      await turn(90);
      near(await app.coverage(), 0, 0.01, 'what is seen of it from the side');
      await turn(45);
      assert.ok((await app.coverage()) > 0.05, 'it can be seen again');
      await app.page.mouse.dblclick(...(await app.toPage([320, 180])));
      assert.equal(await app.studio((s) => s.editor.comp().name), '3D Plane 1', 'a double click goes inside');
      await app.studio((s) => { while (s.project().compositions.length > 1) s.run('edit.undo'); });
      samePicture(await app.picture(320), flat, 'the layers after undoing it');
    },

    'files and compositions that are deleted leave the things that showed them': async (app) => {
      await app.blank({ width: 640, height: 360, duration: 2 });
      const image = await importCorners(app);
      const id = await app.studio((s, image) => {
        const layer = s.actions.addLayer('scene3d', { name: 'Room' });
        const object = s.actions.addObject3D(layer, 'plane');
        s.actions.setProp([layer], `objects.${object}.map`, image);
        s.actions.deleteItems([image]);
        return object;
      }, image);
      assert.equal(await app.studio((s, id) => s.editor.comp().layers[0].objects.find((o) => o.id === id).props.map.value, id), '');
      await app.settle();
      await app.studio((s) => s.run('edit.undo'));
      assert.equal(await app.studio((s, id) => s.editor.comp().layers[0].objects.find((o) => o.id === id).props.map.value, id), image);
      near((await app.studio((s) => s.project().assets.length)), 1, 0, 'files');
    },

    'scripts hear about compositions that would be inside of themselves': async (app) => {
      await app.blank({ width: 320, height: 180, duration: 2 });
      app.allowErrors(/cannot be in/);
      const error = await app.studio(async (s) => {
        const main = s.editor.comp();
        s.actions.newComposition({ name: 'Around', width: 100, height: 50, duration: 2 });
        s.actions.addPrecompLayer(main.id);
        s.editor.openComp(main.id);
        const id = s.actions.newScript('scene', { name: 'Loop', live: false, code: 'scene.create("scene3d").object("plane", { map: "Around" });' }, { open: false });
        await s.scripts.runScene(id);
        return JSON.stringify(s.uiState().scripts[id]);
      });
      assert.match(error, /cannot be in .*because .*is in/);
      assert.ok(await compId(app, 'Around'));
    },
  },
};

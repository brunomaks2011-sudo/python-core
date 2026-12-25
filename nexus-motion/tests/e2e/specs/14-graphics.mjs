import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { unzipSync } from 'fflate';
import { png } from '../media.mjs';

const SCENE = `
scene.create("solid", { color: "#203040" });
const box = scene.create("shape", { shape: "rectangle", x: 50, y: 90, width: 60, height: 60, fill: "#ff0000" });
animate(box, { x: 90, duration: 1 });
scene.create("text", { x: 160, y: 25, text: "Hello", fontSize: 30, fill: "#ffffff" }).effect("glow", { distance: 12 });
const space = scene.create("scene3d", { x: 240, y: 110, width: 140, height: 120, bloomStrength: 0.4 });
space.object("sphere", { radius: 1.6, color: "#ffffff", metalness: 1, roughness: 0.15 });
scene.create("particles", { x: 60, y: 160 });
`;

/** A small scene with everything that is drawn in a way of its own. */
async function build(app) {
  await app.blank({ width: 320, height: 180, duration: 1 });
  await app.studio((s, code) => s.scripts.runScene(s.actions.newScript('scene', { name: 'All', code })), SCENE);
  await app.page.evaluate(async (b64) => {
    const s = window.studio;
    const [id] = await s.importFiles([new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], 'orange.png', { type: 'image/png' })]);
    s.actions.addAssetLayer(id);
    s.actions.setProp([s.editor.comp().layers[0].id], 'transform.position', [160, 150]);
  }, png(40, 40, [255, 128, 0]).toString('base64'));
  await app.settle();
}

/** How much of the timeline is drawn. */
const timeline = (app) =>
  app.page.evaluate(() => {
    const c = document.querySelector('[data-testid=tracks] canvas') ?? document.querySelector('[data-testid=tracks]');
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i]) n++;
    return n / (d.length / 4);
  });

export default {
  name: 'graphics driver',
  alone: true,
  tests: {
    'the studio draws everything again after a crash': async (app) => {
      app.allowErrors(/context lost|WebGL/i);
      await build(app);
      const before = await app.picture();
      const tracks = await timeline(app);
      assert.ok(tracks > 0.5, `the timeline is drawn (${tracks})`);
      await app.crashGraphics();
      await app.page.getByTestId('graphics-lost').waitFor();
      await app.graphicsBack();
      assert.equal(await app.page.getByTestId('graphics-lost').count(), 0);
      const after = await app.picture();
      let worst = 0;
      for (let i = 0; i < before.length; i++) worst = Math.max(worst, Math.abs(before[i] - after[i]));
      assert.ok(worst <= 2, `the same picture (difference ${worst})`);
      assert.equal(await timeline(app), tracks, 'the timeline is drawn again');
      await app.shot('14-after-crash');
    },

    'a render goes on after a crash without a wrong frame': async (app) => {
      app.allowErrors(/context lost|WebGL/i);
      await build(app);
      const settings = { format: 'png-sequence' };
      const pictures = async () => Object.entries(unzipSync(readFileSync((await app.render(settings, 'frames')).file)));
      const good = await pictures();
      assert.equal(good.length, 30);
      const crash = app.waitFor((s) => Object.values(s.render.state().jobs).some((j) => j.status === 'rendering' && j.progress?.frame >= 8), null, 'the render').then(() => app.crashGraphics());
      const [again] = await Promise.all([pictures(), crash]);
      assert.ok(await app.studio((s) => s.engine.engine.restarts > 0), 'there was a crash');
      assert.equal(again.length, good.length);
      const wrong = again.filter(([name, data], i) => name !== good[i][0] || !Buffer.from(data).equals(Buffer.from(good[i][1]))).map(([name]) => name);
      assert.deepEqual(wrong, []);
    },
  },
};

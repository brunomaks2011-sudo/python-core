import assert from 'node:assert/strict';
import { unzipSync } from 'fflate';
import { assertSignature, audioPeak, frameOf, hasFfmpeg, probe, read, toneWav } from '../media.mjs';

const W = 640;
const H = 360;

/** A red box driven by an expression: x = 100 + 400·t, so every frame has a known picture. */
async function movingBox(app, { duration = 1 } = {}) {
  await app.blank({ width: W, height: H, fps: 30, duration });
  await app.studio((s) => {
    const id = s.actions.addLayer('shape', { name: 'Box', transform: { position: [100, 180] }, props: { shape: 'rectangle', size: [100, 100], fill: '#ff0000' } });
    s.actions.setExpression(id, 'transform.position', '[100 + time * 400, 180]');
  });
  await app.settle();
}

/** Queue one job and render it; resolves with the downloaded file. */
async function render(app, settings, output) {
  const download = app.page.waitForEvent('download', { timeout: 45000 });
  const done = app.studio(
    async (s, [o, name]) => {
      const comp = s.editor.comp();
      const id = s.render.addJob(comp.id, { ...s.render.defaultSettings(comp.id), ...o }, name);
      await s.render.renderJob(id);
      return s.render.state().jobs[id];
    },
    [settings, output],
  );
  const job = await Promise.race([done, download.then(() => done)]);
  assert.equal(job.status, 'done', `render finished (${job.error ?? job.status})`);
  const file = await (await download).path();
  return { file, job, name: (await download).suggestedFilename() };
}

const isRed = (p) => p[0] > 180 && p[1] < 70 && p[2] < 70;

function checkMovingBox(file, opts = {}) {
  const size = { width: W, height: H, ...opts };
  const f0 = frameOf(file, 0, size);
  const f15 = frameOf(file, 15, size);
  assert.ok(isRed(f0.at(100, 180)), `frame 0 shows the box at x=100 (${f0.at(100, 180)})`);
  assert.ok(isRed(f15.at(300, 180)), `frame 15 shows the box at x=300 (${f15.at(300, 180)})`);
  assert.ok(!isRed(f15.at(100, 180)), 'and no longer at x=100');
}

export default {
  name: 'export',
  tests: {
    'renders a WebM from the export dialog': async (app) => {
      await movingBox(app);
      await app.page.locator('[data-panel=viewer]').hover();
      await app.page.keyboard.press('Control+m');
      const dialog = app.page.locator('[data-testid=dialog-export]');
      await dialog.waitFor();
      await dialog.locator('select').first().selectOption('webm');
      await app.shot('05-export-dialog');
      const download = app.page.waitForEvent('download', { timeout: 45000 });
      await dialog.locator('[data-testid=export-render]').click();
      const file = await (await download).path();
      assert.match((await download).suggestedFilename(), /\.webm$/);
      assertSignature(read(file), 'webm');
      if (!hasFfmpeg) return;
      const info = probe(file);
      assert.deepEqual([info.video.width, info.video.height, info.video.frames], [W, H, 30]);
      assert.ok(Math.abs(info.duration - 1) < 0.05, `duration ${info.duration}`);
      checkMovingBox(file);
    },

    'renders an MP4 with the best codec available': async (app) => {
      await movingBox(app);
      const { file, job } = await render(app, { format: 'mp4' }, 'clip.mp4');
      assertSignature(read(file), 'mp4');
      assert.equal(job.result.frames, 30);
      if (!hasFfmpeg) return;
      const info = probe(file);
      assert.deepEqual([info.video.width, info.video.height, info.video.frames], [W, H, 30]);
      checkMovingBox(file);
    },

    'renders a transparent WebM': async (app) => {
      await movingBox(app);
      const { file } = await render(app, { format: 'webm', transparent: true, codec: 'vp9' }, 'alpha.webm');
      assertSignature(read(file), 'webm');
      if (!hasFfmpeg) return;
      assert.ok(probe(file).video.alpha, 'the stream is marked as having alpha');
      const f = frameOf(file, 15, { width: W, height: H, decoder: 'libvpx-vp9' });
      assert.ok(f.at(300, 180)[3] > 240, `box is opaque (${f.at(300, 180)})`);
      assert.ok(f.at(30, 30)[3] < 12, `background is transparent (${f.at(30, 30)})`);
    },

    'renders PNG sequences with alpha at a custom size and frame rate': async (app) => {
      await movingBox(app);
      const { file } = await render(app, { format: 'png-sequence', transparent: true, width: 320, height: 180, fps: 10 }, 'frames.zip');
      const bytes = read(file);
      assertSignature(bytes, 'zip');
      const files = unzipSync(bytes);
      const names = Object.keys(files).sort();
      assert.equal(names.length, 10, names.join(', '));
      const png = Buffer.from(files[names[5]]);
      assertSignature(png, 'png');
      assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [320, 180], 'size');
      // decoded in the browser
      const alphaOf = (bytes) => app.page.evaluate(async (b64) => {
        const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
        const c = new OffscreenCanvas(bmp.width, bmp.height).getContext('2d');
        c.drawImage(bmp, 0, 0);
        return { at: [[150, 90], [10, 10]].map(([x, y]) => [...c.getImageData(x, y, 1, 1).data]), covered: c.getImageData(0, 0, bmp.width, bmp.height).data.filter((v, i) => i % 4 === 3 && v > 0).length };
      }, Buffer.from(bytes).toString('base64'));
      // frame 5 at 10 fps is t = 0.5 s
      const middle = await alphaOf(files[names[5]]);
      assert.deepEqual(middle.at[0], [255, 0, 0, 255], 'the box, exact color');
      assert.equal(middle.at[1][3], 0, 'transparent background');
      // the box must not leave a trail
      const [first, last] = [await alphaOf(files[names[0]]), await alphaOf(files[names[9]])];
      assert.ok(Math.abs(last.covered - first.covered) < first.covered * 0.05, `the first frame covers ${first.covered} pixels, the last one ${last.covered}`);
    },

    'renders an animated GIF': async (app) => {
      await movingBox(app);
      const { file } = await render(app, { format: 'gif', width: 320, height: 180, fps: 10 }, 'clip.gif');
      assertSignature(read(file), 'gif');
      if (!hasFfmpeg) return;
      const info = probe(file);
      assert.deepEqual([info.video.width, info.video.height, info.video.frames], [320, 180, 10]);
      assert.ok(Math.abs(info.duration - 1) < 0.06, `duration ${info.duration}`);
      assert.ok(isRed(frameOf(file, 5, { width: 320, height: 180 }).at(150, 90)));
    },

    'mixes audio layers into video and WAV exports': async (app) => {
      await app.blank({ width: W, height: H, fps: 30, duration: 2 });
      const wav = toneWav(1);
      await app.page.evaluate(async (b64) => {
        const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
        const s = window.studio;
        const [assetId] = await s.importFiles([new File([bytes], 'tone.wav', { type: 'audio/wav' })]);
        const layerId = s.actions.addAssetLayer(assetId);
        s.actions.setLayerTiming([layerId], 'in', 0.5, false);
      }, wav.toString('base64'));
      const video = await render(app, { format: 'webm', width: 160, height: 90, fps: 10 }, 'sound.webm');
      const audio = await render(app, { format: 'wav' }, 'sound.wav');
      assertSignature(read(audio.file), 'wav');
      if (!hasFfmpeg) return;
      for (const { file } of [video, audio]) {
        const info = probe(file);
        assert.ok(info.audio, 'has an audio track');
        assert.ok(Math.abs(info.duration - 2) < 0.12, `duration ${info.duration}`);
        assert.ok(audioPeak(file, 0, 0.4) < 0.01, 'silent before the layer starts');
        assert.ok(audioPeak(file, 0.6, 0.6) > 0.3, 'the tone plays');
        assert.ok(audioPeak(file, 1.6, 0.4) < 0.01, 'silent after it ends');
      }
    },

    'renders a queue in the background while editing continues': async (app) => {
      await movingBox(app, { duration: 2 });
      await app.studio((s) => {
        const comp = s.editor.comp();
        const base = { ...s.render.defaultSettings(comp.id), format: 'webm' };
        s.render.addJob(comp.id, base, 'first.webm');
        s.render.addJob(comp.id, { ...base, width: 320, height: 180 }, 'second.webm');
      });
      await app.panel('Render Queue');
      const files = [];
      app.page.on('download', (d) => files.push(d));
      await app.page.click('[data-testid=render-all]');
      await app.waitFor((s) => s.render.state().running, null, 'the first job to start');
      // edits made now must work, and must not leak into the running job
      await app.studio((s) => s.actions.setProp([s.editor.comp().layers[0].id], 'props.fill', '#0000ff'));
      const gap = await app.page.evaluate(async () => {
        let last = performance.now();
        let worst = 0;
        const end = last + 1200;
        while (last < end) {
          await new Promise(requestAnimationFrame);
          const now = performance.now();
          worst = Math.max(worst, now - last);
          last = now;
        }
        return worst;
      });
      assert.ok(gap < 400, `the window keeps updating while rendering (longest pause ${Math.round(gap)} ms)`);
      await app.shot('05-render-queue');
      await app.waitFor((s) => Object.values(s.render.state().jobs).filter((j) => j.status === 'done').length === 2, null, 'both jobs', 45000);
      // the browser reports a download a moment after it has begun
      for (let i = 0; i < 50 && files.length < 2; i++) await app.page.waitForTimeout(100);
      assert.equal(files.length, 2);
      if (!hasFfmpeg) return;
      checkMovingBox(await files[0].path());
      const second = probe(await files[1].path());
      assert.deepEqual([second.video.width, second.video.frames], [320, 60]);
    },

    'cancels a render': async (app) => {
      await movingBox(app, { duration: 4 });
      await app.studio((s) => {
        const comp = s.editor.comp();
        const id = s.render.addJob(comp.id, { ...s.render.defaultSettings(comp.id), format: 'webm' }, 'cancel.webm');
        void s.render.renderJob(id);
      });
      await app.waitFor((s) => (Object.values(s.render.state().jobs)[0]?.progress?.frame ?? 0) > 3, null, 'some frames');
      await app.studio((s) => s.render.cancelRender());
      await app.waitFor((s) => !s.render.state().running, null, 'the render to stop');
      assert.equal(await app.studio((s) => Object.values(s.render.state().jobs)[0].status), 'cancelled');
    },
  },
};

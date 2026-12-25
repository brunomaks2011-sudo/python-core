import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { assertSignature, audioPeak, countFrames, countingClip, frameOf, hasFfmpeg, probe } from '../media.mjs';

const W = 320;
const H = 180;

/** A red box that moves 200 px per second. */
async function movingBox(app, { duration = 1, transparent = false, width = W, height = H } = {}) {
  await app.blank({ width, height, fps: 30, duration });
  await app.studio((s, t) => {
    const id = s.actions.addLayer('shape', { name: 'Box', transform: { position: [60, 90] }, props: { shape: 'rectangle', size: [50, 50], fill: '#ff0000' } });
    s.actions.setExpression(id, 'transform.position', '[60 + time * 200, 90]');
    if (t) s.actions.updateComposition(s.editor.comp().id, { transparent: true }, 'Transparent');
  }, transparent);
  await app.settle();
}

const queue = (app, jobs) =>
  app.studio(
    async (s, list) => {
      const comp = s.editor.comp();
      const ids = list.map(({ name, ...o }) => s.render.addJob(comp.id, { ...s.render.defaultSettings(comp.id), ...o }, name));
      await s.render.renderQueue();
      return ids.map((id) => s.render.state().jobs[id]);
    },
    jobs,
  );

const isRed = (p) => p[0] > 170 && p[1] < 80 && p[2] < 80;
function checkBox(file) {
  const f = frameOf(file, 15, { width: W, height: H });
  assert.ok(isRed(f.at(160, 90)), `${file}: the box is where it belongs (${f.at(160, 90)})`);
  assert.ok(!isRed(f.at(60, 90)), `${file}: and has left its first place`);
}

export default {
  name: 'desktop render',
  tests: {
    'asks once for a whole queue and writes every format': async (app) => {
      await movingBox(app);
      const out = app.file('renders');
      mkdirSync(out);
      writeFileSync(app.file('renders', 'clip.mp4'), 'an earlier render');
      await app.answer(out);
      const jobs = await queue(app, [
        { format: 'mp4', name: 'clip.mp4' },
        { format: 'webm', name: 'clip.webm' },
        { format: 'gif', name: 'clip.gif' },
        { format: 'png-sequence', name: 'clip.zip' },
      ]);
      assert.deepEqual(jobs.map((j) => j.error ?? j.status), Array(4).fill('done'));
      assert.equal((await app.asked()).length, 1);
      assert.deepEqual(readdirSync(out).sort(), ['clip', 'clip 2.mp4', 'clip.gif', 'clip.mp4', 'clip.webm']);
      assert.equal(readFileSync(app.file('renders', 'clip.mp4'), 'utf8'), 'an earlier render');
      const frames = readdirSync(app.file('renders', 'clip'));
      assert.equal(frames.length, 30);
      for (const [name, kind] of [['clip 2.mp4', 'mp4'], ['clip.webm', 'webm'], ['clip.gif', 'gif'], [`clip/${frames[7]}`, 'png']]) {
        assertSignature(readFileSync(app.file('renders', name)), kind);
      }
      // sizes in the queue are those on disk, although the page never held the files
      assert.equal(jobs[0].result.bytes, statSync(app.file('renders', 'clip 2.mp4')).size);
      if (!hasFfmpeg) return;
      for (const name of ['clip 2.mp4', 'clip.webm']) {
        const v = probe(app.file('renders', name)).video;
        assert.deepEqual([v.width, v.height, v.frames], [W, H, 30], name);
        checkBox(app.file('renders', name));
      }
      // the index comes first, so that players can start while a file is still loading
      const mp4 = readFileSync(app.file('renders', 'clip 2.mp4'));
      assert.ok(mp4.indexOf('moov') < mp4.indexOf('mdat'), 'moov before mdat');
    },

    'goes on when the graphics driver crashes, more than once': async (app) => {
      app.allowErrors(/context lost|WebGL|GPU/i);
      await movingBox(app, { duration: 2 });
      const picture = await app.sample([[60, 90], [200, 90]]);
      const crash = () =>
        app.main(({ app: a }) => {
          const gpu = a.getAppMetrics().find((p) => p.type === 'GPU');
          process.kill(gpu.pid, 'SIGKILL');
        });
      await crash();
      await app.graphicsBack(1);
      assert.deepEqual(await app.sample([[60, 90], [200, 90]]), picture);
      await app.answer(app.file('through.mp4'));
      const render = queue(app, [{ format: 'mp4', name: 'through.mp4', ...(hasFfmpeg ? { encoder: 'ffmpeg' } : {}) }]);
      await app.waitFor((s) => Object.values(s.render.state().jobs).some((j) => j.status === 'rendering' && j.progress?.frame >= 10), null, 'the render');
      await crash();
      const [job] = await render;
      assert.equal(job.error ?? job.status, 'done');
      await app.graphicsBack(2);
      assert.deepEqual(await app.sample([[60, 90], [200, 90]]), picture);
      if (!hasFfmpeg) return;
      const file = app.file('through.mp4');
      assert.equal(probe(file).video.frames, 60);
      for (let i = 0; i < 60; i += 4) {
        const color = frameOf(file, i, { width: W, height: H }).at(Math.round(60 + (i / 30) * 200) % W, 90);
        // it leaves the frame after 1.4 s
        if (i <= 38) assert.ok(isRed(color), `the box in frame ${i} (${color})`);
      }
    },

    'writes video while it is encoded, and leaves nothing behind when it is stopped': async (app) => {
      await movingBox(app, { duration: 40 });
      const out = app.file('renders');
      mkdirSync(out);
      await app.answer(app.file('renders', 'long.webm'));
      const done = queue(app, [{ format: 'webm', name: 'long.webm' }]);
      await app.waitFor((s) => Object.values(s.render.state().jobs).some((j) => j.progress?.frame > 30), null, 'some frames', 20000);
      assert.deepEqual(readdirSync(out), ['long.webm.part']);
      // the editor stays usable meanwhile
      await app.studio((s) => void s.actions.addLayer('solid', { name: 'While rendering' }));
      assert.ok((await app.layers()).some((l) => l.name === 'While rendering'));
      await app.studio((s) => s.render.cancelRender());
      assert.equal((await done)[0].status, 'cancelled');
      assert.deepEqual(readdirSync(out), []);
    },

    'encodes with FFmpeg from the dialog, with transparency': async (app) => {
      if (!hasFfmpeg) return;
      await movingBox(app, { transparent: true });
      const file = app.file('alpha.mov');
      await app.answer(file);
      await app.page.locator('[data-panel=viewer]').hover();
      await app.page.keyboard.press('Control+m');
      const dialog = app.page.locator('[data-testid=dialog-export]');
      await dialog.locator('select').first().selectOption('mov');
      const row = (label) => dialog.locator('.form-grid > label', { hasText: label }).locator('xpath=following-sibling::*[1]');
      await row('Encoder').selectOption('ffmpeg');
      await row('Codec').selectOption('prores');
      await row('Transparency').click();
      await app.shot('desktop-export');
      await dialog.locator('[data-testid=export-render]').click();
      await app.waitFor((s) => Object.values(s.render.state().jobs).some((j) => j.status === 'done' || j.status === 'failed'), null, 'the render', 30000);
      assert.deepEqual(await app.studio((s) => Object.values(s.render.state().jobs).map((j) => j.error ?? j.status)), ['done']);
      const { video } = probe(file);
      assert.deepEqual([video.codec, video.frames, video.alpha], ['prores', 30, true]);
      const f = frameOf(file, 15, { width: W, height: H });
      assert.ok(isRed(f.at(160, 90)) && f.at(160, 90)[3] > 250, 'the box is opaque');
      assert.ok(f.at(60, 90)[3] < 5, 'and nothing is around it');
    },

    'encodes H.264 with FFmpeg and sound, and sound alone': async (app) => {
      if (!hasFfmpeg) return;
      await movingBox(app);
      await app.studio(async (s) => {
        const rate = 48000;
        const b = new DataView(new ArrayBuffer(44 + rate * 2));
        const text = (at, t) => [...t].forEach((c, i) => b.setUint8(at + i, c.charCodeAt(0)));
        text(0, 'RIFF'); b.setUint32(4, 36 + rate * 2, true); text(8, 'WAVEfmt '); b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 1, true);
        b.setUint32(24, rate, true); b.setUint32(28, rate * 2, true); b.setUint16(32, 2, true); b.setUint16(34, 16, true); text(36, 'data'); b.setUint32(40, rate * 2, true);
        for (let i = 0; i < rate; i++) b.setInt16(44 + i * 2, Math.sin((i / rate) * 2764) * 12000, true);
        const [id] = await s.importFiles([new File([b.buffer], 'tone.wav', { type: 'audio/wav' })]);
        s.actions.addAssetLayer(id);
      });
      const file = app.file('sound.mp4');
      await app.answer(app.dir);
      const jobs = await queue(app, [{ format: 'mp4', encoder: 'ffmpeg', codec: 'avc', name: 'sound.mp4' }, { format: 'wav', name: 'sound.wav' }]);
      assert.deepEqual(jobs.map((j) => j.error ?? j.status), ['done', 'done']);
      assertSignature(readFileSync(app.file('sound.wav')), 'wav');
      const { video, audio } = probe(file);
      assert.deepEqual([video.codec, video.frames, audio.codec], ['h264', 30, 'aac']);
      checkBox(file);
    },

    'renders every picture of an H.264 file, with its sound': async (app) => {
      if (!hasFfmpeg) return;
      const clip = app.file('count.mp4');
      countingClip(clip, ['-c:v', 'libx264', '-bf', '2', '-c:a', 'aac']);
      await app.blank({ width: 320, height: 180, duration: 1 });
      const file = app.file('out.mp4');
      const chooser = app.page.waitForEvent('filechooser');
      await app.menu('file', 'Import');
      await (await chooser).setFiles(clip);
      await app.waitFor((s) => s.project().assets.length, null, 'the clip');
      const asset = await app.studio((s) => s.project().assets[0]);
      assert.deepEqual([asset.fps, asset.hasAudio, Math.round(asset.duration * 10)], [30, true, 10]);
      await app.studio((s, id) => void s.actions.addAssetLayer(id), asset.id);
      await app.answer(file);
      const [job] = await queue(app, [{ format: 'mp4', name: 'out.mp4' }]);
      assert.equal(job.error ?? job.status, 'done');
      assert.deepEqual(countFrames(file), Array.from({ length: 30 }, (_, i) => i));
      assert.ok(audioPeak(file) > 0.05, 'the clip is heard');
    },

    'does not lose an earlier render when the next one fails': async (app) => {
      await movingBox(app);
      const file = app.file('clip.webm');
      writeFileSync(file, 'an earlier render');
      await app.answer(file);
      await app.main(({ ipcMain }) => {
        ipcMain.removeHandler('output:chunk');
        ipcMain.handle('output:chunk', () => Promise.reject(new Error('The disk is full')));
      });
      const [job] = await queue(app, [{ format: 'webm', name: 'clip.webm' }]);
      assert.equal(job.status, 'failed');
      assert.match(job.error, /The disk is full/);
      assert.equal(readFileSync(file, 'utf8'), 'an earlier render');
      assert.deepEqual(readdirSync(app.dir).filter((n) => n.endsWith('.part')), []);
    },

    'saves the current frame': async (app) => {
      await movingBox(app);
      const file = app.file('frame.png');
      await app.answer(file);
      await app.studio((s) => s.run('file.snapshot'));
      await app.waitFor((s) => s.uiState().toasts.some((t) => t.text.startsWith('Saved')), null, 'the picture');
      assert.ok(existsSync(file));
      assertSignature(readFileSync(file), 'png');
    },
  },
};

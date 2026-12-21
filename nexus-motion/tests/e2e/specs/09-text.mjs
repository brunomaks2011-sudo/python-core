import assert from 'node:assert/strict';
import { near, samePicture } from '../lib.mjs';

/** A text layer named "Text" on a dark background. */
async function text(app, props, size = { width: 640, height: 320 }) {
  await app.blank({ ...size, duration: 4 });
  await app.studio((s, p) => s.actions.addLayer('text', { name: 'Text', props: { fontSize: 80, fill: '#ffffff', ...p } }), props);
  await app.settle();
}

const set = (app, values) =>
  app.studio((s, v) => {
    const id = s.editor.comp().layers.find((l) => l.name === 'Text').id;
    for (const [k, value] of Object.entries(v)) s.actions.setProp([id], `props.${k}`, value);
  }, values);

/** Bright pixels left and right of the middle, 0..1 of each half. */
async function halves(app) {
  const px = await app.picture(160);
  const w = 160;
  const count = [0, 0];
  for (let i = 0; i < px.length; i += 4) if (px[i] > 120) count[(i / 4) % w < w / 2 ? 0 : 1]++;
  return count.map((n) => n / (px.length / 8));
}

export default {
  name: 'text',
  tests: {
    'letters, words and lines come to rest exactly where the text is': async (app) => {
      // pairs that are kerned, two lines of different length, and tracking
      await text(app, { text: 'WAVE To\nAVATAR Yo', letterSpacing: 3 });
      const still = await app.picture(640);
      for (const [look, more] of [['fade', {}], ['rise', { revealClip: true }], ['drop', { revealOrder: 'center' }], ['slide', { revealMode: 'words' }], ['zoom', { revealOrder: 'random' }], ['pop', {}], ['spin', { revealMode: 'lines' }]]) {
        await set(app, { revealStyle: look, reveal: 0.99999, revealMode: 'characters', revealClip: false, revealOrder: 'forward', ...more });
        samePicture(still, await app.picture(640), `${look} at rest`, 0);
        await set(app, { reveal: 0 });
        const hidden = await halves(app);
        near(hidden[0] + hidden[1], 0, 0, `${look} starts invisible`);
      }
    },

    'text appears in the chosen order': async (app) => {
      await text(app, { text: 'HHHHHHHHHH', reveal: 0.45, revealStyle: 'fade', revealOverlap: 0 });
      let [left, right] = await halves(app);
      assert.ok(left > 0.05 && right === 0, `first to last (${left}, ${right})`);
      await set(app, { revealOrder: 'backward' });
      [left, right] = await halves(app);
      assert.ok(right > 0.05 && left === 0, `last to first (${left}, ${right})`);
      await set(app, { revealOrder: 'forward', revealStyle: 'type' });
      const typed = await app.picture();
      await set(app, { reveal: 1 });
      const whole = await app.picture();
      const lost = typed.reduce((n, v, i) => n + (v > 120 && whole[i] < 60 ? 1 : 0), 0);
      assert.equal(lost, 0, 'typed letters stand where they stay');
    },

    'a preset animates the text with ordinary keyframes': async (app) => {
      await text(app, { text: 'Presets' });
      await app.select('Text');
      await app.panel('Effects & Presets');
      await app.page.fill('[data-testid=fx-search]', 'letters rise');
      await app.page.locator('[data-preset=lettersRise]').dblclick();
      const l = await app.layer('Text');
      assert.deepEqual(l.props.reveal.keyframes.map((k) => k.value), [0, 1]);
      assert.equal(l.props.revealStyle.value, 'rise');
      const hidden = await halves(app);
      near(hidden[0] + hidden[1], 0, 0, 'nothing at the start');
      await app.studio((s) => s.editor.setTime(1.5));
      const [left, right] = await halves(app);
      assert.ok(left > 0.02 && right > 0.02, `everything at the end (${left}, ${right})`);
      await app.studio((s) => s.run('edit.undo'));
      assert.equal((await app.layer('Text')).props.reveal?.keyframes, undefined, 'one undo step');
    },

    'long text shrinks to a width, and very long lines stay visible': async (app) => {
      await text(app, { text: 'A headline that is much too long' });
      const width = () => app.studio((s) => s.engine.geometry(s.editor.comp().layers[0].id).bounds.width);
      const before = await width();
      assert.ok(before > 700, `wider than the frame (${before})`);
      await set(app, { fitWidth: 500 });
      await app.settle();
      near(await width(), 500, 3, 'fits');
      // 12 000 px and more: too wide for one texture
      await set(app, { fitWidth: 0, align: 'left', fontSize: 120, text: 'MOVE '.repeat(30).trim() });
      await app.settle();
      assert.ok((await width()) > 9000, 'a very long line');
      for (const x of [40, -4000, -8500]) {
        await app.studio((s, v) => s.actions.setProp([s.editor.comp().layers[0].id], 'transform.position', [v, 160]), x);
        const [left, right] = await halves(app);
        assert.ok(left > 0.05 && right > 0.05, `visible with its start at ${x} (${left}, ${right})`);
      }
    },
  },
};

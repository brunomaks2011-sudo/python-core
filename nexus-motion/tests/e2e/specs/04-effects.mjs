import assert from 'node:assert/strict';

async function box(app, props = {}) {
  await app.blank();
  await app.studio((s, p) => s.actions.addLayer('shape', { name: 'Box', transform: { position: [640, 360] }, props: { shape: 'rect', size: [300, 300], fill: '#ffffff', ...p } }), props);
  await app.settle();
}

export default {
  name: 'effects',
  tests: {
    'applies an effect from the browser and edits it in the inspector': async (app) => {
      await box(app);
      const [before] = await app.sample([[640 + 170, 360]]);
      await app.panel('Effects & Presets');
      await app.page.fill('[data-testid=fx-search]', 'gaussian');
      await app.page.locator('[data-effect]').first().dblclick();
      const l = await app.layer('Box');
      assert.equal(l.effects.length, 1, 'one effect');
      await app.studio((s, id) => s.actions.setProp([s.editor.comp().layers[0].id], `effects.${id}.amount`, 60), l.effects[0].id);
      const [after] = await app.sample([[640 + 170, 360]]);
      assert.ok(after[0] > before[0] + 15, `blur spreads past the edge (${before} -> ${after})`);
      await app.shot('04-effect');
    },

    'renders every built-in effect without shader errors': async (app) => {
      await box(app);
      const types = await app.studio((s) => s.effectTypes());
      assert.ok(types.length >= 20, `${types.length} effects`);
      const bad = [];
      for (const type of types) {
        await app.studio((s, t) => {
          const id = s.editor.comp().layers.find((l) => l.name === 'Box').id;
          s.actions.addEffect(t, [id]);
        }, type);
        await app.sample([[640, 360]]);
        const problems = await app.studio((s) => Object.entries(s.uiState().engineDiagnostics).map(([k, v]) => `${k}: ${v?.message ?? JSON.stringify(v)}`));
        if (problems.length) bad.push(`${type} → ${problems.join('; ')}`);
        await app.studio((s) => s.run('edit.undo'));
      }
      assert.deepEqual(bad, []);
    },

    'compiles a custom shader live and reports its errors': async (app) => {
      app.allowErrors(/shader|GLSL|compile/i);
      await box(app);
      const path = await app.studio((s) => {
        const id = s.editor.comp().layers[0].id;
        s.actions.addEffect('customShader', [id]);
        const fx = s.editor.comp().layers[0].effects[0];
        return `effects.${fx.id}.code`;
      });
      await app.studio((s, p) => s.actions.setProp([s.editor.comp().layers[0].id], p, 'vec4 effect(vec2 uv) {\n  vec4 c = sampleTexture(uv);\n  return vec4(c.a, 0.0, 0.0, c.a);\n}'), path);
      let [px] = await app.sample([[640, 360]]);
      assert.ok(px[0] > 230 && px[1] < 30, `shader turns the box red (${px})`);
      await app.studio((s, p) => s.actions.setProp([s.editor.comp().layers[0].id], p, 'vec4 effect(vec2 uv) { return nope(uv); }'), path);
      [px] = await app.sample([[640, 360]]);
      assert.ok(px[0] > 230 && px[1] > 230, `a broken shader leaves the layer unprocessed (${px})`);
      await app.waitFor((s) => Object.values(s.uiState().engineDiagnostics).some((m) => /line 1.*nope/.test(JSON.stringify(m))), null, 'a shader diagnostic naming the line');
      await app.studio((s) => s.run('edit.undo'));
      [px] = await app.sample([[640, 360]]);
      assert.ok(px[0] > 230 && px[1] < 30, `undo restores the working shader (${px})`);
      await app.waitFor((s) => Object.keys(s.uiState().engineDiagnostics).length === 0, null, 'the diagnostic to clear');
    },

    'masks and track mattes cut layers': async (app) => {
      await box(app);
      const inside = [640, 360];
      const corner = [640 - 140, 360 - 140];
      await app.studio((s) => s.actions.addMask(s.editor.comp().layers[0].id, 'ellipse'));
      let px = await app.sample([inside, corner]);
      assert.ok(px[0][0] > 200, 'mask keeps the middle');
      assert.ok(px[1][0] < 60, `mask removes the corner (${px[1]})`);
      await app.page.keyboard.press('Control+z');
      await app.studio((s) => {
        s.actions.addLayer('shape', { name: 'Matte', transform: { position: [640, 360] }, props: { shape: 'ellipse', size: [200, 200], fill: '#ffffff' } });
        const boxId = s.editor.comp().layers.find((l) => l.name === 'Box').id;
        const matteId = s.editor.comp().layers.find((l) => l.name === 'Matte').id;
        s.actions.setMatte(boxId, { layerId: matteId, mode: 'alphaInverted' });
      });
      px = await app.sample([inside, corner]);
      assert.ok(px[0][0] < 60, `inverted matte punches a hole (${px[0]})`);
      assert.ok(px[1][0] > 200, 'and keeps the rest');
    },

    'renders 3D scenes, particles and generated layers': async (app) => {
      await app.blank();
      for (const type of ['scene3d', 'particles', 'shader', 'text', 'text3d']) {
        await app.studio((s, t) => s.run(`layer.new.${t}`), type);
        assert.equal((await app.layers()).length, 1, `${type} command adds a layer`);
        await app.time(1);
        assert.ok((await app.coverage()) > 0.002, `${type} draws something`);
        await app.studio((s) => s.run('edit.undo'));
      }
    },
  },
};

import assert from 'node:assert/strict';
import { near, nearAll, samePicture } from '../lib.mjs';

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

    'shows an effect that is added or selected, and deletes it before the layer': async (app) => {
      await box(app);
      await app.select('Box');
      const inspector = app.page.locator('[data-panel=inspector]');
      const head = inspector.locator('.section-head', { hasText: 'Effects' });
      const card = (type) => inspector.locator(`[data-fx="${type}"]`);
      const add = (type) => app.studio((s, t) => s.actions.addEffect(t, [s.editor.comp().layers[0].id]), type);
      await add('glow');
      await card('glow').waitFor();
      await head.click();
      assert.equal(await card('glow').count(), 0, 'closed');
      await add('vignette');
      await card('vignette').waitFor();

      const effects = () => app.studio((s) => s.editor.comp().layers.map((l) => l.effects.map((e) => e.type)));
      await card('glow').click({ position: { x: 60, y: 10 } });
      assert.equal(await card('glow').getAttribute('aria-current'), 'true');
      await app.page.keyboard.press('Control+d');
      assert.deepEqual(await effects(), [['glow', 'glow', 'vignette']]);
      await app.page.keyboard.press('Delete');
      assert.deepEqual(await effects(), [['glow', 'vignette']], 'the copy was selected');
      await app.page.keyboard.press('Delete');
      assert.deepEqual(await effects(), [], 'nothing of the layer is selected any more: now the layer goes');
      await app.page.keyboard.press('Control+z');

      // a click on the layer itself takes the whole of it again
      await card('vignette').click({ position: { x: 60, y: 10 } });
      await app.clickInViewer([640, 360]);
      await app.page.keyboard.press('Delete');
      assert.deepEqual(await effects(), []);
    },

    'draws absurd numbers without running out of memory': async (app) => {
      const cases = [
        { props: { size: [1e9, 1e9], strokeEnabled: true, dash: 20, gap: 10 } },
        { props: { shape: 'star', outerRadius: 1e9, innerRadius: -1e9, strokeEnabled: true, dash: 1, gap: 1 } },
        { props: { strokeEnabled: true, strokeWidth: 1e9, dash: 1, gap: 1, lineCap: 'butt' } },
        { type: 'particles', props: { burst: 1e9, rate: 1e9, size: 1e9 } },
        { type: 'text', props: { fontSize: 1e9, letterSpacing: 1e9, strokeEnabled: true, strokeWidth: 1e9 } },
        { type: 'shader', props: { size: [1e9, 1e9] } },
        { effect: 'blur', param: 'amount', value: 1e9 },
        { effect: 'dropShadow', param: 'offset', value: [1e9, -1e9] },
        { effect: 'displacementMap', param: 'scale', value: [1e9, 1e9] },
      ];
      await app.blank({ width: 320, height: 180 });
      for (const c of cases) {
        const what = JSON.stringify(c);
        const drawn = app.studio(async (s, c) => {
          s.actions.deleteLayers(s.editor.comp().layers.map((l) => l.id));
          const id = s.actions.addLayer(c.type ?? 'shape', { name: 'Absurd', props: c.props });
          if (c.effect) {
            s.actions.addEffect(c.effect, [id]);
            const e = s.editor.comp().layers[0].effects[0];
            s.actions.setProp([id], `effects.${e.id}.${c.param}`, c.value);
          }
          s.editor.setTime(0.5);
          const frame = await s.engine.exactFrame(0);
          return { width: frame.width, problems: Object.keys(s.uiState().engineDiagnostics) };
        }, c);
        const r = await Promise.race([drawn, new Promise((ok) => setTimeout(() => ok('took too long'), 15_000))]);
        assert.deepEqual(r, { width: 320, problems: [] }, what);
      }
    },

    'draws nested compositions, 3D and shaders only while they can be seen': async (app) => {
      await app.blank({ width: 320, height: 180, duration: 4 });
      const made = await app.studio(async (s) => {
        const main = s.editor.comp().id;
        const inner = s.actions.newComposition({ name: 'Inner', width: 100, height: 100, duration: 4, open: false });
        const run = (compositionId, code) => s.scripts.runScene(s.actions.newScript('scene', { name: compositionId, compositionId, code }, { open: false }));
        await run(inner, `
          scene.create("solid", { color: "#ff0000" });
          scene.create("solid", { color: "#00ff00", start: 2 });
        `);
        const ok = await run(main, `
          const put = (name, x, y) => scene.create("composition", { composition: "Inner", name, x, y });
          put("Moved", -100, 60).keys("x", [[2, -100], [2.2, 60]]);
          put("Faded", 260, 60).keys("opacity", [[2, 0], [2.2, 1]]);
          put("Away", 160, 400);
          scene.create("scene3d", { name: "Space", y: 500, width: 100, height: 100 });
          scene.create("shader", { name: "Shader", x: -400, width: 100, height: 100 });
        `);
        s.editor.openComp(main);
        return ok;
      });
      assert.ok(made);
      const asleep = (t) =>
        app.studio(async (s, t) => {
          s.editor.setTime(t);
          await s.engine.exactFrame(0);
          const { nodes } = s.engine.engine.comps.get(s.editor.comp().id);
          return Object.fromEntries(s.editor.comp().layers.map((l) => [l.name, nodes.get(l.id).asleep]));
        }, t);
      assert.deepEqual(await asleep(1), { Shader: true, Space: true, Away: true, Faded: true, Moved: true });
      assert.deepEqual(await asleep(3), { Shader: true, Space: true, Away: true, Faded: false, Moved: false });
      assert.deepEqual(await app.sample([[60, 60], [260, 60]]), [[0, 255, 0, 255], [0, 255, 0, 255]], 'they show their current frame');
      // the shadow of what is outside can fall into the picture, and an effect can move a group
      const outside = async (change) => {
        await app.studio(change);
        const { Away } = await asleep(3);
        return [Away, (await app.sample([[160, 140]]))[0]];
      };
      assert.deepEqual(await outside((s) => {
        const { id } = s.editor.comp().layers.find((l) => l.name === 'Away');
        s.actions.setProp([id], 'transform.position', [160, 240]);
        s.actions.addEffect('dropShadow', [id]);
        const [fx] = s.editor.comp().layers.find((l) => l.id === id).effects;
        for (const [k, v] of Object.entries({ color: '#ffffff', alpha: 1, blur: 0, offset: [0, -100] })) s.actions.setProp([id], `effects.${fx.id}.${k}`, v);
      }), [false, [255, 255, 255, 255]]);
      assert.deepEqual((await outside((s) => {
        const l = s.editor.comp().layers.find((x) => x.name === 'Away');
        s.actions.removeEffect(l.id, l.effects[0].id);
      }))[0], true);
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

    'effects stay in place when a layer is partly outside or turned': async (app) => {
      await app.blank({ width: 480, height: 270 });
      // a picture with something different everywhere
      await app.studio((s) => {
        s.actions.addLayer('shape', { name: 'Box', transform: { position: [240, 135] }, props: { shape: 'rect', size: [200, 120], fillType: 'linear', gradientCount: 3, fill: '#ff3010', fill2: '#20e060', fill3: '#2040ff', gradientAngle: 30 } });
      });
      const points = [[-80, -40], [-30, 20], [10, -50], [45, 30], [90, 5]];
      const look = (x, y, turn = 0) =>
        app
          .studio((s, [px, py, r]) => {
            const { id } = s.editor.comp().layers[0];
            s.actions.setProp([id], 'transform.position', [px, py]);
            s.actions.setProp([id], 'transform.rotation', r);
          }, [x, y, turn])
          .then(() => app.sample(points.map(([dx, dy]) => (turn === 90 ? [x - dy - 1, y + dx] : [x + dx, y + dy]))));
      const types = ['waveWarp', 'twirl', 'bulge', 'halftone', 'pixelate', 'kaleidoscope', 'turbulentDisplace', 'fluid', 'vignette', 'linearWipe', 'gradientOverlay', 'crt', 'lightRays'];
      for (const type of types) {
        await app.studio((s, t) => s.actions.addEffect(t, [s.editor.comp().layers[0].id]), type);
        const whole = await look(240, 135);
        const seen = points.map(([dx, dy]) => 40 + dx > 1 && 20 + dy > 1);
        const cut = await look(40, 20);
        const turned = await look(240, 135, 90);
        points.forEach((p, i) => {
          if (seen[i]) nearAll(cut[i], whole[i], 3, `${type} at ${p}, partly outside`);
          nearAll(turned[i], whole[i], 3, `${type} at ${p}, turned`);
        });
        await app.studio((s) => s.actions.removeEffect(s.editor.comp().layers[0].id, s.editor.comp().layers[0].effects[0].id));
      }
    },

    'adjustment layers leave no gaps at the edges of the picture': async (app) => {
      await app.blank({ width: 480, height: 270 });
      await app.studio((s) => {
        s.actions.addLayer('solid', { name: 'Back', props: { color: '#ffffff' } });
        s.actions.addLayer('adjustment', { name: 'All' });
      });
      const edge = [[0, 0], [240, 0], [479, 0], [479, 135], [479, 269], [0, 135], [0, 269]];
      for (const type of ['blur', 'directionalBlur', 'radialBlur', 'zoomBlur', 'tiltShift', 'waveWarp', 'turbulentDisplace', 'fluid']) {
        await app.studio((s, t) => s.actions.addEffect(t, [s.editor.comp().layers[0].id]), type);
        const px = await app.sample(edge);
        px.forEach((p, i) => near(p[0], 255, 2, `${type} at ${edge[i]}`));
        await app.studio((s) => s.actions.removeEffect(s.editor.comp().layers[0].id, s.editor.comp().layers[0].effects[0].id));
      }
    },

    'fluid stirs a layer without losing any of it, and looks the same in every size': async (app) => {
      await app.blank({ width: 640, height: 360, fps: 30, duration: 8 });
      await app.studio((s) => {
        s.actions.updateComposition(s.editor.comp().id, { background: '#000000' });
        s.actions.addLayer('shape', { name: 'Dot', transform: { position: [320, 180] }, props: { shape: 'ellipse', size: [160, 160], fill: '#ffffff' } });
      });
      const frame = async () => {
        const picture = await app.picture(640);
        return { picture, light: picture.reduce((n, v, i) => (i % 4 ? n : n + v), 0) / 255 };
      };
      const plain = await frame();
      const set = (values) =>
        app.studio((s, values) => {
          const l = s.editor.comp().layers[0];
          for (const [k, v] of Object.entries(values)) s.actions.setProp([l.id], `effects.${l.effects[0].id}.${k}`, v);
        }, values);
      await app.studio((s) => s.actions.addEffect('fluid', [s.editor.comp().layers[0].id]));
      await set({ amount: 0, size: 120 });
      samePicture((await frame()).picture, plain.picture, 'without any flow', 0);

      await set({ amount: 100 });
      const stirred = await frame();
      const moved = stirred.picture.filter((v, i) => Math.abs(v - plain.picture[i]) > 60).length / stirred.picture.length;
      assert.ok(moved > 0.03, `${(moved * 100).toFixed(1)} % of the picture is different`);
      near(stirred.light, plain.light, plain.light * 0.03, 'as much of it as before');
      const small = await app.page.evaluate(async () => {
        const c = await window.studio.engine.exactFrame(320);
        const g = Object.assign(document.createElement('canvas'), { width: 640, height: 360 }).getContext('2d');
        g.drawImage(c, 0, 0, 640, 360);
        return { width: c.width, bytes: [...g.getImageData(0, 0, 640, 360).data] };
      });
      assert.equal(small.width, 320);
      // the edges are softer when they come from half as many pixels
      const off = small.bytes.filter((v, i) => Math.abs(v - stirred.picture[i]) > 90).length / small.bytes.length;
      assert.ok(off < 0.01, `${(off * 100).toFixed(2)} % is different in a small preview`);

      await app.time(1);
      const later = await frame();
      assert.ok(later.picture.some((v, i) => Math.abs(v - stirred.picture[i]) > 120), 'the swirls change with time');
      await app.time(0);
      samePicture((await frame()).picture, stirred.picture, 'back at the start', 0);
      await set({ loss: 1 });
      assert.equal((await frame()).light, 0, 'dissolved');
    },

    'presets let a layer flow in and out with one effect that stays with a scripted layer': async (app) => {
      await app.blank({ width: 640, height: 360, fps: 30, duration: 8 });
      const script = await app.studio(async (s) => {
        const id = s.actions.newScript('scene', { name: 'Star', live: false, code: 'scene.create("star", { name: "Star", outerRadius: 90, color: "#FFB000" });' }, { open: false });
        await s.scripts.runScene(id);
        return id;
      });
      await app.select('Star');
      const whole = await app.picture(320);
      await app.panel('Effects & Presets');
      const apply = async (time, name) => {
        await app.time(time);
        await app.page.fill('[data-testid=fx-search]', name);
        await app.page.locator('[data-preset]').first().dblclick();
        await app.settle();
      };
      await apply(0, 'Flow In');
      await apply(3, 'Flow Out');
      const { effects } = await app.layer('Star');
      assert.deepEqual(effects.map((e) => [e.type, e.params.amount.keyframes.length, e.params.loss.keyframes.length]), [['fluid', 4, 4]]);
      const at = async (t) => {
        await app.time(t);
        return app.picture(320);
      };
      const empty = await at(0);
      assert.ok(empty.every((v, i) => v === empty[i % 4]), 'nothing at the start');
      assert.notDeepEqual(await at(0.5), empty, 'on its way');
      samePicture(await at(2.5), whole, 'the whole star in between', 0);
      samePicture(await at(5), empty, 'nothing at the end', 0);

      await app.studio((s, id) => s.scripts.runScene(id), script);
      assert.equal((await app.layer('Star')).effects.length, 1, 'still there after the script has run again');
      await app.studio((s) => s.run('edit.undo'));
    },

    'edge pixels are repeated when asked for, and shapes with effects stay smooth': async (app) => {
      await app.blank({ width: 480, height: 270 });
      await app.studio((s) => {
        s.actions.addLayer('solid', { name: 'Back', props: { color: '#ffffff' } });
        s.actions.addEffect('blur', [s.editor.comp().layers[0].id]);
      });
      const set = (key, v) => app.studio((s, [k, value]) => s.actions.setProp([s.editor.comp().layers[0].id], `effects.${s.editor.comp().layers[0].effects[0].id}.${k}`, value), [key, v]);
      await set('amount', 40);
      const corner = async () => (await app.sample([[0, 0]]))[0][0];
      assert.ok((await corner()) < 150, 'a blur thins out at the edge of its layer');
      await set('repeatEdges', true);
      near(await corner(), 255, 2, 'closed');

      // a slanted edge has pixels in between, with and without an effect
      await app.studio((s) => {
        s.actions.deleteLayers([s.editor.comp().layers[0].id]);
        s.actions.addLayer('shape', { name: 'Slanted', transform: { position: [240, 135], rotation: 11 }, props: { shape: 'rect', size: [200, 100], fill: '#ffffff' } });
      });
      const between = async () => {
        const row = await app.sample(Array.from({ length: 200 }, (_, i) => [140 + i, 90]));
        return row.filter(([r]) => r > 30 && r < 225).length;
      };
      const plain = await between();
      assert.ok(plain >= 2, `${plain} pixels between dark and light`);
      await app.studio((s) => s.actions.addEffect('hueSaturation', [s.editor.comp().layers[0].id]));
      assert.ok((await between()) >= plain - 1, 'as smooth with an effect');
    },

    'gradients fill shapes in any direction, and cover text': async (app) => {
      await app.blank({ width: 480, height: 270 });
      await app.studio((s) =>
        s.actions.addLayer('shape', { name: 'Box', transform: { position: [240, 135] }, props: { shape: 'rect', size: [200, 100], fillType: 'linear', gradientCount: 3, fill: '#ff0000', fill2: '#00ff00', fill3: '#0000ff' } }),
      );
      const set = (key, v) => app.studio((s, [k, value]) => s.actions.setProp([s.editor.comp().layers[0].id], k, value), [key, v]);
      const [left, right, top, bottom, middle] = [[142, 135], [337, 135], [240, 86], [240, 183], [240, 135]];
      const colors = async (...at) => (await app.sample(at)).map(([r, g, b]) => (r > 200 ? 'red' : g > 200 ? 'green' : b > 200 ? 'blue' : `${[r, g, b]}`)).join(' ');
      assert.equal(await colors(left, middle, right), 'red green blue');
      await set('props.gradientAngle', 180);
      assert.equal(await colors(left, middle, right), 'blue green red');
      await set('props.gradientAngle', -90);
      assert.equal(await colors(bottom, middle, top), 'red green blue');
      await set('props.gradientAngle', -45); // from the lower left to the upper right
      assert.equal(await colors([142, 183], middle, [337, 86]), 'red green blue');
      await set('props.gradientOffset', 1);
      assert.equal(await colors([142, 183], middle, [337, 86]), 'blue green red');
      await set('props.fillType', 'radial');
      await set('props.gradientOffset', 0);
      assert.equal(await colors(middle, [289, 135], right), 'red green blue');

      await app.studio((s) => {
        s.actions.deleteLayers([s.editor.comp().layers[0].id]);
        s.actions.addLayer('text', { name: 'Text', transform: { position: [240, 135] }, props: { text: 'HHHHHH', fontSize: 90, fill: '#ffffff' } });
        s.actions.addEffect('gradientOverlay', [s.editor.comp().layers[0].id]);
      });
      const bright = async (x0, x1) => {
        const px = (await app.sample(Array.from({ length: 60 }, (_, i) => [x0 + ((x1 - x0) * i) / 60, 135]))).filter(([r, g, b]) => r + g + b > 200);
        assert.ok(px.length, `letters between ${x0} and ${x1}`);
        return px[0];
      };
      const [a, b] = [await bright(20, 110), await bright(380, 460)];
      assert.ok(a[1] > b[1] + 60, `from cyan to violet (${a} to ${b})`);
    },

    'half transparent shapes and texts mix with what is behind them': async (app) => {
      await app.blank({ width: 320, height: 180 });
      await app.studio((s) => s.actions.updateComposition(s.editor.comp().id, { background: '#203040' }));
      const pink = { size: [100, 100], fill: '#ff00aa', fill2: '#ff00aa' };
      const halfPink = { size: [100, 100], fill: '#ff00aa80', fill2: '#ff00aa80' };
      const cases = [
        [pink, 0.5],
        [{ ...pink, fillType: 'linear' }, 0.5],
        [{ ...pink, fillType: 'radial' }, 0.5],
        [{ ...pink, fillType: 'linear', fillOpacity: 0.5 }, 1],
        [halfPink, 1],
        [{ ...halfPink, fillType: 'linear' }, 1],
        // these are drawn as a whole before they are made transparent
        [{ ...pink, fillType: 'linear', strokeEnabled: true, strokeWidth: 60, stroke: '#ff00aa' }, 0.5],
        [{ ...pink, repeatCount: 3 }, 0.5],
      ];
      for (const [props, opacity] of cases) {
        await app.studio(
          (s, [props, opacity]) => {
            s.actions.deleteLayers(s.editor.comp().layers.map((l) => l.id));
            s.actions.addLayer('shape', { name: 'Box', props: { shape: 'rectangle', ...props }, transform: { position: [160, 90], opacity } });
          },
          [props, opacity],
        );
        const [middle, side, ground] = await app.sample([[160, 90], [205, 90], [10, 10]]);
        nearAll(ground, [32, 48, 64, 255], 1);
        nearAll(middle, [144, 24, 117, 255], 2, JSON.stringify([props, opacity]));
        if (!props.strokeEnabled) nearAll(side, [144, 24, 117, 255], 2);
      }
      // lines of text that touch must not show through each other
      await app.studio((s) => {
        s.actions.deleteLayers(s.editor.comp().layers.map((l) => l.id));
        s.actions.addLayer('text', { name: 'Blocks', props: { text: '\u2588\u2588\n\u2588\u2588', fontSize: 60, lineHeight: 0.6, fill: '#ff00aa' }, transform: { position: [160, 90], opacity: 0.5 } });
      });
      const column = await app.sample([50, 60, 70, 80, 90, 100, 110, 120].map((y) => [160, y]));
      for (const c of column) assert.ok(c[0] <= 146, `one layer of paint: ${JSON.stringify(column)}`);
      assert.ok(column.some((c) => c[0] > 140), 'text is there');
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

    'keeps the pictures of several 3D layers apart': async (app) => {
      await app.blank({ width: 480, height: 270 });
      await app.studio(async (s) => {
        const code = `const space = (name, x, size, color, props = {}) =>
  scene.create("scene3d", { name, x, y: 135, size, cameraPosition: [0, 0, 6], environment: "none", toneMapping: "none", ...props })
    .object("box", { name: "Box", size: [3, 3, 3], material: "basic", color });
space("Red", 80, [120, 120], "#ff0000");
space("Green", 240, [120, 120], "#00ff00");
space("Blue", 400, [100, 160], "#0000ff", { orbit: true, orbitSpeed: 1 });`;
        await s.scripts.runScene(s.actions.newScript('scene', { name: 'Spaces', live: false, code }, { open: false }));
      });
      const names = async () => (await app.sample([[80, 135], [240, 135], [400, 135]])).map(([r, g, b]) => (r > 180 ? 'red' : g > 180 ? 'green' : b > 180 ? 'blue' : `${[r, g, b]}`)).join(' ');
      const setRed = (path, value) =>
        app.studio(
          (s, [path, value]) => {
            const red = s.editor.comp().layers.find((l) => l.name === 'Red');
            s.actions.setProp([red.id], path.replace('BOX', red.objects[0].id), value);
          },
          [path, value],
        );
      assert.equal(await names(), 'red green blue');
      await app.time(1); // only the last one moves
      assert.equal(await names(), 'red green blue', 'after a second');
      await setRed('props.size', [100, 100]);
      assert.equal(await names(), 'red green blue', 'after a change of the size');
      await setRed('objects.BOX.color', '#0000ff');
      assert.equal(await names(), 'blue green blue', 'after a change of the color');
    },

    'shows what is behind a 3D layer that glows or has depth of field': async (app) => {
      await app.blank({ width: 640, height: 360 });
      const show = (background, effects) =>
        app.studio(
          async (s, { background, effects }) => {
            const id = s.actions.newScript(
              'scene',
              {
                name: 'Glow',
                live: false,
                code: `scene.background("#3366CC");
const space = scene.create("scene3d", { width: 640, height: 360, background: "${background}", toneMapping: "neutral", ...${JSON.stringify(effects)} });
space.object("sphere", { radius: 0.9, material: "basic", color: "#FFFFFF" });`,
              },
              { open: false },
            );
            await s.scripts.runScene(id);
            const frame = await s.engine.exactFrame(0);
            const flat = Object.assign(document.createElement('canvas'), { width: 640, height: 360 });
            const g = flat.getContext('2d');
            g.drawImage(frame, 0, 0);
            const at = (x, y) => [...g.getImageData(x, y, 1, 1).data].slice(0, 3);
            // a corner, right beside the ball, and the middle of the ball
            const seen = { corner: at(4, 4), beside: at(320, 78), ball: at(320, 180) };
            await s.actions.deleteItems([id], { made: true });
            return seen;
          },
          { background, effects },
        );
      const GLOW = { bloomStrength: 0.9, bloomThreshold: 0.6, bloomRadius: 0.3 };
      const plain = await show('#00000000', {});
      nearAll(plain.corner, [0x33, 0x66, 0xcc], 1);
      for (const [name, effects] of Object.entries({ glow: GLOW, 'depth of field': { dof: true }, both: { ...GLOW, dof: true } })) {
        const clear = await show('#00000000', effects);
        nearAll(clear.corner, [0x33, 0x66, 0xcc], 12);
        assert.ok(clear.ball.every((v) => v > 200), `${name}: the ball stays white (${clear.ball})`);
        const dark = await show('#0C0B14', effects);
        nearAll(dark.corner, [0x0c, 0x0b, 0x14], 12);
        if (effects.bloomStrength) for (const seen of [clear, dark]) assert.ok(seen.beside[0] > seen.corner[0] + 40, `${name}: light around the ball (${seen.beside})`);
      }
    },
  },
};

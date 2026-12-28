import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { audioPeak, countFrames, countingClip, hasFfmpeg, probe } from '../media.mjs';
import { near } from '../lib.mjs';

const importBytes = (app, bytes, name, type) =>
  app.page.evaluate(
    async ([b64, n, t]) => {
      const data = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const [id] = await window.studio.importFiles([new File([data], n, { type: t })]);
      return window.studio.project().assets.find((a) => a.id === id);
    },
    [Buffer.from(bytes).toString('base64'), name, type],
  );

/** GLB with one red, unlit-looking quad (4×4 units) facing the camera. */
function quadGlb() {
  const pos = new Float32Array([-2, -2, 0, 2, -2, 0, 2, 2, 0, -2, 2, 0]);
  const nor = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]);
  const idx = new Uint16Array([0, 1, 2, 0, 2, 3]);
  const bin = Buffer.concat([Buffer.from(pos.buffer), Buffer.from(nor.buffer), Buffer.from(idx.buffer)]);
  const json = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, indices: 2, material: 0 }] }],
    materials: [{ emissiveFactor: [1, 0, 0], pbrMetallicRoughness: { baseColorFactor: [0, 0, 0, 1], metallicFactor: 0 } }],
    buffers: [{ byteLength: bin.length }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: 48 },
      { buffer: 0, byteOffset: 48, byteLength: 48 },
      { buffer: 0, byteOffset: 96, byteLength: 12 },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 4, type: 'VEC3', min: [-2, -2, 0], max: [2, 2, 0] },
      { bufferView: 1, componentType: 5126, count: 4, type: 'VEC3' },
      { bufferView: 2, componentType: 5123, count: 6, type: 'SCALAR' },
    ],
  };
  let text = Buffer.from(JSON.stringify(json));
  text = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 0x20)]);
  const body = Buffer.concat([bin, Buffer.alloc((4 - (bin.length % 4)) % 4)]);
  const head = Buffer.alloc(12);
  head.write('glTF', 0, 'latin1');
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(12 + 8 + text.length + 8 + body.length, 8);
  const chunk = (data, type) => {
    const h = Buffer.alloc(8);
    h.writeUInt32LE(data.length, 0);
    h.writeUInt32LE(type, 4);
    return Buffer.concat([h, data]);
  };
  return Buffer.concat([head, chunk(text, 0x4e4f534a), chunk(body, 0x004e4942)]);
}

export default {
  name: 'media',
  tests: {
    'draws SVG files sharply at any size and names images it cannot read': async (app) => {
      await app.blank({ width: 640, height: 360, duration: 2 });
      // a green right half on nothing: the edge is in the middle
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect x="20" width="20" height="40" fill="#00ff00"/></svg>';
      const asset = await importBytes(app, Buffer.from(svg), 'half.svg', 'image/svg+xml');
      const [w] = [asset.width];
      const id = await app.studio((s, a) => s.actions.addAssetLayer(a, { time: 0 }), asset.id);
      await app.settle();
      const edge = async () => (await app.sample([[317, 180], [323, 180]])).map((p) => p[1]);
      let [out, inside] = await edge();
      assert.ok(out < 25 && inside > 240, `at its natural size (${out}, ${inside})`);
      // 8 times as large, a stretched bitmap would be soft over 8 pixels
      await app.studio((s, l) => s.actions.setProp([l], 'transform.scale', [8, 8]), id);
      await app.waitFor((s) => !s.engine.assetCache.busy, null, 'the larger drawing');
      await app.settle();
      [out, inside] = await edge();
      assert.ok(out < 25 && inside > 240, `eight times as large (${out}, ${inside})`);
      const far = await app.sample([[320 + w * 4 - 4, 180], [Math.min(636, 320 + w * 4 + 4), 180]]);
      assert.ok(far[0][1] > 240, 'and really that large');

      app.allowErrors(/decod/i);
      const bad = await importBytes(app, Buffer.from('not a picture'), 'bad.png', 'image/png');
      await app.studio((s, a) => s.actions.addAssetLayer(a, { time: 0 }), bad.id);
      await app.waitFor((s) => Object.values(s.uiState().engineDiagnostics).some((m) => /image cannot be shown/i.test(m)), null, 'a note about the broken image');
    },

    'imports video, shows the right frame, trims and remaps time': async (app) => {
      if (!hasFfmpeg) return;
      // 2 s clip: first second red, second one blue
      const clip = path.join(os.tmpdir(), `nexus-clip-${process.pid}.webm`);
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=red:s=320x180:r=30:d=1', '-f', 'lavfi', '-i', 'color=blue:s=320x180:r=30:d=1', '-filter_complex', '[0][1]concat', '-c:v', 'libvpx-vp9', '-g', '10', clip]);
      await app.blank({ width: 320, height: 180, duration: 4 });
      const asset = await importBytes(app, readFileSync(clip), 'clip.webm', 'video/webm');
      rmSync(clip);
      assert.deepEqual([asset.kind, asset.width, asset.height, asset.fps, asset.hasAudio], ['video', 320, 180, 30, false]);
      assert.ok(Math.abs(asset.duration - 2) < 0.1, `duration ${asset.duration}`);
      const id = await app.studio((s, a) => s.actions.addAssetLayer(a), asset.id);
      const color = async (t) => {
        await app.time(t);
        const [p] = await app.sample([[160, 90]]);
        return p[0] > 180 && p[2] < 80 ? 'red' : p[2] > 180 && p[0] < 80 ? 'blue' : p.join();
      };
      assert.equal(await color(0.4), 'red');
      assert.equal(await color(1.5), 'blue');
      assert.equal(await color(0.4), 'red', 'and back');
      // slip the layer one second later
      await app.studio((s, l) => s.actions.setLayerTiming([l], 'in', 1, false), id);
      assert.equal(await color(1.4), 'red');
      assert.equal(await color(2.5), 'blue');
      // time remapping: jump into the blue half at 0.2 s (adds a keyframe at the playhead)
      await app.studio((s, l) => s.actions.setLayerTiming([l], 'in', 0, false), id);
      await app.studio((s, l) => s.actions.toggleTimeRemap([l]), id);
      await app.time(0.2);
      await app.studio((s, l) => s.actions.setProp([l], 'timeRemap', 1.6), id);
      assert.equal(await color(0.2), 'blue', 'remapped');
      assert.equal(await color(0), 'red', 'the first keyframe still starts at the beginning');
    },

    'lets a video run backwards, stand still and follow a script': async (app) => {
      if (!hasFfmpeg) return;
      const clip = path.join(os.tmpdir(), `nexus-turn-${process.pid}.webm`);
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=red:s=320x180:r=30:d=1', '-f', 'lavfi', '-i', 'color=blue:s=320x180:r=30:d=1', '-filter_complex', '[0][1]concat', '-c:v', 'libvpx-vp9', '-g', '10', clip]);
      await app.blank({ width: 320, height: 180, duration: 4 });
      const asset = await importBytes(app, readFileSync(clip), 'clip.webm', 'video/webm');
      rmSync(clip);
      const color = async (t) => {
        await app.time(t);
        const [p] = await app.sample([[160, 90]]);
        return p[0] > 180 && p[2] < 80 ? 'red' : p[2] > 180 && p[0] < 80 ? 'blue' : p.join();
      };
      const colors = async (...times) => {
        const out = [];
        for (const t of times) out.push(await color(t));
        return out.join(' ');
      };
      const id = await app.studio((s, a) => s.actions.addAssetLayer(a, { time: 0 }), asset.id);
      await app.studio((s, l) => s.editor.selectLayers([l]), id);
      await app.page.keyboard.press('Control+Alt+r');
      assert.equal(await colors(0.4, 1.6), 'blue red', 'backwards');
      // its time can be seen in the timeline then
      const row = app.page.locator('[data-panel=timeline]').getByText('Time Remap', { exact: true });
      await app.studio((s) => void s.run('layer.reverse'));
      assert.equal(await colors(0.4, 1.6), 'red blue', 'and forwards again');
      await app.studio((s) => void s.run('edit.undo'));
      assert.equal(await colors(0.4, 1.6), 'blue red');
      await app.time(0.4);
      await app.menu('Layer', 'Time', 'Freeze Frame at Playhead');
      assert.equal(await colors(0.1, 1.6), 'blue blue', 'stands still');
      await app.studio((s) => void s.run('layer.timeRemap'));
      assert.equal(await colors(0.4, 1.6), 'red blue', 'without remapping');
      await app.studio((s) => void s.run('layer.timeRemap'));
      await row.waitFor();
      // what only has keyframes is turned around with them
      const text = await app.studio((s) => {
        const id = s.actions.addLayer('solid', { name: 'Box' });
        for (const [t, v] of [[0, 0], [1, 1]]) (s.editor.setTime(t), s.actions.addKeyframeAtPlayhead(id, 'transform.opacity'), s.actions.setProp([id], 'transform.opacity', v));
        s.editor.selectLayers([id]);
        s.run('layer.reverse');
        const l = s.editor.comp().layers.find((x) => x.id === id);
        return l.transform.opacity.keyframes.map((k) => [k.time, k.value]);
      });
      assert.deepEqual(text, [[3, 1], [4, 0]]);
      await app.studio(async (s, id) => {
        s.actions.deleteLayers([...s.editor.comp().layers.map((l) => l.id)]);
        const script = s.actions.newScript('scene', { code: `const clip = scene.create("video", { asset: "clip.webm" });
          animate(clip, { timeRemap: 0.2, delay: 0.5, duration: 0 });
          animate(clip, { timeRemap: 1.8, delay: 1, duration: 0.5, easing: "linear" });` }, { open: false });
        await s.scripts.runScene(script);
      }, id);
      assert.equal(await colors(0.3, 0.8, 1.1, 1.45, 1.9), 'red red red blue blue', 'as the script says');
    },

    'renders every picture of a video, forwards and backwards, with its sound': async (app) => {
      if (!hasFfmpeg) return;
      const clip = path.join(os.tmpdir(), `nexus-count-${process.pid}.webm`);
      countingClip(clip, ['-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-c:a', 'libopus']);
      await app.blank({ width: 320, height: 360, duration: 1 });
      const asset = await importBytes(app, readFileSync(clip), 'count.webm', 'video/webm');
      rmSync(clip);
      assert.deepEqual([asset.fps, asset.hasAudio], [30, true]);
      await app.studio((s, id) => {
        const [a, b] = [s.actions.addAssetLayer(id), s.actions.addAssetLayer(id)];
        s.actions.setProp([a], 'transform.position', [160, 90]);
        s.actions.setProp([b], 'transform.position', [160, 270]);
        s.actions.toggleTimeRemap([b]);
        s.doc.apply('Backwards', (p) => {
          const remap = p.compositions[0].layers.find((l) => l.id === b).timeRemap;
          remap.keyframes = [{ ...remap.keyframes[0], time: 0, value: 29 / 30 }, { ...remap.keyframes[1], time: 29 / 30, value: 0 }];
        });
      }, asset.id);
      const download = app.page.waitForEvent('download', { timeout: 50000 });
      const job = await app.studio(async (s) => {
        const comp = s.editor.comp();
        const id = s.render.addJob(comp.id, { ...s.render.defaultSettings(comp.id), format: 'webm' }, 'count.webm');
        await s.render.renderJob(id);
        return s.render.state().jobs[id];
      });
      assert.deepEqual([job.status, job.warnings ?? []], ['done', []], job.error);
      const file = await (await download).path();
      const numbers = Array.from({ length: 30 }, (_, i) => i);
      assert.deepEqual(countFrames(file, { height: 360, y: 90 }), numbers);
      assert.deepEqual(countFrames(file, { height: 360, y: 270 }), numbers.toReversed());
      assert.ok(audioPeak(file) > 0.05, 'the clip is heard');
    },

    'imports a GLB model into a lit 3D scene': async (app) => {
      await app.blank({ width: 640, height: 360 });
      const asset = await importBytes(app, quadGlb(), 'quad.glb', 'model/gltf-binary');
      assert.equal(asset.kind, 'model');
      await app.studio((s, a) => s.actions.addAssetLayer(a), asset.id);
      const [mid, corner] = await app.sample([[320, 180], [10, 10]]);
      assert.ok(mid[0] > 120 && mid[0] > mid[1] * 2, `the model is visible (${mid})`);
      assert.ok(corner[0] < 60, 'and does not fill the frame');
    },

    'draws text with bundled and imported fonts from the first frame': async (app) => {
      await app.blank({ width: 640, height: 360 });
      const id = await app.studio((s) => s.actions.addLayer('text', { name: 'Title', props: { text: 'Wide', fontSize: 120 } }));
      // widths of an exact render against the browser's own metrics for the same face
      const width = async (face) => {
        await app.studio((s) => s.engine.exactFrame(0));
        return app.page.evaluate(
          ([layerId, css]) => {
            const c = document.createElement('canvas').getContext('2d');
            c.font = css;
            return [window.studio.engine.geometry(layerId).bounds.width, c.measureText('Wide').width];
          },
          [id, face],
        );
      };
      let [w, want] = await width('700 120px "Inter Variable"');
      near(w, want, 12, 'default font is the bundled Inter');
      const set = (font) => app.studio((s, [l, f]) => s.actions.setProp([l], 'props.font', f), [id, font]);
      await set('Orbitron');
      [w, want] = await width('700 120px "Orbitron Variable"');
      near(w, want, 12, 'Orbitron');

      const file = ['/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf', '/usr/share/fonts/truetype/liberation/LiberationSerif-Bold.ttf'].find(existsSync);
      if (!file) return;
      const asset = await importBytes(app, readFileSync(file), 'Custom Face.ttf', 'font/ttf');
      assert.equal(asset.kind, 'font');
      await app.select('Title');
      const picker = app.page.locator('[data-panel=inspector] [data-prop="props.font"] select');
      await picker.selectOption({ label: 'Custom Face (project)' });
      [w, want] = await width(`400 120px "nexus-font-${asset.id}"`);
      near(w, want, 12, 'imported font');
    },

    'extrudes 3D text in any alphabet': async (app) => {
      await app.blank({ width: 640, height: 360 });
      const id = await app.studio((s) => (s.run('layer.new.text3d'), s.editor.comp().layers[0].id));
      const object = await app.studio((s) => s.editor.comp().layers[0].objects[0].id);
      const draw = async (text, font = 'Inter') => {
        await app.studio((s, [l, o, t, f]) => {
          s.actions.setProp([l], `objects.${o}.text`, t);
          s.actions.setProp([l], `objects.${o}.font`, f);
        }, [id, object, text, font]);
        return app.coverage();
      };
      const missing = await draw('????');
      const latin = await draw('MOVE');
      const cyrillic = await draw('Рухи');
      const greek = await draw('Ωμέγ');
      for (const [name, c] of Object.entries({ latin, cyrillic, greek })) {
        assert.ok(c > 0.02, `${name} text is drawn`);
        assert.ok(Math.abs(c - missing) > 0.002, `${name} text has real glyphs (${c.toFixed(4)} vs ${missing.toFixed(4)})`);
      }
      assert.ok(Math.abs((await draw('MOVE', 'Pacifico')) - latin) > 0.002, 'the font matters');
      assert.deepEqual(await app.studio((s) => s.uiState().engineDiagnostics), {});
      await app.studio((s, l) => s.actions.setProp([l], 'props.cameraPosition', [0, 0.6, 5]), id);
      await app.settle(4);
      await app.shot('07-text3d');
    },

    'exports 4K': async (app) => {
      await app.blank({ width: 3840, height: 2160, fps: 24, duration: 1 });
      await app.studio((s) => s.actions.addLayer('shape', { transform: { position: [1920, 1080] }, props: { shape: 'ellipse', size: [1200, 1200], fill: '#ff3300' } }));
      const download = app.page.waitForEvent('download', { timeout: 50000 });
      const job = await app.studio(async (s) => {
        const comp = s.editor.comp();
        const id = s.render.addJob(comp.id, { ...s.render.defaultSettings(comp.id), format: 'webm', end: 2 / 24 }, '4k.webm');
        await s.render.renderJob(id);
        return s.render.state().jobs[id];
      });
      assert.equal(job.status, 'done', job.error);
      if (!hasFfmpeg) return;
      const info = probe(await (await download).path());
      assert.deepEqual([info.video.width, info.video.height, info.video.frames], [3840, 2160, 2]);
    },
  },
};

import { describe, expect, it } from 'vitest';
import { createAsset, createLayer, createProject, createScript, evaluateProp, SOUND_VALUES, writeLevels, type Asset, type Layer, type LayerInit } from '@nexus/core';
import { runScript } from '../src/sandbox/compile';
import { ExpressionEngine, exprKey } from '../src/sandbox/expressions';
import { createMacroApi } from '../src/sandbox/macroApi';
import { describePlugin, PluginSet } from '../src/sandbox/plugins';
import { createSceneApi } from '../src/sandbox/sceneApi';
import { readManifest } from '../src/plugins';

/** Four seconds: beats every half second; the bass is loud in the second half of every second. */
const heard = {
  tempo: 120,
  beats: '0 0.5 1 1.5 2 2.5 3 3.5',
  hits: '0.25',
  rate: 10,
  levels: writeLevels(Uint8Array.from({ length: 40 * SOUND_VALUES }, (_, i) => (i % SOUND_VALUES < 2 && Math.floor(i / SOUND_VALUES) % 10 >= 5 ? 255 : 0))),
};

function studio(files: Array<Partial<Asset> & { name: string }>) {
  const project = createProject();
  project.assets = files.map((f) => createAsset({ kind: 'audio', uri: `x:${f.name}`, duration: 4, sound: heard, ...f }));
  const comp = project.compositions[0];
  const add = (type: 'audio' | 'video' | 'shape', init: LayerInit, file?: string) => {
    const l = createLayer(type, comp, init);
    if (file) l.source = { assetId: project.assets.find((a) => a.name === file)!.id };
    comp.layers.push(l);
    return l;
  };
  const scene = async (code: string) => {
    const api = createSceneApi({ project, comp, scriptId: 'scr', log() {} });
    const out: unknown[] = [];
    await runScript({ code, language: 'typescript', name: 'test', scripts: project.scripts, globals: { ...api.globals, out } });
    return { out, layers: api.builder.finish().layers };
  };
  /** Values of an expression on the rotation of a layer at some times, or what is wrong with it. */
  const expression = (layer: Layer, code: string, ...at: number[]) => {
    layer.transform.rotation.expression = code;
    const engine = new ExpressionEngine();
    engine.setProject(project);
    return at.map((t) => {
      const r = engine.evaluateComp(comp.id, t);
      return r.errors[exprKey(layer.id, 'transform.rotation')] ?? r.values[exprKey(layer.id, 'transform.rotation')];
    });
  };
  return { project, comp, add, scene, expression };
}

describe('audio() in scripts', () => {
  it('gives times of the composition, or of a file that is not in it', async () => {
    const s = studio([{ name: 'song.mp3' }]);
    expect((await s.scene('out.push(audio("song").beats, audio("song.mp3").name)')).out).toEqual([[0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5], 'song.mp3']);
    const { out } = await s.scene(`
      const music = scene.create("audio", { asset: "song.mp3", name: "Music", start: 1, startTime: 1, end: 3 });
      out.push(audio("song").beats, audio("song.mp3").tempo, audio(music).beats, audio("Music").beats, audio().beats);
      out.push(audio(music).level("bass", 1.6), audio(music).level("bass", 1.2), audio(music).pulse(0.5, 2.25), audio(music).beat(2));
    `);
    expect(out[0]).toEqual([1, 1.5, 2, 2.5]);
    expect(out[1]).toBe(120);
    for (const beats of [out[2], out[3], out[4]]) expect(beats).toEqual([1, 1.5, 2, 2.5]);
    expect(out.slice(5)).toEqual([1, 0, 0.25, 3]);
  });

  it('makes keyframes on the beats', async () => {
    const { layers } = await studio([{ name: 'song.mp3' }]).scene(`
      const dot = scene.create("circle");
      for (const t of audio("song.mp3").beats) dot.key("rotation", t, t * 90, "hold");
    `);
    expect(layers[0].transform.rotation.keyframes).toHaveLength(8);
    expect(evaluateProp(layers[0].transform.rotation, 1.7, 'number')).toBe(135);
  });

  it('finds layers that were made by hand, before files', async () => {
    const s = studio([{ name: 'a.mp3' }, { name: 'b.mp3' }]);
    s.add('audio', { name: 'a.mp3', startTime: 2 }, 'a.mp3');
    const { out } = await s.scene('out.push(audio("a.mp3").beats[0], audio("b.mp3").beats[0])');
    expect(out).toEqual([2, 0]);
  });

  it('hears the parts of a split layer together', async () => {
    const s = studio([{ name: 'song.mp3' }, { name: 'click.wav' }]);
    for (const [name, inPoint, outPoint] of [['Music', 0, 1], ['Music 2', 3, 4]] as const) Object.assign(s.add('audio', { name }, 'song.mp3'), { inPoint, outPoint });
    s.add('audio', { name: 'Click' }, 'click.wav');
    const { out } = await s.scene('out.push(audio().beats, audio("song.mp3").beats, audio("Music 2").beats, audio("Click").beats.length)');
    expect(out).toEqual([[0, 0.5, 3, 3.5], [0, 0.5, 3, 3.5], [3, 3.5], 8]);
  });

  it('says what is wrong', async () => {
    const s = studio([{ name: 'song.mp3' }, { name: 'broken.mp3', sound: undefined }, { name: 'silent.mp4', kind: 'video', hasAudio: false }, { name: 'logo.png', kind: 'image' }]);
    s.add('shape', { name: 'Box' });
    await expect(s.scene('audio("nope")')).rejects.toThrow('no layer or file "nope". Files with sound: song.mp3, broken.mp3');
    await expect(s.scene('audio()')).rejects.toThrow('no layer of this composition has sound');
    await expect(s.scene('audio("Box")')).rejects.toThrow('"Box" has no sound');
    await expect(s.scene('audio(scene.create("circle", { name: "Dot" }))')).rejects.toThrow('The layer "Dot" has no sound');
    await expect(s.scene('audio("logo.png")')).rejects.toThrow('"logo.png" has no sound');
    await expect(s.scene('audio("silent.mp4")')).rejects.toThrow('"silent.mp4" has no sound');
    await expect(s.scene('audio("broken.mp3")')).rejects.toThrow('could not be listened to');
    await expect(s.scene('audio("song.mp3").level("loud", 1)')).rejects.toThrow('"bass"');
  });

  it('works in modules, macros and plugins', async () => {
    const s = studio([{ name: 'song.mp3' }]);
    s.project.scripts.push(createScript({ kind: 'module', name: 'Beat tools', code: 'export const third = (name) => audio(name).beats[2];' }));
    expect((await s.scene('import { third } from "Beat tools"; out.push(third("song"));')).out).toEqual([1]);

    s.add('audio', { name: 'Music', startTime: 1 }, 'song.mp3');
    const box = s.add('shape', { name: 'Box' });
    const code = 'export default definePlugin({ id: "beat.kit", generators: { dots: { create(scene) { for (const t of audio().beats) scene.create("circle", { start: t }); } } } });';
    const manifest = readManifest(structuredClone(describePlugin({ code, language: 'typescript' }, 'Beat kit', console)));
    const plugins = new PluginSet([{ code, language: 'typescript', manifest }], console);
    const api = createMacroApi({ project: s.project, compId: s.comp.id, selection: [box.id], time: 0, log() {}, plugins });
    await runScript({ code: 'selection[0].key("rotation", audio(comp.layer("Music")).beats[1], 5); comp.add("beat.kit/dots");', language: 'javascript', name: 'macro', scripts: [], globals: api.globals, plugins });
    plugins.dispose();
    expect(box.transform.rotation.keyframes?.map((k) => k.time)).toEqual([1.5]);
    expect(s.comp.layers.filter((l) => l.name.startsWith('Circle')).map((l) => l.inPoint).sort()).toEqual([1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5]);
  });
});

describe('audio() in expressions', () => {
  it('follows the sound at the current time', () => {
    const s = studio([{ name: 'song.mp3' }]);
    const box = s.add('shape', { name: 'Box' });
    s.add('audio', { name: 'Music', startTime: 1 }, 'song.mp3');
    expect(s.expression(box, 'audio().level("bass") * 10', 0.7, 1.7, 2.2)).toEqual([0, 10, 0]);
    expect(s.expression(box, 'audio("Music").level() * 10', 1.7)).toEqual([10]);
    expect(s.expression(box, 'audio("song.mp3").level("bass") * 10', 0.7, 1.7)).toEqual([0, 10]);
    expect(s.expression(box, 'thisComp.layer("Music").audio.pulse()', 0.9, 1.15)).toEqual([0, expect.closeTo(0.25)]);
    expect(s.expression(box, 'const a = audio(); Math.floor(a.beat()) * 90 + a.tempo', 0, 1, 1.6)).toEqual([120, 210, 300]);
    expect(s.expression(box, 'audio().level("bass", time - 0.5)', 1.7, 2.2)).toEqual([0, 1]);
    expect(s.expression(box, 'audio().level("bass", time, 0.4)', 2.1)).toEqual([expect.closeTo(0.5)]);
    expect(s.expression(box, 'audio().beats.length', 0)).toEqual([8]);
  });

  it('is silent as long as nothing is known, and says when there is no sound', () => {
    const s = studio([{ name: 'new.mp3', sound: undefined }]);
    const box = s.add('shape', { name: 'Box' });
    expect(s.expression(box, 'audio()', 0)).toEqual([expect.stringContaining('no layer of this composition has sound')]);
    expect(s.expression(box, 'thisLayer.audio', 0)).toEqual([expect.stringContaining('The layer "Box" has no sound')]);
    s.add('audio', { name: 'Music' }, 'new.mp3');
    expect(s.expression(box, '5 + audio().level() + audio().pulse() + audio().beat()', 1)).toEqual([5]);
  });
});

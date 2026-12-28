import { describe, expect, it } from 'vitest';
import { createAsset, createComposition, createEffect, createLayer, createObject3D, createProject, createScript, effectRegistry, generatorRegistry, layerTypeRegistry, OBJECT3D_KINDS, P, setKeyframe, type EffectDescriptor } from '@nexus/core';
import { macroReference, projectContext, requestTurn, sceneReference, systemPrompt, type ChatMode } from '../src';

describe('API reference', () => {
  it('names every effect, layer type and 3D object with its properties', () => {
    const ref = sceneReference();
    for (const e of effectRegistry.all()) {
      const line = ref.split('\n').find((l) => l.startsWith(`- ${e.type}`));
      expect(line, e.type).toBeTruthy();
      for (const p of e.params.filter((x) => !x.hidden)) expect(line).toContain(p.key);
    }
    for (const k of OBJECT3D_KINDS) expect(ref).toContain(`- ${k}:`);
    for (const t of layerTypeRegistry.all()) for (const p of t.props.filter((x) => !x.hidden && x.type !== 'code' && x.key !== 'shape')) expect(ref.includes(p.key), `${t.type}.${p.key}`).toBe(true);
    expect(macroReference()).toContain('selection');
  });

  it('tells which kinds of files a property takes', () => {
    const lines = sceneReference().split('\n');
    expect(lines.find((l) => l.startsWith('Every solid'))).toContain('map:image|video|composition name');
    expect(lines.find((l) => l.startsWith('- displacementMap'))).toContain('map:image|video|composition name');
    expect(lines.find((l) => l.startsWith('- model'))).toContain('asset:model name');
  });

  it('includes effects contributed by plugins', () => {
    const off = effectRegistry.register({ type: 'sparkle', name: 'Sparkle', category: 'Plugins', description: 'adds sparkles', params: [P.num('density', 'Density', 3, { min: 0, max: 9 })] } as EffectDescriptor & { [k: string]: unknown });
    expect(sceneReference()).toContain('- sparkle (adds sparkles): density=3 0..9');
    off();
    expect(sceneReference()).not.toContain('sparkle');
  });

  it('includes the systems that plugins can make', () => {
    expect(sceneReference()).not.toContain('Systems from plugins');
    const off = generatorRegistry.register({ type: 'my.kit/ring', name: 'Ring', description: 'dots in a circle', plugin: 'my.kit', params: [P.num('count', 'Count', 12, { min: 3, max: 60 }), P.color('color', 'Color', '#00E5FF')] });
    for (const ref of [sceneReference(), macroReference()]) expect(ref).toContain('- "my.kit/ring" (dots in a circle): count=12 3..60, color=#00E5FF');
    off();
  });

  it('explains controls where there are scene scripts, and plugins to the programming assistant', () => {
    for (const m of ['scene', 'effect', 'code'] as ChatMode[]) expect(systemPrompt(m), m).toContain('= controls({');
    expect(systemPrompt('animation')).not.toContain('controls(');
    expect(systemPrompt('code')).toContain('export default definePlugin({');
    expect(systemPrompt('scene')).not.toContain('definePlugin');
  });

  it('tells every assistant that writes code how to follow a sound', () => {
    expect(sceneReference()).toContain('scene.create("audio", { asset');
    expect(macroReference()).toContain('comp.add("audio", { asset');
    for (const m of ['scene', 'animation', 'code'] as ChatMode[]) expect(systemPrompt(m), m).toContain('audio()');
  });

  it('stays small enough to send with every conversation', () => {
    for (const m of ['scene', 'animation', 'effect', 'code'] as ChatMode[]) expect(systemPrompt(m).length, m).toBeLessThan(29_000);
  });
});

describe('project context', () => {
  function sample() {
    const project = createProject();
    const comp = project.compositions[0];
    const title = createLayer('text', comp, { name: 'Title' });
    title.props.text = { value: 'Hello' };
    title.props.fontSize = { value: 140 };
    setKeyframe(title.transform.opacity, 0, 0, 'easeOutCubic');
    setKeyframe(title.transform.opacity, 0.5, 1);
    title.transform.rotation.expression = 'time * 10';
    title.effects.push(createEffect('glow', { outerStrength: 4 }));
    const child = createLayer('shape', comp, { name: 'Dot' });
    child.parentId = title.id;
    comp.layers.push(title, child);
    project.assets.push(createAsset({ name: 'logo.png', kind: 'image', uri: 'idb://x', width: 512, height: 256 }));
    return { project, comp, title, child };
  }

  it('describes what differs from the defaults, in the names of the script API', () => {
    const { project, comp, title } = sample();
    const text = projectContext({ project, compId: comp.id, selection: [title.id], time: 1.25 });
    expect(text).toContain(`Composition "${comp.name}": ${comp.width}x${comp.height} px, ${comp.fps} fps`);
    expect(text).toContain('Playhead: 1.25 s');
    expect(text).toContain('Selected: "Title"');
    expect(text).toContain('fontSize: 140');
    expect(text).toMatch(/opacity: \{0s: 0 easeOutCubic; 0\.5s: 1\}/);
    expect(text).toContain('rotation: 0 expression "time * 10"');
    expect(text).toContain('effect glow {outerStrength: 4}');
    expect(text).toContain('parent: "Title"');
    expect(text).toContain('"logo.png" (image, 512x256)');
    expect(text).not.toContain('letterSpacing'); // still at its default
    expect(text).not.toContain(title.id);
  });

  it('calls files and compositions by their names wherever they are used', () => {
    const { project, comp, title } = sample();
    const [logo] = project.assets;
    const screen = createComposition({ name: 'Screen' });
    const font = createAsset({ name: 'House.ttf', kind: 'font', uri: 'idb://f' });
    project.compositions.push(screen);
    project.assets.push(font);
    title.props.font = { value: font.id };
    title.effects = [createEffect('displacementMap', { map: screen.id })];
    const space = createLayer('scene3d', comp, { name: 'Space' });
    space.objects = [createObject3D('plane', { map: logo.id }, 'Wall')];
    setKeyframe(space.objects[0].props.map, 0, logo.id, 'hold');
    setKeyframe(space.objects[0].props.map, 2, screen.id, 'hold');
    comp.layers.push(space);
    const text = projectContext({ project, compId: comp.id });
    expect(text).toContain('font: "House.ttf"');
    expect(text).toContain('effect displacementMap {map: "Screen"}');
    expect(text).toContain('3D plane "Wall" {map: {0s: "logo.png" hold; 2s: "Screen"}}');
    for (const x of [logo, screen, font]) expect(text).not.toContain(x.id);
  });

  it('gives the tempo of music, and not the data it came from', () => {
    const { project, comp } = sample();
    const levels = 'QUJD'.repeat(100);
    project.assets.push(createAsset({ name: 'song.mp3', kind: 'audio', uri: 'song', duration: 61.04, sound: { tempo: 119.97, beats: '0.248 0.748', hits: '', rate: 30, levels } }));
    project.assets.push(createAsset({ name: 'talk.mp3', kind: 'audio', uri: 'talk', duration: 5, sound: { tempo: 0, beats: '', hits: '1', rate: 30, levels } }));
    const text = projectContext({ project, compId: comp.id, selection: [], time: 0 });
    expect(text).toContain('"song.mp3" (audio, 61 s, 120 bpm from 0.25 s), "talk.mp3" (audio, 5 s)');
    expect(text).not.toContain('QUJD');
  });

  it('keeps to its size limit, describing selected layers first', () => {
    const { project, comp } = sample();
    for (let i = 0; i < 300; i++) {
      const l = createLayer('text', comp, { name: `Layer ${i}` });
      l.props.text = { value: `Some text number ${i} `.repeat(6) };
      comp.layers.push(l);
    }
    const last = comp.layers.at(-1)!;
    const text = projectContext({ project, compId: comp.id, selection: [last.id], limit: 20_000 });
    expect(text.length).toBeLessThan(22_000);
    expect(text).toContain('"Layer 299"');
    expect(text.split('\n').find((l) => l.includes('"Layer 299"') && l.startsWith('302.'))).toContain('Some text number 299');
  });

  it('tells what the user set outside the code, and which scripts others can use', () => {
    const { project, comp } = sample();
    const controls = [
      { key: 'title', label: 'Title', type: 'string' as const, default: 'Hello', value: 'Hi "there"' },
      { key: 'count', label: 'Count', type: 'number' as const, default: 3 },
    ];
    project.scripts.push(createScript({ kind: 'scene', name: 'Intro', code: '', compositionId: comp.id }));
    Object.assign(project.scripts[0], { controls });
    project.scripts.push(createScript({ kind: 'module', name: 'helpers', code: '' }), createScript({ kind: 'plugin', name: 'My Kit', code: '' }));
    const text = projectContext({ project, compId: comp.id });
    expect(text).toContain('fields of the script "Intro", instead of the values in its code: title: "Hi \\"there\\""');
    expect(text).not.toContain('count:');
    expect(text).toContain('Script modules: "helpers"');
    expect(text).toContain('Plugins written in this project: "My Kit"');
  });

  it('works without a composition', () => {
    const { project } = sample();
    expect(projectContext({ project, compId: 'nope' })).toContain('Assets');
  });
});

describe('request turn', () => {
  it('puts the request last and wraps project data', () => {
    const turn = requestTurn({ request: ' spin it ', context: 'CTX', code: [{ name: 'a"<b', code: 'let x' }], notes: ['Note.'], images: [{ type: 'image', mime: 'image/png', data: 'AA' }], polish: true });
    expect(turn.content[0].type).toBe('image');
    expect((turn.content[1] as { text: string }).text).toBe('<project>\nCTX\n</project>\n\n<code name="a  b">\nlet x\n</code>\n\nspin it\n\nNote.\n\nMake visuals look better.');
  });

  it('adds the style guide to the system prompt', () => {
    expect(systemPrompt('scene', { styleGuide: 'Only blue.' })).toContain('<style_guide>\nOnly blue.\n</style_guide>');
    expect(systemPrompt('scene', { styleGuide: '  ' })).not.toContain('\n<style_guide>');
  });
});

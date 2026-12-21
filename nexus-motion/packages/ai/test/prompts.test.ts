import { describe, expect, it } from 'vitest';
import { createAsset, createEffect, createLayer, createProject, effectRegistry, layerTypeRegistry, OBJECT3D_KINDS, P, setKeyframe, type EffectDescriptor } from '@nexus/core';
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

  it('includes effects contributed by plugins', () => {
    const off = effectRegistry.register({ type: 'sparkle', name: 'Sparkle', category: 'Plugins', description: 'adds sparkles', params: [P.num('density', 'Density', 3, { min: 0, max: 9 })] } as EffectDescriptor & { [k: string]: unknown });
    expect(sceneReference()).toContain('- sparkle (adds sparkles): density=3 0..9');
    off();
    expect(sceneReference()).not.toContain('sparkle');
  });

  it('stays small enough to send with every conversation', () => {
    for (const m of ['scene', 'animation', 'effect', 'code'] as ChatMode[]) expect(systemPrompt(m).length, m).toBeLessThan(28_000);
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

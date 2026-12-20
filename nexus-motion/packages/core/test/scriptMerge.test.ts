import { describe, expect, it } from 'vitest';
import { createEffect, createLayer, createProject, evaluateProp, markScriptOverride, mergeScriptLayers, setLayerProp, type Composition, type Layer } from '../src';

function gen(comp: Composition, key: string, x: number, extra: (l: Layer) => void = () => {}): Layer {
  const l = createLayer('shape', comp, { name: key, transform: { position: [x, 100] } });
  l.script = { scriptId: 's1', key, overrides: [] };
  l.effects.push(createEffect('glow', { outerStrength: 2 }));
  extra(l);
  return l;
}

describe('mergeScriptLayers', () => {
  it('adds, updates in place and removes by key', () => {
    const { compositions: [comp] } = createProject();
    const manual = createLayer('solid', comp, { name: 'BG' });
    comp.layers.push(manual);
    let s = mergeScriptLayers(comp, 's1', [gen(comp, 'a', 10), gen(comp, 'b', 20)]);
    expect(s).toEqual({ added: 2, updated: 0, removed: 0 });
    expect(comp.layers.map((l) => l.name)).toEqual(['a', 'b', 'BG']);
    const idA = comp.layers[0].id;
    const fxA = comp.layers[0].effects[0].id;
    s = mergeScriptLayers(comp, 's1', [gen(comp, 'a', 30), gen(comp, 'c', 40)]);
    expect(s).toEqual({ added: 1, updated: 1, removed: 1 });
    expect(comp.layers.map((l) => l.name)).toEqual(['a', 'c', 'BG']);
    expect(comp.layers[0].id).toBe(idA);
    expect(comp.layers[0].effects[0].id).toBe(fxA);
    expect(comp.layers[0].transform.position.value).toEqual([30, 100]);
    expect(comp.layers[2]).toBe(manual);
  });

  it('keeps visual overrides and UI state across re-runs', () => {
    const { compositions: [comp] } = createProject();
    mergeScriptLayers(comp, 's1', [gen(comp, 'a', 10)]);
    const a = comp.layers[0];
    setLayerProp(a, 'transform.rotation', 45, 0); // records override
    setLayerProp(a, `effects.${a.effects[0].id}.outerStrength`, 7, 0);
    a.visible = false;
    a.blendMode = 'screen';
    markScriptOverride(a, 'layer.blendMode');
    mergeScriptLayers(comp, 's1', [gen(comp, 'a', 99)]);
    const b = comp.layers[0];
    expect(b.transform.position.value).toEqual([99, 100]); // script value wins where not overridden
    expect(evaluateProp(b.transform.rotation, 0, 'angle')).toBe(45);
    expect(b.effects[0].params.outerStrength.value).toBe(7);
    expect(b.visible).toBe(false);
    expect(b.blendMode).toBe('screen');
    expect(b.script?.overrides).toContain('transform.rotation');
  });

  it('remaps references between generated layers and drops dangling ones', () => {
    const { compositions: [comp] } = createProject();
    const parent = gen(comp, 'p', 0);
    const child = gen(comp, 'c', 0, (l) => (l.parentId = parent.id));
    mergeScriptLayers(comp, 's1', [child, parent]);
    const pid = comp.layers.find((l) => l.name === 'p')!.id;
    const parent2 = gen(comp, 'p', 5);
    const child2 = gen(comp, 'c', 5, (l) => (l.parentId = parent2.id));
    mergeScriptLayers(comp, 's1', [child2, parent2]);
    expect(comp.layers.find((l) => l.name === 'c')!.parentId).toBe(pid);
    mergeScriptLayers(comp, 's1', [gen(comp, 'c', 5, (l) => (l.parentId = 'missing'))]);
    expect(comp.layers.find((l) => l.name === 'c')!.parentId).toBeNull();
  });
});

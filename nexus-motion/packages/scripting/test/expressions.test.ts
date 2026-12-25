import { describe, expect, it } from 'vitest';
import { createEffect, createLayer, createMask, createObject3D, createProject, getProp, isAnimatableDescriptor, listLayerProps, propReference, setKeyframe, type Layer, type Project } from '@nexus/core';
import { checkExpression, ExpressionEngine, exprKey } from '../src/sandbox/expressions';

function setup(build: (p: Project, add: (l: Layer) => Layer) => void) {
  const project = createProject();
  const comp = project.compositions[0];
  build(project, (l) => {
    comp.layers.push(l);
    return l;
  });
  const engine = new ExpressionEngine();
  engine.setProject(project);
  return { project, comp, engine };
}

describe('expression engine', () => {
  it('evaluates time-based expressions and value', () => {
    let layer!: Layer;
    const { comp, engine } = setup((p, add) => {
      layer = add(createLayer('shape', p.compositions[0], { name: 'A' }));
      layer.transform.rotation.expression = 'time * 90';
      layer.transform.position.expression = '[value[0] + 100, value[1]]';
      layer.transform.opacity.expression = 'x = 0.5;\nx * 2 - 0.25';
    });
    const r = engine.evaluateComp(comp.id, 2);
    expect(r.errors).toEqual({});
    expect(r.values[exprKey(layer.id, 'transform.rotation')]).toBe(180);
    expect(r.values[exprKey(layer.id, 'transform.position')]).toEqual([1060, 540]);
    expect(r.values[exprKey(layer.id, 'transform.opacity')]).toBe(0.75);
  });

  it('resolves cross-layer references, including other expressions', () => {
    let a!: Layer;
    let b!: Layer;
    const { comp, engine } = setup((p, add) => {
      const c = p.compositions[0];
      a = add(createLayer('null', c, { name: 'Controller' }));
      a.transform.rotation.expression = 'time * 10';
      b = add(createLayer('shape', c, { name: 'Follower' }));
      b.transform.rotation.expression = 'thisComp.layer("Controller").transform.rotation * 2';
      b.transform.position.expression = 'add(layer(1).position, [0, 50])';
      b.transform.opacity.expression = 'thisComp.layer("Controller").rotation.valueAtTime(1) / 100';
    });
    const r = engine.evaluateComp(comp.id, 3);
    expect(r.errors).toEqual({});
    expect(r.values[exprKey(b.id, 'transform.rotation')]).toBe(60);
    expect(r.values[exprKey(b.id, 'transform.position')]).toEqual([960, 590]);
    expect(r.values[exprKey(b.id, 'transform.opacity')]).toBeCloseTo(0.1);
  });

  it('detects cycles and reports errors without breaking other expressions', () => {
    let a!: Layer;
    let b!: Layer;
    const { comp, engine } = setup((p, add) => {
      const c = p.compositions[0];
      a = add(createLayer('null', c, { name: 'A' }));
      b = add(createLayer('null', c, { name: 'B' }));
      a.transform.rotation.expression = 'layer("B").rotation + 1';
      b.transform.rotation.expression = 'layer("A").rotation + 1';
      a.transform.opacity.expression = 'undefinedThing.foo';
      b.transform.opacity.expression = '0.5 +';
      b.transform.scale.expression = '[2, 2]';
    });
    const r = engine.evaluateComp(comp.id, 0);
    expect(Object.values(r.errors).join('\n')).toMatch(/Circular/);
    expect(r.errors[exprKey(a.id, 'transform.opacity')]).toMatch(/undefinedThing/);
    expect(r.errors[exprKey(b.id, 'transform.opacity')]).toMatch(/Syntax error/);
    expect(r.values[exprKey(b.id, 'transform.scale')]).toEqual([2, 2]);
  });

  it('wiggle, random and noise are deterministic per frame', () => {
    let l!: Layer;
    const { comp, engine } = setup((p, add) => {
      l = add(createLayer('shape', p.compositions[0], { name: 'W' }));
      l.transform.position.expression = 'wiggle(2, 50)';
      l.transform.rotation.expression = 'random(-10, 10)';
      l.transform.opacity.expression = 'seedRandom(5, true); random()';
    });
    const a = engine.evaluateComp(comp.id, 1.5);
    const e2 = new ExpressionEngine();
    e2.setProject(JSON.parse(JSON.stringify((engine as unknown as { project: Project }).project)));
    const b = e2.evaluateComp(comp.id, 1.5);
    expect(a.values).toEqual(b.values);
    const pos = a.values[exprKey(l.id, 'transform.position')] as number[];
    expect(Math.abs(pos[0] - 960)).toBeLessThanOrEqual(100);
    expect(pos[0]).not.toBe(pos[1] - 540 + 960);
    const c = engine.evaluateComp(comp.id, 2);
    expect(c.values[exprKey(l.id, 'transform.rotation')]).not.toBe(a.values[exprKey(l.id, 'transform.rotation')]);
    // timeless random stays put
    expect(c.values[exprKey(l.id, 'transform.opacity')]).toBe(a.values[exprKey(l.id, 'transform.opacity')]);
  });

  it('supports loopOut, linear/ease, posterizeTime, effects and colors', () => {
    let l!: Layer;
    const { comp, engine } = setup((p, add) => {
      l = add(createLayer('shape', p.compositions[0], { name: 'L' }));
      setKeyframe(l.transform.rotation, 0, 0);
      setKeyframe(l.transform.rotation, 1, 100);
      l.transform.rotation.expression = 'loopOut("pingpong")';
      l.transform.opacity.expression = 'linear(time, 0, 4, 0, 1)';
      l.transform.skew.expression = 'posterizeTime(2); time * 10';
      const fx = createEffect('blur', { amount: 7 });
      fx.name = 'Soft';
      l.effects.push(fx);
      l.transform.depth.expression = 'effect("Soft")("Blurriness") * 2 + effect(1).amount * 0';
      l.props.fill.expression = 'hslToRgb([0, 1, 0.5, 1])';
      l.props.fill2.expression = 'linear(time, 0, 4, [0, 0, 1, 1], [1, 0, 0, 1])';
    });
    const r = engine.evaluateComp(comp.id, 1.25);
    expect(r.errors).toEqual({});
    expect(r.values[exprKey(l.id, 'transform.rotation')]).toBeCloseTo(75);
    expect(r.values[exprKey(l.id, 'transform.opacity')]).toBeCloseTo(0.3125);
    expect(r.values[exprKey(l.id, 'transform.skew')]).toBe(10);
    expect(r.values[exprKey(l.id, 'transform.depth')]).toBe(14);
    expect(r.values[exprKey(l.id, 'props.fill')]).toBe('#ff0000');
    expect(r.values[exprKey(l.id, 'props.fill2')]).toBe('#5000af');
  });

  it.each([
    ['one expression', '[1,\n2,\nnope]', 3],
    ['statements', 'const a = 1;\nconst b = 2;\nnope(a)', 3],
    ['a function body', 'const a = 1;\nif (a) return nope;\nreturn 2;', 2],
    ['an inner function', 'const f = () =>\n  nope;\nf()', 2],
    ['what is thrown on purpose', 'const a = 1;\nthrow new Error("mine")', 2],
    ['a mistake in a call', 'const a = 1;\nconst b = 1;\nthisComp.layer("Nobody").position', 3],
  ])('names the line of a mistake in %s', (_, code, line) => {
    const { comp, engine } = setup((p, add) => {
      add(createLayer('null', p.compositions[0])).transform.rotation.expression = code;
    });
    expect(Object.values(engine.evaluateComp(comp.id, 0).errors)).toEqual([expect.stringMatching(new RegExp(`\\(line ${line}\\)$`))]);
  });

  it('reports mistakes every time, also when the frame was calculated before', () => {
    const { comp, engine } = setup((p, add) => {
      const c = p.compositions[0];
      add(createLayer('null', c, { name: 'A' })).transform.rotation.expression = 'nope';
      add(createLayer('null', c, { name: 'B' })).transform.rotation.expression = 'thisComp.layer("C").rotation';
      add(createLayer('null', c, { name: 'C' })).transform.rotation.expression = 'thisComp.layer("B").rotation';
    });
    const first = engine.evaluateComp(comp.id, 1);
    expect(Object.keys(first.errors).length).toBeGreaterThan(1);
    expect(engine.evaluateComp(comp.id, 1)).toEqual(first);
  });

  it('says what to do when a result is of the wrong kind', () => {
    const problem = (path: string, code: string) => {
      let layer!: Layer;
      const { comp, engine } = setup((p, add) => {
        layer = add(createLayer('text', p.compositions[0], { name: 'A' }));
        getProp(layer, path)!.expression = code;
      });
      return engine.evaluateComp(comp.id, 0).errors[exprKey(layer.id, path)];
    };
    // the most common one: numbers and lists look the same in the app
    expect(problem('transform.scale', 'value * 2')).toMatch(/mul\(value, 2\)/);
    expect(problem('props.fill', 'value * 0.5')).toMatch(/mul\(value, 2\)/);
    expect(problem('transform.scale', 'mul(value, 2)')).toBeUndefined();
    expect(problem('transform.position', '[value[0] + 1, valeu[1]]')).toMatch(/valeu/);
    expect(problem('transform.position', '[1 / 0, 5]')).toMatch(/\[Infinity, 5\]/);
    expect(problem('transform.position', '"left"')).toMatch(/list of 2 numbers/);
    expect(problem('transform.rotation', 'undefined')).toBe('The result is not a number: undefined');
    expect(problem('props.fill', '"redd"')).toMatch(/#RRGGBB/);
  });

  it('does not number the lines of a single one', () => {
    const { comp, engine } = setup((p, add) => {
      add(createLayer('null', p.compositions[0])).transform.rotation.expression = 'nope + 1';
    });
    expect(Object.values(engine.evaluateComp(comp.id, 0).errors)).toEqual(['ReferenceError: nope is not defined']);
  });

  it('checks syntax', () => {
    expect(checkExpression('time * 2')).toBeNull();
    expect(checkExpression('if (time > 1) { 5 } else { 2 }')).toBeNull();
    expect(checkExpression('time *')).toMatch(/Syntax error/);
    expect(checkExpression('import("https://x.test/a.js")')).toMatch(/import/);
  });

  it('supports statement bodies with if/else and top-level return', () => {
    let l!: Layer;
    const { comp, engine } = setup((p, add) => {
      l = add(createLayer('shape', p.compositions[0], { name: 'S' }));
      l.transform.rotation.expression = 'var t = time;\nif (t > 1) { 45 } else { 0 }';
      l.transform.opacity.expression = 'if (time > 1) return 0.25;\nreturn 1;';
    });
    const r = engine.evaluateComp(comp.id, 2);
    expect(r.errors).toEqual({});
    expect(r.values[exprKey(l.id, 'transform.rotation')]).toBe(45);
    expect(r.values[exprKey(l.id, 'transform.opacity')]).toBe(0.25);
  });

  it('finds every property under the name that the app gives it', () => {
    let all!: Layer;
    const { project, comp, engine } = setup((p, add) => {
      const c = p.compositions[0];
      add(createLayer('null', c, { name: 'Twin' }));
      all = add(createLayer('scene3d', c, { name: 'The "whole" lot', transform: { position: [11, 12], depth: 13, rotation: 14 } }));
      all.effects.push(createEffect('glow'), createEffect('glow', { outerStrength: 7 }), createEffect('blur', {}, 'Soft'));
      all.masks.push(createMask({ feather: 9 }));
      all.objects!.push(createObject3D('box', { position: [1, 2, 3] }, 'Crate'));
      all.timeRemap = { enabled: true, value: 0.5 };
      add(createLayer('text', c, { name: 'Twin', props: { text: 'Second', fontSize: 33 } }));
    });
    const twin = comp.layers[2];
    expect(propReference(comp, comp.layers[0], 'transform.opacity')).toBe('thisComp.layer("Twin").opacity');
    expect(propReference(comp, twin, 'props.fontSize')).toBe('thisComp.layer(3).props.fontSize');
    expect(propReference(comp, all, `effects.${all.effects[1].id}.outerStrength`)).toBe('thisComp.layer("The \\"whole\\" lot").effect(2)("outerStrength")');
    expect(propReference(comp, all, 'nonsense')).toBeNull();

    // a copy of the layer takes each property from it
    const copies: Array<{ copy: Layer; path: string; code: string; value: unknown }> = [];
    for (const layer of [all, twin]) {
      for (const { path, prop, descriptor } of listLayerProps(layer)) {
        if (!isAnimatableDescriptor(descriptor)) continue;
        const copy: Layer = { ...structuredClone(layer), id: `copy-${copies.length}`, name: 'Copy' };
        const code = propReference(comp, layer, path)!;
        getProp(copy, path)!.expression = code;
        copies.push({ copy, path, code, value: prop.value });
      }
    }
    expect(copies.length).toBeGreaterThan(70);
    comp.layers.push(...copies.map((c) => c.copy));
    engine.setProject({ ...project });
    const { errors, values } = engine.evaluateComp(comp.id, 0);
    expect(errors).toEqual({});
    const same = ({ copy, path, value }: (typeof copies)[number]) => JSON.stringify(values[exprKey(copy.id, path)]).toLowerCase() === JSON.stringify(value).toLowerCase();
    expect(copies.filter((c) => !same(c)).map((c) => [c.code, values[exprKey(c.copy.id, c.path)], c.value])).toEqual([]);
  });
});

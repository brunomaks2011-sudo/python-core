import { describe, expect, it } from 'vitest';
import { createEffect, createLayer, createMask, createObject3D, createProject, getProp, isAnimatableDescriptor, listLayerProps, propReference, setKeyframe, type Layer, type PathValue, type Project } from '@nexus/core';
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

  it('follows and makes paths', () => {
    let road!: Layer;
    let car!: Layer;
    let trail!: Layer;
    const { comp, engine } = setup((p, add) => {
      const c = p.compositions[0];
      road = add(createLayer('shape', c, { name: 'Road', transform: { position: [500, 400], rotation: 90 }, props: { shape: 'path' } }));
      road.props.path.value = { closed: false, vertices: [[-100, 0], [100, 0], [100, 200]].map(([x, y]) => ({ p: [x, y], i: [0, 0], o: [0, 0] })) } as PathValue;
      car = add(createLayer('shape', c, { name: 'Car', props: { shape: 'circle' } }));
      car.transform.position.expression = 'thisComp.layer("Road").pointAlong(time / 4)';
      car.transform.rotation.expression = 'thisComp.layer("Road").angleAlong(time / 4)';
      car.transform.scale.expression = 'thisComp.layer("Road").props.path.normalOnPath(0.25)';
      car.transform.anchor.expression = 'thisComp.layer("Road").props.path.pointOnPath(0.75)';
      trail = add(createLayer('shape', c, { name: 'Trail', props: { shape: 'path' } }));
      trail.props.path.expression = `const p = thisComp.layer("Road").props.path;
createPath(p.points().slice(0, 2), p.inTangents(), [[0, 9]], p.isClosed())`;
      trail.masks.push(createMask());
      trail.masks[0].path.expression = 'curve([[0, 0], [100, time * 50], [200, 0]])';
    });
    const near = (id: string, path: string, wanted: number[], r = engine.evaluateComp(comp.id, 1)) => {
      expect(r.errors).toEqual({});
      (r.values[exprKey(id, path)] as number[]).forEach((v, k) => expect(v).toBeCloseTo(wanted[k], 6));
    };
    // the road is turned to the right, so it goes down and then to the left
    near(car.id, 'transform.position', [500, 400]);
    expect(engine.evaluateComp(comp.id, 1).values[exprKey(car.id, 'transform.rotation')]).toBeCloseTo(90, 6);
    near(car.id, 'transform.position', [400, 500], engine.evaluateComp(comp.id, 3));
    near(car.id, 'transform.scale', [0, -1]);
    near(car.id, 'transform.anchor', [100, 100]);
    const { values } = engine.evaluateComp(comp.id, 1);
    expect(values[exprKey(trail.id, 'props.path')]).toEqual({ closed: false, vertices: [{ p: [-100, 0], i: [0, 0], o: [0, 9] }, { p: [100, 0], i: [0, 0], o: [0, 0] }] });
    expect((values[exprKey(trail.id, `masks.${trail.masks[0].id}.path`)] as PathValue).vertices.map((v) => v.p)).toEqual([[0, 0], [100, 50], [200, 0]]);

    // what turns the way it moves looks at other moments as well
    car.orient = true;
    for (const key of ['rotation', 'scale', 'anchor']) car.transform[key].expression = undefined;
    trail.transform.position.expression = 'thisComp.layer("Car").toComp([10, 0])';
    engine.setProject({ ...engine['project']! });
    near(trail.id, 'transform.position', [500, 410]);
    car.transform.position.expression = 'add(thisLayer.toComp([0, 0]), [time, 0])';
    engine.setProject({ ...engine['project']! });
    const own = engine.evaluateComp(comp.id, 1);
    expect(own.errors[exprKey(car.id, 'transform.position')]).toMatch(/Circular|nested/);

    trail.props.path.expression = 'createPath("a")';
    trail.masks[0].path.expression = '[1, 2]';
    comp.layers.push(createLayer('text', comp, { name: 'Words' }));
    trail.transform.position.expression = 'thisComp.layer("Words").pointAlong(0)';
    engine.setProject({ ...engine['project']! });
    const { errors } = engine.evaluateComp(comp.id, 1);
    expect(errors[exprKey(trail.id, 'props.path')]).toMatch(/list of points/);
    expect(errors[exprKey(trail.id, `masks.${trail.masks[0].id}.path`)]).toMatch(/must be a path/);
    expect(errors[exprKey(trail.id, 'transform.position')]).toMatch(/"Words" is no shape/);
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

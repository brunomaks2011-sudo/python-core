import { describe, expect, it } from 'vitest';
import { createEffect, createLayer, createObject3D, createProject, evaluateProp, markScriptOverride, mergeScriptLayers, recordScriptOverrides, reorderLayers, sameData, setLayerProp, type Composition, type Layer } from '../src';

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

  describe('the order of the stack', () => {
    const names = (comp: Composition) => comp.layers.map((l) => l.name).join(' ');
    const id = (comp: Composition, name: string) => comp.layers.find((l) => l.name === name)!.id;
    /** A composition with what a script made, and its next runs. */
    const setup = (made: string) => {
      const { compositions: [comp] } = createProject();
      const run = (list: string, extra?: (l: Layer) => void) => mergeScriptLayers(comp, 's1', list.split(' ').map((key) => gen(comp, key, 0, extra)));
      const put = (name: string, index: number) => comp.layers.splice(index, 0, createLayer('solid', comp, { name }));
      run(made);
      return { comp, run, put };
    };

    it('leaves layers of others where they were put', () => {
      const { comp, run, put } = setup('a b c');
      put('BACK', 3);
      put('LOGO', 1);
      put('FRONT', 0);
      expect(names(comp)).toBe('FRONT a LOGO b c BACK');
      run('a b c');
      expect(names(comp)).toBe('FRONT a LOGO b c BACK');
      // new layers come between them, never under a background or over the top
      run('new a b c low');
      expect(names(comp)).toBe('FRONT new a LOGO b c low BACK');
      // the neighbour above is gone, so the one above that counts
      run('new b c');
      expect(names(comp)).toBe('FRONT new LOGO b c BACK');
      run('x');
      expect(names(comp)).toBe('x FRONT LOGO BACK');
    });

    it('keeps an order that was given by hand, and follows the script otherwise', () => {
      const { comp, run } = setup('a b c d');
      reorderLayers(comp, [id(comp, 'd')], 0);
      expect(names(comp)).toBe('d a b c');
      run('a b c d');
      expect(names(comp)).toBe('d a b c');
      run('b a c d');
      expect(names(comp)).toBe('d b a c');
      // moving it to where it is already is no edit
      reorderLayers(comp, [id(comp, 'b')], 1);
      expect(comp.layers.map((l) => l.script!.overrides.length)).toEqual([1, 0, 0, 0]);
    });

    it('moves groups with their members', () => {
      const inGroup = (comp: Composition) => {
        const [group, one, two, back] = ['group', 'one', 'two', 'back'].map((key) => gen(comp, key, 0));
        Object.assign(group, { type: 'group' });
        one.groupId = two.groupId = group.id;
        return [back, group, one, two];
      };
      const { compositions: [comp] } = createProject();
      mergeScriptLayers(comp, 's1', inGroup(comp));
      expect(names(comp)).toBe('back group one two');
      reorderLayers(comp, [id(comp, 'group')], 0);
      expect(names(comp)).toBe('group one two back');
      // a layer that was added to the group by hand
      const mine = Object.assign(createLayer('solid', comp, { name: 'MINE' }), { groupId: id(comp, 'group') });
      comp.layers.splice(2, 0, mine);
      mergeScriptLayers(comp, 's1', inGroup(comp));
      expect(names(comp)).toBe('group one MINE two back');
    });
  });

  it('keeps visual overrides, solo and lock across re-runs', () => {
    const { compositions: [comp] } = createProject();
    mergeScriptLayers(comp, 's1', [gen(comp, 'a', 10)]);
    const a = comp.layers[0];
    setLayerProp(a, 'transform.rotation', 45, 0); // records override
    setLayerProp(a, `effects.${a.effects[0].id}.outerStrength`, 7, 0);
    a.solo = true;
    a.locked = true;
    a.visible = false;
    markScriptOverride(a, 'layer.visible');
    a.blendMode = 'screen';
    markScriptOverride(a, 'layer.blendMode');
    mergeScriptLayers(comp, 's1', [gen(comp, 'a', 99)]);
    const b = comp.layers[0];
    expect(b.transform.position.value).toEqual([99, 100]); // script value wins where not overridden
    expect(evaluateProp(b.transform.rotation, 0, 'angle')).toBe(45);
    expect(b.effects[0].params.outerStrength.value).toBe(7);
    expect(b.visible).toBe(false);
    expect(b.blendMode).toBe('screen');
    expect([b.solo, b.locked]).toEqual([true, true]);
    expect(b.script?.overrides).toContain('transform.rotation');
  });

  it('takes switches, color and notes from the script until they are changed by hand', () => {
    const { compositions: [comp] } = createProject();
    const run = (o: Partial<Layer>) => mergeScriptLayers(comp, 's1', [gen(comp, 'a', 10, (l) => Object.assign(l, o))]);
    run({ visible: false, muted: true, shy: true, label: '#111111', notes: 'one' });
    run({ visible: true, muted: false, shy: false, label: '#222222', notes: 'two' });
    expect(comp.layers[0]).toMatchObject({ visible: true, muted: false, shy: false, label: '#222222', notes: 'two' });

    // what a macro changes counts as changed by hand
    const before = structuredClone({ compositions: [comp] });
    Object.assign(comp.layers[0], { visible: false, label: '#333333', notes: 'mine' });
    recordScriptOverrides(before, { compositions: [comp] });
    expect(comp.layers[0].script!.overrides.sort()).toEqual(['layer.label', 'layer.notes', 'layer.visible']);
    run({ visible: true, muted: true, label: '#444444', notes: 'three' });
    expect(comp.layers[0]).toMatchObject({ visible: false, muted: true, label: '#333333', notes: 'mine' });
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

  /** A 3D layer with a group, and boxes that hang on it. */
  const scene3d = (comp: Composition, boxes: string[]) => {
    const l = createLayer('scene3d', comp, { name: 'Stage' });
    l.script = { scriptId: 's1', key: 'stage', overrides: [] };
    const group = createObject3D('group', {}, 'Group');
    l.objects = [group, ...boxes.map((name) => ({ ...createObject3D('box', {}, name), parentId: group.id }))];
    return l;
  };

  it('keeps 3D objects on their parents', () => {
    const { compositions: [comp] } = createProject();
    mergeScriptLayers(comp, 's1', [scene3d(comp, ['Body', 'Lens'])]);
    const ids = comp.layers[0].objects!.map((o) => o.id);
    mergeScriptLayers(comp, 's1', [scene3d(comp, ['Body', 'Lens'])]);
    const [group, ...boxes] = comp.layers[0].objects!;
    expect([group, ...boxes].map((o) => o.id)).toEqual(ids);
    expect(boxes.map((o) => o.parentId)).toEqual([group.id, group.id]);
  });

  it('leaves edits on the item they were made on when the script puts another before it', () => {
    const { compositions: [comp] } = createProject();
    mergeScriptLayers(comp, 's1', [scene3d(comp, ['Body', 'Lens']), gen(comp, 'a', 0, (l) => l.effects.push(createEffect('blur', {})))]);
    const [stage, a] = comp.layers;
    setLayerProp(stage, `objects.${stage.objects![2].id}.color`, '#ff0000', 0);
    setLayerProp(a, `effects.${a.effects[1].id}.amount`, 33, 0);
    mergeScriptLayers(comp, 's1', [scene3d(comp, ['Body', 'Flash', 'Lens', 'Strap']), gen(comp, 'a', 0, (l) => l.effects.unshift(createEffect('blur', {}, 'Soft'), createEffect('blur', {})))]);
    const color = (name: string) => comp.layers[0].objects!.find((o) => o.name === name)!.props.color.value;
    expect(color('Lens')).toBe('#ff0000');
    expect(color('Flash')).not.toBe('#ff0000');
    expect(comp.layers[1].effects.map((e) => [e.type, e.name, e.params.amount?.value])).toEqual([['blur', 'Soft', createEffect('blur', {}).params.amount.value], ['blur', 'Gaussian Blur', 33], ['glow', 'Glow', undefined]]);
    expect(new Set(comp.layers[0].objects!.map((o) => o.id)).size).toBe(5);
  });
});

describe('recordScriptOverrides', () => {
  const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v));

  it('keeps macro edits of script layers through the next run of the script', () => {
    const project = createProject();
    const comp = project.compositions[0];
    mergeScriptLayers(comp, 's1', [gen(comp, 'a', 10), gen(comp, 'b', 20)]);
    const before = copy(project);
    // what a macro does: change data without recording anything
    const [a, b] = comp.layers;
    a.transform.rotation = { value: 0, keyframes: [{ id: 'k1', time: 0, value: 0 }, { id: 'k2', time: 1, value: 90 }] } as Layer['transform'][string];
    a.effects[0].params.outerStrength = { value: 9 };
    a.startTime += 1;
    a.inPoint += 1;
    a.outPoint += 1;
    b.effects.push(createEffect('blur', { amount: 3 }));
    recordScriptOverrides(before, project);
    expect(a.script?.overrides.sort()).toEqual([`effects.${a.effects[0].id}.outerStrength`, 'layer.timing', 'transform.rotation']);
    expect(b.script?.overrides).toEqual(['layer.effects']);

    mergeScriptLayers(comp, 's1', [gen(comp, 'a', 50), gen(comp, 'b', 60)]);
    const [a2, b2] = comp.layers;
    expect(a2.transform.position.value).toEqual([50, 100]);
    expect(evaluateProp(a2.transform.rotation, 1, 'angle')).toBe(90);
    expect(a2.effects[0].params.outerStrength.value).toBe(9);
    expect(a2.startTime).toBe(1);
    expect(b2.effects.map((e) => e.type)).toEqual(['glow', 'blur']);
  });

  it('ignores untouched layers, hand-made layers and key order', () => {
    const project = createProject();
    const comp = project.compositions[0];
    comp.layers.push(createLayer('solid', comp, { name: 'BG' }));
    mergeScriptLayers(comp, 's1', [gen(comp, 'a', 10)]);
    const before = copy(project);
    comp.layers.find((l) => l.name === 'BG')!.transform.opacity = { value: 0.5 };
    const a = comp.layers.find((l) => l.name === 'a')!;
    a.transform = Object.fromEntries(Object.entries(a.transform).reverse());
    a.matte = undefined;
    recordScriptOverrides(before, project);
    expect(a.script?.overrides).toEqual([]);
    expect(comp.layers.find((l) => l.name === 'BG')!.script).toBeFalsy();
  });

  it('carries separated X/Y position over', () => {
    const project = createProject();
    const comp = project.compositions[0];
    mergeScriptLayers(comp, 's1', [gen(comp, 'a', 10)]);
    const before = copy(project);
    const a = comp.layers[0];
    a.separatePosition = true;
    a.transform.positionX = { value: 77 };
    a.transform.positionY = { value: 88 };
    recordScriptOverrides(before, project);
    mergeScriptLayers(comp, 's1', [gen(comp, 'a', 50)]);
    expect(comp.layers[0].separatePosition).toBe(true);
    expect(comp.layers[0].transform.positionX.value).toBe(77);
  });
});

describe('edited positions', () => {
  it('win over a script that animates only one axis', () => {
    const { compositions: [comp] } = createProject();
    mergeScriptLayers(comp, 's1', [gen(comp, 'a', 10)]);
    setLayerProp(comp.layers[0], 'transform.position', [400, 300], 0);
    // the new version of the script separates X and Y
    mergeScriptLayers(comp, 's1', [
      gen(comp, 'a', 50, (l) => {
        l.separatePosition = true;
        l.transform.positionX = { value: 1 };
        l.transform.positionY = { value: 2 };
      }),
    ]);
    const a = comp.layers[0];
    expect(a.separatePosition).toBe(false);
    expect(a.transform.position.value).toEqual([400, 300]);
  });

  it('keep the axis the user did not touch from the script', () => {
    const { compositions: [comp] } = createProject();
    const split = (x: number, y: number) => (l: Layer) => {
      l.separatePosition = true;
      l.transform.positionX = { value: x };
      l.transform.positionY = { value: y };
    };
    mergeScriptLayers(comp, 's1', [gen(comp, 'a', 0, split(1, 2))]);
    setLayerProp(comp.layers[0], 'transform.positionX', 640, 0);
    mergeScriptLayers(comp, 's1', [gen(comp, 'a', 7)]); // back to one position property: [7, 100]
    const a = comp.layers[0];
    expect(a.separatePosition).toBe(true);
    expect(a.transform.positionX.value).toBe(640);
    expect(a.transform.positionY.value).toBe(100);
  });
});

describe('sameData', () => {
  it('sees through key order and the ways of saying nothing', () => {
    expect(sameData({ a: 1, b: [1, { c: null }] }, { b: [1, {}], a: 1 })).toBe(true);
    expect(sameData(undefined, null)).toBe(true);
    expect(sameData({ a: undefined }, {})).toBe(true);
  });

  it('tells different values apart', () => {
    for (const [a, b] of [[0, null], [0, false], ['1', 1], [[1, 2], [2, 1]], [[1], [1, 1]], [{ a: [] }, { a: {} }], [{ a: 1 }, { a: 1, b: 0 }]]) expect(sameData(a, b), JSON.stringify([a, b])).toBe(false);
  });
});

import { describe, expect, it } from 'vitest';
import {
  buildLayer,
  createEffect,
  createLayer,
  createObject3D,
  createProject,
  createScript,
  deleteLayers,
  evaluateProp,
  generateCompositionCode,
  groupLayers,
  markScriptOverride,
  mergeScriptLayers,
  precompose,
  recordScriptOverrides,
  releaseFromScripts,
  reorderLayers,
  sameAsCode,
  sameData,
  setLayerProp,
  ungroupLayers,
  type Composition,
  type Layer,
  type Project,
} from '../src';

function gen(comp: Composition, key: string, x: number, extra: (l: Layer) => void = () => {}): Layer {
  const l = createLayer('shape', comp, { name: key, transform: { position: [x, 100] } });
  l.script = { scriptId: 's1', key, overrides: [] };
  l.effects.push(createEffect('glow', { outerStrength: 2 }));
  extra(l);
  return l;
}

/** One run of the script 's1' in this composition. */
const merge = (comp: Composition, generated: Layer[]) => mergeScriptLayers({ compositions: [comp] }, { id: 's1', compositionId: comp.id }, generated);

describe('mergeScriptLayers', () => {
  it('adds, updates in place and removes by key', () => {
    const { compositions: [comp] } = createProject();
    const manual = createLayer('solid', comp, { name: 'BG' });
    comp.layers.push(manual);
    let s = merge(comp, [gen(comp, 'a', 10), gen(comp, 'b', 20)]);
    expect(s).toEqual({ added: 2, updated: 0, removed: 0 });
    expect(comp.layers.map((l) => l.name)).toEqual(['a', 'b', 'BG']);
    const idA = comp.layers[0].id;
    const fxA = comp.layers[0].effects[0].id;
    s = merge(comp, [gen(comp, 'a', 30), gen(comp, 'c', 40)]);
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
      const run = (list: string, extra?: (l: Layer) => void) => merge(comp, list.split(' ').map((key) => gen(comp, key, 0, extra)));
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
      // the neighbor above is gone, so the one above that counts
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
      merge(comp, inGroup(comp));
      expect(names(comp)).toBe('back group one two');
      reorderLayers(comp, [id(comp, 'group')], 0);
      expect(names(comp)).toBe('group one two back');
      // a layer that was added to the group by hand
      const mine = Object.assign(createLayer('solid', comp, { name: 'MINE' }), { groupId: id(comp, 'group') });
      comp.layers.splice(2, 0, mine);
      merge(comp, inGroup(comp));
      expect(names(comp)).toBe('group one MINE two back');
    });
  });

  it('keeps visual overrides, solo and lock across re-runs', () => {
    const { compositions: [comp] } = createProject();
    merge(comp, [gen(comp, 'a', 10)]);
    const a = comp.layers[0];
    setLayerProp(a, 'transform.rotation', 45, 0); // records override
    setLayerProp(a, `effects.${a.effects[0].id}.outerStrength`, 7, 0);
    a.solo = true;
    a.locked = true;
    a.visible = false;
    markScriptOverride(a, 'layer.visible');
    a.blendMode = 'screen';
    markScriptOverride(a, 'layer.blendMode');
    merge(comp, [gen(comp, 'a', 99)]);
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
    const run = (o: Partial<Layer>) => merge(comp, [gen(comp, 'a', 10, (l) => Object.assign(l, o))]);
    run({ visible: false, muted: true, shy: true, label: '#111111', notes: 'one' });
    run({ visible: true, muted: false, shy: false, label: '#222222', notes: 'two' });
    expect(comp.layers[0]).toMatchObject({ visible: true, muted: false, shy: false, label: '#222222', notes: 'two' });

    // what a macro changes counts as changed by hand
    const before = structuredClone({ compositions: [comp] });
    Object.assign(comp.layers[0], { visible: false, label: '#333333', notes: 'mine' });
    recordScriptOverrides(before, { compositions: [comp], scripts: [] });
    expect(comp.layers[0].script!.overrides.sort()).toEqual(['layer.label', 'layer.notes', 'layer.visible']);
    run({ visible: true, muted: true, label: '#444444', notes: 'three' });
    expect(comp.layers[0]).toMatchObject({ visible: false, muted: true, label: '#333333', notes: 'mine' });
  });

  it('remaps references between generated layers and drops dangling ones', () => {
    const { compositions: [comp] } = createProject();
    const parent = gen(comp, 'p', 0);
    const child = gen(comp, 'c', 0, (l) => (l.parentId = parent.id));
    merge(comp, [child, parent]);
    const pid = comp.layers.find((l) => l.name === 'p')!.id;
    const parent2 = gen(comp, 'p', 5);
    const child2 = gen(comp, 'c', 5, (l) => (l.parentId = parent2.id));
    merge(comp, [child2, parent2]);
    expect(comp.layers.find((l) => l.name === 'c')!.parentId).toBe(pid);
    merge(comp, [gen(comp, 'c', 5, (l) => (l.parentId = 'missing'))]);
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
    merge(comp, [scene3d(comp, ['Body', 'Lens'])]);
    const ids = comp.layers[0].objects!.map((o) => o.id);
    merge(comp, [scene3d(comp, ['Body', 'Lens'])]);
    const [group, ...boxes] = comp.layers[0].objects!;
    expect([group, ...boxes].map((o) => o.id)).toEqual(ids);
    expect(boxes.map((o) => o.parentId)).toEqual([group.id, group.id]);
  });

  it('leaves edits on the item they were made on when the script puts another before it', () => {
    const { compositions: [comp] } = createProject();
    merge(comp, [scene3d(comp, ['Body', 'Lens']), gen(comp, 'a', 0, (l) => l.effects.push(createEffect('blur', {})))]);
    const [stage, a] = comp.layers;
    setLayerProp(stage, `objects.${stage.objects![2].id}.color`, '#ff0000', 0);
    setLayerProp(a, `effects.${a.effects[1].id}.amount`, 33, 0);
    merge(comp, [scene3d(comp, ['Body', 'Flash', 'Lens', 'Strap']), gen(comp, 'a', 0, (l) => l.effects.unshift(createEffect('blur', {}, 'Soft'), createEffect('blur', {})))]);
    const color = (name: string) => comp.layers[0].objects!.find((o) => o.name === name)!.props.color.value;
    expect(color('Lens')).toBe('#ff0000');
    expect(color('Flash')).not.toBe('#ff0000');
    expect(comp.layers[1].effects.map((e) => [e.type, e.name, e.params.amount?.value])).toEqual([['blur', 'Soft', createEffect('blur', {}).params.amount.value], ['blur', 'Gaussian Blur', 33], ['glow', 'Glow', undefined]]);
    expect(new Set(comp.layers[0].objects!.map((o) => o.id)).size).toBe(5);
  });
});

describe('one result that is merged many times', () => {
  const freeze = <T>(v: T): T => {
    if (v && typeof v === 'object') Object.values(Object.freeze(v)).forEach(freeze);
    return v;
  };

  it('is left as it is, whatever there is on the layers', () => {
    const { compositions: [comp] } = createProject();
    const stage = (l: Layer) => {
      const group = createObject3D('group', {}, 'Group');
      l.objects = [group, { ...createObject3D('box', {}, 'Box'), parentId: group.id }];
    };
    const result = () => [gen(comp, 'a', 10, stage), gen(comp, 'b', 20, (l) => (l.matte = { layerId: 'x', mode: 'alpha' }))];
    merge(comp, result());
    setLayerProp(comp.layers[0], `effects.${comp.layers[0].effects[0].id}.outerStrength`, 9, 0);
    setLayerProp(comp.layers[0], 'transform.positionX', 5, 0);
    const before = JSON.stringify(comp);
    const again = freeze(result());
    const runs = [1, 2].map(() => {
      const c = JSON.parse(before) as Composition;
      merge(c, again);
      return c;
    });
    expect(runs[0]).toEqual(runs[1]);
    expect(runs[0].layers.map((l) => l.id)).toEqual(comp.layers.map((l) => l.id));
    expect(runs[0].layers[0].effects[0]).toMatchObject({ id: comp.layers[0].effects[0].id, params: { outerStrength: { value: 9 } } });
    expect(runs[0].layers[0].objects![1].parentId).toBe(comp.layers[0].objects![0].id);
  });
});

describe('recordScriptOverrides', () => {
  const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v));

  it('keeps macro edits of script layers through the next run of the script', () => {
    const project = createProject();
    const comp = project.compositions[0];
    merge(comp, [gen(comp, 'a', 10), gen(comp, 'b', 20)]);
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

    merge(comp, [gen(comp, 'a', 50), gen(comp, 'b', 60)]);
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
    merge(comp, [gen(comp, 'a', 10)]);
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
    merge(comp, [gen(comp, 'a', 10)]);
    const before = copy(project);
    const a = comp.layers[0];
    a.separatePosition = true;
    a.transform.positionX = { value: 77 };
    a.transform.positionY = { value: 88 };
    recordScriptOverrides(before, project);
    merge(comp, [gen(comp, 'a', 50)]);
    expect(comp.layers[0].separatePosition).toBe(true);
    expect(comp.layers[0].transform.positionX.value).toBe(77);
  });
});

describe('edited positions', () => {
  it('win over a script that animates only one axis', () => {
    const { compositions: [comp] } = createProject();
    merge(comp, [gen(comp, 'a', 10)]);
    setLayerProp(comp.layers[0], 'transform.position', [400, 300], 0);
    // the new version of the script separates X and Y
    merge(comp, [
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
    merge(comp, [gen(comp, 'a', 0, split(1, 2))]);
    setLayerProp(comp.layers[0], 'transform.positionX', 640, 0);
    merge(comp, [gen(comp, 'a', 7)]); // back to one position property: [7, 100]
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

describe('layers that were taken from a script by hand', () => {
  /** A project with a script, and runs of it that make a group `dots` with circles, and a null that others follow. */
  const setup = () => {
    const project = createProject();
    const comp = project.compositions[0];
    project.scripts.push(createScript({ name: 'S', code: '', compositionId: comp.id }));
    const script = project.scripts[0];
    script.id = 's1';
    const run = (dots: number, extra: (all: Layer[]) => void = () => {}, seen?: Layer[], at: Project = project) => {
      const rig = gen(comp, 'rig', 500, (l) => (l.type = 'null'));
      const arm = gen(comp, 'arm', 20, (l) => (l.parentId = rig.id));
      const group = gen(comp, 'dots', 0, (l) => (l.type = 'group'));
      const all = [rig, arm, group, ...Array.from({ length: dots }, (_, i) => gen(comp, `dot ${i}`, i, (l) => (l.groupId = group.id)))];
      extra(all);
      return mergeScriptLayers(at, at.scripts[0], all, seen);
    };
    const find = (name: string, c = comp) => c.layers.find((l) => l.name === name)!;
    const names = (c = comp) => c.layers.map((l) => l.name).join(' ');
    const drop = (...list: string[]) => releaseFromScripts(project, deleteLayers(comp, list.map((n) => find(n).id)), true);
    return { project, comp, script: () => project.scripts[0], run, find, names, drop };
  };

  it('stay deleted, and what followed them stays in its place', () => {
    const { project, comp, script, run, find, names, drop } = setup();
    run(3);
    drop('dot 1', 'rig');
    expect(run(3)).toEqual({ added: 0, updated: 4, removed: 0 });
    expect(names()).toBe('arm dots dot 0 dot 2');
    expect(script().released).toEqual({ 'dot 1': null, rig: null });
    expect(find('arm').transform.position.value).toEqual([520, 200]);
    // new ones come, also those that follow what is gone
    run(4, (all) => all.push(gen(comp, 'leg', 30, (l) => (l.parentId = all[0].id))));
    expect(names()).toBe('arm dots dot 0 dot 2 dot 3 leg');
    expect([find('leg').parentId, find('leg').transform.position.value]).toEqual([null, [530, 200]]);
    // when the script stops making it, that is forgotten
    run(1);
    expect(script().released).toEqual({ rig: null });
    run(3);
    expect(names()).toBe('arm dots dot 0 dot 1 dot 2');
    expect(project.scripts).toHaveLength(1);
  });

  it('stay deleted with their whole group, but not when it was only ungrouped', () => {
    const one = setup();
    one.run(2);
    one.drop('dots');
    expect(one.names()).toBe('rig arm');
    one.run(5);
    expect(one.names()).toBe('rig arm');

    const two = setup();
    two.run(2);
    const { id, script } = two.find('dots');
    ungroupLayers(two.comp, id);
    releaseFromScripts(two.project, [{ id, script }], true);
    two.run(3);
    expect(two.names()).toBe('rig arm dot 0 dot 1 dot 2');
    expect(two.comp.layers.every((l) => !l.groupId)).toBe(true);
  });

  it('are not made twice when they were detached, and others still belong to them', () => {
    const { project, run, find, names } = setup();
    run(2);
    for (const name of ['dots', 'rig']) {
      const l = find(name);
      releaseFromScripts(project, [l], false);
      l.script = null;
    }
    const { id } = find('dots');
    run(3);
    expect(names()).toBe('rig arm dots dot 0 dot 1 dot 2');
    expect(['dot 0', 'dot 1', 'dot 2'].map((n) => find(n).groupId)).toEqual([id, id, id]);
    expect(find('arm').parentId).toBe(find('rig').id);
  });

  it('are followed into the composition that they were put into', () => {
    const { project, comp, run, find, names } = setup();
    run(2);
    setLayerProp(find('dot 0'), 'transform.rotation', 45, 0);
    const pre = precompose(project, comp, [find('dots').id], 'Pre');
    expect(names()).toBe('rig arm Pre');
    // the new one goes where its group is
    run(3, (all) => (all[3].transform.position = { value: [77, 100] }));
    expect(names()).toBe('rig arm Pre');
    expect(names(pre)).toBe('dots dot 0 dot 1 dot 2');
    expect(find('dot 0', pre).transform.position.value).toEqual([77, 100]);
    expect(find('dot 0', pre).transform.rotation.value).toBe(45);
    expect(pre.layers.map((l) => [l.script?.away, l.groupId])).toEqual([[true, null], ...Array(3).fill([true, find('dots', pre).id])]);
    run(1);
    expect(names(pre)).toBe('dots dot 0');
    releaseFromScripts(project, deleteLayers(pre, [find('dot 0', pre).id]), true);
    run(2);
    expect([names(), names(pre)]).toEqual(['rig arm Pre', 'dots dot 1']);
  });

  it('move with the script to another composition', () => {
    const { project, comp, script, run, find, names } = setup();
    run(1);
    comp.layers.push(createLayer('solid', comp, { name: 'BG' }));
    setLayerProp(find('arm'), 'transform.rotation', 30, 0);
    reorderLayers(comp, [find('dots').id], 0);
    const other = { ...comp, id: 'other', layers: [createLayer('solid', comp, { name: 'SKY' })] };
    project.compositions.push(other);
    script().compositionId = 'other';
    run(1);
    expect([names(), names(other)]).toEqual(['BG', 'rig arm dots dot 0 SKY']);
    expect(find('arm', other).transform.rotation.value).toBe(30);
    expect(other.layers.some((l) => l.script?.away)).toBe(false);
  });

  it('come back as they were edited when a run starts from before', () => {
    const { project, comp, run, find, names } = setup();
    run(3);
    comp.layers.unshift(createLayer('solid', comp, { name: 'FRONT' }));
    const mine = createLayer('solid', comp, { name: 'MINE' });
    mine.parentId = find('dot 2').id;
    comp.layers.splice(3, 0, mine);
    setLayerProp(find('dot 2'), 'props.fill', '#ff0000', 0);
    const before = JSON.stringify(project);
    const made = () => comp.layers.filter((l) => l.script);
    // somebody types 1, then 14 instead of 3
    run(1);
    const { id } = find('dot 0');
    expect(find('MINE').parentId).toBeNull();
    const again = JSON.parse(before) as Project;
    expect(run(14, undefined, made(), again)).toEqual({ added: 13, updated: 4, removed: 0 });
    const [now] = again.compositions;
    expect(names(now)).toBe(`FRONT rig arm MINE dots ${Array.from({ length: 14 }, (_, i) => `dot ${i}`).join(' ')}`);
    expect(find('dot 2', now).props.fill.value).toBe('#ff0000');
    expect(find('MINE', now).parentId).toBe(find('dot 2', now).id);
    expect(find('dot 0', now).id).toBe(id);
    // layers that were not there before keep their ids too
    const seen = now.layers.filter((l) => l.script);
    const next = JSON.parse(before) as Project;
    run(14, undefined, seen, next);
    expect(next.compositions[0].layers.map((l) => l.id)).toEqual(now.layers.map((l) => l.id));
  });

  it('are found out when a macro takes them', () => {
    const { project, comp, script, run, find, names } = setup();
    run(3);
    const before = JSON.parse(JSON.stringify(project)) as Project;
    deleteLayers(comp, [find('dot 1').id]);
    find('arm').script = null;
    recordScriptOverrides(before, project);
    expect(script().released).toEqual({ 'dot 1': null, arm: find('arm').id });
    run(3);
    expect(names()).toBe('rig arm dots dot 0 dot 2');
    // a composition that is gone takes its layers along: that says nothing about them
    const all = JSON.parse(JSON.stringify(project)) as Project;
    project.compositions = [createProject().compositions[0]];
    delete script().released;
    recordScriptOverrides(all, project);
    expect(script().released).toBeUndefined();
  });

  it('are found out when the composition is rebuilt from its code', () => {
    const { project, comp, run, find } = setup();
    run(1);
    const dot = find('dot 0');
    dot.transform.rotation = { value: 0, keyframes: [{ id: 'k1', time: 0, value: 0 }, { id: 'k2', time: 1 / 3, value: 90.123456789, easing: { type: 'linear' } }] } as Layer['transform'][string];
    dot.timeRemap = { enabled: true, value: 0 };
    groupLayers(comp, [find('arm').id], { name: 'MINE' });
    find('arm').script!.overrides = [];
    // what the sandbox does with the code, without the sandbox
    const rebuilt = JSON.parse(JSON.stringify(comp)) as Composition;
    const there = rebuilt.layers.find((l) => l.name === 'dot 0')!;
    there.transform.rotation.keyframes!.forEach((k, i) => Object.assign(k, { id: `new ${i}`, value: Math.round((k.value as number) * 1e6) / 1e6, time: Math.round(k.time * 1e6) / 1e6 }));
    recordScriptOverrides({ compositions: [comp] }, { compositions: [rebuilt], scripts: project.scripts }, sameAsCode);
    expect(rebuilt.layers.flatMap((l) => l.script?.overrides ?? [])).toEqual([]);
    there.timeRemap!.enabled = false;
    there.transform.rotation.keyframes![1].value = 80;
    recordScriptOverrides({ compositions: [comp] }, { compositions: [rebuilt], scripts: project.scripts }, sameAsCode);
    expect(there.script!.overrides).toEqual(['transform.rotation', 'layer.timeRemap']);
    expect(generateCompositionCode(comp)).not.toContain('away');
    expect(buildLayer({ __layer: true, type: 'shape', spec: { script: { id: 's1', key: 'a', away: true } } }, comp).script).toEqual({ scriptId: 's1', key: 'a', overrides: [], away: true });
  });
});

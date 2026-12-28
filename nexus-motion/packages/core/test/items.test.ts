import { describe, expect, it } from 'vitest';
import { compositionsAround, createAsset, createComposition, createEffect, createLayer, createObject3D, createProject, createScript, folderPaths, isInFolder, letGo, moveToFolder, parseProject, removeFolder, serializeProject, usedAssetIds, usesOf, wouldCreateCycle, type Project } from '../src';

function project(): Project {
  const p = createProject({ name: 'Items' });
  p.compositions[0].id = 'main';
  p.assets = ['logo.png', 'clip.mp4', 'map.png', 'font.ttf', 'spare.png'].map((name) => createAsset({ id: name.split('.')[0], name, kind: 'image', uri: `./media/${name}` }));
  p.folders = [
    { id: 'shots', name: 'Shots', parentId: null },
    { id: 'intro', name: 'Intro', parentId: 'shots' },
    { id: 'audio', name: 'Audio', parentId: null },
  ];
  return p;
}

describe('folders', () => {
  it('take items and other folders', () => {
    const p = project();
    moveToFolder(p, ['main', 'logo', 'audio'], 'intro');
    expect(p.compositions[0].folder).toBe('intro');
    expect(p.assets.map((a) => a.folder ?? null)).toEqual(['intro', null, null, null, null]);
    expect(folderPaths(p).map((x) => x.path)).toEqual(['Shots', 'Shots / Intro', 'Shots / Intro / Audio']);
    moveToFolder(p, ['logo'], null);
    expect(p.assets[0].folder).toBeNull();
  });

  it('cannot be put into themselves', () => {
    const p = project();
    moveToFolder(p, ['shots'], 'intro');
    moveToFolder(p, ['shots'], 'shots');
    expect(p.folders.map((f) => f.parentId)).toEqual([null, 'shots', null]);
    expect(isInFolder(p, 'intro', 'shots')).toBe(true);
    expect(isInFolder(p, 'shots', 'intro')).toBe(false);
  });

  it('ignore folders that are not there', () => {
    const p = project();
    moveToFolder(p, ['logo'], 'nowhere');
    expect(p.assets[0].folder ?? null).toBeNull();
    removeFolder(p, 'nowhere');
    expect(p.folders).toHaveLength(3);
  });

  it('leave their contents behind when they are removed', () => {
    const p = project();
    moveToFolder(p, ['logo'], 'intro');
    moveToFolder(p, ['audio'], 'intro');
    removeFolder(p, 'intro');
    expect(p.folders.map((f) => [f.id, f.parentId])).toEqual([['shots', null], ['audio', 'shots']]);
    expect(p.assets[0].folder).toBe('shots');
  });

  it('are saved, and items whose folder is missing are not lost', () => {
    const p = project();
    moveToFolder(p, ['main', 'logo'], 'intro');
    p.assets[1].folder = 'gone';
    const q = parseProject(serializeProject(p));
    expect(q.assets.map((a) => a.folder ?? null)).toEqual(['intro', null, null, null, null]);
    expect(q.compositions[0].folder).toBe('intro');
  });
});

describe('what uses a file', () => {
  it('finds layers, objects, effects, fonts and scripts', () => {
    const p = project();
    const c = p.compositions[0];
    const add = (l: ReturnType<typeof createLayer>) => (c.layers.push(l), l);
    expect(usedAssetIds(p).size).toBe(0);
    add(createLayer('image', c)).source = { assetId: 'logo' };
    const fx = add(createLayer('solid', c));
    fx.effects = [createEffect('displacementMap')];
    fx.effects[0].params.map.value = 'map';
    add(createLayer('text', c)).props.font.value = 'font';
    p.scripts.push(createScript({ name: 'S', kind: 'scene', code: 'scene.create("video", { asset: "clip.mp4" })' }));
    expect([...usedAssetIds(p)].sort()).toEqual(['clip', 'font', 'logo', 'map']);
  });

  it('counts the layers that show it, and those that use it for a part of them', () => {
    const p = project();
    const c = p.compositions[0];
    const other = { ...createComposition({ name: 'Other' }), id: 'other' };
    p.compositions.push(other);
    const image = createLayer('image', c);
    image.source = { assetId: 'logo' };
    const nested = createLayer('precomp', c);
    nested.source = { compositionId: 'other' };
    const scene = createLayer('scene3d', c);
    scene.objects = [createObject3D('model', { asset: 'clip' })];
    c.layers = [image, nested, scene];
    expect(usesOf(p, ['logo'])).toEqual({ whole: 1, part: 0 });
    expect(usesOf(p, ['other', 'clip'])).toEqual({ whole: 1, part: 1 });
    expect(usesOf(p, ['spare'])).toEqual({ whole: 0, part: 0 });
  });

  it('knows which compositions a composition is in, in any way', () => {
    const p = project();
    const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((id) => ({ ...createComposition({ name: id }), id }));
    p.compositions = [a, b, c, d];
    // a is nested in b, b is on an object in c, and c distorts something in d
    b.layers.push({ ...createLayer('precomp', b), source: { compositionId: 'a' } });
    c.layers.push({ ...createLayer('scene3d', c), objects: [createObject3D('plane', { map: 'b' })] });
    d.layers.push({ ...createLayer('text', d), effects: [{ ...createEffect('displacementMap'), params: { map: { value: 'c' } } }] });
    const around = (id: string) => [...compositionsAround(p, id)].sort().join('');
    expect([around('a'), around('b'), around('c'), around('d')]).toEqual(['abcd', 'bcd', 'cd', 'd']);
    expect([wouldCreateCycle(p, 'a', 'd'), wouldCreateCycle(p, 'a', 'a'), wouldCreateCycle(p, 'd', 'a')]).toEqual([true, true, false]);
  });

  it('lets a layer do without what it used for a part', () => {
    const p = project();
    const c = p.compositions[0];
    const scene = createLayer('scene3d', c);
    scene.objects = [createObject3D('box', { map: 'map' }), createObject3D('model', { asset: 'clip' })];
    scene.objects[0].props.map.keyframes = [{ id: 'a', time: 0, value: 'logo' }, { id: 'b', time: 1, value: 'clip' }];
    scene.effects = [createEffect('displacementMap')];
    scene.effects[0].params.map.value = 'logo';
    const text = createLayer('text', c);
    text.props.font.value = 'font';
    c.layers = [scene, text];
    expect(usesOf(p, ['map', 'font'])).toEqual({ whole: 0, part: 2 });
    for (const l of c.layers) letGo(l, new Set(['map', 'clip', 'font']));
    expect(scene.objects.map((o) => [o.props.map?.value, o.props.asset?.value])).toEqual([['', undefined], [undefined, '']]);
    expect(scene.objects[0].props.map.keyframes!.map((k) => k.value)).toEqual(['logo', '']);
    expect(scene.effects[0].params.map.value).toBe('logo');
    expect(text.props.font.value).toBe('Inter');
  });
});

import { describe, expect, it } from 'vitest';
import { createAsset, createComposition, createEffect, createLayer, createObject3D, createProject, createScript, folderPaths, isInFolder, layersUsing, moveToFolder, parseProject, removeFolder, serializeProject, usedAssetIds, type Project } from '../src';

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

  it('counts the layers that show it', () => {
    const p = project();
    const c = p.compositions[0];
    const other = { ...createComposition({ name: 'Other' }), id: 'other' };
    p.compositions.push(other);
    const image = createLayer('image', c);
    image.source = { assetId: 'logo' };
    const nested = createLayer('precomp', c);
    nested.source = { compositionId: 'other' };
    const scene = createLayer('scene3d', c);
    scene.objects = [createObject3D('model')];
    scene.objects[0].assetId = 'clip';
    c.layers = [image, nested, scene];
    expect(layersUsing(p, ['logo'])).toBe(1);
    expect(layersUsing(p, ['other', 'clip'])).toBe(2);
    expect(layersUsing(p, ['spare'])).toBe(0);
  });
});

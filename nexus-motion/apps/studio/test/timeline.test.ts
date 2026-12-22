import { describe, expect, it } from 'vitest';
import { createAsset, createComposition, createLayer, groupLayers, writeLevels, type Composition, type LayerType } from '@nexus/core';
import { buildRows, layerBeats, layerDropAt, ownProps, ROW_H, type RowOptions } from '../src/timeline/model';

const options = (o: Partial<RowOptions> = {}): RowOptions => ({ expanded: {}, groups: {}, hideShy: false, animatedOnly: false, filter: '', ...o });

/** X, G { A, B }, Y */
function scene() {
  const c = createComposition();
  const add = (name: string, type: LayerType = 'shape') => {
    const l = createLayer(type, c, { name });
    c.layers.push(l);
    return l.id;
  };
  const [x, a, b, y] = ['X', 'A', 'B', 'Y'].map((n) => add(n));
  const g = groupLayers(c, [a, b], { name: 'G' })!.id;
  return { c, x, a, b, y, g };
}
const rowsOf = (c: Composition, o?: Partial<RowOptions>) => buildRows(c, options(o));
/** Pointer just above the middle of the nth row, which is where a marker sits on that row's top edge. */
const above = (n: number) => n * ROW_H + 2;

describe('timeline rows', () => {
  it('nests members under their group and hides those of a closed one', () => {
    const { c, g } = scene();
    expect(rowsOf(c).map((r) => [r.layer.name, r.depth])).toEqual([['X', 0], ['G', 0], ['A', 1], ['B', 1], ['Y', 0]]);
    expect(rowsOf(c, { expanded: { [g]: false } }).map((r) => r.layer.name)).toEqual(['X', 'G', 'Y']);
  });

  it('shows the own properties of a group on request, or when animated ones are revealed', () => {
    const { c, g } = scene();
    const own = rowsOf(c, { groups: { [ownProps(g)]: true } });
    expect(own.slice(1, 3).map((r) => [r.kind, r.layer.name])).toEqual([['layer', 'G'], ['group', 'G']]);
    c.layers.find((l) => l.id === g)!.transform.rotation.keyframes = [{ id: 'k', time: 0, value: 0 }];
    expect(rowsOf(c, { animatedOnly: true }).filter((r) => r.kind === 'prop').map((r) => r.kind === 'prop' && r.path)).toEqual(['transform.rotation']);
  });
});

describe('dropping layers', () => {
  it('joins a group between its members or on its row, and leaves it outside', () => {
    const { c, x, a, g, y } = scene();
    const rows = rowsOf(c);
    expect(layerDropAt(c, rows, [y], above(3), 0)).toMatchObject({ index: 3, groupId: g, depth: 1, into: false });
    expect(layerDropAt(c, rows, [x], 1.5 * ROW_H, 0)).toMatchObject({ index: 2, groupId: g, into: true });
    expect(layerDropAt(c, rows, [a], above(0), 1)).toMatchObject({ index: 0, groupId: null, depth: 0 });
    expect(layerDropAt(c, rows, [a], 99 * ROW_H, 1)).toMatchObject({ index: 5, groupId: null });
  });

  it('decides by the wanted level below the last member', () => {
    const { c, x, a, g } = scene();
    const rows = rowsOf(c);
    expect(layerDropAt(c, rows, [x], above(4), 0)).toMatchObject({ index: 4, groupId: null, depth: 0 });
    expect(layerDropAt(c, rows, [x], above(4), 1)).toMatchObject({ index: 4, groupId: g, depth: 1 });
    expect(layerDropAt(c, rows, [a], above(4), 1)).toMatchObject({ index: 4, groupId: g });
    expect(layerDropAt(c, rows, [a], above(4), 0)).toMatchObject({ index: 4, groupId: null });
  });

  it('never drops a group into itself, and stays above a closed one', () => {
    const { c, x, g } = scene();
    const open = rowsOf(c);
    expect(layerDropAt(c, open, [g], above(3), 1)).toMatchObject({ index: 4, groupId: null });
    expect(layerDropAt(c, open, [g], 1.5 * ROW_H, 0).into).toBe(false);
    const closed = rowsOf(c, { expanded: { [g]: false } });
    expect(layerDropAt(c, closed, [x], above(2), 1)).toMatchObject({ index: 4, groupId: null, depth: 0 });
  });

  it('walks up nested groups and accepts layers in an empty one', () => {
    const { c, a, b, g, y } = scene();
    const inner = groupLayers(c, [b], { name: 'Inner' })!.id;
    // X, G { A, Inner { B } }, Y
    expect(rowsOf(c).map((r) => r.layer.name)).toEqual(['X', 'G', 'A', 'Inner', 'B', 'Y']);
    const at = (wanted: number) => layerDropAt(c, rowsOf(c), [a], above(5), wanted).groupId;
    expect([at(0), at(1), at(2), at(7), at(-3)]).toEqual([null, g, inner, inner, null]);
    const empty = createLayer('group', c, { name: 'Empty' });
    c.layers.push(empty);
    expect(layerDropAt(c, rowsOf(c), [y], 99 * ROW_H, 1).groupId).toBe(empty.id);
    expect(layerDropAt(c, rowsOf(c), [y], 99 * ROW_H, 0).groupId).toBeNull();
  });

  it('only reorders in a filtered list', () => {
    const { c, y } = scene();
    expect(layerDropAt(c, rowsOf(c, { filter: 'a' }), [y], 0, 0, false)).toEqual({ index: 2, y: 0, depth: 0, into: false });
  });
});

describe('beats', () => {
  const asset = createAsset({ name: 'song.mp3', kind: 'audio', uri: 'song', duration: 3, sound: { tempo: 60, beats: '0.5 1.5 2.5', hits: '', rate: 1, levels: writeLevels(new Uint8Array(48)) } });
  const comp = createComposition();
  const layer = { ...createLayer('audio', comp, { source: { assetId: asset.id } }), startTime: 2, inPoint: 3, outPoint: 9 };

  it('are where they are heard in the composition', () => {
    expect(layerBeats(layer, [asset], 0.1)).toEqual([3.5, 4.5]);
    expect(layerBeats({ ...layer, stretch: 2 }, [asset], 0.1)).toEqual([3, 5, 7]);
  });

  it('are left out when they would be too close to each other', () => {
    expect(layerBeats(layer, [asset], 1.2)).toEqual([]);
    expect(layerBeats({ ...layer, stretch: 2 }, [asset], 1.2)).toHaveLength(3);
  });

  it('are none for other layers, and for files that nobody has listened to', () => {
    expect(layerBeats(createLayer('shape', comp), [asset], 0.1)).toEqual([]);
    expect(layerBeats(layer, [{ ...asset, sound: undefined }], 0.1)).toEqual([]);
    expect(layerBeats(layer, [], 0.1)).toEqual([]);
  });

  it('are new when the file is replaced by another', () => {
    expect(layerBeats(layer, [asset], 0.1)).toEqual([3.5, 4.5]);
    expect(layerBeats(layer, [{ ...asset, sound: { ...asset.sound!, beats: '2' } }], 0.1)).toEqual([4]);
  });
});

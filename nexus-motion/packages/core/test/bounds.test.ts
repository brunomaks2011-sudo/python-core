import { describe, expect, it } from 'vitest';
import { boxAround, CompositionEvaluator, createAsset, createLayer, createProject, guessTextBox, layerOutline, linePath, textKey, textLook, type Layer, type LayerType, type PropValue } from '../src';

const project = createProject({ width: 1000, height: 800 });
const comp = project.compositions[0];

function room(type: LayerType, props: Record<string, PropValue>, change: (l: Layer) => void = () => {}, others: Layer[] = [], text = guessTextBox) {
  const layer = createLayer(type, comp);
  for (const [k, value] of Object.entries(props)) layer.props[k] = { value };
  layer.transform.position = { value: [500, 400] };
  change(layer);
  const ev = new CompositionEvaluator(project, { ...comp, layers: [layer, ...others] });
  const box = boxAround(layerOutline(ev, layer, 0, { project, text }));
  return box && [box.x, box.y, box.width, box.height].map((v) => Math.round(v * 10) / 10);
}

describe('the room that layers take', () => {
  it('goes around shapes, their strokes and their copies', () => {
    expect(room('shape', { shape: 'rectangle', size: [200, 100] })).toEqual([400, 350, 200, 100]);
    expect(room('shape', { shape: 'rectangle', size: [200, 100], strokeEnabled: true, strokeWidth: 10 })).toEqual([395, 345, 210, 110]);
    expect(room('shape', { shape: 'ellipse', size: [200, 100] }, (l) => (l.transform.rotation = { value: 90 }))).toEqual([450, 300, 100, 200]);
    expect(room('shape', { shape: 'rectangle', size: [20, 20], repeatCount: 5, repeatOffset: [50, 0] })).toEqual([490, 390, 220, 20]);
    const line = { shape: 'path', path: linePath([-100, 0], [100, 0]) as never, fillEnabled: false, strokeEnabled: true, strokeWidth: 8 };
    expect(room('shape', { ...line, lineCap: 'butt' })).toEqual([400, 396, 200, 8]);
    expect(room('shape', { ...line, lineCap: 'round' })).toEqual([396, 396, 208, 8]);
  });

  it('follows anchor, scale and parents', () => {
    const parent = createLayer('null', comp);
    parent.transform.position = { value: [100, 100] };
    parent.transform.scale = { value: [2, 2] };
    const child = (l: Layer) => {
      l.parentId = parent.id;
      l.transform.position = { value: [50, 0] };
      l.transform.anchor = { value: [-50, -50] };
    };
    expect(room('solid', { size: [100, 100] }, child, [parent])).toEqual([200, 100, 200, 200]);
  });

  it('knows files, nested compositions and groups', () => {
    project.assets.push(createAsset({ name: 'a.png', kind: 'image', uri: 'data:,', mime: 'image/png', width: 300, height: 200 }));
    expect(room('image', {}, (l) => (l.source = { assetId: project.assets[0].id }))).toEqual([350, 300, 300, 200]);
    expect(room('precomp', {}, (l) => (l.source = { compositionId: comp.id }))).toEqual([0, 0, 1000, 800]);
    const [a, b] = [createLayer('solid', comp), createLayer('solid', comp)];
    for (const [k, l] of [a, b].entries()) {
      l.props.size = { value: [10, 10] };
      l.transform.position = { value: [100 + k * 200, 50] };
    }
    const group = (l: Layer) => {
      l.transform.position = { value: [0, 0] };
      l.transform.anchor = { value: [0, 0] };
      a.groupId = b.groupId = l.id;
    };
    expect(room('group', {}, group, [a, b])).toEqual([95, 45, 210, 10]);
    for (const type of ['null', 'camera', 'audio', 'particles'] as const) expect(room(type, {})).toBeNull();
  });

  it('asks for the size of texts by their look', () => {
    const asked: string[] = [];
    const text = (look: ReturnType<typeof textLook>) => {
      asked.push(textKey(look));
      return { x: -100, y: -20, width: 200, height: 40 };
    };
    expect(room('text', { text: 'Hello' }, undefined, [], text)).toEqual([400, 380, 200, 40]);
    room('text', { text: 'Hello', fill: '#ff0000' }, undefined, [], text);
    room('text', { text: 'Hello', fontSize: 20 }, undefined, [], text);
    expect(asked[0]).toBe(asked[1]);
    expect(asked[2]).not.toBe(asked[0]);
  });

  it('guesses sensibly when nobody can measure', () => {
    const hello = guessTextBox({ text: 'Hello', fontSize: 100, align: 'center' });
    expect(hello.width).toBeGreaterThan(200);
    expect(hello.width).toBeLessThan(300);
    expect(hello.x).toBeCloseTo(-hello.width / 2);
    expect(guessTextBox({ text: 'Hello', fontSize: 100, align: 'left' }).x).toBeCloseTo(0);
    expect(guessTextBox({ text: 'Hello Hello', fontSize: 100, wrapWidth: 300 }).height).toBeGreaterThan(hello.height + 90);
    expect(guessTextBox({ text: 'Hello', fontSize: 100, fitWidth: 100 }).width).toBeCloseTo(100);
    expect(guessTextBox({ text: '', fontSize: 100 }).width).toBe(0);
  });
});

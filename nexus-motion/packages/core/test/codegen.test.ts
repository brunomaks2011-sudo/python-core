import { describe, expect, it } from 'vitest';
import {
  buildComposition, createComposition, createEffect, createLayer, createMask, createObject3D, declarativeApi, ellipsePath,
  generateCompositionCode, type Composition, type DeclCompositionSpec,
} from '../src';

/** Evaluate generated code the way the sandbox does (with the declarative builders in scope). */
function run(code: string): Composition {
  let spec: DeclCompositionSpec | null = null;
  const api = { ...declarativeApi, composition: (s: DeclCompositionSpec) => (spec = s) };
  new Function(...Object.keys(api), code)(...Object.values(api));
  return buildComposition(spec!);
}

/** Normalize: keyframe ids are regenerated, and an animated property's static value is irrelevant. */
const strip = (c: Composition) =>
  JSON.parse(
    JSON.stringify(c, (k, v) => {
      if (k === 'id' && typeof v === 'string' && v.startsWith('kf')) return undefined;
      if (v && typeof v === 'object' && Array.isArray(v.keyframes) && v.keyframes.length) {
        const { value: _v, ...rest } = v;
        return rest;
      }
      return v;
    }),
  );

function expectClose(a: unknown, b: unknown, path = '$'): void {
  if (typeof a === 'number' && typeof b === 'number') {
    expect(Math.abs(a - b), path).toBeLessThan(1e-5);
    return;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    expect(a.length, path).toBe(b.length);
    a.forEach((x, i) => expectClose(x, b[i], `${path}[${i}]`));
    return;
  }
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    expect(Object.keys(a).sort(), path).toEqual(Object.keys(b).sort());
    for (const k of Object.keys(a)) expectClose((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${path}.${k}`);
    return;
  }
  expect(a, path).toEqual(b);
}

describe('composition as code', () => {
  it('round-trips visual edits through declarative code', () => {
    const c = createComposition({ name: 'Code', width: 1280, height: 720, fps: 24, duration: 6 });
    const title = createLayer('text', c, { name: 'Title', props: { text: 'Hi "there"' } });
    title.transform.position = {
      value: [0, 0],
      keyframes: [
        { id: 'kf1', time: 0, value: [100, 360], easing: { type: 'named', name: 'easeOutBack' }, outTangent: [50, -20] },
        { id: 'kf2', time: 2, value: [900, 360], inTangent: [-30, 0] },
      ],
    };
    title.transform.rotation = { value: 0, expression: 'time * 90' };
    const glow = createEffect('glow');
    glow.params.strength = { value: 3, keyframes: [{ id: 'kf3', time: 0, value: 0, easing: { type: 'spring', stiffness: 170, damping: 14, mass: 1, velocity: 0 } }, { id: 'kf4', time: 1, value: 3 }] };
    title.effects.push(glow);
    const shape = createLayer('shape', c, { name: 'Blob', props: { shape: 'path', path: ellipsePath(100, 60) } });
    shape.masks.push(createMask({ name: 'M', feather: 4 }));
    shape.matte = { layerId: title.id, mode: 'luma' };
    shape.blendMode = 'screen';
    shape.orient = true;
    shape.script = { scriptId: 's1', key: 'blob', overrides: ['props.fill'] };
    const scene = createLayer('scene3d', c, { name: '3D' });
    scene.objects = [createObject3D('torusKnot', { color: '#ff00aa' }, 'Knot')];
    c.layers = [title, shape, scene];
    c.markers = [{ id: 'mk1', time: 1.5, label: 'Drop', color: '#ff0' }];

    const code = generateCompositionCode(c);
    expect(code).toContain('composition({');
    expect(code).toContain('expr("time * 90"');
    const rebuilt = run(code);
    expectClose(strip(rebuilt), strip(c));
  });

  it('accepts hand-written code', () => {
    const rebuilt = run(`
      composition({ name: 'Hand', width: 800, height: 600, duration: 4, layers: [
        layer('shape', { name: 'Dot', props: { shape: 'ellipse', fill: '#00FFFF' },
          transform: { position: keys([0, [100, 300], 'easeInOut'], [3, [700, 300]]), rotation: 45 },
          effects: [effect('blur', { radius: 8 })] }),
      ]});
    `);
    expect(rebuilt.layers).toHaveLength(1);
    const dot = rebuilt.layers[0];
    expect(dot.props.fill.value).toBe('#00FFFF');
    expect(dot.transform.position.keyframes).toHaveLength(2);
    expect(dot.transform.position.keyframes![0].easing).toEqual({ type: 'named', name: 'easeInOut' });
    expect(dot.transform.rotation.value).toBe(45);
    expect(dot.effects[0].params.radius.value).toBe(8);
  });
});

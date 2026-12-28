import { describe, expect, it } from 'vitest';
import { createEffect, createLayer, createProject, migrateProject, parseProject, ProjectFormatError, serializeProject, touchProject } from '../src';

describe('project format', () => {
  it('round-trips a project losslessly', () => {
    const p = createProject({ name: 'Round trip' });
    const c = p.compositions[0];
    const l = createLayer('text', c, { props: { text: 'Hello' } });
    l.effects.push(createEffect('glow'));
    c.layers.push(l);
    const again = parseProject(serializeProject(p));
    expect(again).toEqual(p);
    expect(touchProject(p).modifiedAt >= p.modifiedAt).toBe(true);
  });

  it('repairs damaged or partial documents', () => {
    const repaired = migrateProject({
      format: 'nexus-motion',
      version: 1,
      name: 'Partial',
      compositions: [{ id: 'c1', name: 'C', width: 640, height: 360, layers: [{ id: 'l1', type: 'shape', name: 'S', groupId: 'missing' }] }],
    });
    const layer = repaired.compositions[0].layers[0];
    expect(layer.groupId).toBeNull();
    expect(layer.transform.position.value).toEqual([320, 180]);
    expect(layer.props.fill).toBeDefined();
    expect(repaired.activeCompositionId).toBe('c1');
  });

  it('finds the file of a 3D model where it used to be', () => {
    const model = { id: 'o1', kind: 'model', name: 'Chair', visible: true, assetId: 'chair', props: {} };
    const { compositions } = migrateProject({ format: 'nexus-motion', version: 1, compositions: [{ id: 'c1', layers: [{ id: 'l1', type: 'scene3d', objects: [model] }] }] });
    const [o] = compositions[0].layers[0].objects!;
    expect(o.props.asset.value).toBe('chair');
    expect(o).not.toHaveProperty('assetId');
  });

  it('rejects files that are not projects', () => {
    expect(() => parseProject('{"hello": 1}')).toThrow(ProjectFormatError);
    expect(() => parseProject('not json')).toThrow(ProjectFormatError);
  });
});

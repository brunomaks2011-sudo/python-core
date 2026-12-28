import { beforeEach, describe, expect, it } from 'vitest';
import { createAsset, createProject, writeLevels, type SoundFacts } from '@nexus/core';
import { doc, useDoc } from '../src/state/doc';

const dirty = () => useDoc.getState().version !== useDoc.getState().savedVersion;
const rename = (name: string) => doc.apply('Rename', (p) => void (p.name = name));

beforeEach(() => {
  const project = createProject({ name: 'One' });
  project.assets.push(createAsset({ name: 'song.mp3', kind: 'audio', uri: 'song' }), createAsset({ name: 'other.mp3', kind: 'audio', uri: 'other' }));
  doc.load(project, {});
});

describe('undo', () => {
  it('goes back and forward through named steps', () => {
    rename('Two');
    rename('Three');
    doc.undo();
    expect(doc.project.name).toBe('Two');
    doc.undo();
    expect(doc.project.name).toBe('One');
    doc.redo();
    doc.redo();
    expect(doc.project.name).toBe('Three');
  });

  it('makes one step of a drag, and none of one that is given up', () => {
    doc.begin('Drag');
    for (const x of [1, 2, 3]) doc.preview((p) => void (p.name += x));
    // every preview starts from the same state
    expect(doc.project.name).toBe('One3');
    doc.commit();
    expect(useDoc.getState().past.map((e) => e.label)).toEqual(['Drag']);
    doc.begin('Drag');
    doc.preview((p) => void (p.name = 'nowhere'));
    doc.cancel();
    expect([doc.project.name, useDoc.getState().past.length]).toEqual(['One3', 1]);
  });

  it('tries things out from how the compositions were before', () => {
    const before = doc.project.compositions;
    const wider = (by: number) => (p: { compositions: { width: number }[] }) => void (p.compositions[0].width += by);
    const width = before[0].width;
    // each time the code of a script is changed, it starts from the same compositions
    for (const by of [10, 20, 30]) doc.apply('Try', wider(by), { from: before });
    expect(doc.project.compositions[0].width).toBe(width + 30);
    // the steps in between are there nevertheless
    doc.undo();
    expect(doc.project.compositions[0].width).toBe(width + 20);
    // what else was changed stays
    rename('Two');
    doc.begin('Drag');
    doc.preview(wider(5), before);
    doc.commit();
    expect([doc.project.name, doc.project.compositions[0].width]).toEqual(['Two', width + 5]);
    doc.undo();
    expect([doc.project.name, doc.project.compositions[0].width]).toEqual(['Two', width + 20]);
  });

  it('makes one step of several changes, and undoes them all when one fails', () => {
    doc.together('Both', () => {
      rename('Two');
      doc.apply('Assets', (p) => void (p.assets = []));
    });
    expect(useDoc.getState().past.map((e) => e.label)).toEqual(['Both']);
    expect(() =>
      doc.together('Broken', () => {
        rename('Three');
        throw new Error('no');
      }),
    ).toThrow('no');
    expect([doc.project.name, useDoc.getState().past.length]).toEqual(['Two', 1]);
  });
});

describe('what is found out about a file', () => {
  const sound: SoundFacts = { tempo: 120, beats: '0 0.5', hits: '', rate: 30, levels: writeLevels(new Uint8Array(16)) };
  const heard = () => doc.project.assets.map((a) => !!a.sound);

  it('is known in every state of the history, and is no step of its own', () => {
    rename('Two');
    rename('Three');
    doc.undo();
    doc.learn('song', { sound });
    expect(heard()).toEqual([true, false]);
    expect(useDoc.getState().past.map((e) => e.label)).toEqual(['Rename']);
    doc.undo();
    expect([doc.project.name, ...heard()]).toEqual(['One', true, false]);
    doc.redo();
    doc.redo();
    expect([doc.project.name, ...heard()]).toEqual(['Three', true, false]);
  });

  it('is not a change that has to be saved', () => {
    doc.learn('song', { sound });
    expect(dirty()).toBe(false);
    rename('Two');
    doc.learn('other', { sound });
    expect(dirty()).toBe(true);
    doc.markSaved({});
    expect(dirty()).toBe(false);
  });

  it('stays when a drag that was going on is given up', () => {
    doc.begin('Drag');
    doc.preview((p) => void (p.name = 'Two'));
    doc.learn('song', { sound });
    expect([doc.project.name, ...heard()]).toEqual(['Two', true, false]);
    doc.preview((p) => void (p.name = 'Three'));
    expect(heard()).toEqual([true, false]);
    doc.cancel();
    expect([doc.project.name, ...heard()]).toEqual(['One', true, false]);
  });
});

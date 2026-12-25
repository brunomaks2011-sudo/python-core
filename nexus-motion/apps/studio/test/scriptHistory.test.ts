import { expect, it } from 'vitest';
import { createProject, createScript } from '@nexus/core';
import { followHistory } from '../src/services/scriptHistory';
import { doc } from '../src/state/doc';
import { ui, useUI } from '../src/state/ui';

it('brings back what was known about a script along with its code', () => {
  followHistory();
  const project = createProject({ name: 'One' });
  const script = createScript({ name: 'Intro', kind: 'scene', code: 'good' });
  project.scripts.push(script);
  doc.load(project);

  const write = (code: string) => doc.apply('Edit script', (p) => void (p.scripts[0].code = code));
  const ran = (error: string | null) => ui.setScript(script.id, { running: false, ok: !error, error: error ? { message: error } : null });
  const known = () => {
    const s = useUI.getState().scripts[script.id];
    return s && [s.running, s.ok, s.error?.message];
  };

  // it was never run before it was broken
  write('bad');
  ran('It is bad');
  expect(known()).toEqual([false, false, 'It is bad']);
  doc.undo();
  expect(known()).toBeUndefined();
  doc.redo();
  expect(known()).toEqual([false, false, 'It is bad']);

  write('better');
  // until the next run the last one counts
  expect(known()).toEqual([false, false, 'It is bad']);
  ran(null);
  // other changes have nothing to do with it
  doc.apply('Rename', (p) => void (p.name = 'Two'));
  write('worse');
  ui.setScript(script.id, { running: true });
  doc.undo();
  expect(known()).toEqual([false, true, undefined]);
  doc.undo();
  expect(known()).toEqual([false, true, undefined]);
  doc.undo();
  expect([doc.project.scripts[0].code, known()]).toEqual(['bad', [false, false, 'It is bad']]);
});

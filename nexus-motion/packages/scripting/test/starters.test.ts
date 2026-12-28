/** The code that new scripts start with does what it says, and the editor finds nothing wrong with it. */
import { describe, expect, it } from 'vitest';
import { CompositionEvaluator, createLayer, createProject, createScript, type ScriptKind } from '@nexus/core';
import { starterCode } from '../../../apps/studio/src/state/starters';
import { runScript } from '../src/sandbox/compile';
import { compileExpression } from '../src/sandbox/expressions';
import { createMacroApi } from '../src/sandbox/macroApi';
import { createSceneApi } from '../src/sandbox/sceneApi';
import { macroTypings, pluginTypings, sceneTypings } from '../src/typings';
import { check } from './check';

describe('starter scripts', () => {
  it.each<[ScriptKind, () => string]>([['scene', sceneTypings], ['module', sceneTypings], ['macro', macroTypings], ['plugin', pluginTypings]])('nothing is wrong with a new %s', (kind, typings) => {
    for (const file of ['a.js', 'a.ts']) expect(check(typings(), { [file]: starterCode(kind, 'My "Script"') })).toEqual([]);
  }, 60_000);

  it('the module can be imported by its name', async () => {
    const project = createProject();
    const [comp] = project.compositions;
    const code = starterCode('module', 'Helpers2');
    project.scripts.push(createScript({ kind: 'module', name: 'Helpers2', code }));
    const api = createSceneApi({ project, comp, scriptId: 's', log: () => {} });
    const use = /import .*/.exec(code)![0];
    await runScript({ code: `${use}\norbit(scene.create("circle", { name: "Moon" }), { cx: 100, cy: 50, radius: 10, seconds: 8 });`, language: 'javascript', name: 'test', scripts: project.scripts, globals: api.globals });
    const { layers, warnings } = api.builder.finish();
    expect(warnings).toEqual([]);
    const expression = layers[0].transform.position.expression!;
    const compiled = compileExpression(expression) as { fn(scope: object): number[] };
    expect(compiled.fn({ time: 2, Math, TAU: Math.PI * 2 }).map(Math.round)).toEqual([100, 60]);
  });

  it('the macro lets the selected layers rise in at the playhead', async () => {
    const project = createProject();
    const [comp] = project.compositions;
    for (const y of [300, 400]) comp.layers.push(createLayer('shape', comp, { transform: { position: [200, y] }, startTime: 1, inPoint: 1 }));
    const lines: string[] = [];
    const api = createMacroApi({ project, compId: comp.id, selection: comp.layers.map((l) => l.id), time: 2, log: () => {} });
    await runScript({ code: starterCode('macro', 'Macro 1'), language: 'javascript', name: 'macro', scripts: [], globals: { ...api.globals, console: { log: (...a: unknown[]) => lines.push(a.join(' ')) } } });
    const ev = new CompositionEvaluator(null, comp);
    const seen = (t: number) => comp.layers.map((l) => { const { position, opacity } = ev.transform(l, t); return [Math.round(position[1]), Math.round(opacity * 100) / 100]; });
    expect(seen(2)).toEqual([[340, 0], [440, 0]]);
    expect(seen(3)).toEqual([[300, 1], [400, 1]]);
    expect(lines).toEqual(['2 layers rise in at 2.00 s']);
  });
});

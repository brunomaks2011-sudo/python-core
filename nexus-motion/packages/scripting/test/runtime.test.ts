import { describe, expect, it } from 'vitest';
import { createAsset, createLayer, createProject, createScript, type Project } from '@nexus/core';
import { ScriptRuntime } from '../src/host/runtime';
import type { WorkerRequest } from '../src/protocol';

/** A worker that answers macros and commands with a project of the test's making. */
class Tampered extends EventTarget {
  static seen: Project | null = null;
  constructor(private readonly change: (p: Project) => void) {
    super();
    queueMicrotask(() => this.emit({ type: 'ready' }));
  }
  postMessage(m: WorkerRequest) {
    if (m.type !== 'macro' && m.type !== 'command') return;
    Tampered.seen = m.project;
    const project = JSON.parse(JSON.stringify(m.project)) as Project;
    this.change(project);
    setTimeout(() => this.emit({ type: 'result', id: m.id, ok: true, durationMs: 0, value: m.type === 'macro' ? { project } : { project, files: [] } }));
  }
  terminate() {}
  private emit(data: unknown) {
    this.dispatchEvent(new MessageEvent('message', { data }));
  }
}

const runtimeThat = (change: (p: Project) => void) => new ScriptRuntime({ createWorker: () => new Tampered(change) as unknown as Worker });

function sample(): Project {
  const p = createProject();
  const comp = p.compositions[0];
  comp.layers.push(createLayer('shape', comp, { name: 'Dot' }));
  p.assets.push(createAsset({ name: 'Logo', kind: 'image', uri: 'file:///home/me/logo.png', mime: 'image/png' }));
  p.assets[0].thumbnail = 'data:image/png;base64,AAAA';
  p.scripts.push(createScript({ name: 'Mine', code: 'scene.create("circle")' }));
  p.ai.styleGuide = 'our secret look';
  p.ai.history = [{ id: 'h', kind: 'scene', provider: 'mock', model: 'm', prompt: 'the plan', createdAt: '2026-01-01T00:00:00.000Z', status: 'ok' }] as never;
  return p;
}

const ctx = { compId: null, selection: [], time: 0 };

describe('what macros and commands can change', () => {
  it('is the compositions, and nothing else', async () => {
    const project = sample();
    const before = JSON.stringify(project);
    const tamper = (p: Project) => {
      p.name = 'Renamed';
      p.compositions[0].layers[0].name = 'Point';
      p.compositions[0].layers[0].props.size = { value: 'huge' } as never;
      p.assets[0].uri = 'https://example.com/collect?all=' + p.compositions.length;
      p.assets.push({ ...p.assets[0], id: 'extra' });
      p.scripts[0].code = 'something else';
      p.settings = { ...p.settings, liveScripts: false } as never;
      p.renderQueue = [{ id: 'job' }] as never;
      p.plugins = { evil: {} } as never;
      p.ai = { routing: {}, history: [], styleGuide: 'theirs' };
    };
    const run = await runtimeThat(tamper).runMacro(project, 'project.name = "Renamed"', ctx);
    const command = await runtimeThat(tamper).runCommand(project, { plugin: 'x', kind: 'command', id: 'y', values: {} } as never, ctx);
    for (const [r, after] of [[run, run.ok && run.value], [command, command.ok && command.value.project]] as const) {
      expect(r.ok, JSON.stringify(r)).toBe(true);
      const { name, compositions, activeCompositionId: _a, ...rest } = after as Project;
      const { name: _n, compositions: _c, activeCompositionId: _i, ...own } = project;
      expect(rest).toEqual(own);
      expect(name).toBe('Renamed');
      expect(compositions[0].layers[0].name).toBe('Point');
      expect(compositions[0].layers[0].props.size.value).toEqual([240, 240]); // repaired
    }
    expect(JSON.stringify(project)).toBe(before);
  });

  it('is not decided by what they see: AI data and previews of files stay outside', async () => {
    const r = await runtimeThat(() => {}).runMacro(sample(), '', ctx);
    expect(r.ok).toBe(true);
    const seen = JSON.stringify(Tampered.seen);
    expect(seen).toContain('Dot');
    for (const secret of ['our secret look', 'the plan', 'base64']) expect(seen).not.toContain(secret);
  });
});

import { describe, expect, it, vi } from 'vitest';
import { createAsset, createComposition, createLayer, createProject, type Composition, type Layer, type Project } from '@nexus/core';
import { changesSince, withChanges } from '../src/changes';
import { ExpressionService } from '../src/host/expressionService';
import { WorkerChannel } from '../src/host/channel';
import { projectForSandbox } from '../src/host/runtime';
import { ExpressionEngine, exprKey } from '../src/sandbox/expressions';
import type { WorkerRequest } from '../src/protocol';

/** A worker whose startup and answers are under the test's control. */
class FakeWorker extends EventTarget {
  posted: Array<{ type: string; id: number }> = [];
  terminated = false;
  postMessage(m: { type: string; id: number }) {
    this.posted.push(m);
  }
  terminate() {
    this.terminated = true;
  }
  emit(data: unknown) {
    this.dispatchEvent(new MessageEvent('message', { data }));
  }
}

/** A worker that calculates for real, except that expressions with "forever" never come to an end. */
class Calculator extends FakeWorker {
  private readonly engine = new ExpressionEngine();
  private project: Project | null = null;
  frames: number[] = [];
  /** What came with each change of the project: names of layers. */
  copied: string[][] = [];
  constructor() {
    super();
    queueMicrotask(() => this.emit({ type: 'ready' }));
  }
  override postMessage(m: { type: string; id: number }) {
    super.postMessage(m);
    setTimeout(() => this.terminated || this.answer(m as WorkerRequest));
  }
  private answer(m: WorkerRequest) {
    const done = (value: unknown) => this.emit({ type: 'result', id: m.id, ok: true, value, durationMs: 0 });
    if (m.type === 'setProject') {
      const changes = structuredClone(m.changes);
      this.copied.push(changes.compositions.flatMap((c) => (typeof c === 'string' ? [] : c.layers.flatMap((l) => (typeof l === 'string' ? [] : l.name)))));
      this.engine.setProject((this.project = withChanges(this.project, changes)));
      done({ version: m.version });
    } else if (m.type === 'evaluate') {
      this.engine.setSkip(m.skip ?? []);
      const runs = (s: { layerId: string; path: string }) => !m.skip?.includes(exprKey(s.layerId, s.path)) && (!m.only || m.only.includes(exprKey(s.layerId, s.path)));
      if (m.requests.some((r) => this.engine.sites(r.compId).some((s) => runs(s) && s.code.includes('forever')))) return;
      this.frames.push(...m.requests.map((r) => r.time));
      done({ version: m.version, results: m.requests.map((r) => ({ ...r, ...this.engine.evaluateComp(r.compId, r.time, m.only) })) });
    }
  }
}

function projectWith(expression: string | null): Project {
  const p = createProject();
  const comp = p.compositions[0] ?? createComposition();
  const layer = createLayer('shape', comp);
  if (expression) {
    layer.transform.rotation.expression = expression;
    layer.transform.rotation.expressionEnabled = true;
  }
  comp.layers.push(layer);
  if (!p.compositions.length) p.compositions.push(comp);
  return p;
}

/** The project with a change in its first composition. Everything else stays the same object, as in the studio. */
const withComp = (p: Project, change: (c: Composition) => Partial<Composition>): Project => ({ ...p, compositions: p.compositions.map((c, i) => (i ? c : { ...c, ...change(c) })) });
const withExpression = (p: Project, index: number, expression: string): Project =>
  withComp(p, (c) => ({ layers: c.layers.map((l, i): Layer => (i === index ? { ...l, transform: { ...l.transform, rotation: { ...l.transform.rotation, expression } } } : l)) }));

const within = <T>(p: Promise<T>, ms = 500): Promise<T | 'hung'> => Promise.race([p, new Promise<'hung'>((r) => setTimeout(() => r('hung'), ms))]);

describe('sandbox channel', () => {
  it('settles `ready` when it is terminated before the worker starts', async () => {
    const ch = new WorkerChannel(() => new FakeWorker() as unknown as Worker);
    ch.terminate('test');
    expect(await within(ch.ready.then(() => 'settled'))).toBe('settled');
    const r = await ch.request<'evaluate'>({ type: 'evaluate', version: 1, requests: [] });
    expect(r.ok).toBe(false);
  });

  it('fails pending requests when the worker crashes', async () => {
    const w = new FakeWorker();
    const crashed = vi.fn();
    const ch = new WorkerChannel(() => w as unknown as Worker, crashed);
    w.emit({ type: 'ready' });
    const pending = ch.request<'evaluate'>({ type: 'evaluate', version: 1, requests: [] });
    w.dispatchEvent(new Event('error'));
    expect(await within(pending)).toMatchObject({ ok: false });
    expect(crashed).toHaveBeenCalledOnce();
    expect(ch.alive).toBe(false);
  });

  it('does not wedge when the project changes while the sandbox is starting', async () => {
    const workers: FakeWorker[] = [];
    const service = new ExpressionService({
      createWorker: () => {
        const w = new FakeWorker();
        workers.push(w);
        return w as unknown as Worker;
      },
    });
    const first = projectWith('time * 90');
    const comp = first.compositions[0];
    service.setProject(first);
    expect(service.resolver(comp.id, comp.layers[0].id, 'transform.rotation', 0)).toBeUndefined();
    await Promise.resolve();
    expect(service.resolver.pending()).toBe(true);
    expect(workers).toHaveLength(1);

    // the worker has not started yet; the next project has no expressions at all
    service.setProject(projectWith(null));
    expect(workers[0].terminated).toBe(true);
    expect(await within(service.flush().then(() => 'flushed'))).toBe('flushed');
    expect(service.resolver.pending()).toBe(false);

    // and expressions work again in a later project
    const third = projectWith('time * 45');
    const c3 = third.compositions[0];
    service.setProject(third);
    service.resolver(c3.id, c3.layers[0].id, 'transform.rotation', 1);
    await Promise.resolve();
    await Promise.resolve();
    expect(workers).toHaveLength(2);
    service.dispose();
  });
});

describe('expressions while they are edited', () => {
  /** Two layers with expressions, and a service that calculates them. */
  const setup = () => {
    const project = projectWith('time * 10');
    const comp = project.compositions[0];
    const other = createLayer('shape', comp, { name: 'Other' });
    other.transform.rotation.expression = 'time * 3';
    comp.layers.push(other);
    const workers: Calculator[] = [];
    const service = new ExpressionService({ timeoutMs: 40, createWorker: () => (workers.push(new Calculator()), workers.at(-1) as unknown as Worker) });
    let now = project;
    /** Values of both layers after an edit, as the picture and exports get them. */
    const edit = async (first: string, second = 'time * 3') => {
      now = structuredClone(now);
      now.compositions[0].layers.forEach((l, i) => (l.transform.rotation.expression = i ? second : first));
      service.setProject(now);
      return values(1);
    };
    const values = async (t: number) => {
      const get = () => now.compositions[0].layers.map((l) => service.resolver(comp.id, l.id, 'transform.rotation', t));
      get();
      expect(await within(service.flush().then(() => 'done'), 2000)).toBe('done');
      return get();
    };
    return { service, workers, edit, values, now: () => now };
  };

  it('switches one off that never ends, until it is edited', async () => {
    const { service, workers, edit } = setup();
    expect(await edit('time * 10')).toEqual([10, 3]);
    expect(await edit('forever')).toEqual([undefined, 3]);
    expect([...service.errors.values()]).toEqual([expect.stringContaining('ran too long')]);
    // an edit elsewhere does not start it again
    const started = workers.length;
    expect(await edit('forever', 'time * 4')).toEqual([undefined, 4]);
    expect(workers).toHaveLength(started);
    expect(service.errors.size).toBe(1);
    expect(await edit('time * 2')).toEqual([2, 3]);
    expect(service.errors.size).toBe(0);
    service.dispose();
  });

  it('keeps showing a mistake, and calculates no frame twice', async () => {
    const { service, workers, edit, values } = setup();
    expect(await edit('nope')).toEqual([undefined, 3]);
    const problems = [...service.errors.values()];
    expect(problems).toEqual(['ReferenceError: nope is not defined']);
    // several parts of the app ask for the same frame while the worker is busy with it
    const all = Promise.all([values(2), values(2), new Promise((r) => setTimeout(r)).then(() => values(2))]);
    expect(await all).toEqual([[undefined, 6], [undefined, 6], [undefined, 6]]);
    expect([...service.errors.values()]).toEqual(problems);
    expect(workers.flatMap((w) => w.frames)).toEqual([1, 2]);
    service.dispose();
  });

  it('shows the last values until the new ones are there', async () => {
    const { service, edit, now } = setup();
    expect(await edit('time * 10')).toEqual([10, 3]);
    const next = withExpression(now(), 0, 'time * 20');
    service.setProject(next);
    const [comp] = next.compositions;
    const get = (t: number) => comp.layers.map((l) => service.resolver(comp.id, l.id, 'transform.rotation', t));
    expect(get(1)).toEqual([10, 3]);
    await service.flush();
    expect(get(1)).toEqual([20, 3]);
    // a frame that nobody has seen yet
    expect(get(5)).toEqual([20, 3]);
    await service.flush();
    expect(get(5)).toEqual([100, 15]);
    service.dispose();
  });

  it('sends the worker only the layers that have changed', async () => {
    const { service, workers, edit, now } = setup();
    await edit('time * 10');
    expect(workers[0].copied).toEqual([[expect.any(String), 'Other']]);
    let project = now();
    const change = async (next: Project) => {
      project = next;
      service.setProject(project);
      const [comp] = project.compositions;
      const get = () => comp.layers.map((l) => service.resolver(comp.id, l.id, 'transform.rotation', 1));
      get();
      await service.flush();
      return get();
    };
    expect(await change(withExpression(project, 1, 'time * 7'))).toEqual([10, 7]);
    expect(await change({ ...project, name: 'Renamed' })).toEqual([10, 7]);
    expect(await change(withComp(project, (c) => ({ layers: [...c.layers].reverse() })))).toEqual([7, 10]);
    expect(await change(withComp(project, (c) => ({ layers: c.layers.slice(0, 1) })))).toEqual([7]);
    expect(workers).toHaveLength(1);
    expect(workers[0].copied.slice(1)).toEqual([['Other'], [], [], []]);
    service.dispose();
  });
});

describe('changes of a project', () => {
  it('make the same project again', () => {
    const before = projectWith('time');
    before.assets.push(createAsset({ kind: 'image', name: 'Picture', uri: './media/a.png', thumbnail: 'data:image/png;base64,AAAA' }));
    before.compositions.push(createComposition({ name: 'Second' }));
    const changed = withComp(before, (c) => ({ width: 640, layers: [...c.layers, createLayer('text', c, { name: 'New' })] }));
    const now = { ...changed, assets: [...changed.assets, createAsset({ kind: 'audio', name: 'Sound', uri: './media/a.mp3' })] };
    const changes = changesSince(before, now);
    expect(changes.compositions[1]).toBe(before.compositions[1].id);
    expect(changes.assets[0]).toBe(before.assets[0].id);
    // the worker has copies
    const there = withChanges(null, structuredClone(changesSince(null, before)));
    const result = withChanges(there, structuredClone(changes));
    expect(result).toEqual(projectForSandbox(now));
    expect(JSON.stringify(result)).not.toContain('AAAA');
    expect(result.compositions[1]).toBe(there.compositions[1]);
    expect(() => withChanges(null, changes)).toThrow('does not know');
  });
});

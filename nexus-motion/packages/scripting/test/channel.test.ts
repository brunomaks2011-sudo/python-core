import { describe, expect, it, vi } from 'vitest';
import { createComposition, createLayer, createProject, type Project } from '@nexus/core';
import { ExpressionService } from '../src/host/expressionService';
import { WorkerChannel } from '../src/host/channel';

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

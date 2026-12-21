import { describe, expect, it } from 'vitest';
import { readSSE, SSEParser } from '../src';
import { sse } from './helpers';

describe('server-sent events', () => {
  const stream = 'event: a\ndata: one\n\n: comment\r\ndata: two\r\ndata: lines\r\n\r\ndata:three\n\n';
  const expected = [
    { event: 'a', data: 'one' },
    { event: undefined, data: 'two\nlines' },
    { event: undefined, data: 'three' },
  ];

  it('gives the same events however the stream is cut', () => {
    for (let size = 1; size <= stream.length; size++) {
      const p = new SSEParser();
      const out = [];
      for (let i = 0; i < stream.length; i += size) out.push(...p.push(stream.slice(i, i + size)));
      out.push(...p.flush());
      expect(out, `chunks of ${size}`).toEqual(expected);
    }
  });

  it('delivers a last event without a final blank line', () => {
    const p = new SSEParser();
    expect(p.push('data: tail')).toEqual([]);
    expect(p.flush()).toEqual([{ event: undefined, data: 'tail' }]);
  });

  it('keeps multi-byte characters intact across network chunks', async () => {
    const res = sse([{ data: 'žluťoučký 🚀 kůň' }], 40);
    const out = [];
    for await (const e of readSSE(res)) out.push(e.data);
    expect(out).toEqual(['žluťoučký 🚀 kůň']);
  });

  it('stops when aborted', async () => {
    const ac = new AbortController();
    const res = new Response(new ReadableStream({ start: (c) => c.enqueue(new TextEncoder().encode('data: 1\n\n')) }));
    const run = async () => {
      for await (const _ of readSSE(res, ac.signal)) ac.abort();
    };
    await expect(run()).rejects.toMatchObject({ name: 'AbortError' });
  });
});

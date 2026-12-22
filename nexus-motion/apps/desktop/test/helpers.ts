import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll } from 'vitest';

/** An empty folder that is removed after the tests of this file. */
export async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'nexus-test-'));
  afterAll(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

export const bytes = (...v: number[]) => new Uint8Array(v);

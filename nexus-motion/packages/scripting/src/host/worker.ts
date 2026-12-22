/**
 * Factory for sandbox workers. Bundlers (Vite, esbuild with the worker plugin) recognise the
 * `new Worker(new URL(..., import.meta.url))` pattern and emit the worker as its own chunk.
 */
export function createSandboxWorker(): Worker {
  return new Worker(new URL('../sandbox/sandboxWorker.ts', import.meta.url), { type: 'module', name: 'nexus-sandbox' });
}

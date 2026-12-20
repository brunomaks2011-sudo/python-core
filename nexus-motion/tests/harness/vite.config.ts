import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  root: r('.'),
  resolve: {
    alias: [{ find: /^@nexus\/(core|engine|scripting|ai)$/, replacement: r('../../packages/$1/src/index.ts') }],
  },
  server: { port: 5199, strictPort: false },
  logLevel: 'warn',
});

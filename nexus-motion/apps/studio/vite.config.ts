import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createAIMiddleware } from '../../packages/ai/src/node/server';

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

/**
 * Lets the web edition use AI services with keys from this computer's environment. The
 * requests are made by this process; the page never receives a key. See docs/AI_HUB.md.
 */
function aiServer(): Plugin {
  const middleware = () => {
    // earlier files win, real environment variables win over both
    for (const f of ['../../.env.local', '../../.env']) if (existsSync(r(f))) process.loadEnvFile(r(f));
    return createAIMiddleware();
  };
  return {
    name: 'nexus-ai-server',
    configureServer: (server) => void server.middlewares.use(middleware()),
    configurePreviewServer: (server) => void server.middlewares.use(middleware()),
  };
}

/**
 * Content-Security-Policy for production builds (the dev server needs inline scripts for
 * hot reload). Scripts only from the app itself; 'unsafe-eval' is required by the script
 * sandbox worker and by Monaco. The page may connect to any https address because AI
 * services and the user's own endpoint are chosen at run time; the desktop app replaces
 * this policy with a stricter one and sends AI requests through its main process.
 */
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-eval' blob:",
  "worker-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: nexus-asset: https:",
  "media-src 'self' data: blob: nexus-asset: https:",
  "font-src 'self' data: blob: nexus-asset:",
  "connect-src 'self' data: blob: nexus-asset: https: http://localhost:* http://127.0.0.1:*",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-src 'none'",
  "form-action 'none'",
].join('; ');

function csp(): Plugin {
  return {
    name: 'nexus-csp',
    apply: 'build',
    transformIndexHtml: (html) => html.replace('<head>', `<head>\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`),
  };
}

export default defineConfig({
  root: r('.'),
  base: './',
  plugins: [react(), csp(), aiServer()],
  resolve: {
    alias: [{ find: /^@nexus\/(core|engine|scripting|ai)$/, replacement: r('../../packages/$1/src/index.ts') }],
  },
  worker: { format: 'es' },
  // only a worker imports it, so the dev server would find it late and reload the page
  optimizeDeps: { include: ['sucrase'] },
  build: {
    outDir: 'dist',
    target: 'es2022',
    emptyOutDir: true,
    chunkSizeWarningLimit: 12000,
    sourcemap: false,
  },
  server: { port: 5173, strictPort: false },
});

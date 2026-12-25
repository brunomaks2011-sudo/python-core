import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createAIMiddleware } from '../../packages/ai/src/node/server';
import { licenses } from './licenses';
import { isSandboxFile, SANDBOX_POLICY, WEB_POLICY } from './policy';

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

/** The policies of policy.ts for production builds; hot reload needs inline scripts. */
function csp(): Plugin {
  return {
    name: 'nexus-csp',
    apply: 'build',
    transformIndexHtml: (html) => html.replace('<head>', `<head>\n    <meta http-equiv="Content-Security-Policy" content="${WEB_POLICY}" />`),
  };
}

/** The policy of the script sandbox comes with the file: from `vite preview`, or from hosts that read `_headers`. */
function sandboxPolicy(): Plugin {
  return {
    name: 'nexus-sandbox-policy',
    generateBundle: {
      order: 'post',
      handler(_, bundle) {
        const file = Object.keys(bundle).find((name) => isSandboxFile(`/${name}`));
        if (!file) return this.error('The script sandbox is missing from the build.');
        this.emitFile({ type: 'asset', fileName: '_headers', source: `/${file}\n  Content-Security-Policy: ${SANDBOX_POLICY}\n` });
      },
    },
    configurePreviewServer: (server) =>
      void server.middlewares.use((req, res, next) => {
        if (isSandboxFile(new URL(req.url ?? '/', 'http://x').pathname)) res.setHeader('content-security-policy', SANDBOX_POLICY);
        next();
      }),
  };
}

export default defineConfig({
  root: r('.'),
  base: './',
  plugins: [react(), csp(), sandboxPolicy(), aiServer(), licenses(r('.'))],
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
    reportCompressedSize: false,
    sourcemap: false,
  },
  server: { port: 5173, strictPort: false },
});

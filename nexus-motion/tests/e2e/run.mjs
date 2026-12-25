/**
 * End-to-end tests against the built studio in headless Chromium.
 *
 *   npm run e2e                      production build (rebuilt when sources are newer)
 *   npm run e2e -- --filter=graph    only tests whose "spec › name" contains the text
 *   npm run e2e -- --url=http://localhost:5173/   use a running dev server
 *   npm run e2e -- --shots           save screenshots to tests/e2e/output
 *   npm run e2e -- --warnings        also list what the browser warns about
 *   npm run e2e -- --workers=2       parallel pages (default 3)
 *
 * Needs Playwright with Chromium: `npm install --no-save playwright && npx playwright install chromium`.
 */
import path from 'node:path';
import { preview } from 'vite';
import { App } from './lib.mjs';
import { args, buildStudio, playwright, runSpecs, studio } from './runner.mjs';

/** Serve the production build with Vite, which adds the local AI endpoint the app looks for. */
async function serveBuild() {
  await buildStudio();
  const server = await preview({ root: studio, configFile: path.join(studio, 'vite.config.ts'), logLevel: 'warn', preview: { host: '127.0.0.1', port: 4310, strictPort: false, open: false } });
  return { url: server.resolvedUrls.local[0], close: () => server.close() };
}

const server = args.url ? { url: args.url, close() {} } : await serveBuild();
const launch = () =>
  playwright().chromium.launch({
    headless: !args.headed,
    args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'],
  });
const browser = await launch();

const ok = await runSpecs({
  folder: 'specs',
  workers: 3,
  async create({ shots, alone }) {
    const own = alone ? await launch() : null;
    const context = await (own ?? browser).newContext({ viewport: { width: 1600, height: 960 }, acceptDownloads: true });
    context.setDefaultTimeout(8000);
    const app = new App(await context.newPage(), { url: server.url, shots });
    app.close = () => (own ?? context).close();
    return app;
  },
});
await browser.close();
await server.close();
process.exit(ok ? 0 : 1);

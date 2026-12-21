/**
 * End-to-end tests against the built studio in headless Chromium.
 *
 *   npm run e2e                      production build (rebuilt when sources are newer)
 *   npm run e2e -- --filter=graph    only tests whose "spec › name" contains the text
 *   npm run e2e -- --url=http://localhost:5173/   use a running dev server
 *   npm run e2e -- --shots           save screenshots to tests/e2e/output
 *   npm run e2e -- --workers=2       parallel pages (default 3)
 *
 * Needs Playwright with Chromium: `npm i -D playwright && npx playwright install chromium`.
 */
import { existsSync, readdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build, preview } from 'vite';
import { App } from './lib.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const studio = path.join(root, 'apps/studio');
const args = Object.fromEntries(process.argv.slice(2).map((a) => (/^--([^=]+)(?:=(.*))?$/.exec(a) ?? []).slice(1)).map(([k, v]) => [k, v ?? true]));

let chromium;
try {
  ({ chromium } = createRequire(import.meta.url)('playwright'));
} catch {
  console.error('Playwright is not installed. Run: npm i -D playwright && npx playwright install chromium');
  process.exit(2);
}

/** Latest change of a file or of anything in a folder. */
const changed = (p) => {
  const st = statSync(p);
  if (!st.isDirectory()) return st.mtimeMs;
  return Math.max(0, ...readdirSync(p).filter((f) => f !== 'node_modules' && f !== 'test').map((f) => changed(path.join(p, f))));
};

/** Serve the production build with Vite, which adds the local AI endpoint the app looks for. */
async function serveBuild() {
  const out = path.join(studio, 'dist/index.html');
  const sources = ['apps/studio/src', 'apps/studio/index.html', 'apps/studio/vite.config.ts', 'packages', 'examples'].map((p) => path.join(root, p));
  if (!existsSync(out) || sources.some((p) => changed(p) > statSync(out).mtimeMs)) {
    console.log('Building the studio…');
    await build({ root: studio, configFile: path.join(studio, 'vite.config.ts'), logLevel: 'warn' });
  }
  const server = await preview({ root: studio, configFile: path.join(studio, 'vite.config.ts'), logLevel: 'warn', preview: { host: '127.0.0.1', port: 4310, strictPort: false, open: false } });
  return { url: server.resolvedUrls.local[0], close: () => server.close() };
}

const server = args.url ? { url: args.url, close() {} } : await serveBuild();

const queue = [];
for (const file of readdirSync(path.join(here, 'specs')).sort()) {
  if (!file.endsWith('.mjs')) continue;
  const spec = (await import(pathToFileURL(path.join(here, 'specs', file)).href)).default;
  for (const [name, fn] of Object.entries(spec.tests)) {
    const title = `${spec.name} › ${name}`;
    if (!args.filter || title.toLowerCase().includes(String(args.filter).toLowerCase())) queue.push({ title, fn });
  }
}

const browser = await chromium.launch({
  headless: !args.headed,
  args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'],
});
const shots = args.shots ? path.join(here, 'output') : null;
const total = queue.length;
const failures = [];
const started = Date.now();

async function worker() {
  for (let job = queue.shift(); job; job = queue.shift()) {
    const t0 = Date.now();
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 960 }, acceptDownloads: true });
    ctx.setDefaultTimeout(8000);
    const app = new App(await ctx.newPage(), { url: server.url, shots });
    try {
      await Promise.race([
        (async () => {
          await app.open();
          await job.fn(app);
          app.checkErrors();
        })(),
        new Promise((_, no) => setTimeout(() => no(new Error('test timed out after 60 s')), 60000)),
      ]);
      console.log(`  ✓ ${job.title} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
    } catch (err) {
      failures.push({ title: job.title, err, errors: app.errors });
      console.log(`  ✗ ${job.title} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
      if (shots) await app.shot(`FAILED ${job.title.replace(/[^\w]+/g, '-')}`).catch(() => {});
    } finally {
      await ctx.close().catch(() => {});
    }
  }
}

await Promise.all(Array.from({ length: Math.max(1, Number(args.workers) || 3) }, worker));
await browser.close();
await server.close();

for (const f of failures) {
  console.log(`\n✗ ${f.title}\n${f.err.stack ?? f.err}`);
  if (f.errors.length) console.log(`  console: ${f.errors.slice(0, 5).join('\n           ')}`);
}
console.log(`\n${total - failures.length}/${total} passed in ${((Date.now() - started) / 1000).toFixed(1)}s`);
process.exit(failures.length ? 1 : 0);

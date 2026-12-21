/**
 * End-to-end tests against the built studio in headless Chromium.
 *
 *   npm run e2e                      build output in apps/studio/dist (built if missing)
 *   npm run e2e -- --filter=graph    only tests whose "spec › name" contains the text
 *   npm run e2e -- --url=http://localhost:5173/   use a running dev server
 *   npm run e2e -- --shots           save screenshots to tests/e2e/output
 *   npm run e2e -- --workers=2       parallel pages (default 3)
 *
 * Needs Playwright with Chromium: `npm i -D playwright && npx playwright install chromium`.
 */
import { createServer } from 'node:http';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { App } from './lib.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const dist = path.join(root, 'apps/studio/dist');
const args = Object.fromEntries(process.argv.slice(2).map((a) => (/^--([^=]+)(?:=(.*))?$/.exec(a) ?? []).slice(1)).map(([k, v]) => [k, v ?? true]));

let chromium;
try {
  ({ chromium } = createRequire(import.meta.url)('playwright'));
} catch {
  console.error('Playwright is not installed. Run: npm i -D playwright && npx playwright install chromium');
  process.exit(2);
}

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ttf': 'font/ttf', '.woff': 'font/woff', '.woff2': 'font/woff2', '.wasm': 'application/wasm' };

function serve(dir) {
  const server = createServer((req, res) => {
    const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    let file = path.join(dir, path.normalize(rel));
    if (!file.startsWith(dir)) return void res.writeHead(403).end();
    if (existsSync(file) && statSync(file).isDirectory()) file = path.join(file, 'index.html');
    if (!existsSync(file)) return void res.writeHead(404).end();
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok({ url: `http://127.0.0.1:${server.address().port}/`, close: () => server.close() })));
}

if (!args.url && !existsSync(path.join(dist, 'index.html'))) {
  console.log('Building the studio…');
  execFileSync('npm', ['run', 'build:web'], { cwd: root, stdio: 'inherit' });
}
const server = args.url ? { url: args.url, close() {} } : await serve(dist);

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
server.close();

for (const f of failures) {
  console.log(`\n✗ ${f.title}\n${f.err.stack ?? f.err}`);
  if (f.errors.length) console.log(`  console: ${f.errors.slice(0, 5).join('\n           ')}`);
}
console.log(`\n${total - failures.length}/${total} passed in ${((Date.now() - started) / 1000).toFixed(1)}s`);
process.exit(failures.length ? 1 : 0);

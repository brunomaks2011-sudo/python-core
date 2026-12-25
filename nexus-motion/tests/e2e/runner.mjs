/** What the browser suite (run.mjs) and the desktop suite (desktop.mjs) have in common. */
import { existsSync, readdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';

export const here = path.dirname(fileURLToPath(import.meta.url));
export const root = path.resolve(here, '../..');
export const studio = path.join(root, 'apps/studio');

/** `--name=value` and `--name` from the command line. */
export const args = Object.fromEntries(process.argv.slice(2).map((a) => (/^--([^=]+)(?:=(.*))?$/.exec(a) ?? []).slice(1)).map(([k, v]) => [k, v ?? true]));

export function playwright() {
  try {
    return createRequire(import.meta.url)('playwright');
  } catch {
    console.error('Playwright is not installed. Run: npm install --no-save playwright && npx playwright install chromium');
    process.exit(2);
  }
}

/** Latest change of a file or of anything in a folder. */
const changed = (p) => {
  const st = statSync(p);
  if (!st.isDirectory()) return st.mtimeMs;
  return Math.max(0, ...readdirSync(p).filter((f) => !['node_modules', 'test', 'dist'].includes(f)).map((f) => changed(path.join(p, f))));
};

/** Production build of the studio, made again when a source is newer. */
export async function buildStudio() {
  const out = path.join(studio, 'dist/index.html');
  const sources = ['apps/studio/src', 'apps/studio/index.html', 'apps/studio/policy.ts', 'apps/studio/licenses.ts', 'apps/studio/vite.config.ts', 'packages', 'examples', 'plugins', 'docs'].map((p) => path.join(root, p));
  if (existsSync(out) && sources.every((p) => !existsSync(p) || changed(p) <= statSync(out).mtimeMs)) return;
  console.log('Building the studio…');
  await build({ root: studio, configFile: path.join(studio, 'vite.config.ts'), logLevel: 'warn' });
}

/**
 * Run every test of a folder whose "spec › name" contains --filter, some at a time.
 * `--filter="a|b"` takes those with either. The tests of a spec with `alone` get a browser of their own, because they harm it.
 */
export async function runSpecs({ folder, workers, timeout = 60_000, create }) {
  const queue = [];
  const wanted = String(args.filter ?? '').toLowerCase().split('|');
  for (const file of readdirSync(path.join(here, folder)).sort()) {
    if (!file.endsWith('.mjs')) continue;
    const spec = (await import(pathToFileURL(path.join(here, folder, file)).href)).default;
    for (const [name, fn] of Object.entries(spec.tests)) {
      const title = `${spec.name} › ${name}`;
      if (wanted.some((w) => title.toLowerCase().includes(w))) queue.push({ title, fn, alone: !!spec.alone });
    }
  }
  const shots = args.shots ? path.join(here, 'output') : null;
  const total = queue.length;
  const failures = [];
  const started = Date.now();
  const seconds = (t) => `${((Date.now() - t) / 1000).toFixed(1)}s`;

  async function worker() {
    for (let job = queue.shift(); job; job = queue.shift()) {
      const t0 = Date.now();
      let app;
      let timer;
      try {
        app = await create({ shots, alone: job.alone });
        await Promise.race([
          (async () => {
            await app.open();
            await job.fn(app);
            app.checkErrors();
          })(),
          new Promise((_, no) => (timer = setTimeout(() => no(new Error(`test timed out after ${timeout / 1000} s`)), timeout))),
        ]);
        console.log(`  ✓ ${job.title} (${seconds(t0)})`);
      } catch (err) {
        failures.push({ title: job.title, err, errors: app?.errors ?? [] });
        console.log(`  ✗ ${job.title} (${seconds(t0)})`);
        await app?.shot(`FAILED ${job.title.replace(/[^\w]+/g, '-')}`).catch(() => {});
      } finally {
        if (args.warnings) for (const w of new Set(app?.warnings)) console.log(`      ${w}`);
        clearTimeout(timer);
        await app?.close?.().catch(() => {});
      }
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Number(args.workers) || workers) }, worker));

  for (const f of failures) {
    console.log(`\n✗ ${f.title}\n${f.err.stack ?? f.err}`);
    if (f.errors.length) console.log(`  console: ${f.errors.slice(0, 5).join('\n           ')}`);
  }
  console.log(`\n${total - failures.length}/${total} passed in ${seconds(started)}`);
  return failures.length === 0;
}

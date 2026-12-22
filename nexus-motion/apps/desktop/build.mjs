/**
 * Bundles the main process and the preload script. Everything they need goes into these
 * two files, so the packaged app has no node_modules.
 */
import { copyFile, mkdir, readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build, context } from 'esbuild';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));

export async function buildDesktop({ watch = false, minify = !watch, onRebuild } = {}) {
  const { version } = JSON.parse(await readFile(here('package.json'), 'utf8'));
  await mkdir(here('dist'), { recursive: true });
  await copyFile(here('build/icon.png'), here('dist/icon.png'));
  const options = {
    absWorkingDir: here('.'),
    entryPoints: { main: here('src/main.ts'), preload: here('src/preload.ts') },
    outdir: here('dist'),
    outExtension: { '.js': '.cjs' },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    external: ['electron'],
    define: { __APP_VERSION__: JSON.stringify(version) },
    minify,
    sourcemap: watch ? 'inline' : false,
    legalComments: 'none',
    logLevel: 'warning',
    plugins: onRebuild ? [{ name: 'rebuilt', setup: (b) => void b.onEnd((r) => !r.errors.length && onRebuild()) }] : [],
  };
  if (!watch) return void (await build(options));
  const ctx = await context(options);
  await ctx.watch();
  return ctx;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await buildDesktop();

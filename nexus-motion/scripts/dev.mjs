/**
 * `npm run dev`: the desktop app with hot reload. Starts the development server of the
 * studio, bundles the main process and restarts the app when that code changes.
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { buildDesktop } from '../apps/desktop/build.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const electron = createRequire(new URL('../apps/desktop/package.json', import.meta.url))('electron');

const server = await createServer({ root: `${root}apps/studio`, configFile: `${root}apps/studio/vite.config.ts` });
await server.listen();
const url = server.resolvedUrls.local[0];
console.log(`\n  Studio: ${url} (opens in the desktop app)\n`);

let app = null;
let restarting = false;
let bundler = null;

function start() {
  // the sandbox of Chromium does not work for root, which is common in containers
  const flags = process.getuid?.() === 0 ? ['--no-sandbox'] : [];
  app = spawn(electron, [...flags, `${root}apps/desktop`, ...process.argv.slice(2)], { stdio: 'inherit', env: { ...process.env, NEXUS_DEV_URL: url } });
  app.on('exit', (code) => {
    if (restarting) {
      restarting = false;
      start();
    } else void stop(code ?? 0);
  });
}

async function stop(code) {
  await Promise.allSettled([bundler?.dispose(), server.close()]);
  process.exit(code);
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    if (app?.exitCode === null) app.kill();
    else void stop(0);
  });
}

bundler = await buildDesktop({
  watch: true,
  onRebuild: () => {
    if (!app) return start();
    restarting = true;
    app.kill();
  },
});

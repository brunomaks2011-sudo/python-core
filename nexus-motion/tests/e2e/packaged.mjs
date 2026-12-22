/**
 * Does a packaged app work? Starts the program that `npm run package` made, runs a scene
 * script in its window, looks at the picture, and closes it.
 *
 *   npm run package -- --dir
 *   node tests/e2e/packaged.mjs apps/desktop/release/linux-unpacked/nexus-motion
 *
 * Released programs refuse to be controlled (their Electron fuses are off), so this can
 * only do what is possible in the window. desktop.mjs tests the rest.
 */
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { App, near } from './lib.mjs';
import { playwright } from './runner.mjs';

const program = process.argv[2] && path.resolve(process.argv[2]);
if (!program || !existsSync(program)) {
  console.error('Usage: node tests/e2e/packaged.mjs <program>');
  process.exit(2);
}
if (process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
  const r = spawnSync('xvfb-run', ['-a', '-s', '-screen 0 1700x1050x24', process.execPath, fileURLToPath(import.meta.url), program], { stdio: 'inherit' });
  process.exit(r.status ?? 1);
}

const freePort = () =>
  new Promise((done) => {
    const s = createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => done(port));
    });
  });

const dir = mkdtempSync(path.join(tmpdir(), 'nexus-packaged-'));
const port = await freePort();
const flags = [`--remote-debugging-port=${port}`, ...(process.getuid?.() === 0 ? ['--no-sandbox'] : [])];
const child = spawn(program, flags, { env: { ...process.env, NEXUS_DATA_DIR: path.join(dir, 'data'), NEXUS_SOFTWARE_GL: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
let output = '';
child.stdout.on('data', (d) => (output += d));
child.stderr.on('data', (d) => (output += d));
const ended = new Promise((done) => child.once('exit', done));

async function firstPage() {
  const { chromium } = playwright();
  for (const end = Date.now() + 30000; Date.now() < end; ) {
    const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => null);
    const page = browser?.contexts()[0]?.pages()[0];
    if (page) return page;
    await browser?.close();
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('The app did not open a window');
}

let failed = null;
try {
  const app = new App(await firstPage(), {});
  await app.ready();
  assert.match(app.page.url(), /^app:\/\/studio\//);
  const { version, node } = await app.page.evaluate(() => ({ version: window.nexus.version, node: typeof window.require }));
  assert.match(version, /^\d+\.\d+\.\d+$/);
  assert.equal(node, 'undefined', 'the page has no access to Node');

  await app.page.keyboard.press('Escape');
  await app.page.click('[data-testid=code-editor] .view-lines', { timeout: 10000 });
  await app.page.keyboard.press('Control+a');
  await app.page.keyboard.insertText('scene.background("#000000");\nconst box = scene.create("rect", { name: "Box", x: 100, y: 180, width: 80, height: 80, fill: "#ff2040" });\nanimate(box, { x: 500, duration: 2, easing: "linear" });\n');
  await app.waitFor((s) => s.editor.comp().layers.map((l) => l.name).join() === 'Box', null, 'the script to run', 15000);
  await app.time(1);
  const [middle, start] = await app.sample([[300, 180], [100, 180]]);
  assert.ok(middle[0] > 230 && middle[1] < 60, `the box has moved to the middle (${middle})`);
  near(start[0], 0, 40, 'and away from its first place');
  app.checkErrors();
  // nothing to save: it closes without a question
  await app.studio((s) => s.projects.newProject({ skipConfirm: true }));
  await app.page.close();
  assert.equal(await Promise.race([ended, new Promise((r) => setTimeout(() => r('still running'), 10000))]), 0, 'it ends when its window is closed');
  assert.ok(existsSync(path.join(dir, 'data', 'state.json')), 'and remembers its window');
  console.log(`✓ ${path.basename(program)} ${version} works`);
} catch (e) {
  failed = e;
  console.error(`✗ ${path.basename(program)} does not work\n`, e, `\n${output.split('\n').slice(-20).join('\n')}`);
} finally {
  if (child.exitCode === null) child.kill('SIGKILL');
  await ended;
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(failed ? 1 : 0);

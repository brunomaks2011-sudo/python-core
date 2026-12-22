/**
 * End-to-end tests of the desktop app: the real Electron app with its main process, files
 * on disk, FFmpeg and AI requests. Only the native dialogs are answered by the tests.
 *
 *   npm run e2e:desktop                      build what is out of date, run everything
 *   npm run e2e:desktop -- --filter=render   some tests
 *   npm run e2e:desktop -- --shots           screenshots in tests/e2e/output
 *   npm run e2e:desktop -- --app=<program>   test a packaged app
 *
 * On Linux without a display it starts a virtual one (xvfb-run).
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDesktop } from '../../apps/desktop/build.mjs';
import { App } from './lib.mjs';
import { args, buildStudio, playwright, root, runSpecs } from './runner.mjs';

if (process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
  const r = spawnSync('xvfb-run', ['-a', '-s', '-screen 0 1700x1050x24', process.execPath, fileURLToPath(import.meta.url), ...process.argv.slice(2)], { stdio: 'inherit' });
  if (r.error) console.error('There is no display. Install xvfb to run these tests without one.');
  process.exit(r.status ?? 1);
}

const { _electron } = playwright();
const appDir = path.join(root, 'apps/desktop');
const program = args.app ? { executablePath: path.resolve(String(args.app)), args: [] } : { executablePath: createRequire(path.join(appDir, 'package.json'))('electron'), args: [appDir] };
// the sandbox of Chromium does not work for root, which is common in containers
if (process.getuid?.() === 0) program.args.unshift('--no-sandbox');

class DesktopApp extends App {
  /** A folder for the files of this test, and one for the data of the app. */
  dir = mkdtempSync(path.join(tmpdir(), 'nexus-desktop-'));
  data = path.join(this.dir, 'app-data');
  env = {};

  file(...parts) {
    return path.join(this.dir, ...parts);
  }

  open() {
    return this.launch();
  }

  /** Start the app; with files like from the file manager. */
  async launch(files = [], { ready = true } = {}) {
    const env = { ...process.env, NEXUS_DATA_DIR: this.data, NEXUS_SOFTWARE_GL: '1', ...this.env };
    this.electron = await _electron.launch({ executablePath: program.executablePath, args: [...program.args, ...files], env, timeout: 30000 });
    this.output = '';
    this.electron.process().stderr.on('data', (d) => (this.output += d));
    const page = await this.electron.firstWindow();
    page.setDefaultTimeout(8000);
    this.attach(page);
    if (ready) await this.ready();
    return this;
  }

  /** Run something in the main process. */
  main(fn, arg) {
    return this.electron.evaluate(fn, arg);
  }

  /**
   * Answers for the next native dialogs, in order: a path (null cancels) for file dialogs,
   * the number of a button for questions.
   */
  answer(...answers) {
    return this.main(({ dialog }, list) => {
      const g = globalThis;
      g.asked ??= [];
      g.answers = [...(g.answers ?? []), ...list];
      const reply = (kind, result) => async (...a) => {
        const o = a.at(-1);
        g.asked.push({ kind, title: o.title, message: o.message, path: o.defaultPath, buttons: o.buttons });
        if (!g.answers.length) throw new Error(`Unexpected dialog: ${o.message ?? o.title}`);
        return result(g.answers.shift());
      };
      dialog.showSaveDialog = reply('save', (p) => ({ canceled: p === null, filePath: p ?? '' }));
      dialog.showOpenDialog = reply('open', (p) => ({ canceled: p === null, filePaths: p === null ? [] : [p] }));
      dialog.showMessageBox = reply('question', (n) => ({ response: n, checkboxChecked: false }));
    }, answers);
  }

  /** The dialogs that were shown. */
  asked() {
    return this.main(() => globalThis.asked ?? []);
  }

  /** Close the window like a person does, and wait until the program has ended. */
  async quit() {
    const ended = new Promise((done) => this.electron.process().once('exit', done));
    await this.main(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
    return ended;
  }

  /** End the program without warning. */
  async kill() {
    const p = this.electron.process();
    const ended = new Promise((done) => p.once('exit', done));
    p.kill('SIGKILL');
    await ended;
  }

  async close() {
    const p = this.electron?.process();
    if (p && p.exitCode === null && p.signalCode === null) await this.kill();
    await rm(this.dir, { recursive: true, force: true, maxRetries: 5 });
  }
}

if (!args.app) await Promise.all([buildStudio(), buildDesktop()]);
const ok = await runSpecs({ folder: 'desktop-specs', workers: 2, create: async ({ shots }) => new DesktopApp(null, { shots }) });
process.exit(ok ? 0 : 1);

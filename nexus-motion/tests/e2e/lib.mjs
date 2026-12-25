/**
 * Helpers for driving the studio in a real browser. Tests act through the UI (mouse,
 * keyboard, menus) and check results through `window.studio`, the same state the panels
 * render from, plus pixels read back from the renderer.
 */
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

/** Browser noise that says nothing about the app. */
const IGNORED = [/GPU stall/, /GL Driver Message/, /React DevTools/, /\[vite\]/, /Automatic fallback to software WebGL/];

export class App {
  constructor(page, { url, shots }) {
    this.url = url;
    this.shots = shots;
    this.errors = [];
    this.warnings = [];
    this.allowed = [];
    if (page) this.attach(page);
  }

  attach(page) {
    this.page = page;
    page.on('console', (m) => {
      if (m.type() === 'error') this.errors.push(m.text());
      if (m.type() === 'warning') this.warnings.push(m.text().slice(0, 300));
    });
    page.on('pageerror', (e) => this.errors.push(`${e.message}\n${(e.stack ?? '').split('\n').slice(1, 4).join('\n')}`));
  }

  async open() {
    await this.page.goto(this.url, { waitUntil: 'load' });
    return this.start();
  }

  /** After the page was loaded: leave the welcome screen for the starter project behind it. */
  async start() {
    await this.ready();
    await this.studio((s) => s.ui.close('welcome'));
    return this;
  }

  /** Wait for the panels, the renderer and the first project. */
  async ready() {
    await this.page.waitForSelector('[data-ready]', { timeout: 30000 });
    await this.page.waitForFunction(() => window.studio?.started && window.studio.engine.engine, null, { timeout: 30000 });
  }

  /** Replace the starter project with an empty 1280×720, 30 fps, 4 s composition. */
  async blank({ width = 1280, height = 720, fps = 30, duration = 4 } = {}) {
    await this.studio((s, o) => s.projects.newProject({ ...o, skipConfirm: true }), { width, height, fps, duration });
    await this.settle();
  }

  /** Run `fn(studio, arg)` in the page. */
  studio(fn, arg) {
    return this.page.evaluate(([src, a]) => (0, eval)(`(${src})`)(window.studio, a), [fn.toString(), arg ?? null]);
  }

  async waitFor(fn, arg, what = 'condition', timeout = 8000) {
    const end = Date.now() + timeout;
    let last;
    while (Date.now() < end) {
      last = await this.studio(fn, arg);
      if (last) return last;
      await this.page.waitForTimeout(40);
    }
    throw new Error(`Timed out waiting for ${what} (last value: ${JSON.stringify(last)})`);
  }

  /** Let React commit and the renderer draw the current state. */
  async settle(frames = 3) {
    await this.page.evaluate(
      (n) =>
        new Promise((done) => {
          const tick = (i) => (i <= 0 ? done() : requestAnimationFrame(() => tick(i - 1)));
          tick(n);
        }),
      frames,
    );
  }

  allowErrors(...patterns) {
    this.allowed.push(...patterns);
  }

  checkErrors() {
    const bad = this.errors.filter((e) => ![...IGNORED, ...this.allowed].some((r) => r.test(e)));
    assert.deepEqual(bad, [], 'unexpected console errors');
  }

  async shot(name) {
    if (!this.shots) return;
    mkdirSync(this.shots, { recursive: true });
    await this.page.screenshot({ path: path.join(this.shots, `${name}.png`) });
  }

  /* --------------------------------------------------------- document state */

  layers() {
    return this.studio((s) => s.editor.comp().layers.map((l) => ({ id: l.id, name: l.name, type: l.type })));
  }

  async layer(name) {
    const l = await this.studio((s, n) => s.editor.comp().layers.find((x) => x.name === n) ?? null, name);
    assert.ok(l, `layer "${name}" exists`);
    return l;
  }

  async select(name) {
    const l = await this.layer(name);
    await this.studio((s, id) => s.editor.selectLayers([id]), l.id);
    await this.settle();
    return l;
  }

  async time(t) {
    await this.studio((s, v) => s.editor.setTime(v), t);
    await this.settle();
  }

  /** RGBA at composition coordinates, from an exact render of the current frame. */
  sample(points) {
    return this.page.evaluate(async (pts) => {
      const s = window.studio;
      const comp = s.editor.comp();
      const c = await s.engine.exactFrame(0);
      const out = document.createElement('canvas');
      out.width = c.width;
      out.height = c.height;
      const ctx = out.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(c, 0, 0);
      const k = c.width / comp.width;
      return pts.map(([x, y]) => [...ctx.getImageData(Math.min(c.width - 1, Math.round(x * k)), Math.min(c.height - 1, Math.round(y * k)), 1, 1).data]);
    }, points);
  }

  /** Share of sampled pixels that differ clearly from the composition background. */
  coverage() {
    return this.page.evaluate(async () => {
      const s = window.studio;
      const c = await s.engine.exactFrame(0);
      const out = document.createElement('canvas');
      out.width = 160;
      out.height = Math.round((160 * c.height) / c.width);
      const ctx = out.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(c, 0, 0, out.width, out.height);
      const d = ctx.getImageData(0, 0, out.width, out.height).data;
      const [r, g, b] = d;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - r) + Math.abs(d[i + 1] - g) + Math.abs(d[i + 2] - b) > 36) n++;
      return n / (d.length / 4);
    });
  }

  /** RGBA bytes of the current frame scaled down, to compare with `samePicture`. */
  async picture(width = 240) {
    const packed = await this.page.evaluate(async (w) => {
      const c = await window.studio.engine.exactFrame(0);
      const out = document.createElement('canvas');
      out.width = w;
      out.height = Math.round((w * c.height) / c.width);
      const ctx = out.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(c, 0, 0, out.width, out.height);
      const bytes = ctx.getImageData(0, 0, out.width, out.height).data;
      let text = '';
      for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768));
      return btoa(text);
    }, width);
    return new Uint8Array(Buffer.from(packed, 'base64'));
  }

  /* --------------------------------------------------------- pointer helpers */

  /** Page coordinates of a composition point in the viewer. */
  async toPage([x, y]) {
    const b = await this.page.locator('.viewer-stage').boundingBox();
    const comp = await this.studio((s) => ({ w: s.editor.comp().width, h: s.editor.comp().height }));
    return [b.x + (x / comp.w) * b.width, b.y + (y / comp.h) * b.height];
  }

  async drag(from, to, { steps = 8, modifiers = [] } = {}) {
    const m = this.page.mouse;
    await m.move(...from);
    for (const k of modifiers) await this.page.keyboard.down(k);
    await m.down();
    await m.move(...to, { steps });
    await m.up();
    for (const k of modifiers) await this.page.keyboard.up(k);
    await this.settle();
  }

  async dragInViewer(from, to, opts) {
    await this.drag(await this.toPage(from), await this.toPage(to), opts);
  }

  async clickInViewer(point, opts) {
    await this.page.mouse.click(...(await this.toPage(point)), opts);
    await this.settle();
  }

  /** Page coordinates of (time, row) in the timeline tracks. */
  async trackPoint(time, row, dy = 12) {
    const b = await this.page.locator('[data-testid=tracks]').boundingBox();
    const x = await this.timeX(time);
    return [x, b.y + row * 24 + dy];
  }

  async timeX(time) {
    const b = await this.page.locator('[data-testid=ruler]').boundingBox();
    const duration = await this.studio((s) => s.editor.comp().duration);
    // the fitted timeline maps [0, duration] to the ruler minus 12px padding each side
    return b.x + 12 + (time / duration) * (b.width - 24);
  }

  async menu(...labels) {
    const [first, ...rest] = labels;
    await this.page.click(`[data-menu=${first.toLowerCase()}]`);
    for (const label of rest) await this.page.locator('.menu .menu-item', { hasText: label }).first().click();
    await this.settle();
  }

  /** Left part of a layer's timeline row; `part` runs from 0 (top edge) to 1 (bottom edge). */
  async rowPoint(name, part = 0.5) {
    const b = await this.page.locator(`.tl-row.layer[data-layer="${(await this.layer(name)).id}"] .type-icon`).boundingBox();
    const row = await this.page.locator(`.tl-row.layer[data-layer="${(await this.layer(name)).id}"]`).boundingBox();
    return [b.x + b.width / 2, row.y + row.height * part];
  }

  /**
   * Drop files from the disk, or a link, like from another program. What the app does not
   * take, the browser does: it leaves the page.
   */
  async dropFrom({ files = [], link }, [x, y]) {
    const cdp = await this.page.context().newCDPSession(this.page);
    const data = { items: link ? [{ mimeType: 'text/uri-list', data: link }] : [], files, dragOperationsMask: 1 };
    for (const type of ['dragEnter', 'dragOver', 'drop']) await cdp.send('Input.dispatchDragEvent', { type, x, y, data });
    await cdp.detach();
  }

  /** End the process that draws for all pages of this browser, as a crash of the graphics driver does. */
  async crashGraphics() {
    const cdp = await this.page.context().browser().newBrowserCDPSession();
    await cdp.send('Browser.crashGpuProcess').catch(() => {});
  }

  /** The graphics driver was restarted `n` times, and everything was drawn again. */
  async graphicsBack(n = 1) {
    await this.waitFor((s, k) => s.engine.engine.restarts >= k && s.uiState().graphics === 'ok', n, 'the graphics driver');
    await this.settle();
  }

  /** Text of the toasts on screen. */
  toasts() {
    return this.page.locator('.toast').allInnerTexts();
  }

  panel(title) {
    return this.page.locator('.dv-tab', { hasText: title }).first().click();
  }

  /** Type a number into the first number field of a row: one that is dragged, or clicked to type. */
  async setNumber(row, value) {
    await row.locator('.num').first().click();
    await row.locator('.num input').fill(String(value));
    await this.page.keyboard.press('Enter');
  }

  /** Queue one job and render it; resolves with the downloaded file. */
  async render(settings, output) {
    const download = this.page.waitForEvent('download', { timeout: 45000 });
    const done = this.studio(
      async (s, [o, name]) => {
        const comp = s.editor.comp();
        const id = s.render.addJob(comp.id, { ...s.render.defaultSettings(comp.id), ...o }, name);
        await s.render.renderJob(id);
        return s.render.state().jobs[id];
      },
      [settings, output],
    );
    const job = await Promise.race([done, download.then(() => done)]);
    assert.equal(job.status, 'done', `render finished (${job.error ?? job.status})`);
    const file = await (await download).path();
    return { file, job, name: (await download).suggestedFilename() };
  }
}

export const near = (actual, expected, tolerance, message = 'value') =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${message}: expected ${expected} ± ${tolerance}, got ${actual}`);

export const nearAll = (actual, expected, tolerance, message = 'values') => {
  assert.equal(actual.length, expected.length, `${message}: length`);
  actual.forEach((v, i) => near(v, expected[i], tolerance, `${message}[${i}]`));
};

/** Two `picture()`s show the same thing; `share` of the channels may differ (edge pixels after resampling). */
export const samePicture = (a, b, message, share = 0.002) => {
  assert.equal(a.length, b.length, `${message}: size`);
  const off = a.reduce((n, v, i) => n + (Math.abs(v - b[i]) > 12 ? 1 : 0), 0);
  assert.ok(off <= a.length * share, `${message}: ${((off / a.length) * 100).toFixed(2)} % of the picture changed`);
};

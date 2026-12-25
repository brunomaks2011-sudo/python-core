/**
 * Makes the pictures of the README with the app itself:
 *
 *   npm run dev:web                                  in another terminal
 *   node docs/images/build.mjs [--url=http://localhost:5173/]
 *
 * Needs Playwright, like the browser tests.
 */
import { copyFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { App } from '../../tests/e2e/lib.mjs';

/** The window at this moment of the showreel, and this part of the film as an animation. */
const WINDOW = { time: 5.2, width: 1600, height: 1000 };
const FILM = { start: 4, end: 12, width: 480, height: 270, fps: 15 };

const file = (name) => fileURLToPath(new URL(name, import.meta.url));
const url = process.argv.find((a) => a.startsWith('--url='))?.slice(6) ?? 'http://localhost:5173/';
const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
try {
  const page = await browser.newPage({ viewport: { width: WINDOW.width, height: WINDOW.height }, deviceScaleFactor: 2 });
  const app = await new App(page, { url }).open();
  await app.studio((s) => s.projects.openShowreel());
  await app.time(WINDOW.time);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: file('studio.jpg'), type: 'jpeg', quality: 78 });
  const film = await app.render({ ...FILM, format: 'gif', includeAudio: false }, 'film.gif');
  copyFileSync(film.file, file('film.gif'));
  app.checkErrors();
  for (const name of ['studio.jpg', 'film.gif']) console.log(`Wrote ${file(name)} (${Math.round(statSync(file(name)).size / 1024)} KB)`);
} finally {
  await browser.close();
}

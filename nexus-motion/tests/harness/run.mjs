// Runs the engine harness in headless Chromium and writes screenshots + a JSON report.
// Usage: node tests/harness/run.mjs [outDir] [only]. Fails when an effect, an export or a sandbox does.
import { createServer } from 'vite';
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const { chromium } = createRequire(import.meta.url)('playwright');
const outDir = path.resolve(process.argv[2] ?? path.join(here, 'out'));
const only = process.argv[3] ?? '';
mkdirSync(outDir, { recursive: true });

const server = await createServer({ configFile: path.join(here, 'vite.config.ts') });
await server.listen();
const url = server.resolvedUrls.local[0];
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 1800, height: 1000 } });
const consoleLines = [];
page.on('console', (m) => {
  if (m.type() === 'error' || m.type() === 'warning') consoleLines.push(`[${m.type()}] ${m.text()}`);
});
page.on('pageerror', (e) => consoleLines.push(`[pageerror] ${e.message}`));
try {
  await page.goto(url + (only ? `?only=${only}` : ''));
  await page.waitForFunction(() => window.__done === true, null, { timeout: 300000 });
  const results = await page.evaluate(() => window.__results);
  results.console = consoleLines;
  writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(results, null, 2));
  const canvases = await page.$$('canvas[data-name]');
  for (const c of canvases) {
    const name = await c.getAttribute('data-name');
    const data = await c.evaluate((el) => el.toDataURL('image/png'));
    writeFileSync(path.join(outDir, `${name}.png`), Buffer.from(data.split(',')[1], 'base64'));
  }
  const summary = {
    scenes: Object.fromEntries(Object.entries(results.scenes).map(([k, v]) => [k, { ms: Math.round(v.ms), diagnostics: v.diagnostics }])),
    blends: results.blends,
    exports: Object.fromEntries(Object.entries(results.exports).map(([k, v]) => [k, typeof v === 'object' && v && 'bytes' in v ? `${v.bytes}B ${v.video ?? ''} ${v.audio ?? ''} ${v.warnings?.join('; ') ?? ''}`.trim() : v])),
    scripting: results.scripting,
    errors: results.errors,
    console: consoleLines.filter((l) => !l.includes('GPU stall')).map((l) => l.slice(0, 300)),
  };
  console.log(JSON.stringify(summary, null, 2));
  const bad = Object.entries(results.effects).filter(([, v]) => v.diag.length || !v.nonEmpty || v.consoleErrors?.length);
  console.log('effects with problems:', JSON.stringify(bad, null, 1));
  const failed = [
    ...results.errors,
    ...bad.map(([type]) => `effect ${type}`),
    ...Object.entries(results.exports).filter(([, v]) => v?.error).map(([format]) => `export ${format}`),
    ...Object.entries(results.scripting?.escapes ?? {}).filter(([, v]) => v === 'NOT BLOCKED').map(([name]) => `sandbox: ${name}`),
  ];
  for (const f of failed) console.error(`✗ ${f}`);
  if (failed.length) process.exitCode = 1;
} finally {
  await browser.close();
  await server.close();
}

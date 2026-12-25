/**
 * Builds the example projects from their scripts, with the app itself:
 *
 *   npm run dev:web                                  in another terminal
 *   node examples/projects/build.mjs [--url=http://localhost:5173/]
 *
 * Every scene script runs in its own composition, the macro puts them together, and the
 * result is what File ▸ Export Project File writes, without the indents. The scripts are the
 * source: change them, then build again. Needs Playwright, like the browser tests.
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { App } from '../../tests/e2e/lib.mjs';

const DIR = new URL('showreel/', import.meta.url);
const read = (name) => readFileSync(new URL(name, DIR), 'utf8');

/** The frame on the welcome screen: all scenes at once. */
const PICTURE = { time: 21.7, width: 640 };

/** The parts of the film in their order. */
export const scenes = () => readdirSync(DIR).filter((f) => /^\d\d .*\.js$/.test(f)).map((f) => f.slice(0, -3)).sort();

/** Make the project in the open studio. With `only`, just this scene. */
export async function buildShowreel(app, { only } = {}) {
  const names = scenes().filter((n) => !only || n.includes(only));
  const problems = await app.studio(
    async (s, { music, style, code, edit }) => {
      const problems = [];
      await s.projects.newProject({ name: 'Showreel', width: 1920, height: 1080, fps: 30, duration: 28, skipConfirm: true });
      const bytes = Uint8Array.from(atob(music), (c) => c.charCodeAt(0));
      const [sound] = await s.importFiles([new File([bytes], 'music.mp3', { type: 'audio/mpeg' })]);
      if (!sound) return ['The music was not imported'];
      const [film] = s.project().compositions;
      s.actions.renameItem(film.id, 'Showreel');
      for (const plugin of await s.plugins.tools.bundledPlugins()) if (code.some(([, source]) => source.includes(`"${plugin.manifest.id}/`))) await s.plugins.tools.addBundled(plugin);
      const module = s.actions.newScript('module', { name: 'Style', code: style, origin: 'template' }, { open: false });
      const comps = [];
      const scripts = [];
      for (const [name, source] of code) {
        const comp = s.actions.newComposition({ name, width: 1920, height: 1080, fps: 30, duration: 4, open: false });
        const script = s.actions.newScript('scene', { name, code: source, compositionId: comp, origin: 'template' }, { open: false });
        if (!(await s.scripts.runScene(script))) problems.push(`${name}: ${s.uiState().scripts[script]?.error?.message ?? 'did not run'}`);
        comps.push(comp);
        scripts.push(script);
      }
      if (edit) {
        s.editor.openComp(film.id);
        const macro = s.actions.newScript('macro', { name: 'Edit', code: edit, origin: 'template' }, { open: false });
        if (!(await s.scripts.runMacro(edit, { name: 'Edit', scriptId: macro }))) problems.push(`Edit: ${s.uiState().scripts[macro]?.error?.message ?? 'did not run'}`);
        scripts.push(macro);
      }
      s.actions.newFolder('Scenes', { items: comps });
      s.actions.newFolder('Scripts', { items: [module, ...scripts] });
      return problems;
    },
    { music: readFileSync(new URL('music.mp3', DIR)).toString('base64'), style: read('Style.js'), code: names.map((n) => [n, read(`${n}.js`)]), edit: only ? null : read('Edit.js') },
  );
  if (problems.length) throw new Error(problems.join('\n'));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const url = process.argv.find((a) => a.startsWith('--url='))?.slice(6) ?? 'http://localhost:5173/';
  const { chromium } = createRequire(import.meta.url)('playwright');
  const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  try {
    const page = await browser.newPage({ viewport: { width: 1600, height: 960 } });
    const app = await new App(page, { url }).open();
    await buildShowreel(app);
    app.checkErrors();
    const [download] = await Promise.all([page.waitForEvent('download'), app.studio((s) => s.projects.exportProjectFile())]);
    const write = (name, data) => {
      const target = fileURLToPath(new URL(name, import.meta.url));
      writeFileSync(target, data);
      console.log(`Wrote ${target} (${Math.round(statSync(target).size / 1024)} KB)`);
    };
    write('Showreel.nexus', JSON.stringify(JSON.parse(readFileSync(await download.path(), 'utf8'))));
    write('showreel.jpg', Buffer.from(await app.studio(async (s, { time, width }) => {
      s.editor.setTime(time);
      const picture = await s.engine.exactFrame(width * 2);
      const small = new OffscreenCanvas(width, Math.round((width * picture.height) / picture.width));
      small.getContext('2d').drawImage(picture, 0, 0, small.width, small.height);
      const bytes = new Uint8Array(await (await small.convertToBlob({ type: 'image/jpeg', quality: 0.86 })).arrayBuffer());
      return btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(''));
    }, PICTURE), 'base64'));
  } finally {
    await browser.close();
  }
}

/**
 * What people do with plugins: run their tools, make layers with their generators, install
 * plugins and write new ones. Every menu, panel and dropped file ends up here.
 */
import { generatorRegistry, uid, type PropValue } from '@nexus/core';
import { PLUGIN_CODE_LIMIT, type CommandKind, type PluginCommand, type PluginManifest, type PluginSource } from '@nexus/scripting';
import { platform } from '../platform';
import * as A from '../state/actions';
import { doc } from '../state/doc';
import { editor, useEditor } from '../state/editor';
import { ui, useUI } from '../state/ui';
import { layout } from './layout';
import { plugins, usePlugins } from './plugins';
import { runtime } from './runtime';
import { logLevel, scripts } from './scripts';

/** A command or preset of a plugin. */
export interface ToolRef {
  plugin: string;
  kind: CommandKind;
  key: string;
}

export interface Tool extends ToolRef {
  manifest: PluginManifest;
  tool: PluginCommand;
}

const TOOL_TIMEOUT_MS = 30_000;
/** Larger files would have to be copied into the sandbox. */
const MAX_FILE = 100_000_000;
/** More new layers than this are not selected. */
const MAX_SELECT = 500;
const MIME: Record<string, string> = { json: 'application/json', csv: 'text/csv', txt: 'text/plain', srt: 'application/x-subrip', vtt: 'text/vtt', css: 'text/css', js: 'text/javascript', svg: 'image/svg+xml', html: 'text/html', md: 'text/markdown' };

const quote = (s: string) => JSON.stringify(s);
const message = (e: unknown) => String((e as Error)?.message ?? e);

/* ------------------------------------------------------------------ tools */

/** Commands (or presets) of all plugins in use. */
export function allTools(kind: CommandKind): Tool[] {
  return usePlugins.getState().active.flatMap(({ manifest }) => manifest[kind].map((tool) => ({ plugin: manifest.id, kind, key: tool.key, manifest, tool })));
}

export function findTool(ref: ToolRef): Tool | undefined {
  return allTools(ref.kind).find((t) => t.plugin === ref.plugin && t.key === ref.key);
}

const extensionOf = (fileName: string) => fileName.split('.').pop()?.toLowerCase() ?? '';

/** Commands of a plugin that open files of a type. */
const openers = (m: PluginManifest, extension: string) => m.commands.filter((t) => t.file?.includes(extension));

/** The types of files that plugins open, also those that come with the app and were not added yet. */
export async function toolFileTypes(): Promise<string[]> {
  const manifests = [...usePlugins.getState().active, ...(await bundledPlugins().catch(() => []))].map((p) => p.manifest);
  return [...new Set(manifests.flatMap((m) => m.commands.flatMap((t) => t.file ?? [])))];
}

/** Open a file with the plugin that knows its type. False when there is none. */
export async function openWithTool(file: File): Promise<boolean> {
  const extension = extensionOf(file.name);
  const installed = allTools('commands').find((t) => t.tool.file?.includes(extension));
  if (installed) {
    await startTool(installed, file);
    return true;
  }
  const known = usePlugins.getState().copies.map((c) => c.manifest?.id);
  const other = (await bundledPlugins().catch(() => [])).find((p) => openers(p.manifest, extension).length && !known.includes(p.manifest.id));
  if (!other) return false;
  const m = other.manifest;
  if (!(await ui.confirm(`Add ${m.name}?`, `${file.name} is opened by the plugin ${m.name}, which comes with NEXUS MOTION. It adds ${contents(m)}.`, { confirmLabel: 'Add and Open' }))) return true;
  await plugins.install(other.source, m);
  scripts.runScenesWith([m.id]);
  await startTool({ plugin: m.id, kind: 'commands', key: openers(m, extension)[0].key }, file);
  return true;
}

/** Id of the command that starts a tool. */
export const toolCommand = (t: ToolRef) => `plugin.${t.plugin}/${t.kind}/${t.key}`;

/** A tool that asks for something first has "…" after its name, like any other command. */
export const toolLabel = (t: PluginCommand) => (t.params.length || t.file ? `${t.name}…` : t.name);

export const toolReady = (t: PluginCommand) => (t.needs === 'selection' ? useEditor.getState().selection.layers.length > 0 : t.needs === 'composition' ? !!editor.comp() : true);

/** Run a tool, after asking for the file and the settings it wants. */
export async function startTool(ref: ToolRef, file?: File): Promise<void> {
  const found = findTool(ref);
  if (!found) return;
  const { tool } = found;
  if (!toolReady(tool)) {
    ui.toast(tool.needs === 'selection' ? 'Select a layer first' : 'Open a composition first', 'warn', { detail: tool.needs === 'selection' ? `“${tool.name}” works on the selected layers.` : undefined });
    return;
  }
  if (tool.file && !file) {
    [file] = await platform.pickFiles(tool.file.map((x) => `.${x}`).join(','), false);
    if (!file) return;
  }
  if (tool.params.length) ui.open({ id: 'plugin-tool', plugin: ref.plugin, kind: ref.kind, key: ref.key, file });
  else await runTool(ref, {}, file);
}

/** Run a tool on the project: one undo step, or none when it changes nothing. */
export async function runTool(ref: ToolRef, params: Record<string, PropValue> = {}, file?: File): Promise<boolean> {
  const found = findTool(ref);
  if (!found) return false;
  const { manifest, tool } = found;
  if (file && file.size > MAX_FILE) {
    ui.toast(`${file.name} is too large for “${tool.name}”`, 'error');
    return false;
  }
  ui.status(`${tool.name}…`);
  const call = { plugin: ref.plugin, kind: ref.kind, key: ref.key, params, file: file && { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) } };
  const e = useEditor.getState();
  const context = { compId: e.compId, selection: e.selection.layers, time: editor.time() };
  const { res, logs } = await scripts.onProject((p, onLog) => runtime.runCommand(p, call, context, { onLog, timeoutMs: TOOL_TIMEOUT_MS }));
  const scriptId = usePlugins.getState().copies.find((c) => c.active && c.manifest?.id === ref.plugin)?.scriptId;
  for (const l of logs) ui.log(logLevel(l.level), l.text, manifest.name, { scriptId });
  if (!res.ok) {
    const { line, column } = res.error;
    ui.log('error', `${tool.name}: ${res.error.message}${line ? ` (line ${line})` : ''}`, manifest.name, { scriptId, line, column });
    ui.toast(`${tool.name}: ${res.error.message}`, 'error');
    ui.status('Ready');
    return false;
  }
  const before = new Set(editor.comp()?.layers.map((l) => l.id));
  const changed = scripts.applyProject(tool.name, res.value.project);
  const added = (changed && editor.comp()?.layers.filter((l) => !before.has(l.id) && !l.groupId).map((l) => l.id)) || [];
  if (added.length && added.length <= MAX_SELECT) editor.selectLayers(added);
  for (const f of res.value.files) {
    const where = await platform.saveOutput(f.bytes, f.name, MIME[f.name.split('.').pop()!.toLowerCase()] ?? 'application/octet-stream');
    if (where && !res.value.message) ui.toast(`Saved ${where}`, 'success');
  }
  if (res.value.message) ui.toast(res.value.message, 'success');
  ui.status(changed || res.value.files.length ? tool.name : `${tool.name}: nothing to change`);
  return true;
}

/* ------------------------------------------------------------------ generators */

/** A name that no script has yet. */
function freeName(name: string): string {
  const taken = new Set(doc.project.scripts.map((s) => s.name));
  for (let n = 1; ; n++) if (!taken.has(n > 1 ? `${name} ${n}` : name)) return n > 1 ? `${name} ${n}` : name;
}

/**
 * Make layers with a generator. They come from a small live scene script, so its settings
 * are in the Properties panel and the code is there to go on with.
 */
export async function insertGenerator(type: string): Promise<string | null> {
  const g = generatorRegistry.get(type);
  const comp = editor.comp();
  if (!g || !comp) return null;
  const plugin = usePlugins.getState().active.find((p) => p.manifest.id === g.plugin)?.manifest.name ?? g.plugin;
  const name = freeName(g.name);
  const variable = type.slice(type.lastIndexOf('/') + 1).replace(/[^\w$]/g, '_');
  const joins = uid('insert');
  const code = `// Made with the plugin ${plugin}. The settings are in the Properties panel.
const ${variable} = scene.create(${quote(type)}, { ...controls(${quote(type)}), name: ${quote(name)} });
`;
  const id = A.newScript('scene', { name, code, compositionId: comp.id }, { merge: joins, label: `Add ${g.name}`, open: false });
  if (!(await scripts.runScene(id, { live: true, joins }))) {
    ui.toast(`${g.name}: ${useUI.getState().scripts[id]?.error?.message ?? 'could not be made'}`, 'error');
    return null;
  }
  const layer = editor.comp()?.layers.find((l) => l.script?.scriptId === id && !l.groupId);
  if (layer) editor.selectLayers([layer.id]);
  return id;
}

/* ------------------------------------------------------------------ installing */

const PLUGIN_FILES = '.js,.mjs,.ts';
export const isCodeFile = (name: string) => /\.(m?js|ts)$/i.test(name);

const count = (n: number, one: string, many = `${one}s`) => (n ? [`${n} ${n === 1 ? one : many}`] : []);

/** "2 effects, 1 tool and 3 easings" */
export function contents(m: PluginManifest): string {
  const parts = [
    ...count(m.generators.length, 'layer generator'),
    ...count(m.effects.length, 'effect'),
    ...count(m.commands.length, 'tool'),
    ...count(m.presets.length, 'animation preset'),
    ...count(m.easings.length, 'easing'),
    ...count(m.functions.length, 'expression function'),
  ];
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : (parts[0] ?? 'nothing yet');
}

/** Install a plugin for every project, after asking. */
export async function installPlugin(source: PluginSource, name: string): Promise<boolean> {
  const res = source.code.length > PLUGIN_CODE_LIMIT ? null : await plugins.inspect(source, name);
  if (!res?.ok) {
    ui.toast(`${name} could not be installed`, 'error', { detail: res ? `${res.error.message}${res.error.line ? ` (line ${res.error.line})` : ''}` : `It is larger than ${PLUGIN_CODE_LIMIT / 1e6} MB` });
    return false;
  }
  const m = res.value;
  const old = plugins.installed(m.id);
  const about = [
    `${m.name} ${m.version}${m.author ? ` by ${m.author}` : ''} adds ${contents(m)}.`,
    ...(m.description ? [m.description] : []),
    ...(old ? [`It takes the place of version ${old.version}.`] : []),
    'Plugins run in a sandbox. They cannot read your files or keys, and they cannot use the internet.',
  ];
  if (!(await ui.confirm(old ? `Replace ${old.name}?` : `Install ${m.name}?`, about.join('\n\n'), { confirmLabel: old ? 'Replace' : 'Install' }))) return false;
  await keep(source, m);
  return true;
}

async function keep(source: PluginSource, m: PluginManifest): Promise<void> {
  await plugins.install(source, m);
  scripts.runScenesWith([m.id]);
  ui.toast(`${m.name} is installed`, 'success', { detail: `It adds ${contents(m)}.`, action: layout.isVisible('plugins') ? undefined : { label: 'Show', run: () => layout.show('plugins') } });
}

/** Install from files, chosen here unless they were dropped on the window. */
export async function installPluginFiles(files?: File[]): Promise<void> {
  for (const f of files ?? (await platform.pickFiles(PLUGIN_FILES, true))) {
    if (f.size > PLUGIN_CODE_LIMIT) ui.toast(`${f.name} is too large for a plugin`, 'error');
    else await installPlugin({ code: await f.text(), language: /\.ts$/i.test(f.name) ? 'typescript' : 'javascript' }, f.name);
  }
}

export async function removePlugin(m: PluginManifest): Promise<void> {
  if (await ui.confirm(`Remove ${m.name}?`, 'Projects that use it keep the copy that was saved with them.', { confirmLabel: 'Remove', danger: true })) await plugins.remove(m.id);
}

export async function savePluginFile(source: PluginSource, id: string): Promise<void> {
  const name = `${id}.${source.language === 'typescript' ? 'ts' : 'js'}`;
  const where = await platform.saveOutput(new Blob([source.code], { type: 'text/javascript' }), name, 'text/javascript');
  if (where) ui.toast(`Saved ${where}`, 'success');
}

/* ------------------------------------------------------------------ bundled plugins */

export interface BundledPlugin {
  source: PluginSource;
  manifest: PluginManifest;
}

const files = import.meta.glob<string>('../../../../plugins/*.js', { query: '?raw', import: 'default' });
let bundled: Promise<BundledPlugin[]> | null = null;

/** Plugins that come with the app (the plugins folder of the repository). They are not installed by themselves. */
export function bundledPlugins(): Promise<BundledPlugin[]> {
  bundled ??= Promise.all(
    Object.entries(files).map(async ([path, load]) => {
      const source: PluginSource = { code: await load(), language: 'javascript' };
      const res = await plugins.inspect(source, path.split('/').pop()!);
      if (!res.ok) throw new Error(`${path}: ${res.error.message}`);
      return { source, manifest: res.value };
    }),
  ).then((list) => list.sort((a, b) => a.manifest.name.localeCompare(b.manifest.name)));
  bundled.catch((e) => {
    bundled = null;
    ui.log('error', message(e), 'plugins');
  });
  return bundled;
}

export const addBundled = (p: BundledPlugin) => keep(p.source, p.manifest);

/* ------------------------------------------------------------------ writing plugins */

/** Work on an installed or carried plugin: its code becomes a script of this project, which is used instead. */
export function editPlugin(source: PluginSource, m: PluginManifest): void {
  const open = usePlugins.getState().copies.find((c) => c.from === 'script' && c.manifest?.id === m.id)?.scriptId;
  if (open) editor.openTab(open);
  else A.newScript('plugin', { name: m.name, code: source.code, language: source.language });
  layout.show('code');
}

export function newPlugin(): void {
  A.newScript('plugin');
  layout.show('code');
}

/** Turn the code of a custom shader effect into a plugin, so that it can be used by name everywhere. */
export async function effectToPlugin(name: string, glsl: string): Promise<void> {
  const answer = (await ui.prompt('Save effect as plugin', 'Name of the effect', name))?.trim();
  if (!answer) return;
  const words = answer.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
  const slug = words.join('-').replace(/^[^a-z]+/, '') || 'effect';
  const key = slug.replace(/-(\w)/g, (_, c: string) => c.toUpperCase());
  const shader = glsl.trim().replace(/[\\`]|\$(?=\{)/g, '\\$&');
  A.newScript('plugin', {
    name: answer,
    code: `export default definePlugin({
  id: ${quote(`my.${slug}`)},
  name: ${quote(answer)},
  version: "1.0.0",
  effects: {
    ${key}: {
      name: ${quote(answer)},
      category: "Plugins",
      glsl: \`
${shader}\`,
    },
  },
});
`,
  });
  layout.show('code');
  ui.toast(`${answer} is in Effects & Presets now`, 'success', { detail: 'Install it to have it in every project.' });
}

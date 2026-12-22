/**
 * Plugins: which ones there are, which copy of each is in use, and registering what they
 * add. Their code only ever runs in the sandbox (see packages/scripting/src/plugins.ts).
 *
 * A plugin comes from one of three places. A script of kind "plugin" in the open project is
 * being worked on, so it always wins. Otherwise the newer of two copies is used: the one
 * installed on this computer, and the one the project carries. Saved projects carry a copy
 * of every plugin they use, so that they look the same on other computers.
 */
import { create } from 'zustand';
import type { CarriedPlugin, Project, Script } from '@nexus/core';
import { compileUserShader, registerEffectImpl, shaderEffect } from '@nexus/engine';
import {
  compareVersions,
  expressionSites,
  PLUGIN_API,
  pluginType,
  registerPluginTypes,
  type ActivePlugin,
  type PluginManifest,
  type PluginSource,
  type RunResult,
  type ScriptDiagnostic,
} from '@nexus/scripting';
import { platform } from '../platform';
import { doc, useDoc } from '../state/doc';
import { ui } from '../state/ui';
import { runtime } from './runtime';

/** One copy of a plugin. There can be several of the same plugin, of which one is in use. */
export interface PluginCopy extends PluginSource {
  /** Different for every copy. */
  key: string;
  from: 'script' | 'library' | 'project';
  name: string;
  /** The script it is written in. */
  scriptId?: string;
  /** Switched off copies stay installed, but nothing of them is available. */
  enabled: boolean;
  /** Null when the code does not work. */
  manifest: PluginManifest | null;
  error: ScriptDiagnostic | null;
  /** This copy is the one in use. */
  active: boolean;
}

interface PluginState {
  copies: PluginCopy[];
  active: ActivePlugin[];
  /** Grows whenever something that plugins add has changed. */
  version: number;
}

/** What is kept for an installed plugin. The manifest saves running its code at every start. */
interface Installed extends PluginSource {
  enabled: boolean;
  manifest: PluginManifest;
  /** Version of the manifest format. */
  api: number;
}

type Found = Omit<PluginCopy, 'manifest' | 'error' | 'active'> & { known?: PluginManifest };

const SETTING = 'plugins';
const TYPING_PAUSE_MS = 300;
const MAX_REMEMBERED = 60;

export const usePlugins = create<PluginState>(() => ({ copies: [], active: [], version: 0 }));

const pluginScripts = (p: Project): Script[] => p.scripts.filter((s) => s.kind === 'plugin');
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Does this code name the plugin, as in "studio.hud/ring" or "plugin:studio.hud"? */
export const mentionsPlugin = (code: string, id: string) => new RegExp(`["'\`](plugin:)?${escape(id)}(/|["'\`])`).test(code);

/** Is there anything in the project that needs this plugin? */
export function usesPlugin(project: Project, m: PluginManifest): boolean {
  if (project.scripts.some((s) => mentionsPlugin(s.code, m.id))) return true;
  const calls = m.functions.length ? new RegExp(`(?<![\\w$.])(${m.functions.map(escape).join('|')})\\s*\\(`) : null;
  return project.compositions.some((c) => c.layers.some((l) => l.effects.some((e) => e.type.startsWith(`${m.id}/`))) || (!!calls && expressionSites(c).some((x) => calls.test(x.code))));
}

const carried = (p: ActivePlugin): CarriedPlugin => ({ name: p.manifest.name, version: p.manifest.version, language: p.language, code: p.code });

/** Make effects, generators and easings known to the renderer and the panels. */
function register(m: PluginManifest): () => void {
  const undo = [registerPluginTypes(m), ...m.effects.map((e) => registerEffectImpl(pluginType(m.id, e.key), shaderEffect(e)))];
  return () => undo.forEach((fn) => fn());
}

/** The first mistake in the shaders of a plugin, at its place in the plugin's code. */
export function shaderMistake(code: string, m: PluginManifest): ScriptDiagnostic | null {
  for (const e of m.effects) {
    for (const [i, pass] of e.passes.entries()) {
      const [d] = compileUserShader(pass, 'effect').diagnostics;
      if (!d) continue;
      // shaders that are put together by code cannot be found in it
      const at = code.indexOf(pass);
      return { message: `effects.${e.key}${e.passes.length > 1 ? `, pass ${i + 1}` : ''}: ${d.message}`, line: at >= 0 && d.line ? code.slice(0, at).split('\n').length + d.line - 1 : undefined };
    }
  }
  return null;
}

class PluginService {
  private library: Installed[] = [];
  /** Results of reading code, so that nothing is read twice. */
  private results = new Map<string, Promise<RunResult<PluginManifest>>>();
  private inUse = new Map<string, { plugin: ActivePlugin; undo: () => void }>();
  /** The last version of each plugin script that worked: it stays in use while the next one is typed. */
  private worked = new Map<string, ActivePlugin>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private updating: Promise<void> | null = null;
  private turn = 0;

  /** Load what is installed, and follow the open project from now on. */
  async start(): Promise<void> {
    this.library = await this.stored();
    useDoc.subscribe((s, prev) => this.follow(s.project, prev.project));
    await this.update();
  }

  /* ------------------------------------------------------------ what is there */

  private follow(now: Project, before: Project): void {
    if (now.scripts === before.scripts && now.plugins === before.plugins) return;
    const [a, b] = [pluginScripts(before), pluginScripts(now)];
    const samePlugins = now.plugins === before.plugins && a.length === b.length;
    if (samePlugins && a.every((s, i) => s === b[i])) return;
    // code that is being typed is read when there is a pause
    if (samePlugins && now.id === before.id && a.every((s, i) => s.id === b[i].id)) {
      if (this.timer) clearTimeout(this.timer);
      this.timer = setTimeout(() => void this.update(), TYPING_PAUSE_MS);
    } else void this.update();
  }

  /** Resolves when the plugins of the open project are in use, with their current code. */
  async ready(): Promise<void> {
    if (this.timer) void this.update();
    while (this.updating) await this.updating;
  }

  /** Read what a project carries before it is opened, so that it looks right from the first frame. */
  async prepare(project: Project): Promise<void> {
    await Promise.all(this.find(project).map((f) => this.read(f)));
  }

  /** All copies, in the order in which they are preferred. */
  private find(project: Project): Found[] {
    return [
      ...pluginScripts(project).map<Found>((s) => ({ key: `script:${s.id}`, from: 'script', name: s.name, scriptId: s.id, enabled: true, code: s.code, language: s.language })),
      ...this.library.map<Found>((p) => ({ key: `library:${p.manifest.id}`, from: 'library', name: p.manifest.name, enabled: p.enabled, code: p.code, language: p.language, known: p.api === PLUGIN_API ? p.manifest : undefined })),
      ...Object.entries(project.plugins ?? {}).map<Found>(([id, p]) => ({ key: `project:${id}`, from: 'project', name: p.name, enabled: true, code: p.code, language: p.language })),
    ];
  }

  private read(source: PluginSource & { name: string; known?: PluginManifest }): Promise<RunResult<PluginManifest>> {
    if (source.known) return Promise.resolve({ ok: true, value: source.known, logs: [], durationMs: 0 });
    const key = JSON.stringify([source.name, source.language, source.code]);
    let result = this.results.get(key);
    if (!result) {
      result = runtime.readPlugin(source, source.name, { onLog: (l) => ui.log(l.level, l.text, source.name) });
      this.results.set(key, result);
      if (this.results.size > MAX_REMEMBERED) this.results.delete(this.results.keys().next().value!);
    }
    return result;
  }

  private update(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const turn = ++this.turn;
    const updating: Promise<void> = this.choose(turn).finally(() => {
      if (this.updating === updating) this.updating = null;
    });
    return (this.updating = updating);
  }

  /** Read every copy, pick the one to use of each plugin, and register the differences. */
  private async choose(turn: number): Promise<void> {
    const found = this.find(doc.project);
    for (const f of found) if (f.scriptId) ui.setScript(f.scriptId, { running: true });
    const results = await Promise.all(found.map((f) => (f.scriptId ? this.check(f, f.name) : this.read(f))));
    if (turn !== this.turn) return; // there is a newer update

    const copies: PluginCopy[] = [];
    const chosen = new Map<string, { copy: PluginCopy; plugin: ActivePlugin }>();
    found.forEach(({ known: _known, ...f }, i) => {
      const r = results[i];
      const copy: PluginCopy = { ...f, manifest: r.ok ? r.value : null, error: r.ok ? null : r.error, active: false };
      copies.push(copy);
      const script = f.from === 'script' ? f.name : undefined;
      let plugin = r.ok ? this.sameAsBefore({ code: f.code, language: f.language, manifest: r.value, script }) : undefined;
      if (f.scriptId) {
        if (plugin) this.worked.set(f.scriptId, plugin);
        else plugin = this.worked.get(f.scriptId);
      }
      if (plugin && f.enabled) {
        const other = chosen.get(plugin.manifest.id);
        if (!other) chosen.set(plugin.manifest.id, { copy, plugin });
        else if (f.from === 'script' && other.copy.from === 'script') copy.error ??= { message: `The plugin script ${JSON.stringify(other.copy.name)} has the id ${JSON.stringify(plugin.manifest.id)} already` };
        else if (other.copy.from !== 'script' && compareVersions(plugin.manifest.version, other.plugin.manifest.version) > 0) chosen.set(plugin.manifest.id, { copy, plugin });
      }
      if (f.scriptId) ui.setScript(f.scriptId, { running: false, ok: !copy.error, error: copy.error, durationMs: r.durationMs, lastRun: Date.now() });
    });
    for (const { copy } of chosen.values()) copy.active = true;
    for (const id of [...this.worked.keys()]) if (!found.some((f) => f.scriptId === id)) this.worked.delete(id);

    let changed = false;
    for (const [id, x] of [...this.inUse]) {
      if (chosen.get(id)?.plugin === x.plugin) continue;
      x.undo();
      this.inUse.delete(id);
      changed = true;
    }
    for (const [id, { plugin }] of chosen) {
      if (this.inUse.has(id)) continue;
      this.inUse.set(id, { plugin, undo: register(plugin.manifest) });
      changed = true;
    }
    if (!changed) {
      usePlugins.setState({ copies });
      return;
    }
    const active = [...chosen.values()].map((c) => c.plugin);
    runtime.setPlugins(active);
    usePlugins.setState((s) => ({ copies, active, version: s.version + 1 }));
  }

  /** The object that is in use for the same code: others tell by it that nothing changed. */
  private sameAsBefore(p: ActivePlugin): ActivePlugin {
    const old = this.inUse.get(p.manifest.id)?.plugin;
    return old && old.code === p.code && old.language === p.language && old.script === p.script ? old : p;
  }

  /** Id of the plugin that is written in a script. */
  idOf(scriptId: string): string | undefined {
    return this.worked.get(scriptId)?.manifest.id;
  }

  /* ------------------------------------------------------------ projects */

  /** The project as it is stored: with a copy of every plugin in use that it needs. */
  packed(project: Project): Project {
    const { active, copies } = usePlugins.getState();
    const plugins: Record<string, CarriedPlugin> = {};
    for (const p of active) if (p.script === undefined && usesPlugin(project, p.manifest)) plugins[p.manifest.id] = carried(p);
    // what does not work here may work elsewhere
    for (const [id, p] of Object.entries(project.plugins ?? {})) if (!plugins[id] && copies.some((c) => c.key === `project:${id}` && !c.manifest)) plugins[id] = p;
    return { ...project, plugins };
  }

  /* ------------------------------------------------------------ this computer */

  private async stored(): Promise<Installed[]> {
    const list = await platform.getSetting<Installed[]>(SETTING).catch(() => undefined);
    return Array.isArray(list) ? list.filter((p) => typeof p?.code === 'string' && typeof p.manifest?.id === 'string') : [];
  }

  /** Change what is installed, starting from what is stored: another window may have changed it. */
  private async change(edit: (list: Installed[]) => Installed[]): Promise<void> {
    this.library = edit(await this.stored());
    await platform.setSetting(SETTING, this.library);
    if ((await this.stored()).length !== this.library.length) ui.toast('There is no room to keep the plugin', 'warn', { detail: 'It works until this window is closed. Remove other plugins or projects from this browser to make room.' });
    await this.update();
  }

  /** Is this plugin installed, and which version? */
  installed(id: string): PluginManifest | undefined {
    return this.library.find((p) => p.manifest.id === id)?.manifest;
  }

  /** Find out what code would add, without installing it. */
  inspect(source: PluginSource, name: string): Promise<RunResult<PluginManifest>> {
    return this.read({ ...source, name });
  }

  /** The same for code that is being written: mistakes in its shaders count as well. */
  async check(source: PluginSource, name: string): Promise<RunResult<PluginManifest>> {
    const r = await this.inspect(source, name);
    const mistake = r.ok ? shaderMistake(source.code, r.value) : null;
    return mistake ? { ok: false, error: mistake, logs: r.logs, durationMs: r.durationMs } : r;
  }

  /** Keep a plugin for every project, in place of another version of it. */
  async install(source: PluginSource, manifest: PluginManifest): Promise<void> {
    await this.change((list) => [...list.filter((p) => p.manifest.id !== manifest.id), { code: source.code, language: source.language, manifest, enabled: true, api: PLUGIN_API }]);
  }

  async setEnabled(id: string, enabled: boolean): Promise<void> {
    if (!enabled) this.keepForProject(id);
    await this.change((list) => list.map((p) => (p.manifest.id === id ? { ...p, enabled } : p)));
  }

  async remove(id: string): Promise<void> {
    this.keepForProject(id);
    await this.change((list) => list.filter((p) => p.manifest.id !== id));
  }

  /** The open project goes on working without the installed copy. */
  private keepForProject(id: string): void {
    const p = this.inUse.get(id)?.plugin;
    if (!p || p.script !== undefined || !usesPlugin(doc.project, p.manifest)) return;
    if (doc.project.plugins?.[id]?.code === p.code) return;
    doc.apply(`Keep ${p.manifest.name}`, (project) => {
      project.plugins = { ...project.plugins, [id]: carried(p) };
    });
  }
}

export const plugins = new PluginService();

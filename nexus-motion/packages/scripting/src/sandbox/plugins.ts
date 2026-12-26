/**
 * Plugins inside the sandbox. A plugin is one script that exports its definition:
 *
 *   export default definePlugin({
 *     id: "studio.hud",
 *     name: "HUD Kit",
 *     generators: { ring: { params: { radius: 200 }, create(scene, { radius }) { … } } },
 *     commands: { stagger: { needs: "selection", run({ selection, params }) { … } } },
 *   });
 *
 * Its functions stay in here: other code reaches them through a PluginSet. A module runs
 * once per sandbox, the first time something needs it.
 */
import { generatorRegistry, sampleEasing, type EasingFn, type GeneratorDescriptor } from '@nexus/core';
import { registerPluginTypes, type ActivePlugin, type CommandKind, type PluginSource } from '../plugins';
import { compileBody, diagnose, safeName, transpile, type PluginModules } from './compile';
import { ExpressionEngine } from './expressions';
import { createHelpers } from './helpers';
import { describe, plain, ScriptError } from './values';

type Fn = (...args: never[]) => unknown;
type Part = Record<string, unknown>;
type Definition = Part & Partial<Record<'commands' | 'presets' | 'generators' | 'expressions' | 'easings', Record<string, Part>>>;

interface Loaded {
  definition: Definition;
  exports: Record<string, unknown>;
  reseed(key: string): void;
}

/** What scripts can call while a plugin's code runs for them. */
export interface PluginHost {
  animate: Fn;
  timeline: Fn;
  audio: Fn;
  physics: Fn;
}

export interface Generator {
  descriptor: GeneratorDescriptor;
  /** Make the layers. `key` tells apart what is made with random numbers. */
  create(scene: unknown, params: unknown, key: string): void;
}

const sourceName = (p: ActivePlugin) => p.script ?? p.manifest.name;
const isObject = (v: unknown): v is Part => !!v && typeof v === 'object' && !Array.isArray(v);

function evaluate(source: PluginSource, name: string, globals: Record<string, unknown>): Record<string, unknown> {
  const js = transpile(source.code, source.language, name);
  const fn = compileBody(js, ['require', 'module', 'exports', ...Object.keys(globals)], name);
  const module = { exports: {} as Record<string, unknown> };
  const noImports = (from: string) => {
    throw new ScriptError(`import ${describe(from)}: a plugin is a single file and cannot import others`);
  };
  fn(noImports, module, module.exports, ...Object.values(globals));
  return module.exports;
}

function load(source: PluginSource, name: string, globals: Record<string, unknown>): Loaded {
  const { helpers, reseed } = createHelpers(name);
  let defined: unknown;
  const exports = evaluate(source, name, { ...helpers, ...globals, definePlugin: (d: unknown) => (defined = d) });
  const definition = exports.default ?? defined ?? exports;
  if (!isObject(definition)) throw new ScriptError('A plugin exports its definition: export default definePlugin({ id: "…", name: "…" })');
  return { definition, exports, reseed };
}

const ENTRY: Record<CommandKind | 'generators', string> = { commands: 'run', presets: 'run', generators: 'create' };

/** Run a plugin's module and describe it as plain data (see readManifest). */
export function describePlugin(source: PluginSource, name: string, console: unknown): unknown {
  try {
    const none = (what: string) => () => {
      throw new ScriptError(`${what}() works inside create() and run() only`);
    };
    const { definition } = load(source, name, { animate: none('animate'), timeline: none('timeline'), audio: none('audio'), console });
    for (const [kind, fn] of Object.entries(ENTRY)) {
      for (const [key, part] of Object.entries(definition[kind as CommandKind] ?? {})) {
        if (isObject(part) && typeof part[fn] !== 'function') throw new ScriptError(`${kind}.${key} needs a function ${fn}()`);
      }
    }
    const taken = new Set(ExpressionEngine.names());
    for (const [key, fn] of Object.entries(definition.expressions ?? {})) {
      if (typeof fn !== 'function') throw new ScriptError(`expressions.${key} must be a function`);
      if (taken.has(key)) throw new ScriptError(`expressions.${key}: expressions have "${key}" already. Choose another name`);
    }
    const easings = Object.entries(definition.easings ?? {}).map(([key, e]) => {
      const fn = isObject(e) ? e.ease : e;
      if (typeof fn !== 'function') throw new ScriptError(`easings.${key} must be a function of t (0..1)`);
      return [key, { name: isObject(e) ? e.name : undefined, values: sampleEasing(fn as EasingFn) }];
    });
    const functions = Object.keys(definition.expressions ?? {}).map((key) => [key, true]);
    return plain({ ...definition, easings: Object.fromEntries(easings), expressions: Object.fromEntries(functions) });
  } catch (e) {
    throw Object.assign(e instanceof Error ? e : new Error(String(e)), { diagnostic: diagnose(e, new Map([[safeName(name), name]]), name) });
  }
}

export class PluginSet implements PluginModules {
  readonly names: ReadonlyMap<string, string>;
  private readonly loaded = new Map<string, Loaded>();
  private readonly undo: Array<() => void>;
  private host: PluginHost | null = null;

  constructor(
    private readonly plugins: readonly ActivePlugin[] = [],
    private readonly console: unknown = globalThis.console,
  ) {
    this.undo = plugins.map((p) => registerPluginTypes(p.manifest));
    this.names = new Map(plugins.map((p) => [safeName(sourceName(p)), sourceName(p)]));
  }

  /** animate(), timeline() and audio() of plugin code now belong to this script or macro. */
  bind(host: PluginHost): void {
    this.host = host;
  }

  dispose(): void {
    for (const fn of this.undo) fn();
  }

  private get(id: string): Loaded {
    const hit = this.loaded.get(id);
    if (hit) return hit;
    const plugin = this.plugins.find((p) => p.manifest.id === id);
    if (!plugin) throw new ScriptError(`The plugin ${describe(id)} is not installed or is switched off${this.plugins.length ? `. Plugins: ${this.plugins.map((p) => p.manifest.id).join(', ')}` : ''}`);
    const through = (what: keyof PluginHost) => (...args: never[]) => {
      if (!this.host) throw new ScriptError(`${what}() is not available here`);
      return this.host[what](...args);
    };
    const loaded = load(plugin, sourceName(plugin), { animate: through('animate'), timeline: through('timeline'), audio: through('audio'), physics: through('physics'), console: this.console });
    this.loaded.set(id, loaded);
    return loaded;
  }

  /** What import … from "plugin:<id>" gives. */
  exports(id: string): Record<string, unknown> {
    return this.get(id).exports;
  }

  generator(type: string): Generator | null {
    const descriptor = generatorRegistry.get(type);
    if (!descriptor) return null;
    return {
      descriptor,
      create: (scene, params, key) => {
        const { definition, reseed } = this.get(descriptor.plugin);
        const part = definition.generators![type.slice(descriptor.plugin.length + 1)];
        reseed(key);
        const made = (part.create as (scene: unknown, params: unknown) => unknown)(scene, params);
        if (made instanceof Promise) throw new ScriptError(`${descriptor.name}: create() must not be async`);
      },
    };
  }

  /** Types that scene.create() knows because of plugins. */
  get generatorTypes(): string[] {
    return generatorRegistry.all().map((g) => g.type);
  }

  async run(id: string, kind: CommandKind, key: string, context: Record<string, unknown>): Promise<unknown> {
    const { definition, reseed } = this.get(id);
    const part = definition[kind]?.[key];
    if (!part) throw new ScriptError(`${id} has no ${kind.slice(0, -1)} "${key}"`);
    // "Scatter" should scatter differently every time
    reseed(String(Math.random()));
    return (part.run as (context: unknown) => unknown)(context);
  }

  /** Functions that plugins add to expressions. */
  functions(): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const { manifest } of this.plugins) {
      if (!manifest.functions.length) continue;
      try {
        const { definition } = this.get(manifest.id);
        for (const name of manifest.functions) out[name] ??= definition.expressions?.[name];
      } catch {
        // its expressions will say which function is missing
      }
    }
    return out;
  }
}

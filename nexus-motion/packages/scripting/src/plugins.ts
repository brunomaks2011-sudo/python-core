/**
 * What a plugin is made of, as plain data. Plugin code only ever runs in the sandbox: the
 * sandbox reads the definition (see sandbox/plugins.ts) and sends this manifest, which the
 * host checks again before it registers effects, generators and easings.
 */
import {
  effectRegistry,
  generatorRegistry,
  parseShaderParams,
  registerEasing,
  EASING_SAMPLES,
  TRANSFORM_PROPS,
  type EffectDescriptor,
  type GeneratorDescriptor,
  type PropertyDescriptor,
  type Script,
  type ShaderParam,
} from '@nexus/core';
import { describeControls, humanize } from './controls';
import { describe, LAYER_OPTIONS, ScriptError } from './sandbox/values';

export interface PluginSource {
  code: string;
  language: Script['language'];
}

export interface PluginEffect {
  key: string;
  name: string;
  category: string;
  description?: string;
  keywords?: string[];
  /** GLSL, written like a custom shader effect. Several run one after the other. */
  passes: string[];
  padding?: number | string;
}

export interface PluginCommand {
  key: string;
  name: string;
  description?: string;
  params: PropertyDescriptor[];
  /** What has to be there before it can run. */
  needs?: 'selection' | 'composition';
  /** File name extensions of the file it asks for. */
  file?: string[];
}

export interface PluginPreset extends PluginCommand {
  category: string;
}

export interface PluginGenerator {
  key: string;
  name: string;
  description?: string;
  params: PropertyDescriptor[];
}

export interface PluginEasing {
  key: string;
  name: string;
  values: number[];
}

export interface PluginManifest {
  id: string;
  name: string;
  version: string;
  author?: string;
  description?: string;
  effects: PluginEffect[];
  generators: PluginGenerator[];
  commands: PluginCommand[];
  presets: PluginPreset[];
  easings: PluginEasing[];
  /** Names of functions for expressions. */
  functions: string[];
}

/** A plugin that is switched on, as the sandbox gets it. */
export interface ActivePlugin extends PluginSource {
  manifest: PluginManifest;
  /** Name of the project script it is written in, for error messages. */
  script?: string;
}

/** Commands and presets are both things that run on the project. */
export type CommandKind = 'commands' | 'presets';

/** Grows when the manifest changes: one that was stored by an older version is made again. */
export const PLUGIN_API = 1;
export const PLUGIN_CODE_LIMIT = 1_000_000;
const MAX_PER_KIND = 200;
const MAX_GLSL = 200_000;
const MAX_PASSES = 8;

export const PLUGIN_ID = /^[a-z][a-z0-9]*([.-][a-z0-9]+)*$/;
const KEY = /^[A-Za-z][\w-]*$/;
const FUNCTION_NAME = /^[A-Za-z_$][\w$]*$/;

/** Where a layer is, which is up to whoever uses a generator. */
const PLACEMENT: ReadonlySet<string> = new Set(['x', 'y', 'z', 'scaleX', 'scaleY', 'anchorX', 'anchorY', ...TRANSFORM_PROPS.map((p) => p.key)]);

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);

function defined<T extends object>(o: T): T {
  for (const k of Object.keys(o) as Array<keyof T>) if (o[k] === undefined) delete o[k];
  return o;
}

function entries(def: Record<string, unknown>, kind: string, keyRule = KEY): Array<[string, unknown]> {
  const v = def[kind];
  if (v === undefined) return [];
  if (!isObject(v)) throw new ScriptError(`${kind} must be an object with one entry for each, by name`);
  const list = Object.entries(v);
  if (list.length > MAX_PER_KIND) throw new ScriptError(`${kind}: at most ${MAX_PER_KIND}`);
  for (const [k] of list) if (!keyRule.test(k)) throw new ScriptError(`${kind}: ${describe(k)} is not a valid name. Use letters and digits`);
  return list;
}

function readEffect(key: string, v: unknown): PluginEffect {
  const what = `effects.${key}`;
  const o = typeof v === 'string' ? { glsl: v } : v;
  if (!isObject(o)) throw new ScriptError(`${what} must be an object with a name and glsl code`);
  const passes = (Array.isArray(o.passes) ? o.passes : [o.glsl]).map((p) => p ?? '');
  if (!passes.length || passes.length > MAX_PASSES || !passes.every((p) => typeof p === 'string' && p.trim() && p.length <= MAX_GLSL)) {
    throw new ScriptError(`${what}: glsl must be the code of a shader with vec4 effect(vec2 uv), or passes a list of up to ${MAX_PASSES} of them`);
  }
  const params = effectParams(passes as string[]);
  if (o.padding !== undefined && typeof o.padding !== 'number' && !params.some((p) => p.key === o.padding && p.type === 'number')) {
    throw new ScriptError(`${what}: padding must be a number of pixels or the name of a number in the shader. It has ${params.map((p) => p.key).join(', ') || 'none'}`);
  }
  return defined({
    key,
    name: str(o.name, 80) ?? humanize(key),
    category: str(o.category, 40) ?? 'Plugins',
    description: str(o.description, 400),
    keywords: Array.isArray(o.keywords) ? o.keywords.slice(0, 20).map((k) => String(k).slice(0, 40)) : undefined,
    passes: passes as string[],
    padding: o.padding as number | string | undefined,
  });
}

function readCommand(kind: CommandKind, key: string, v: unknown): PluginCommand {
  const what = `${kind}.${key}`;
  if (!isObject(v)) throw new ScriptError(`${what} must be an object with a name and a run function`);
  if (v.needs !== undefined && v.needs !== 'selection' && v.needs !== 'composition') throw new ScriptError(`${what}: needs must be "selection" or "composition"`);
  const file = v.file === undefined ? undefined : (Array.isArray(v.file) ? v.file : [v.file]).slice(0, 20).map((x) => String(x).replace(/^[*.]+/, '').toLowerCase());
  if (file?.some((x) => !/^[a-z0-9]{1,12}$/.test(x))) throw new ScriptError(`${what}: file must be a list of file name extensions such as ["csv", "json"]`);
  return defined({
    key,
    name: str(v.name, 80) ?? humanize(key),
    description: str(v.description, 400),
    params: describeControls(v.params, `${what}.params`),
    needs: v.needs as PluginCommand['needs'],
    file,
  });
}

function readGenerator(key: string, v: unknown): PluginGenerator {
  if (!isObject(v)) throw new ScriptError(`generators.${key} must be an object with a name and a create function`);
  const params = describeControls(v.params, `generators.${key}.params`);
  const taken = params.find((p) => LAYER_OPTIONS.has(p.key) || PLACEMENT.has(p.key))?.key;
  if (taken) {
    const hint = taken === 'duration' ? 'create() finds the length of the layer in scene.duration' : 'Choose another name';
    throw new ScriptError(`generators.${key}.params.${taken}: every layer has "${taken}" already. ${hint}`);
  }
  return defined({ key, name: str(v.name, 80) ?? humanize(key), description: str(v.description, 400), params });
}

function readEasing(key: string, v: unknown): PluginEasing {
  const values = isObject(v) ? v.values : undefined;
  if (!Array.isArray(values) || values.length !== EASING_SAMPLES || !values.every((x) => typeof x === 'number' && Number.isFinite(x))) throw new ScriptError(`easings.${key} must be a function of t (0..1)`);
  return { key, name: str((v as Record<string, unknown>).name, 80) ?? humanize(key), values: values as number[] };
}

/**
 * Check a definition whose functions were taken out, and fill in what may be left out.
 * Throws a ScriptError that names the wrong part.
 */
export function readManifest(def: unknown): PluginManifest {
  if (!isObject(def)) throw new ScriptError('A plugin exports its definition: export default definePlugin({ id: "…", name: "…" })');
  if (typeof def.id !== 'string' || !PLUGIN_ID.test(def.id) || def.id.length > 64) {
    throw new ScriptError(`id must be lower-case letters and digits separated by dots or hyphens, such as "studio.light-leaks", got ${describe(def.id)}`);
  }
  const manifest: PluginManifest = {
    id: def.id,
    name: str(def.name, 80) ?? def.id,
    version: str(def.version, 20) ?? '1.0.0',
    author: str(def.author, 80),
    description: str(def.description, 600),
    effects: entries(def, 'effects').map(([k, v]) => readEffect(k, v)),
    generators: entries(def, 'generators').map(([k, v]) => readGenerator(k, v)),
    commands: entries(def, 'commands').map(([k, v]) => readCommand('commands', k, v)),
    presets: entries(def, 'presets').map(([k, v]) => ({ ...readCommand('presets', k, v), category: str(isObject(v) ? v.category : undefined, 40) ?? 'Plugins' })),
    easings: entries(def, 'easings').map(([k, v]) => readEasing(k, v)),
    functions: entries(def, 'expressions', FUNCTION_NAME).map(([k]) => k),
  };
  return defined(manifest);
}

/** Parameters of all passes. A uniform that several declare is one parameter. */
export function effectParams(passes: string[]): ShaderParam[] {
  const params = new Map<string, ShaderParam>();
  for (const p of passes.flatMap((x) => parseShaderParams(x))) if (!params.has(p.key)) params.set(p.key, p);
  return [...params.values()];
}

/** "<plugin id>/<name>": how scripts and projects refer to what a plugin adds. */
export const pluginType = (id: string, key: string) => `${id}/${key}`;

/** Does this code name the plugin, as in "studio.hud/ring" or "plugin:studio.hud"? */
export const mentionsPlugin = (code: string, id: string) => new RegExp(`["'\`](plugin:)?${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(/|["'\`])`).test(code);

export function effectDescriptors(m: PluginManifest): Array<EffectDescriptor & { plugin: string }> {
  return m.effects.map((e) => ({ type: pluginType(m.id, e.key), name: e.name, category: e.category, description: e.description, keywords: e.keywords, params: effectParams(e.passes), plugin: m.id }));
}

export function generatorDescriptors(m: PluginManifest): GeneratorDescriptor[] {
  return m.generators.map((g) => ({ type: pluginType(m.id, g.key), name: g.name, description: g.description, plugin: m.id, params: g.params }));
}

/** Make a plugin's effects, generators and easings known by name. Returns how to undo it. */
export function registerPluginTypes(m: PluginManifest): () => void {
  const undo = [
    ...effectDescriptors(m).map((d) => effectRegistry.register({ ...d })),
    ...generatorDescriptors(m).map((d) => generatorRegistry.register({ ...d })),
    ...m.easings.map((e) => registerEasing(pluginType(m.id, e.key), e.values)),
  ];
  return () => undo.forEach((fn) => fn());
}

/** 1.10.0 is newer than 1.9.3. */
export function compareVersions(a: string, b: string): number {
  const parts = (v: string) => v.split(/[.+-]/).map((x) => Number.parseInt(x, 10) || 0);
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  return 0;
}

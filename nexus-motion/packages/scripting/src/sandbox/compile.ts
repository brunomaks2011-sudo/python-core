/**
 * Script compilation: TypeScript/ES modules → a function body the sandbox can run.
 *
 *  - TypeScript types are stripped and `import`/`export` become require()/exports
 *    (sucrase keeps line numbers, so error positions match the editor).
 *  - `import x from "My Module"` loads another project script of kind "module".
 *  - Dynamic import() resolves through the same require(), so scripts can never load
 *    code from the network.
 */
import { transform } from 'sucrase';
import type { Script } from '@nexus/core';
import { loadsCode } from './imports';

export interface ScriptDiagnostic {
  message: string;
  /** 1-based, in the script the error comes from. */
  line?: number;
  column?: number;
  /** Name of the script (module) the error points into. */
  script?: string;
  stack?: string;
}

const AsyncFunctionCtor = Object.getPrototypeOf(async function () {}).constructor as FunctionConstructor;

let FunctionCtor: FunctionConstructor = Function;
let AsyncCtor: FunctionConstructor = AsyncFunctionCtor;
/** The sandbox passes the original constructors before it guards the global ones. */
export function setCompileIntrinsics(fn: FunctionConstructor, asyncFn: FunctionConstructor): void {
  FunctionCtor = fn;
  AsyncCtor = asyncFn;
}

/** A script's name the way it appears in stack traces. */
export const safeName = (name: string) => name.replace(/[^\w.-]+/g, '_').slice(0, 80) || 'script';

export function transpile(code: string, language: Script['language'] = 'javascript', name = 'script'): string {
  try {
    return transform(code, {
      transforms: language === 'typescript' ? ['typescript', 'imports'] : ['imports'],
      disableESTransforms: true,
      production: true,
      filePath: `${safeName(name)}.${language === 'typescript' ? 'ts' : 'js'}`,
    }).code;
  } catch (e) {
    const err = e as Error & { loc?: { line: number; column: number } };
    err.message = err.message.replace(/^Error transforming [^:]+:\s*/, '');
    const m = /\((\d+):(\d+)\)/.exec(err.message);
    throw Object.assign(new SyntaxError(err.message.replace(/\s*\(\d+:\d+\)\s*$/, '')), {
      diagnostic: { message: `Syntax error: ${err.message.replace(/\s*\(\d+:\d+\)\s*$/, '')}`, line: err.loc?.line ?? (m ? Number(m[1]) : undefined), column: err.loc ? err.loc.column + 1 : m ? Number(m[2]) + 1 : undefined, script: name },
    });
  }
}

export type CompiledFn = (...args: unknown[]) => unknown;

/** Compile a transpiled body into a function taking the given parameter names. */
export function compileBody(js: string, params: string[], name: string, opts: { async?: boolean } = {}): CompiledFn {
  // sucrase rewrites real dynamic imports to require(), so what is left stands in a text and does
  // no harm. But it does not know comments that begin with <!--, and could take code for text.
  const code = /<!--|-->/.test(js) ? js : js.replace(/(["'`])(?:\\.|(?!\1)[^\\])*\1/g, '""');
  if (loadsCode(code)) throw Object.assign(new Error('import() is not available in scripts'), { diagnostic: { message: 'import() is not available in scripts', script: name } });
  const Ctor = opts.async ? AsyncCtor : FunctionCtor;
  try {
    return new Ctor(...params, `${js}\n//# sourceURL=nexus-script/${safeName(name)}.js`) as CompiledFn;
  } catch (e) {
    throw Object.assign(e as Error, { diagnostic: { message: `Syntax error: ${(e as Error).message}`, script: name } });
  }
}

/** The place in a script that a stack trace starts from. `scripts` has their names by the names in stack traces. */
export function placeIn(stack: string, scripts: ReadonlyMap<string, string> = new Map()): Pick<ScriptDiagnostic, 'line' | 'column' | 'script'> {
  // the constructor puts two lines before the code
  const named = /nexus-script\/([\w.-]+)\.js:(\d+):(\d+)/.exec(stack);
  if (named) return { line: Number(named[2]) - 2, column: Number(named[3]), script: scripts.get(named[1]) ?? named[1] };
  const bare = /<anonymous>:(\d+):(\d+)/.exec(stack);
  return bare ? { line: Number(bare[1]) - 2, column: Number(bare[2]) } : {};
}

/** Map an error thrown by script code to a diagnostic with a line in the user's source. */
export function diagnose(e: unknown, scripts: Map<string, string> = new Map(), fallbackScript?: string): ScriptDiagnostic {
  const pre = (e as { diagnostic?: ScriptDiagnostic })?.diagnostic;
  if (pre) return pre;
  if (!(e instanceof Error)) return { message: `Uncaught ${typeof e === 'string' ? e : JSON.stringify(e) ?? String(e)}`, script: fallbackScript };
  const stack = e.stack ?? '';
  const { line, column, script = fallbackScript } = placeIn(stack, scripts);
  const name = e.name && e.name !== 'Error' && e.name !== 'ScriptError' ? `${e.name}: ` : '';
  const prop = /^Cannot add property (.+), object is not extensible$/.exec(e.message)?.[1];
  const message = prop ? `"${prop}" cannot be assigned. Use set({ ${prop}: … }) for properties of a layer, effect or object` : `${name}${e.message}`;
  return { message, line: line && line > 0 ? line : undefined, column, script, stack: stack.split('\n').slice(0, 8).join('\n') };
}

/** Plugins as modules: import { ring } from "plugin:studio.hud". */
export interface PluginModules {
  exports(id: string): unknown;
  /** Their names by the names in stack traces. */
  readonly names: ReadonlyMap<string, string>;
}

export interface ModuleHost {
  scripts: Script[];
  /** Names and values of the globals every script sees. */
  globals: Record<string, unknown>;
  plugins?: PluginModules;
}

/**
 * CommonJS-style loader for project module scripts. Modules are resolved by script
 * name ("utils", "./utils", "utils.ts"), evaluated once, and cycles return the
 * partially initialized exports like Node does.
 */
export function createRequire(host: ModuleHost): { require: (name: string) => unknown; names: Map<string, string> } {
  const cache = new Map<string, { exports: unknown; loaded: boolean }>();
  const names = new Map<string, string>(host.plugins?.names);
  const modules = host.scripts.filter((s) => s.kind === 'module');
  const normalize = (n: string) => n.replace(/^\.\//, '').replace(/\.(m?[jt]s)$/, '').toLowerCase();
  const require = (name: string): unknown => {
    const plugin = /^plugin:(.+)$/.exec(String(name))?.[1];
    if (plugin && host.plugins) return host.plugins.exports(plugin);
    const key = normalize(String(name));
    const script = modules.find((s) => normalize(s.name) === key);
    if (!script) {
      throw new Error(`Cannot find module "${name}". Create a script of kind "module" with that name. Modules: ${modules.map((s) => s.name).join(', ') || '(none)'}`);
    }
    const hit = cache.get(script.id);
    if (hit) return hit.exports;
    const module = { exports: {} as unknown };
    const entry = { exports: module.exports, loaded: false };
    cache.set(script.id, entry);
    names.set(safeName(script.name), script.name);
    const js = transpile(script.code, script.language, script.name);
    const params = ['require', 'module', 'exports', ...Object.keys(host.globals)];
    const fn = compileBody(js, params, script.name);
    fn(require, module, module.exports, ...Object.values(host.globals));
    entry.exports = module.exports;
    entry.loaded = true;
    return module.exports;
  };
  return { require, names };
}

/**
 * Compile and run a script body with the given globals. Top-level await is allowed.
 * Returns whatever the script returns (or its module.exports.default).
 */
export async function runScript(opts: ModuleHost & { code: string; language: Script['language']; name: string }): Promise<unknown> {
  const { require, names } = createRequire(opts);
  names.set(safeName(opts.name), opts.name);
  const js = transpile(opts.code, opts.language, opts.name);
  const params = ['require', 'module', 'exports', ...Object.keys(opts.globals)];
  const fn = compileBody(js, params, opts.name, { async: true });
  const module = { exports: {} as Record<string, unknown> };
  try {
    const ret = await fn(require, module, module.exports, ...Object.values(opts.globals));
    return ret ?? module.exports.default;
  } catch (e) {
    throw Object.assign(e instanceof Error ? e : new Error(String(e)), { diagnostic: diagnose(e, names, opts.name) });
  }
}

/** Syntax check without running anything. */
export function checkSyntax(code: string, language: Script['language'], name = 'script'): ScriptDiagnostic | null {
  try {
    compileBody(transpile(code, language, name), ['require', 'module', 'exports'], name, { async: true });
    return null;
  } catch (e) {
    return diagnose(e, new Map(), name);
  }
}

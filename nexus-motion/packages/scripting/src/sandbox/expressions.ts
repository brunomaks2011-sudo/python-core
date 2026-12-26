/**
 * Expression engine (After Effects style), run inside the sandbox worker.
 *
 * An expression is JavaScript attached to a property and evaluated every frame:
 *
 *   wiggle(2, 30)                                  // position shake
 *   time * 90                                      // rotation, 90°/s
 *   thisComp.layer("Controller").transform.rotation * 2
 *   loopOut("pingpong")
 *   linear(time, 0, 2, [0, 0], [400, 300])
 *
 * The engine evaluates every expression of a composition at a given time and returns
 * plain values; the host caches them and feeds them to the renderer through the
 * core ExpressionResolver. Cross-property references evaluate recursively (with a
 * cycle guard), so expressions can depend on other expressions.
 *
 * Unit conventions follow NEXUS, not After Effects: scale is a multiplier ([1, 1] =
 * 100%), opacity is 0..1, colors are [r, g, b, a] arrays in 0..1 (or "#RRGGBB").
 */
import {
  CompositionEvaluator,
  createLayer,
  createProject,
  curvePath,
  easingFunction,
  evaluateLooped,
  evaluateProp,
  formatColor,
  getProp,
  getPropType,
  hash01,
  hashString,
  hasExpression,
  hslToRgb,
  isPathValue,
  layerPropDescriptors,
  loopTime,
  Mat,
  measurePath,
  noise3,
  normalizeColor,
  object3DDescriptors,
  parseColor,
  projectPath,
  radToDeg,
  rgbToHsl,
  shapePath,
  wiggle1,
  effectParamDescriptors,
  isColorString,
  type AnimProp,
  type Composition,
  type Layer,
  type LoopType,
  type PathMeasure,
  type PathValue,
  type Project,
  type PropValue,
  type ValueType,
} from '@nexus/core';
import { loadsCode } from './imports';
import { findSound, layerSound, type FoundSound } from './sound';

export const exprKey = (layerId: string, path: string): string => `${layerId}|${path}`;

export interface CompExpressionResult {
  /** exprKey(layerId, path) → value */
  values: Record<string, PropValue>;
  errors: Record<string, string>;
}

export interface ExpressionSite {
  layerId: string;
  path: string;
  code: string;
}

/** Every enabled expression of a layer. */
export function layerExpressions(l: Layer): ExpressionSite[] {
  const out: ExpressionSite[] = [];
  const add = (path: string, p: AnimProp | undefined | null) => {
    if (p && hasExpression(p)) out.push({ layerId: l.id, path, code: p.expression! });
  };
  // separated position replaces the combined track (and vice versa)
  for (const [k, p] of Object.entries(l.transform)) {
    if (l.separatePosition ? k === 'position' : k === 'positionX' || k === 'positionY') continue;
    add(`transform.${k}`, p);
  }
  for (const [k, p] of Object.entries(l.props)) add(`props.${k}`, p);
  for (const e of l.effects) for (const [k, p] of Object.entries(e.params)) add(`effects.${e.id}.${k}`, p);
  for (const m of l.masks) {
    add(`masks.${m.id}.path`, m.path);
    add(`masks.${m.id}.feather`, m.feather);
    add(`masks.${m.id}.opacity`, m.opacity);
  }
  for (const o of l.objects ?? []) for (const [k, p] of Object.entries(o.props)) add(`objects.${o.id}.${k}`, p);
  if (l.timeRemap?.enabled) add('timeRemap', l.timeRemap);
  return out;
}

/** Every enabled expression in a composition. */
export const expressionSites = (comp: Composition): ExpressionSite[] => comp.layers.flatMap(layerExpressions);

class PosterizeSignal {
  constructor(readonly fps: number) {}
}

export class ExpressionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExpressionError';
  }
}

type Compiled = { fn: (scope: object) => unknown } | { error: string };

const EASE = easingFunction({ type: 'bezier', x1: 0.42, y1: 0, x2: 0.58, y2: 1 });
const EASE_IN = easingFunction({ type: 'bezier', x1: 0.42, y1: 0, x2: 1, y2: 1 });
const EASE_OUT = easingFunction({ type: 'bezier', x1: 0, y1: 0, x2: 0.58, y2: 1 });

/* ------------------------------------------------------------------------------ value helpers */

type Num = number | number[];

const unwrap = (v: unknown): unknown => (v instanceof Number || v instanceof String || v instanceof Boolean ? v.valueOf() : v);

function toNums(v: unknown, what = 'value'): number[] {
  v = unwrap(v);
  if (typeof v === 'number') return [v];
  if (Array.isArray(v)) return v.map((x) => Number(unwrap(x)));
  if (typeof v === 'string' && isColorString(v)) return parseColor(v);
  throw new ExpressionError(`${what}: expected a number or array`);
}

function isVec(v: unknown): v is unknown[] {
  return Array.isArray(v);
}

function zip(a: unknown, b: unknown, f: (x: number, y: number) => number): Num {
  const A = unwrap(a);
  const B = unwrap(b);
  if (!isVec(A) && !isVec(B)) return f(Number(A), Number(B));
  const av = toNums(A);
  const bv = toNums(B);
  const n = Math.max(av.length, bv.length);
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push(f(av.length === 1 && !isVec(A) ? av[0] : (av[i] ?? 0), bv.length === 1 && !isVec(B) ? bv[0] : (bv[i] ?? 0)));
  return out;
}

function mix(a: unknown, b: unknown, u: number): Num {
  return zip(a, b, (x, y) => x + (y - x) * u);
}

/** Internal property value → the value an expression sees. */
function toExprValue(type: ValueType, v: PropValue): unknown {
  if (type === 'color') return typeof v === 'string' ? parseColor(v) : Array.isArray(v) ? [...v] : [0, 0, 0, 1];
  if (Array.isArray(v)) return [...v];
  if (v && typeof v === 'object') return JSON.parse(JSON.stringify(v));
  return v;
}

/** Arithmetic with a list gives NaN, which says nothing to the one who wrote `value * 2`. */
const LIST_HINT = 'value is a list of numbers here: write mul(value, 2) instead of value * 2, or value[0] for one of them';

/** Points that somebody wrote. */
function pointList(v: unknown): [number, number][] {
  const list = unwrap(v);
  const points = Array.isArray(list) ? list.map((p) => toNums(p)) : [];
  if (!Array.isArray(list) || points.some((p) => p.length < 2 || !p.every(Number.isFinite))) throw new ExpressionError('A path needs a list of points, such as [[0, 0], [100, 50], [200, 0]]');
  return points.map((p) => [p[0], p[1]]);
}

/** Expression result → stored property value. */
export function fromExprValue(type: ValueType, v: unknown): PropValue {
  v = unwrap(v);
  switch (type) {
    case 'number':
    case 'angle':
    case 'percent': {
      const n = Array.isArray(v) ? Number(unwrap(v[0])) : Number(v);
      if (!Number.isFinite(n)) throw new ExpressionError(`The result is not a number: ${String(v)}`);
      return n;
    }
    case 'vec2':
    case 'vec3': {
      const dims = type === 'vec2' ? 2 : 3;
      const arr = Array.isArray(v) ? v.map((x) => Number(unwrap(x))) : typeof v === 'number' ? Array(dims).fill(v) : null;
      if (!arr || arr.length < 2) throw new ExpressionError(`The result must be a list of ${dims} numbers, such as ${dims === 2 ? '[100, 50]' : '[100, 50, 0]'}`);
      if (Number.isNaN(v)) throw new ExpressionError(`The result is not a number. ${LIST_HINT}`);
      const out = arr.slice(0, dims);
      while (out.length < dims) out.push(0);
      if (!out.every(Number.isFinite)) throw new ExpressionError(`The result has something in it that is not a number: [${out.join(', ')}]`);
      return out;
    }
    case 'color': {
      if (typeof v === 'string' && isColorString(v)) return normalizeColor(v);
      if (Array.isArray(v) && v.length >= 3) {
        const c = v.map((x) => Number(unwrap(x)));
        if (!c.every(Number.isFinite)) throw new ExpressionError(`The color has something in it that is not a number: [${c.join(', ')}]`);
        const k = (n: number) => Math.max(0, Math.min(1, n));
        return formatColor([k(c[0]), k(c[1]), k(c[2]), c.length > 3 ? k(c[3]) : 1]);
      }
      throw new ExpressionError(Number.isNaN(v) ? `The result is not a color. ${LIST_HINT}` : 'The result must be a color: "#RRGGBB", or [r, g, b, a] with numbers from 0 to 1');
    }
    case 'boolean':
      return !!v;
    case 'path':
      if (isPathValue(v)) return JSON.parse(JSON.stringify(v));
      throw new ExpressionError('The result must be a path, such as value, valueAtTime(0) or curve([[0, 0], [100, 50], [200, 0]])');
    default:
      if (v === null || v === undefined) return '';
      return typeof v === 'object' ? JSON.stringify(v) : String(v);
  }
}

/* ------------------------------------------------------------------------------ compile */

const compileCache = new Map<string, Compiled>();

/**
 * The sandbox worker replaces the global Function/eval with guarded versions; it
 * hands the originals to the engine through this hook so expressions keep working.
 */
let FunctionCtor: FunctionConstructor = Function;
let evalFn: (code: string) => unknown = eval;
export function setExpressionIntrinsics(fn: FunctionConstructor, ev: (code: string) => unknown): void {
  FunctionCtor = fn;
  evalFn = ev;
  compileCache.clear();
}

/** Name compiled code in stack traces, with the number of lines that come before the user's. */
const named = (code: string, before: number) => `${code}\n//# sourceURL=nexus-expression-${before}.js`;
const PLACE = /nexus-expression-(\d)\.js:(\d+)/;

/** Compile an expression; returns a SyntaxError message instead of throwing. */
export function compileExpression(code: string): Compiled {
  const hit = compileCache.get(code);
  if (hit) return hit;
  let out: Compiled;
  if (loadsCode(code)) out = { error: 'import() is not available in expressions' };
  else {
    try {
      // fast path: a single expression
      out = { fn: new FunctionCtor('__s', named(`with (__s) { return (\n${code}\n); }`, 3)) as (s: object) => unknown };
    } catch {
      try {
        // statements: the completion value of the last statement is the result, like
        // After Effects. Validate the syntax first for a readable error message.
        new FunctionCtor(code);
        // `eval` here is a parameter bound to the intrinsic eval, so the call is a direct
        // eval that sees __s; the user's own code sees the scope's guarded eval instead.
        const run = new FunctionCtor('__s', '__c', 'eval', 'return eval(__c);') as (s: object, c: string, e: unknown) => unknown;
        const wrapped = named(`with (__s) {\n${code}\n}`, 1);
        let bodyMode: ((s: object) => unknown) | null = null;
        out = {
          fn: (s: object) => {
            if (bodyMode) return bodyMode(s);
            try {
              return run(s, wrapped, evalFn);
            } catch (e) {
              // a top-level `return` is not valid in eval code: treat the code as a function body
              if (e instanceof SyntaxError && /return/i.test(e.message)) {
                bodyMode = new FunctionCtor('__s', named(`with (__s) {\n${code}\n}`, 3)) as (s: object) => unknown;
                return bodyMode(s);
              }
              throw e;
            }
          },
        };
      } catch (e) {
        out = { error: `Syntax error: ${(e as Error).message}` };
      }
    }
  }
  if (compileCache.size > 2000) compileCache.clear();
  compileCache.set(code, out);
  return out;
}

export function checkExpression(code: string): string | null {
  const c = compileExpression(code);
  return 'error' in c ? c.error : null;
}

/* ------------------------------------------------------------------------------ engine */

interface RefSpec {
  name: string;
  type: ValueType;
  /** Value seen by expressions at comp time tt (with expressions applied unless self). */
  valueAt: (tt: number) => PropValue;
  /** Pre-expression (keyframed) value. */
  baseAt: (tt: number) => PropValue;
  prop?: AnimProp;
  layer: Layer;
  seed: number;
}

interface EvalState {
  seedOffset: number;
  timeless: boolean;
  randomCount: number;
}

export class ExpressionEngine {
  private project: Project | null = null;
  private comps = new Map<string, Composition>();
  private layers = new Map<string, Map<string, Layer>>();
  private memo = new Map<string, PropValue>();
  /** What went wrong with values in the memo. */
  private failed = new Map<string, string>();
  private evaluating = new Set<string>();
  private evaluators = new Map<string, CompositionEvaluator>();
  private batchErrors: Record<string, string> = {};
  private skip = new Set<string>();
  private functions: Record<string, unknown> = {};
  /** Outlines of shapes, by composition, layer and time. */
  private outlines = new Map<string, PathMeasure>();
  /** Found by audio() before, by composition and name or layer. */
  private sounds = new Map<string, FoundSound | string>();

  /** What every expression has. */
  static names(): string[] {
    const project = createProject();
    const comp = project.compositions[0];
    const layer = createLayer('null', comp);
    comp.layers.push(layer);
    const engine = new ExpressionEngine();
    engine.setProject(project);
    return Object.keys(engine.scope(comp, layer, 'transform.opacity', layer.transform.opacity, 'number', 0, false));
  }

  private forget(): void {
    this.memo.clear();
    this.failed.clear();
    this.outlines.clear();
  }

  /** Functions that plugins add. They cannot take the place of what every expression has. */
  setFunctions(functions: Record<string, unknown>): void {
    this.functions = functions;
    this.forget();
  }

  setProject(project: Project): void {
    this.project = project;
    this.comps = new Map(project.compositions.map((c) => [c.id, c]));
    this.layers = new Map(project.compositions.map((c) => [c.id, new Map(c.layers.map((l) => [l.id, l]))]));
    this.forget();
    this.evaluators.clear();
    this.sounds.clear();
  }

  /** Expressions that time out or crash the worker can be excluded by key. */
  setSkip(keys: Iterable<string>): void {
    const next = new Set(keys);
    if (next.size === this.skip.size && [...next].every((k) => this.skip.has(k))) return;
    this.skip = next;
    this.forget();
  }

  /** Every enabled expression in a composition. */
  sites(compId: string): ExpressionSite[] {
    const comp = this.comps.get(compId);
    return comp ? expressionSites(comp) : [];
  }

  /** Evaluate all expressions of a composition at one comp time. */
  evaluateComp(compId: string, time: number, only?: string[]): CompExpressionResult {
    this.batchErrors = {};
    if (this.memo.size > 100_000) this.forget();
    if (this.evaluators.size > 64) this.evaluators.clear();
    const values: Record<string, PropValue> = {};
    for (const s of this.sites(compId)) {
      const key = exprKey(s.layerId, s.path);
      if (this.skip.has(key) || (only && !only.includes(key))) continue;
      const v = this.evaluate(compId, s.layerId, s.path, time);
      if (v !== undefined && !(key in this.batchErrors)) values[key] = v;
    }
    return { values, errors: this.batchErrors };
  }

  /** Value of a property after its expression (or its keyframed value). */
  evaluate(compId: string, layerId: string, path: string, time: number): PropValue | undefined {
    const comp = this.comps.get(compId);
    const layer = this.layers.get(compId)?.get(layerId);
    if (!comp || !layer) return undefined;
    const prop = getProp(layer, path);
    if (!prop) return undefined;
    const type = getPropType(layer, path);
    const base = () => evaluateProp(prop, (time - layer.startTime) / (layer.stretch || 1), type);
    if (!hasExpression(prop) || this.skip.has(exprKey(layerId, path))) return base();
    const mk = `${compId}|${layerId}|${path}@${time}`;
    const hit = this.memo.get(mk);
    if (hit !== undefined) {
      const problem = this.failed.get(mk);
      if (problem) this.batchErrors[exprKey(layerId, path)] ??= problem;
      return hit;
    }
    if (this.evaluating.has(mk)) {
      this.batchErrors[exprKey(layerId, path)] ??= 'Circular reference: this expression depends on itself';
      return base();
    }
    if (this.evaluating.size > 48) {
      this.batchErrors[exprKey(layerId, path)] ??= 'Expression references are nested too deeply';
      return base();
    }
    this.evaluating.add(mk);
    let out: PropValue;
    try {
      out = this.run(comp, layer, path, prop, type, time);
    } catch (e) {
      const msg = e instanceof PosterizeSignal ? 'posterizeTime() failed' : describeError(e, prop.expression!);
      this.batchErrors[exprKey(layerId, path)] = msg;
      out = base();
    } finally {
      this.evaluating.delete(mk);
    }
    this.memo.set(mk, out);
    const problem = this.batchErrors[exprKey(layerId, path)];
    if (problem) this.failed.set(mk, problem);
    return out;
  }

  private evaluator(comp: Composition, time: number): CompositionEvaluator {
    const k = `${comp.id}@${time}`;
    let ev = this.evaluators.get(k);
    if (!ev) {
      ev = new CompositionEvaluator(this.project, comp, { expressions: (c, l, p, t) => this.evaluate(c, l, p, t) });
      this.evaluators.set(k, ev);
    }
    return ev;
  }

  private run(comp: Composition, layer: Layer, path: string, prop: AnimProp, type: ValueType, t: number): PropValue {
    const compiled = compileExpression(prop.expression!);
    if ('error' in compiled) throw new ExpressionError(compiled.error);
    let time = t;
    for (let attempt = 0; attempt < 2; attempt++) {
      const scope = this.scope(comp, layer, path, prop, type, time, attempt > 0);
      try {
        return fromExprValue(type, compiled.fn(scope));
      } catch (e) {
        if (e instanceof PosterizeSignal && attempt === 0) {
          time = Math.floor(t * e.fps + 1e-6) / e.fps;
          continue;
        }
        throw e;
      }
    }
    throw new ExpressionError('posterizeTime() failed');
  }

  /* ---------------------------------------------------------------- scope */

  private scope(comp: Composition, layer: Layer, path: string, prop: AnimProp, type: ValueType, time: number, posterized: boolean): object {
    const state: EvalState = { seedOffset: 0, timeless: false, randomCount: 0 };
    const seed = hashString(`${layer.id}|${path}`);
    const lt = (tt: number) => (tt - layer.startTime) / (layer.stretch || 1);
    const selfSpec: RefSpec = {
      name: path.split('.').pop() ?? path,
      type,
      valueAt: (tt) => evaluateProp(prop, lt(tt), type),
      baseAt: (tt) => evaluateProp(prop, lt(tt), type),
      prop,
      layer,
      seed,
    };
    const self = this.ref(selfSpec, time, state);
    const thisLayer = () => this.layerRef(comp, layer, time, state);
    const thisComp = () => this.compRef(comp, time, state);
    const frame = Math.floor(time * comp.fps + 1e-6);

    const rnd = (): number => {
      const tk = state.timeless ? 0 : frame + 1;
      return hash01((seed + state.seedOffset * 7919) | 0, state.randomCount++, tk);
    };
    const randomFn = (a?: unknown, b?: unknown): Num => {
      if (a === undefined) return rnd();
      if (b === undefined) return isVec(unwrap(a)) ? toNums(a).map((x) => rnd() * x) : rnd() * Number(unwrap(a));
      return zip(a, b, (lo, hi) => lo + rnd() * (hi - lo));
    };
    const gauss = (): number => {
      // Box–Muller, clamped to about ±3σ like After Effects
      const u = Math.max(1e-9, rnd());
      const v = rnd();
      const g = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
      return Math.max(0, Math.min(1, 0.5 + g / 6));
    };
    const gaussFn = (a?: unknown, b?: unknown): Num => {
      if (a === undefined) return gauss();
      if (b === undefined) return isVec(unwrap(a)) ? toNums(a).map((x) => gauss() * x) : gauss() * Number(unwrap(a));
      return zip(a, b, (lo, hi) => lo + gauss() * (hi - lo));
    };
    const interp = (ease: (u: number) => number) =>
      function (t: unknown, a: unknown, b: unknown, c?: unknown, d?: unknown): Num {
        let u: number;
        let v1: unknown;
        let v2: unknown;
        if (c === undefined) {
          u = Number(unwrap(t));
          v1 = a;
          v2 = b;
        } else {
          const lo = Number(unwrap(a));
          const hi = Number(unwrap(b));
          u = hi === lo ? (Number(unwrap(t)) >= hi ? 1 : 0) : (Number(unwrap(t)) - lo) / (hi - lo);
          v1 = c;
          v2 = d;
        }
        u = Math.max(0, Math.min(1, u));
        return mix(v1, v2, ease(u));
      };

    const vars: Record<string, unknown> = {
      time,
      frame,
      fps: comp.fps,
      index: comp.layers.indexOf(layer) + 1,
      inPoint: layer.inPoint,
      outPoint: layer.outPoint,
      startTime: layer.startTime,
      colorDepth: 8,
      // math
      linear: interp((u) => u),
      ease: interp(EASE),
      easeIn: interp(EASE_IN),
      easeOut: interp(EASE_OUT),
      clamp: (v: unknown, lo: unknown, hi: unknown) => zip(zip(v, lo, Math.max), hi, Math.min),
      lerp: (a: unknown, b: unknown, u: number) => mix(a, b, Number(u)),
      random: randomFn,
      gaussRandom: gaussFn,
      seedRandom: (offset: number, timeless = false) => {
        state.seedOffset = Number(offset) || 0;
        state.timeless = !!timeless;
        state.randomCount = 0;
      },
      noise: (v: unknown) => {
        const n = toNums(v);
        return noise3(n[0] ?? 0, n[1] ?? 0.5, n[2] ?? 0.5);
      },
      degreesToRadians: (d: number) => (Number(d) * Math.PI) / 180,
      radiansToDegrees: (r: number) => (Number(r) * 180) / Math.PI,
      timeToFrames: (t: number = time, f: number = comp.fps) => Math.floor(Number(t) * Number(f) + 1e-6),
      framesToTime: (n: number, f: number = comp.fps) => Number(n) / Number(f),
      timeToTimecode: (t: number = time, base = 30) => {
        const T = Math.max(0, Number(t));
        const ff = Math.floor((T * base) % base + 1e-6);
        const s = Math.floor(T) % 60;
        const m = Math.floor(T / 60) % 60;
        const h = Math.floor(T / 3600);
        const p = (n: number) => String(n).padStart(2, '0');
        return `${p(h)}:${p(m)}:${p(s)}:${p(ff)}`;
      },
      posterizeTime: (f: number) => {
        const n = Number(f);
        if (!posterized && n > 0 && Number.isFinite(n)) throw new PosterizeSignal(n);
      },
      add: (a: unknown, b: unknown) => zip(a, b, (x, y) => x + y),
      sub: (a: unknown, b: unknown) => zip(a, b, (x, y) => x - y),
      mul: (a: unknown, b: unknown) => zip(a, b, (x, y) => x * y),
      div: (a: unknown, b: unknown) => zip(a, b, (x, y) => (y === 0 ? 0 : x / y)),
      length: (a: unknown, b?: unknown) => {
        const v = b === undefined ? toNums(a) : toNums(zip(a, b, (x, y) => x - y));
        return Math.hypot(...v);
      },
      normalize: (a: unknown) => {
        const v = toNums(a);
        const l = Math.hypot(...v) || 1;
        return v.map((x) => x / l);
      },
      dot: (a: unknown, b: unknown) => {
        const A = toNums(a);
        const B = toNums(b);
        return A.reduce((s, x, i) => s + x * (B[i] ?? 0), 0);
      },
      cross: (a: unknown, b: unknown) => {
        const [ax, ay, az = 0] = toNums(a);
        const [bx, by, bz = 0] = toNums(b);
        return [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx];
      },
      /** 2D: angle in degrees pointing from `from` to `to` (use for rotation). */
      lookAt: (from: unknown, to: unknown) => {
        const [fx, fy] = toNums(from);
        const [tx, ty] = toNums(to);
        return (Math.atan2(ty - fy, tx - fx) * 180) / Math.PI;
      },
      createPath: (points: unknown, inTangents: unknown = [], outTangents: unknown = [], closed = true): PathValue => {
        const [p, i, o] = [points, inTangents, outTangents].map(pointList);
        return { closed: !!closed, vertices: p.map((v, k) => ({ p: v, i: i[k] ?? [0, 0], o: o[k] ?? [0, 0] })) };
      },
      curve: (points: unknown, closed = false): PathValue => curvePath(pointList(points), !!closed),
      hslToRgb: (v: unknown) => {
        const [h, s, l, a = 1] = toNums(v);
        return [...hslToRgb(h * 360, s, l), a];
      },
      rgbToHsl: (v: unknown) => {
        const [r, g, b, a = 1] = toNums(v);
        const [h, s, l] = rgbToHsl(r, g, b);
        return [h / 360, s, l, a];
      },
      hexToRgb: (hex: string) => parseColor(String(hex).startsWith('#') ? String(hex) : `#${hex}`),
      // property shorthands (thisProperty)
      valueAtTime: (t: number) => (self as RefMethods).valueAtTime(t),
      velocityAtTime: (t: number) => (self as RefMethods).velocityAtTime(t),
      speedAtTime: (t: number) => (self as RefMethods).speedAtTime(t),
      wiggle: (...a: number[]) => (self as RefMethods).wiggle(...a),
      temporalWiggle: (...a: number[]) => (self as RefMethods).temporalWiggle(...a),
      smooth: (...a: number[]) => (self as RefMethods).smooth(...a),
      loopOut: (type?: string, n?: number) => (self as RefMethods).loopOut(type, n),
      loopIn: (type?: string, n?: number) => (self as RefMethods).loopIn(type, n),
      loopOutDuration: (type?: string, d?: number) => (self as RefMethods).loopOutDuration(type, d),
      loopInDuration: (type?: string, d?: number) => (self as RefMethods).loopInDuration(type, d),
      key: (i: number) => (self as RefMethods).key(i),
      nearestKey: (t: number) => (self as RefMethods).nearestKey(t),
      comp: (name: string) => {
        const c = this.project?.compositions.find((x) => x.name === name || x.id === name);
        if (!c) throw new ExpressionError(`comp("${name}"): composition not found`);
        return this.compRef(c, time, state);
      },
      layer: (nameOrIndex: string | number) => (thisComp() as { layer: (n: string | number) => unknown }).layer(nameOrIndex),
      audio: (name?: unknown) => {
        const what = unwrap(name);
        return this.soundRef(`${comp.id}|${what === undefined ? '' : `=${String(what)}`}`, time, () => findSound(this.project!, comp.layers, what));
      },
      effect: (nameOrIndex: string | number) => (thisLayer() as { effect: (n: string | number) => unknown }).effect(nameOrIndex),
      mask: (nameOrIndex: string | number) => (thisLayer() as { mask: (n: string | number) => unknown }).mask(nameOrIndex),
    };
    const lazy: Record<string, () => unknown> = {
      value: () => self,
      thisProperty: () => self,
      thisLayer,
      thisComp,
      velocity: () => (self as RefMethods).velocity,
      speed: () => (self as RefMethods).speed,
      numKeys: () => (self as RefMethods).numKeys,
      transform: () => (thisLayer() as Record<string, unknown>).transform,
      position: () => (thisLayer() as Record<string, unknown>).position,
      anchorPoint: () => (thisLayer() as Record<string, unknown>).anchorPoint,
      scale: () => (thisLayer() as Record<string, unknown>).scale,
      rotation: () => (thisLayer() as Record<string, unknown>).rotation,
      opacity: () => (thisLayer() as Record<string, unknown>).opacity,
      parent: () => (thisLayer() as Record<string, unknown>).parent,
      hasParent: () => !!layer.parentId,
      text: () => (thisLayer() as Record<string, unknown>).text,
      name: () => layer.name,
    };
    const scope: Record<string, unknown> = Object.create(null);
    Object.assign(scope, this.functions, vars);
    for (const [k, get] of Object.entries(lazy)) {
      let cached: unknown;
      let done = false;
      Object.defineProperty(scope, k, {
        get: () => {
          if (!done) {
            cached = get();
            done = true;
          }
          return cached;
        },
        set: () => {},
        enumerable: true,
      });
    }
    // Make sure globals that expressions rely on stay reachable even though the
    // scope object has a null prototype.
    // Math.random() is deterministic per layer, property and frame so renders repeat exactly
    scope.Math = Object.create(Math, { random: { value: rnd } });
    scope.PI = Math.PI;
    // user code must not reach the intrinsic eval bound inside the statement-mode wrapper
    scope.eval = (globalThis as { eval: unknown }).eval;
    return scope;
  }

  /* ---------------------------------------------------------------- references */

  private propSpec(comp: Composition, layer: Layer, path: string): RefSpec | undefined {
    const prop = getProp(layer, path);
    if (!prop) return undefined;
    const type = getPropType(layer, path);
    const lt = (tt: number) => (tt - layer.startTime) / (layer.stretch || 1);
    return {
      name: path.split('.').pop() ?? path,
      type,
      valueAt: (tt) => this.evaluate(comp.id, layer.id, path, tt) ?? evaluateProp(prop, lt(tt), type),
      baseAt: (tt) => evaluateProp(prop, lt(tt), type),
      prop,
      layer,
      seed: hashString(`${layer.id}|${path}`),
    };
  }

  /** The value at time t, augmented with property methods (valueAtTime, wiggle...). */
  private ref(spec: RefSpec, t: number, state: EvalState): unknown {
    const { type, layer, prop } = spec;
    const lt = (tt: number) => (tt - layer.startTime) / (layer.stretch || 1);
    const ct = (kt: number) => layer.startTime + kt * (layer.stretch || 1);
    const at = (tt: number) => toExprValue(type, spec.valueAt(tt));
    const vel = (tt: number): Num => {
      const dt = 1 / 240;
      const a = toNums(at(tt - dt));
      const b = toNums(at(tt + dt));
      const v = a.map((x, i) => ((b[i] ?? x) - x) / (2 * dt));
      return v.length === 1 && !Array.isArray(at(tt)) ? v[0] : v;
    };
    const spd = (tt: number) => {
      const v = vel(tt);
      return Array.isArray(v) ? Math.hypot(...v) : Math.abs(v);
    };
    const kfs = prop?.keyframes ?? [];
    const keyObj = (i: number) => {
      const k = kfs[i - 1];
      if (!k) throw new ExpressionError(`key(${i}): index out of range (property has ${kfs.length} keyframes)`);
      return { time: ct(k.time), value: toExprValue(type, k.value), index: i };
    };
    const loop = (dir: 'out' | 'in', kind: unknown, n: unknown): unknown => {
      const lk = (['cycle', 'pingpong', 'offset', 'continue'].includes(String(kind)) ? String(kind) : 'cycle') as LoopType;
      if (!prop) return at(t);
      return toExprValue(type, evaluateLooped(prop, lt(t), type, lk, Math.max(0, Math.floor(Number(n) || 0)), dir));
    };
    const loopDur = (dir: 'out' | 'in', kind: unknown, d: unknown): unknown => {
      if (!prop || kfs.length < 2) return at(t);
      const dur = Number(d) > 0 ? Number(d) / (layer.stretch || 1) : Infinity;
      const local = lt(t);
      const first = kfs[0].time;
      const last = kfs[kfs.length - 1].time;
      const lk = String(kind) || 'cycle';
      if (lk === 'continue') return loop(dir, 'continue', 0);
      const start = dir === 'out' ? Math.max(first, last - dur) : first;
      const end = dir === 'out' ? last : Math.min(last, first + dur);
      const span = end - start;
      if (span <= 0) return at(t);
      if (dir === 'out' && local <= end) return at(t);
      if (dir === 'in' && local >= start) return at(t);
      const off = dir === 'out' ? local - end : start - local;
      const cycles = Math.floor(off / span) + 1;
      const phase = off % span;
      let mapped: number;
      if (lk === 'pingpong') mapped = dir === 'out' ? (cycles % 2 ? end - phase : start + phase) : cycles % 2 ? start + phase : end - phase;
      else mapped = dir === 'out' ? start + phase : end - phase;
      const v = toExprValue(type, evaluateProp(prop, mapped, type));
      if (lk === 'offset') {
        const delta = zip(toExprValue(type, evaluateProp(prop, end, type)), toExprValue(type, evaluateProp(prop, start, type)), (x, y) => x - y);
        const sign = dir === 'out' ? cycles : -cycles;
        return zip(v, delta, (x, y) => x + sign * y);
      }
      return v;
    };
    const methods: RefMethods = {
      get value() {
        return at(t);
      },
      valueAtTime: (tt: number) => at(Number(tt)),
      get velocity() {
        return vel(t);
      },
      velocityAtTime: (tt: number) => vel(Number(tt)),
      get speed() {
        return spd(t);
      },
      speedAtTime: (tt: number) => spd(Number(tt)),
      get numKeys() {
        return kfs.length;
      },
      key: (i: number) => keyObj(Math.floor(Number(i))),
      nearestKey: (tt: number) => {
        if (!kfs.length) throw new ExpressionError('nearestKey(): property has no keyframes');
        let best = 0;
        for (let i = 1; i < kfs.length; i++) if (Math.abs(ct(kfs[i].time) - tt) < Math.abs(ct(kfs[best].time) - tt)) best = i;
        return keyObj(best + 1);
      },
      wiggle: (freq = 1, amp = 0, octaves = 1, ampMult = 0.5, tt = t) => {
        const base = at(Number(tt));
        const s = ((spec.seed + state.seedOffset * 7919) >>> 0) % 997;
        if (typeof unwrap(base) === 'number') return Number(unwrap(base)) + wiggle1(Number(tt), Number(freq), Number(amp), Number(octaves), Number(ampMult), s);
        return toNums(base).map((x, i) => x + wiggle1(Number(tt), Number(freq), Number(amp), Number(octaves), Number(ampMult), s + i * 13 + 1));
      },
      temporalWiggle: (freq = 1, amp = 0, octaves = 1, ampMult = 0.5, tt = t) => {
        const s = ((spec.seed + state.seedOffset * 7919) >>> 0) % 997;
        return at(Number(tt) + wiggle1(Number(tt), Number(freq), Number(amp), Number(octaves), Number(ampMult), s));
      },
      smooth: (width = 0.2, samples = 5, tt = t) => {
        const n = Math.max(1, Math.min(64, Math.floor(Number(samples))));
        if (n === 1) return at(Number(tt));
        let acc: Num = 0;
        for (let i = 0; i < n; i++) {
          const v = at(Number(tt) - Number(width) / 2 + (Number(width) * i) / (n - 1));
          acc = i === 0 ? (unwrap(v) as Num) : zip(acc, v, (x, y) => x + y);
        }
        return zip(acc, n, (x, y) => x / y);
      },
      loopOut: (kind = 'cycle', n = 0) => loop('out', kind, n),
      loopIn: (kind = 'cycle', n = 0) => loop('in', kind, n),
      loopOutDuration: (kind = 'cycle', d = 0) => loopDur('out', kind, d),
      loopInDuration: (kind = 'cycle', d = 0) => loopDur('in', kind, d),
      name: spec.name,
    };
    return augment(at(t), type === 'path' ? this.pathMethods(methods, spec, t) : methods);
  }

  /** Paths have places and directions too. */
  private pathMethods(methods: RefMethods, spec: RefSpec, t: number): RefMethods {
    let measured: [time: number, PathMeasure] | undefined;
    const path = (tt: number) => spec.valueAt(tt) as PathValue;
    const at = (fraction: number, tt: number) => {
      if (measured?.[0] !== tt) measured = [tt, measurePath(path(tt))];
      return measured[1].at(Number(fraction) * measured[1].length);
    };
    const all = (key: 'p' | 'i' | 'o') => (tt: number = t) => path(Number(tt)).vertices.map((v) => [...v[key]]);
    return Object.assign(methods, {
      pointOnPath: (fraction = 0, tt = t) => at(fraction, Number(tt)).point,
      tangentOnPath: (fraction = 0, tt = t) => {
        const { angle } = at(fraction, Number(tt));
        return [Math.cos(angle), Math.sin(angle)];
      },
      normalOnPath: (fraction = 0, tt = t) => {
        const { angle } = at(fraction, Number(tt));
        return [Math.sin(angle), -Math.cos(angle)];
      },
      isClosed: (tt = t) => path(Number(tt)).closed,
      points: all('p'),
      inTangents: all('i'),
      outTangents: all('o'),
    });
  }

  /** The outline of a shape in the composition. */
  private outline(comp: Composition, layer: Layer, t: number): PathMeasure {
    if (layer.type !== 'shape') throw new ExpressionError(`"${layer.name}" is no shape, so it has no outline`);
    const key = `${comp.id}|${layer.id}@${t}`;
    let m = this.outlines.get(key);
    if (!m) {
      const ev = this.evaluator(comp, t);
      m = measurePath(projectPath(shapePath(ev.props(layer, t)), ev.worldMatrix(layer, t)));
      if (this.outlines.size > 500) this.outlines.clear();
      this.outlines.set(key, m);
    }
    return m;
  }

  private layerRef(comp: Composition, layer: Layer, t: number, state: EvalState): Record<string, unknown> {
    const ev = () => this.evaluator(comp, t);
    const refOf = (path: string) => {
      const s = this.propSpec(comp, layer, path);
      return s ? this.ref(s, t, state) : undefined;
    };
    const position = () => {
      if (!layer.separatePosition) return refOf('transform.position');
      const sx = this.propSpec(comp, layer, 'transform.positionX');
      const sy = this.propSpec(comp, layer, 'transform.positionY');
      if (!sx || !sy) return refOf('transform.position');
      return this.ref(
        {
          name: 'position',
          type: 'vec2',
          valueAt: (tt) => [Number(sx.valueAt(tt)), Number(sy.valueAt(tt))],
          baseAt: (tt) => [Number(sx.baseAt(tt)), Number(sy.baseAt(tt))],
          prop: sx.prop,
          layer,
          seed: sx.seed,
        },
        t,
        state,
      );
    };
    const transform: Record<string, unknown> = {};
    const defineGetters = (target: Record<string, unknown>, getters: Record<string, () => unknown>) => {
      for (const [k, g] of Object.entries(getters)) Object.defineProperty(target, k, { get: g, enumerable: true });
      return target;
    };
    const tGetters: Record<string, () => unknown> = {
      anchorPoint: () => refOf('transform.anchor'),
      anchor: () => refOf('transform.anchor'),
      position,
      xPosition: () => (layer.separatePosition ? refOf('transform.positionX') : toNums(unwrap(position()))[0]),
      yPosition: () => (layer.separatePosition ? refOf('transform.positionY') : toNums(unwrap(position()))[1]),
      scale: () => refOf('transform.scale'),
      rotation: () => refOf('transform.rotation'),
      opacity: () => refOf('transform.opacity'),
      skew: () => refOf('transform.skew'),
      skewAxis: () => refOf('transform.skewAxis'),
      depth: () => refOf('transform.depth'),
      zPosition: () => refOf('transform.depth'),
    };
    defineGetters(transform, tGetters);
    const props: Record<string, unknown> = {};
    defineGetters(props, Object.fromEntries(layerPropDescriptors(layer).map((d) => [d.key, () => refOf(`props.${d.key}`)])));
    const size = (): [number, number] => {
      const s = layer.props.size;
      if (s && Array.isArray(s.value)) return toNums(evaluateProp(s, (t - layer.startTime) / (layer.stretch || 1), 'vec2')) as [number, number];
      return [comp.width, comp.height];
    };
    const out: Record<string, unknown> = {
      name: layer.name,
      index: comp.layers.indexOf(layer) + 1,
      inPoint: layer.inPoint,
      outPoint: layer.outPoint,
      startTime: layer.startTime,
      stretch: layer.stretch * 100,
      enabled: layer.visible,
      hasParent: !!layer.parentId,
      transform,
      props,
      prop: (key: string) => refOf(key.includes('.') ? key : layer.props[key] ? `props.${key}` : `transform.${key}`),
      effect: (q: string | number) => this.effectRef(comp, layer, q, t, state),
      mask: (q: string | number) => {
        const m = typeof q === 'number' ? layer.masks[q - 1] : layer.masks.find((x) => x.name === q || x.id === q);
        if (!m) throw new ExpressionError(`mask(${JSON.stringify(q)}): no such mask on layer "${layer.name}"`);
        const o: Record<string, unknown> = { name: m.name };
        return defineGetters(o, {
          maskPath: () => refOf(`masks.${m.id}.path`),
          maskFeather: () => refOf(`masks.${m.id}.feather`),
          maskOpacity: () => refOf(`masks.${m.id}.opacity`),
          path: () => refOf(`masks.${m.id}.path`),
          feather: () => refOf(`masks.${m.id}.feather`),
          opacity: () => refOf(`masks.${m.id}.opacity`),
        });
      },
      object: (q: string | number) => {
        const objs = layer.objects ?? [];
        const o = typeof q === 'number' ? objs[q - 1] : objs.find((x) => x.name === q || x.id === q);
        if (!o) throw new ExpressionError(`object(${JSON.stringify(q)}): no such 3D object on layer "${layer.name}"`);
        const res: Record<string, unknown> = { name: o.name, kind: o.kind };
        return defineGetters(res, Object.fromEntries(object3DDescriptors(o.kind).map((d) => [d.key, () => refOf(`objects.${o.id}.${d.key}`)])));
      },
      toComp: (p: unknown, tt: number = t) => {
        const ev2 = Number(tt) === t ? ev() : this.evaluator(comp, Number(tt));
        const [x, y] = toNums(p);
        return Mat.apply(ev2.worldMatrix(layer, Number(tt)), [x, y ?? 0]);
      },
      fromComp: (p: unknown, tt: number = t) => {
        const ev2 = Number(tt) === t ? ev() : this.evaluator(comp, Number(tt));
        const [x, y] = toNums(p);
        return Mat.apply(Mat.invert(ev2.worldMatrix(layer, Number(tt))), [x, y ?? 0]);
      },
      sourceTime: (tt: number = t) => ev().sourceTime(layer, Number(tt)),
      pointAlong: (fraction: number = 0, tt: number = t) => {
        const m = this.outline(comp, layer, Number(tt));
        return m.at(Number(fraction) * m.length).point;
      },
      angleAlong: (fraction: number = 0, tt: number = t) => {
        const m = this.outline(comp, layer, Number(tt));
        return radToDeg(m.at(Number(fraction) * m.length).angle);
      },
    };
    defineGetters(out, {
      ...tGetters,
      active: () => t >= layer.inPoint && t < layer.outPoint,
      audio: () => this.soundRef(`${comp.id}|${layer.id}`, t, () => layerSound(this.project!, layer)),
      parent: () => {
        const p = layer.parentId ? this.layers.get(comp.id)?.get(layer.parentId) : undefined;
        return p ? this.layerRef(comp, p, t, state) : null;
      },
      width: () => size()[0],
      height: () => size()[1],
      text: () => defineGetters({}, { sourceText: () => refOf('props.text') }),
      timeRemap: () => (layer.timeRemap ? refOf('timeRemap') : undefined),
    });
    return out;
  }

  /** A sound with the current time wherever none is given. */
  private soundRef(key: string, t: number, find: () => FoundSound | string): unknown {
    let found = this.sounds.get(key);
    if (found === undefined) this.sounds.set(key, (found = find()));
    if (typeof found === 'string') throw new ExpressionError(found);
    const { sound } = found;
    const num = (v: unknown) => Number(unwrap(v));
    return {
      name: sound.name,
      duration: sound.duration,
      tempo: sound.tempo,
      get beats() {
        return sound.beats;
      },
      get hits() {
        return sound.hits;
      },
      level: (part: unknown = 'all', tt: unknown = t, fall: unknown = 0) => sound.level(unwrap(part) as 'all', num(tt), num(fall)),
      pulse: (fade: unknown = 0.3, tt: unknown = t) => sound.pulse(num(fade), num(tt)),
      beat: (tt: unknown = t) => sound.beat(num(tt)),
    };
  }

  private effectRef(comp: Composition, layer: Layer, q: string | number, t: number, state: EvalState): unknown {
    const e =
      typeof q === 'number'
        ? layer.effects[q - 1]
        : layer.effects.find((x) => x.name === q || x.id === q) ?? layer.effects.find((x) => x.type === q || x.name?.toLowerCase() === String(q).toLowerCase());
    if (!e) throw new ExpressionError(`effect(${JSON.stringify(q)}): no such effect on layer "${layer.name}"`);
    const descs = effectParamDescriptors(e);
    const param = (p: string | number) => {
      const d = typeof p === 'number' ? descs[p - 1] : descs.find((x) => x.key === p) ?? descs.find((x) => x.label.toLowerCase() === String(p).toLowerCase());
      const key = d?.key ?? (typeof p === 'string' && p in e.params ? p : undefined);
      if (!key) throw new ExpressionError(`effect("${e.name ?? e.type}")(${JSON.stringify(p)}): no such parameter. Parameters: ${descs.map((x) => x.key).join(', ')}`);
      const s = this.propSpec(comp, layer, `effects.${e.id}.${key}`);
      return s ? this.ref(s, t, state) : undefined;
    };
    const fn = ((p: string | number) => param(p)) as unknown as Record<string, unknown>;
    for (const d of descs) Object.defineProperty(fn, d.key, { get: () => param(d.key), enumerable: true });
    Object.defineProperty(fn, 'name', { value: e.name ?? e.type });
    Object.defineProperty(fn, 'active', { value: e.enabled });
    Object.defineProperty(fn, 'param', { value: param });
    return fn;
  }

  private compRef(comp: Composition, t: number, state: EvalState): Record<string, unknown> {
    const markers = [...comp.markers].sort((a, b) => a.time - b.time);
    const markerKey = (i: number) => {
      const m = markers[i - 1];
      if (!m) throw new ExpressionError(`marker.key(${i}): index out of range (${markers.length} markers)`);
      return { time: m.time, duration: m.duration ?? 0, comment: m.label, label: m.label, index: i };
    };
    return {
      name: comp.name,
      width: comp.width,
      height: comp.height,
      duration: comp.duration,
      frameDuration: 1 / comp.fps,
      fps: comp.fps,
      numLayers: comp.layers.length,
      bgColor: parseColor(comp.background),
      layer: (q: string | number) => {
        const l = typeof q === 'number' ? comp.layers[Math.floor(q) - 1] : comp.layers.find((x) => x.name === q) ?? comp.layers.find((x) => x.id === q);
        if (!l) throw new ExpressionError(`layer(${JSON.stringify(q)}): no such layer in "${comp.name}"`);
        return this.layerRef(comp, l, t, state);
      },
      marker: {
        numKeys: markers.length,
        key: (i: number | string) => (typeof i === 'string' ? markerKey(markers.findIndex((m) => m.label === i) + 1) : markerKey(Math.floor(i))),
        nearestKey: (tt: number) => {
          if (!markers.length) throw new ExpressionError('marker.nearestKey(): composition has no markers');
          let best = 0;
          for (let i = 1; i < markers.length; i++) if (Math.abs(markers[i].time - tt) < Math.abs(markers[best].time - tt)) best = i;
          return markerKey(best + 1);
        },
      },
    };
  }
}

interface RefMethods {
  readonly value: unknown;
  valueAtTime(t: number): unknown;
  readonly velocity: Num;
  velocityAtTime(t: number): Num;
  readonly speed: number;
  speedAtTime(t: number): number;
  readonly numKeys: number;
  key(i: number): { time: number; value: unknown; index: number };
  nearestKey(t: number): { time: number; value: unknown; index: number };
  wiggle(...a: number[]): unknown;
  temporalWiggle(...a: number[]): unknown;
  smooth(...a: number[]): unknown;
  loopOut(type?: unknown, n?: unknown): unknown;
  loopIn(type?: unknown, n?: unknown): unknown;
  loopOutDuration(type?: unknown, d?: unknown): unknown;
  loopInDuration(type?: unknown, d?: unknown): unknown;
  name: string;
}

/** Attach property methods to a value without changing how it behaves in arithmetic. */
function augment(v: unknown, methods: RefMethods): unknown {
  let target: object;
  if (typeof v === 'number') target = new Number(v);
  else if (typeof v === 'string') target = new String(v);
  else if (Array.isArray(v) || (v && typeof v === 'object')) target = v as object;
  else return v; // booleans stay primitive so `if (ref)` behaves
  const desc = Object.getOwnPropertyDescriptors(methods);
  for (const k of Object.keys(desc)) {
    if (k === 'length') continue;
    Object.defineProperty(target, k, { ...desc[k], enumerable: false, configurable: true });
  }
  return target;
}

/** The message, and in longer expressions the line. */
function describeError(e: unknown, code: string): string {
  if (!(e instanceof Error)) return String(e);
  const at = code.trim().includes('\n') ? PLACE.exec(e.stack ?? '') : null;
  const kind = e.name === 'Error' || e.name === 'ExpressionError' ? '' : `${e.name}: `;
  return `${kind}${e.message}${at ? ` (line ${Math.max(1, Number(at[2]) - Number(at[1]))})` : ''}`;
}

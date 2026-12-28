/**
 * Macro API: scripts that edit the open project (rename, distribute, stagger, add
 * expressions to the selection...). A macro runs in the sandbox against a private copy
 * of the project; the host validates the returned project and commits it as one undo
 * step, so a failing macro never leaves the project half-edited.
 *
 *   for (const l of selection) l.set("rotation", random(-15, 15));
 *   comp.layers.forEach((l, i) => (l.inPoint = i * 0.1));
 */
import {
  createComposition,
  deleteLayers,
  duplicateLayers,
  evaluateProp,
  getPropForEdit,
  groupLayers,
  groupMembers,
  moveToGroup,
  normalizeGroups,
  reorderLayers,
  setLayerProp,
  ungroupLayers,
  type Composition,
  type Layer,
  type PropValue,
  type Project,
} from '@nexus/core';
import { ExpressionEngine } from './expressions';
import type { PluginSet } from './plugins';
import type { Ruler } from './ruler';
import { animationGlobals, isApart, LayerHandle, SceneBuilder, type Bounds, type LogLevel } from './sceneApi';
import { chooseOption, coerce, describe, ScriptError } from './values';

export interface MacroContext {
  /** Private, mutable copy of the project. */
  project: Project;
  compId: string | null;
  selection: string[];
  /** Playhead (composition seconds). */
  time: number;
  log: (level: LogLevel, args: unknown[]) => void;
  plugins?: PluginSet;
  ruler?: Ruler;
}

const MACRO_SCRIPT_ID = '__macro__';

class MacroLayer extends LayerHandle {
  constructor(
    private readonly mb: SceneBuilder,
    layer: Layer,
    private readonly comp: Composition,
    private readonly ctx: MacroContext,
  ) {
    super(mb, layer);
  }

  /** The playhead. */
  private now(): number {
    return this.ctx.time;
  }

  override get name(): string {
    return this.layer.name;
  }
  override set name(v: string) {
    this.layer.name = String(v);
  }
  get index(): number {
    return this.comp.layers.indexOf(this.layer) + 1;
  }
  get inPoint(): number {
    return this.layer.inPoint;
  }
  set inPoint(v: number) {
    this.layer.inPoint = num(v, 'inPoint');
  }
  get outPoint(): number {
    return this.layer.outPoint;
  }
  set outPoint(v: number) {
    this.layer.outPoint = num(v, 'outPoint');
  }
  get startTime(): number {
    return this.layer.startTime;
  }
  /** Moving the start time slides the layer (keyframes move with it). */
  set startTime(v: number) {
    const d = num(v, 'startTime') - this.layer.startTime;
    this.layer.startTime += d;
    this.layer.inPoint += d;
    this.layer.outPoint += d;
  }
  get visible(): boolean {
    return this.layer.visible;
  }
  set visible(v: boolean) {
    this.layer.visible = !!v;
  }
  /** No sound from this layer, or from anything in it. */
  get muted(): boolean {
    return !!this.layer.muted;
  }
  set muted(v: boolean) {
    this.layer.muted = !!v;
  }
  get locked(): boolean {
    return this.layer.locked;
  }
  set locked(v: boolean) {
    this.layer.locked = !!v;
  }
  get solo(): boolean {
    return this.layer.solo;
  }
  set solo(v: boolean) {
    this.layer.solo = !!v;
  }
  get shy(): boolean {
    return !!this.layer.shy;
  }
  set shy(v: boolean) {
    this.layer.shy = !!v;
  }
  get collapsed(): boolean {
    return !!this.layer.collapsed;
  }
  set collapsed(v: boolean) {
    this.layer.collapsed = !!v;
  }
  get blendMode(): string {
    return this.layer.blendMode;
  }
  set blendMode(v: string) {
    this.mb.applyProps(this, { blendMode: v }, false);
  }
  get label(): string {
    return this.layer.label ?? '';
  }
  set label(v: string) {
    this.layer.label = String(v);
  }
  private find(id: string | null | undefined): MacroLayer | null {
    const l = id ? this.comp.layers.find((x) => x.id === id) : undefined;
    return l ? this.wrap(l) : null;
  }
  private wrap(l: Layer): MacroLayer {
    return Object.seal(new MacroLayer(this.mb, l, this.comp, this.ctx));
  }
  get parentLayer(): MacroLayer | null {
    return this.find(this.layer.parentId);
  }
  /** Follow another layer without moving on screen now. */
  override parent(target: LayerHandle | string | null): this {
    this.mb.attach(this, target, this.now());
    return this;
  }

  /** The group this layer is in. */
  get groupLayer(): MacroLayer | null {
    return this.find(this.layer.groupId);
  }
  /** Layers in this group, top first. */
  get members(): MacroLayer[] {
    return groupMembers(this.comp, this.layer.id).map((l) => this.wrap(l));
  }
  /** Move into a group, or out of any with null. The layer stays where it is on screen. */
  joinGroup(target: LayerHandle | string | null): this {
    const g = target === null ? null : this.mb.resolveLayer(target, 'group').layer;
    if (g && g.type !== 'group') throw new ScriptError(`${g.name} is not a group`);
    moveToGroup(this.comp, [this.layer.id], g?.id ?? null, this.now());
    return this;
  }
  /** Dissolve this group; its transform passes to the members, which are returned. */
  ungroup(): MacroLayer[] {
    const r = ungroupLayers(this.comp, this.layer.id, this.now());
    if (!r) throw new ScriptError(`${this.layer.name} is not a group`);
    return r.members.flatMap((id) => this.find(id) ?? []);
  }

  /** Value at a composition time (default: the playhead). */
  override get(prop: string, time = this.now()): unknown {
    return super.get(prop, time);
  }

  /** The room it takes at a composition time (default: the playhead). */
  override bounds(time = this.now()): Bounds {
    return super.bounds(time);
  }

  /** What is seen at these times, with expressions: [{ time, x, opacity… }]. */
  sample(props: string[], times: number[]): Array<Record<string, unknown>> {
    if (!Array.isArray(props) || !Array.isArray(times)) throw new ScriptError('sample(props, times): give two arrays, such as ["x", "opacity"], [0, 0.5, 1]');
    const engine = new ExpressionEngine();
    engine.setFunctions(this.ctx.plugins?.functions() ?? {});
    engine.setProject(this.ctx.project);
    const at = (prop: string): ((time: number) => unknown) => {
      if (isApart(this, prop)) {
        const [x, y] = [at('x'), at('y')];
        return (time) => [x(time), y(time)];
      }
      const { path, component } = this.mb.target(this, prop);
      if (path === 'timeRemap' && !this.layer.timeRemap?.enabled) return (time) => this.mb.localTime(this.layer, time);
      return (time) => {
        const v = engine.evaluate(this.comp.id, this.layer.id, path, time);
        return component !== undefined && Array.isArray(v) ? v[component] : v;
      };
    };
    const seen = props.map((p) => [p, at(p)] as const);
    return times.map((t) => {
      const time = num(t, 'sample time');
      return { time, ...Object.fromEntries(seen.map(([prop, value]) => [prop, value(time)])) };
    });
  }

  /**
   * Set values the way the inspector does: animated properties get a keyframe at
   * `time` (default: the playhead), static ones change their value.
   */
  override set(propOrValues: string | Record<string, unknown>, value?: unknown, time?: number): this {
    if (typeof propOrValues === 'string') this.setOne(propOrValues, value, time ?? this.now());
    else {
      const t = typeof value === 'number' ? value : this.now();
      for (const [k, v] of Object.entries(propOrValues ?? {})) this.setOne(k, v, t);
    }
    return this;
  }

  private setOne(key: string, v: unknown, time: number): void {
    if (key === 'parent') return void this.parent(v as MacroLayer | string | null);
    if (key === 'group') return void this.joinGroup(v as MacroLayer | string | null);
    if (this.mb.isOption(this.layer, key)) return this.mb.applyProps(this, { [key]: v }, false);
    if (isApart(this, key)) {
      (coerce('vec2', v, `${this.layer.name}.position`) as number[]).forEach((n, i) => this.setOne(i ? 'y' : 'x', n, time));
      return;
    }
    if (key === 'timeRemap' && (v === null || v === false)) {
      this.layer.timeRemap = null;
      return;
    }
    const t = this.mb.target(this, key);
    const prop = this.mb.prop(this.layer, t.path);
    const lt = (time - this.layer.startTime) / (this.layer.stretch || 1);
    const mapped = t.map ? t.map(v) : v;
    let value: PropValue;
    if (t.component !== undefined) {
      const cur = evaluateProp(prop, lt, t.type);
      const vec = Array.isArray(cur) ? [...(cur as number[])] : [0, 0];
      vec[t.component] = coerce('number', mapped, key) as number;
      value = vec;
    } else value = t.options ? chooseOption(t.options, mapped, `${this.layer.name}.${key}`) : coerce(t.type, mapped, `${this.layer.name}.${key}`);
    setLayerProp(this.layer, t.path, value, time);
  }

  /** Remove animation, keeping the value at `time`. */
  clearKeys(prop: string, time = this.now()): this {
    if (isApart(this, prop)) return this.clearKeys('x', time).clearKeys('y', time);
    const t = this.mb.target(this, prop);
    const p = getPropForEdit(this.layer, t.path);
    if (p?.keyframes?.length) {
      p.value = evaluateProp(p, (time - this.layer.startTime) / (this.layer.stretch || 1), t.type);
      delete p.keyframes;
    }
    return this;
  }

  /** Remove an expression (pass null) or set one. */
  override expression(prop: string, code: string | null = null): this {
    if (code === null) {
      if (isApart(this, prop)) return this.expression('x').expression('y');
      const t = this.mb.target(this, prop);
      const p = getPropForEdit(this.layer, t.path);
      if (p) {
        delete p.expression;
        delete p.expressionEnabled;
      }
      return this;
    }
    return super.expression(prop, code);
  }

  get effects(): Array<{ id: string; type: string; name: string; enabled: boolean }> {
    return this.layer.effects.map((e) => ({ id: e.id, type: e.type, name: e.name ?? e.type, enabled: e.enabled }));
  }

  removeEffect(idOrName: string): this {
    this.layer.effects = this.layer.effects.filter((e) => e.id !== idOrName && e.name !== idOrName && e.type !== idOrName);
    return this;
  }

  duplicate(): MacroLayer {
    return this.wrap(duplicateLayers(this.comp, [this.layer.id])[0]);
  }

  remove(): void {
    deleteLayers(this.comp, [this.layer.id], this.now());
  }

  /** Move to a 1-based layer index (1 = top). */
  moveTo(index: number): this {
    reorderLayers(this.comp, [this.layer.id], Math.max(0, Math.floor(num(index, 'index')) - 1));
    return this;
  }

  /** Detach from the generating scene script so re-runs no longer touch it. */
  detach(): this {
    this.layer.script = null;
    return this;
  }
}

class MacroComp {
  private readonly b: SceneBuilder;
  constructor(
    private readonly ctx: MacroContext,
    readonly comp: Composition,
  ) {
    this.b = new SceneBuilder({ project: ctx.project, comp, scriptId: MACRO_SCRIPT_ID, log: ctx.log, plugins: ctx.plugins, ruler: ctx.ruler });
  }
  private wrap = (l: Layer) => Object.seal(new MacroLayer(this.b, l, this.comp, this.ctx));

  get id(): string {
    return this.comp.id;
  }
  get name(): string {
    return this.comp.name;
  }
  set name(v: string) {
    this.comp.name = String(v);
  }
  get width(): number {
    return this.comp.width;
  }
  get height(): number {
    return this.comp.height;
  }
  get fps(): number {
    return this.comp.fps;
  }
  set fps(v: number) {
    this.comp.fps = Math.max(1, Math.min(240, num(v, 'fps')));
  }
  get duration(): number {
    return this.comp.duration;
  }
  set duration(v: number) {
    const d = Math.max(1 / this.comp.fps, num(v, 'duration'));
    const fullWorkArea = Math.abs(this.comp.workArea[1] - this.comp.duration) < 1e-6;
    this.comp.duration = d;
    if (fullWorkArea || this.comp.workArea[1] > d) this.comp.workArea = [Math.min(this.comp.workArea[0], d), d];
  }
  get background(): string {
    return this.comp.background;
  }
  set background(v: string) {
    this.comp.background = coerce('color', v, 'background') as string;
  }
  /** Top-first, like the timeline. */
  get layers(): MacroLayer[] {
    return this.comp.layers.map(this.wrap);
  }
  layer(q: string | number): MacroLayer | null {
    const l = typeof q === 'number' ? this.comp.layers[Math.floor(q) - 1] : this.comp.layers.find((x) => x.name === q || x.id === q);
    return l ? this.wrap(l) : null;
  }
  /** Create a layer on top of the composition (same options as scene.create). */
  add(type: string, props: Record<string, unknown> = {}): MacroLayer {
    const { layer } = this.b.create(type, props);
    // a generator makes a group and what is in it, which come last to first
    const made = this.b.handles.splice(0).map((h) => h.layer);
    for (const l of made) l.script = null;
    this.comp.layers.unshift(...made.reverse());
    normalizeGroups(this.comp);
    return this.wrap(layer);
  }
  /** Put layers into a new group. Nothing moves; the group turns and scales around their middle. */
  group(name: string, layers: LayerHandle[] = []): MacroLayer {
    if (!Array.isArray(layers) || !layers.every((l) => l instanceof LayerHandle)) throw new ScriptError('comp.group(name, layers): layers must be an array of layers');
    const g = groupLayers(this.comp, layers.map((l) => l.id), { name: String(name) }, this.ctx.time);
    if (g) return this.wrap(g);
    return this.add('group', { name: String(name) });
  }
  marker(time: number, label = '', opts: { color?: string; duration?: number } = {}): void {
    this.comp.markers.push({ id: `mk_${Date.now().toString(36)}_${this.comp.markers.length}`, time: num(time, 'marker time'), label: String(label), color: opts.color, duration: opts.duration });
  }
}

function num(v: unknown, what: string): number {
  return coerce('number', v, what) as number;
}

export interface MacroApi {
  globals: Record<string, unknown>;
}

export function createMacroApi(ctx: MacroContext): MacroApi {
  const compObj = (c: Composition | undefined) => (c ? new MacroComp(ctx, c) : null);
  const active = compObj(ctx.project.compositions.find((c) => c.id === ctx.compId));
  const selection = active ? active.layers.filter((l) => ctx.selection.includes(l.id)) : [];
  const project = {
    get name() {
      return ctx.project.name;
    },
    set name(v: string) {
      ctx.project.name = String(v);
    },
    get compositions() {
      return ctx.project.compositions.map((c) => new MacroComp(ctx, c));
    },
    comp: (q: string) => compObj(ctx.project.compositions.find((c) => c.name === q || c.id === q)),
    get assets() {
      return ctx.project.assets.map((a) => Object.freeze({ id: a.id, name: a.name, kind: a.kind, width: a.width, height: a.height, duration: a.duration }));
    },
    createComposition: (opts: { name?: string; width?: number; height?: number; fps?: number; duration?: number; background?: string; transparent?: boolean } = {}) => {
      const c = createComposition(opts);
      ctx.project.compositions.push(c);
      return new MacroComp(ctx, c);
    },
  };
  const builder = new SceneBuilder({ project: ctx.project, comp: active?.comp ?? ctx.project.compositions[0], scriptId: MACRO_SCRIPT_ID, log: ctx.log, ruler: ctx.ruler });
  const animation = animationGlobals(builder);
  ctx.plugins?.bind(animation);
  const globals: Record<string, unknown> = {
    project,
    comp: active,
    selection,
    time: ctx.time,
    ...animation,
    describe,
  };
  return { globals };
}

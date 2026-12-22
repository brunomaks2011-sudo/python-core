/**
 * Renders frames of any project state away from the viewer: previews of generated scenes
 * before they are applied, pictures for a model to look at, and automatic checks that
 * need geometry or pixels.
 */
import { CompositionEvaluator, findComposition, type Asset, type Composition, type Project, type Vec2 } from '@nexus/core';
import { AssetCache, Engine } from '@nexus/engine';
import { ExpressionService } from '@nexus/scripting';
import { platform } from '../platform';
import { engineHost } from './engineHost';
import { plugins, usePlugins } from './plugins';
import { sounds } from './sounds';
import { createSandboxWorker } from './workers';

interface Stage {
  engine: Engine;
  expressions: ExpressionService;
  draw(time: number): Promise<void>;
  problems: ReadonlyMap<string, string>;
}

/** Run `fn` with a private engine showing `project`. */
async function onStage<T>(project: Project, comp: Composition, maxSize: number, times: number[], fn: (s: Stage) => Promise<T>): Promise<T> {
  await plugins.ready();
  project = await sounds.complete(project);
  const quality = Math.min(1, maxSize / Math.max(comp.width, comp.height));
  const expressions = new ExpressionService({ createWorker: createSandboxWorker, cacheSize: 500 });
  expressions.setPlugins(usePlugins.getState().active);
  const resolveAssetUrl = (a: Asset) => platform.assetUrl(a);
  const assets = engineHost.assetCache?.fork() ?? new AssetCache(resolveAssetUrl);
  let engine: Engine | null = null;
  try {
    const e = (engine = await Engine.create({
      width: Math.max(1, Math.round(comp.width * quality)),
      height: Math.max(1, Math.round(comp.height * quality)),
      preserveDrawingBuffer: true,
      resolveAssetUrl,
      assets,
      offline: true,
    }));
    e.setProject(project);
    expressions.setProject(project);
    if (expressions.active) {
      expressions.prefetch(comp.id, times);
      await expressions.flush();
    }
    return await fn({
      engine: e,
      expressions,
      problems: e.getDiagnostics(),
      draw: async (time) => void (await e.renderExact(comp.id, time, { quality, expressions: expressions.resolver, motionBlur: comp.motionBlur.enabled })),
    });
  } finally {
    engine?.destroy();
    assets.destroy();
    expressions.dispose();
  }
}

/** Stills of a composition, at most `maxSize` pixels on the long side. */
export async function renderFrames(project: Project, compId: string, times: number[], maxSize: number, signal?: AbortSignal): Promise<HTMLCanvasElement[]> {
  const comp = findComposition(project, compId);
  if (!comp) return [];
  return onStage(project, comp, maxSize, times, async (s) => {
    const out: HTMLCanvasElement[] = [];
    for (const t of times) {
      signal?.throwIfAborted();
      await s.draw(t);
      out.push(s.engine.snapshot());
    }
    return out;
  });
}

export interface Inspection {
  frames: Array<{ time: number; url: string }>;
  /** Things that do not work, such as a shader that does not compile. */
  errors: string[];
  /** Things that are probably not intended. */
  warnings: string[];
}

/** Two moments this far apart tell whether something moves. */
const REST = 1 / 12;
const TEXT_CHECKS = [0.2, 0.35, 0.5, 0.65, 0.8, 0.95];
const FRAMES = [0.12, 0.5, 0.88];
const PREVIEW = 480;

/**
 * Look at a composition the way a reviewer would: does everything compile, is there a
 * picture at all, is text cut off by the frame while it stands still?
 */
export async function inspectScene(project: Project, compId: string, opts: { layers?: ReadonlySet<string>; signal?: AbortSignal } = {}): Promise<Inspection> {
  const comp = findComposition(project, compId);
  if (!comp) return { frames: [], errors: [], warnings: [] };
  const mine = (id: string) => !opts.layers || opts.layers.has(id);
  const texts = comp.layers.filter((l) => l.type === 'text' && l.visible && mine(l.id)).slice(0, 60);
  const frameTimes = FRAMES.map((k) => k * comp.duration);
  const rests = texts.length && comp.duration > REST * 2 ? TEXT_CHECKS.map((k) => k * (comp.duration - REST)) : [];
  return onStage(project, comp, PREVIEW, [...frameTimes, ...rests.flatMap((t) => [t, t + REST])], async (s) => {
    const frames: Inspection['frames'] = [];
    const warnings: string[] = [];
    let flat = 0;
    for (const time of frameTimes) {
      opts.signal?.throwIfAborted();
      await s.draw(time);
      const shot = s.engine.snapshot();
      if (isFlat(shot)) flat++;
      frames.push({ time, url: shot.toDataURL('image/jpeg', 0.82) });
    }
    if (flat === frameTimes.length && comp.layers.some((l) => l.visible && l.type !== 'audio')) {
      warnings.push(`Nothing can be seen: the picture is one flat colour at ${frameTimes.map((t) => `${round(t)} s`).join(', ')}.`);
    }

    const cut = new Map<string, string>();
    for (const t of rests) {
      opts.signal?.throwIfAborted();
      const ev = new CompositionEvaluator(project, comp, { expressions: s.expressions.resolver });
      const visible = texts.filter((l) => !cut.has(l.id) && t >= l.inPoint && t < l.outPoint && ev.transform(l, t).opacity >= 0.35);
      if (!visible.length) continue;
      await s.draw(t);
      const before = new Map(visible.map((l) => [l.id, s.engine.geometry(comp.id, l.id)?.quad]));
      await s.draw(t + REST);
      for (const l of visible) {
        const a = before.get(l.id);
        const b = s.engine.geometry(comp.id, l.id)?.quad;
        if (!a || !b || a.some((p, i) => Math.hypot(p[0] - b[i][0], p[1] - b[i][1]) > 1)) continue;
        const problem = cutOff(b, comp);
        if (problem) cut.set(l.id, `The text layer ${JSON.stringify(l.name)} is cut off by the ${problem} at ${round(t)} s.`);
      }
    }
    warnings.push(...cut.values());

    const errors = [...s.problems].flatMap(([key, message]) => {
      const [kind, layerId, part] = key.split(':');
      const layer = comp.layers.find((l) => l.id === layerId);
      if (!layer || !mine(layerId)) return [];
      const effect = kind === 'effect' ? layer.effects.find((e) => e.id === part) : null;
      return [`${effect ? `The effect ${JSON.stringify(effect.name ?? effect.type)} on the layer` : `The ${layer.type} layer`} ${JSON.stringify(layer.name)} does not work: ${message}`];
    });
    return { frames, errors, warnings };
  });
}

const round = (v: number) => Math.round(v * 10) / 10;

/** Every pixel has (almost) the same colour. */
function isFlat(src: HTMLCanvasElement): boolean {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 36;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(src, 0, 0, c.width, c.height);
  const d = g.getImageData(0, 0, c.width, c.height).data;
  for (let i = 4; i < d.length; i += 4) if (Math.abs(d[i] - d[0]) + Math.abs(d[i + 1] - d[1]) + Math.abs(d[i + 2] - d[2]) + Math.abs(d[i + 3] - d[3]) > 6) return false;
  return true;
}

/** Which frame edges cut through a quad, or null when it is inside or completely outside. */
function cutOff(quad: Vec2[], comp: Composition): string | null {
  const xs = quad.map((p) => p[0]);
  const ys = quad.map((p) => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  if (x1 <= 0 || y1 <= 0 || x0 >= comp.width || y0 >= comp.height || x1 - x0 < 1) return null;
  const mx = comp.width * 0.015;
  const my = comp.height * 0.03; // line height leaves room above and below the letters
  const edges = [x0 < -mx && 'left', x1 > comp.width + mx && 'right', y0 < -my && 'top', y1 > comp.height + my && 'bottom'].filter(Boolean);
  if (!edges.length) return null;
  const size = x0 < -mx || x1 > comp.width + mx ? ` (the text is ${Math.round(x1 - x0)} px wide, the frame ${comp.width} px)` : '';
  return `${edges.join(' and ')} edge of the frame${size}`;
}

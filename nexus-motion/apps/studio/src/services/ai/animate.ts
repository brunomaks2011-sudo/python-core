/**
 * Macros from the animation assistant: tried on a copy of the project in the sandbox,
 * then applied as one undo step. The result is ordinary keyframes, layers, effects and
 * expressions.
 */
import type { AnimProp, Layer, Project } from '@nexus/core';
import { errorReport, type Verdict } from '@nexus/ai';
import { doc, type HistoryEntry } from '../../state/doc';
import { inspectScene } from '../frames';
import { keepUnchanged, scripts, type MacroContext } from '../scripts';
import { lastStep, problemLabel, stopped } from './scene';

export interface MacroValue {
  code: string;
  ctx: MacroContext;
  base: Project;
  next: Project;
  summary: string;
}

/** Run a macro without applying it. */
export async function tryMacro(code: string, ctx: MacroContext, signal?: AbortSignal): Promise<Verdict<MacroValue>> {
  const { res, base } = await scripts.tryMacro(code, ctx, { signal, quiet: true });
  if (!res.ok) {
    if (res.cancelled) throw stopped();
    const e = res.error;
    return { ok: false, report: errorReport(e.message, code, e.line, e.column), label: problemLabel(e) };
  }
  const next = keepUnchanged(base, res.value);
  const diff = compare(base, next);
  if (!diff.summary) {
    return { ok: false, report: 'The macro ran without an error but changed nothing in the project.', label: 'The macro changed nothing' };
  }
  // only shaders can still fail after the macro ran
  const shaders = diff.changed.filter((l) => l.type === 'shader' || l.effects.some((e) => e.type === 'customShader'));
  if (shaders.length && ctx.compId) {
    const look = await inspectScene(next, ctx.compId, { layers: new Set(shaders.map((l) => l.id)), signal });
    if (look.errors.length) return { ok: false, report: look.errors.join('\n'), label: look.errors[0].slice(0, 200) };
  }
  const warnings = res.logs.filter((l) => l.level === 'warn').map((l) => l.text);
  return { ok: true, value: { code, ctx, base, next, summary: diff.summary }, warnings };
}

/** Apply a tried macro. Runs it again when the project changed in the meantime. */
export async function commitMacro(v: MacroValue, label: string): Promise<HistoryEntry | null> {
  let next = v.next;
  if (!scripts.unchangedSince(v.base)) {
    const { res } = await scripts.tryMacro(v.code, v.ctx, { quiet: true });
    if (!res.ok) throw new Error(`The project changed while the answer was being written, and the macro no longer fits: ${res.error.message}`);
    next = keepUnchanged(doc.project, res.value);
  }
  doc.replace(label, next);
  return lastStep();
}

/* ------------------------------------------------------------------ what changed */

function keyframes(l: Layer): number {
  const count = (r: Record<string, AnimProp> | undefined) => Object.values(r ?? {}).reduce((n, p) => n + (p.keyframes?.length ?? 0), 0);
  return (
    count(l.transform) +
    count(l.props) +
    l.effects.reduce((n, e) => n + count(e.params), 0) +
    l.masks.reduce((n, m) => n + count(m as unknown as Record<string, AnimProp>), 0) +
    (l.objects ?? []).reduce((n, o) => n + count(o.props), 0) +
    (l.timeRemap?.keyframes?.length ?? 0)
  );
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** What is different, in words. Empty when nothing is. */
export function compare(a: Project, b: Project): { summary: string; changed: Layer[] } {
  const old = new Map(a.compositions.flatMap((c) => c.layers.map((l) => [l.id, l] as const)));
  const before = new Map(a.compositions.map((c) => [c.id, c]));
  const changed: Layer[] = [];
  let added = 0;
  let edited = 0;
  let kept = 0;
  let keys = 0;
  let other = 0;
  for (const c of b.compositions) {
    const was = before.get(c.id);
    if (was === c) {
      kept += c.layers.length;
      continue;
    }
    for (const l of c.layers) {
      const o = old.get(l.id);
      if (!o) added++;
      else {
        kept++;
        if (JSON.stringify(o) === JSON.stringify(l)) continue;
        edited++;
      }
      changed.push(l);
      keys += keyframes(l) - (o ? keyframes(o) : 0);
    }
    if (!was || JSON.stringify({ ...was, layers: was.layers.map((l) => l.id) }) !== JSON.stringify({ ...c, layers: c.layers.map((l) => l.id) })) other++;
  }
  const removed = old.size - kept;
  const parts = [
    added && `${plural(added, 'layer')} added`,
    edited && `${plural(edited, 'layer')} changed`,
    removed > 0 && `${plural(removed, 'layer')} removed`,
    keys && `${plural(Math.abs(keys), 'keyframe')} ${keys > 0 ? 'added' : 'removed'}`,
    b.compositions.length > a.compositions.length && `${plural(b.compositions.length - a.compositions.length, 'composition')} added`,
  ].filter(Boolean);
  if (!parts.length && (other || b.compositions.length !== a.compositions.length || JSON.stringify(a.settings) !== JSON.stringify(b.settings))) parts.push('Composition changed');
  return { summary: parts.join(' · '), changed };
}

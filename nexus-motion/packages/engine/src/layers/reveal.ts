/**
 * How text appears part by part. `reveal` runs from 0 to 1; every letter, word or line has
 * its own stretch of that way, so a linear reveal already looks right and overlapping
 * parts move at the same time. Plain functions, shared by the text layer and its tests.
 */
import { getNamedEasing } from '@nexus/core';

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/**
 * Where each part stands in the order of appearance: 0 is first, 1 is last. `rows` holds
 * the line of every part. "From the middle" and "from the ends" run in all lines at the
 * same time, the other orders through the whole text.
 */
export function revealRanks(rows: number[], order: string): number[] {
  const n = rows.length;
  const last = Math.max(1, n - 1);
  switch (order) {
    case 'backward':
      return rows.map((_, i) => (n - 1 - i) / last);
    case 'center':
    case 'edges': {
      const count = new Map<number, number>();
      for (const r of rows) count.set(r, (count.get(r) ?? 0) + 1);
      // lines that appear in one piece take turns instead
      const whole = count.size === n;
      const seen = new Map<number, number>();
      const far = rows.map((r, i) => {
        const at = whole ? i : (seen.get(r) ?? 0);
        seen.set(r, at + 1);
        return Math.abs(at - ((whole ? n : count.get(r)!) - 1) / 2);
      });
      const most = Math.max(...far, 0) || 1;
      return far.map((d) => (order === 'center' ? d / most : 1 - d / most));
    }
    case 'random': {
      // the same shuffle on every frame and every machine
      let seed = 7919 * n + 1;
      const next = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
      const shuffled = rows.map((_, i) => [next(), i]).sort((a, b) => a[0] - b[0]);
      const rank = new Array<number>(n);
      shuffled.forEach(([, i], place) => (rank[i] = place / last));
      return rank;
    }
    default:
      return rows.map((_, i) => i / last);
  }
}

/** How far one part has come when the whole is at `reveal`. Overlap 0: one after another, 1: all at once. */
export function partProgress(reveal: number, rank: number, n: number, overlap: number): number {
  const span = 1 / n + (1 - 1 / n) * clamp01(overlap);
  return clamp01((reveal - rank * (1 - span)) / span);
}

/** Offset from the resting place. */
export interface PartPose {
  x: number;
  y: number;
  scale: number;
  /** Degrees. */
  rotation: number;
  alpha: number;
}

const backOut = getNamedEasing('easeOutBack')!;

/**
 * Pose of a part at `t` (0 hidden, 1 at rest). Distances follow the font size `em`;
 * `clip` is the height of the line box when lines hide what is outside of them.
 */
export function partPose(look: string, t: number, amount: number, em: number, clip = 0): PartPose {
  const e = 1 - (1 - t) ** 3;
  const away = (1 - e) * amount;
  const pose: PartPose = { x: 0, y: 0, scale: 1, rotation: 0, alpha: Math.min(1, t * 1.8) };
  switch (look) {
    case 'rise':
    case 'drop': {
      const from = look === 'rise' ? 1 : -1;
      if (clip) return { ...pose, y: from * clip * (1 - e), alpha: t > 0 ? 1 : 0 };
      return { ...pose, y: from * 0.8 * em * away };
    }
    case 'slide':
      return { ...pose, x: 1.1 * em * away };
    case 'zoom':
      return { ...pose, scale: 1 + 1.6 * away };
    case 'pop':
      return { ...pose, scale: Math.max(0, 1 - (1 - backOut(t)) * Math.max(0, Math.min(1, amount))), alpha: Math.min(1, t * 6) };
    case 'spin':
      return { ...pose, rotation: -100 * away, scale: 1 - 0.6 * (1 - e), y: 0.35 * em * away };
    default:
      return pose;
  }
}

export interface TextPart {
  text: string;
  line: number;
  /** What precedes it in its line. */
  before: string;
}

/** Joined and right-to-left scripts change shape and order when they are cut up or spaced out. */
export const KEEP_WHOLE = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;

let segmenter: Intl.Segmenter | null = null;
/** What readers see as letters: accents and emoji sequences stay together. */
export function letters(text: string): string[] {
  if (typeof Intl === 'undefined' || !('Segmenter' in Intl)) return Array.from(text);
  segmenter ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  return Array.from(segmenter.segment(text), (s) => s.segment);
}

/** Cut laid out lines into the parts that appear one by one. */
export function textParts(lines: string[], by: string): TextPart[] {
  const out: TextPart[] = [];
  lines.forEach((text, line) => {
    if (!text.trim()) return;
    if (by === 'lines' || KEEP_WHOLE.test(text)) return void out.push({ text, line, before: '' });
    let before = '';
    for (const part of by === 'words' ? text.split(/(\s+)/) : letters(text)) {
      if (part.trim()) out.push({ text: part, line, before });
      before += part;
    }
  });
  return out;
}

/** The typed part of laid out lines: `amount` of all letters, words or lines. */
export function typedLines(lines: string[], amount: number, by: string): string[] {
  const a = clamp01(amount);
  if (a >= 1) return lines;
  if (by === 'lines') return lines.slice(0, Math.round(lines.length * a));
  const cut = lines.map((l) => (by === 'words' ? l.split(/(\s+)/).filter(Boolean) : letters(l)));
  const counts = (s: string) => by !== 'words' || !!s.trim();
  let keep = Math.round(cut.flat().filter(counts).length * a);
  const out: string[] = [];
  for (const parts of cut) {
    let shown = '';
    for (const p of parts) {
      if (counts(p) && keep-- <= 0) return shown.trimEnd() ? [...out, shown.trimEnd()] : out;
      shown += p;
    }
    out.push(shown);
  }
  return out;
}

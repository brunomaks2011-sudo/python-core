/**
 * Text layers. Every line is drawn on its own, so a typed line never moves while it grows.
 * While text appears part by part, each letter, word or line is a sprite placed where it
 * will rest (kerning included) and posed by `reveal.ts`; `textSheet.ts` draws them.
 */
import { CanvasTextMetrics, Container, Graphics, TextStyle, fontStringFromTextStyle } from 'pixi.js';
import { boxAround, parseColor, type Box, type PropValue, type TextLook, type Vec2 } from '@nexus/core';
import type { AssetCache } from '../assets/AssetCache';
import { KEEP_WHOLE, partPose, partProgress, revealRanks, textParts, typedLines } from './reveal';
import { MAX_SHEET, TextSheet, advance, fitting, ink, type Pen, type Run } from './textSheet';
import type { ContentFrame, LayerContent, Rect } from './types';

const num = (v: PropValue | undefined, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

function css(color: PropValue | undefined, fallback: string): string {
  const [r, g, b, a] = parseColor(typeof color === 'string' ? color : fallback);
  return `rgba(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)}, ${a})`;
}

function applyCase(text: string, mode: string): string {
  if (mode === 'upper') return text.toUpperCase();
  if (mode === 'lower') return text.toLowerCase();
  return text;
}

interface Line {
  text: string;
  x: number;
  width: number;
}

/** Everything that depends on text and style, but not on the reveal. */
interface Layout {
  pen: Pen;
  em: number;
  lines: Line[];
  lineHeight: number;
  /** From the top of a line to its baseline. */
  baseline: number;
  /** Height that holds every letter of the font. */
  box: number;
  bounds: Rect;
}

interface Placed {
  node: Container;
  /** Middle of the part at rest, relative to the block's top left corner. */
  x: number;
  y: number;
}

/** A stretch of a line that is drawn in one piece. */
interface Piece {
  text: string;
  /** Where it starts in the text of its line. */
  at: number;
  show(text: string): void;
}

/** The lines of a text and where they stand. */
function layOut(text: string, p: Readonly<Record<string, PropValue>>, families: string[]): Layout {
  const style = (shrink: number) => {
    const fontSize = Math.max(1, num(p.fontSize, 96)) * shrink;
    const wrap = num(p.wrapWidth, 0);
    return new TextStyle({
      fontFamily: families,
      fontSize,
      fontWeight: String(p.fontWeight ?? '700') as TextStyle['fontWeight'],
      fontStyle: String(p.fontStyle ?? 'normal') as TextStyle['fontStyle'],
      letterSpacing: KEEP_WHOLE.test(text) ? 0 : num(p.letterSpacing, 0) * shrink,
      lineHeight: fontSize * num(p.lineHeight, 1.15),
      wordWrap: wrap > 0,
      wordWrapWidth: wrap > 0 ? wrap : 100000,
      stroke: p.strokeEnabled === true ? { color: 0, width: num(p.strokeWidth, 4) * shrink } : undefined,
    });
  };
  let shrink = 1;
  let m = CanvasTextMetrics.measureText(text || ' ', style(1));
  const fit = num(p.fitWidth, 0);
  if (fit > 0 && m.width > fit) {
    shrink = fit / m.width;
    m = CanvasTextMetrics.measureText(text || ' ', style(shrink));
  }
  const used = style(shrink);
  const stroke = p.strokeEnabled === true ? num(p.strokeWidth, 4) * shrink : 0;
  const align = String(p.align ?? 'center');
  const k = align === 'left' ? 0 : align === 'right' ? 1 : 0.5;
  const { width, height, lineHeight, fontProperties } = m;
  const letterBox = fontProperties.ascent + fontProperties.descent;
  return {
    pen: {
      font: fontStringFromTextStyle(used),
      letterSpacing: used.letterSpacing,
      fill: css(p.fill, '#FFFFFF'),
      stroke: stroke > 0 ? { color: css(p.stroke, '#000000'), width: stroke } : null,
    },
    em: used.fontSize,
    lines: m.lines.map((line, i) => ({ text: line, x: stroke / 2 + (m.maxLineWidth - m.lineWidths[i]) * k, width: m.lineWidths[i] })),
    lineHeight,
    baseline: stroke / 2 + fontProperties.ascent + Math.max(0, (lineHeight - fontProperties.fontSize) / 2),
    box: Math.max(lineHeight, letterBox),
    // the layer's position is the point the text is aligned to: its left edge, middle or right edge
    bounds: { x: -width * k, y: -height / 2, width, height },
  };
}

/** The text as it is shown, and the CSS families that draw it. This starts loading its fonts. */
function lettering(p: Readonly<Record<string, PropValue>>, assets: AssetCache): { text: string; families: string[] } {
  const text = applyCase(String(p.text ?? ''), String(p.textCase ?? 'none'));
  const face = (font: string) => assets.fontFamily(font, String(p.fontWeight ?? '700'), String(p.fontStyle ?? 'normal'), text);
  return { text, families: [...new Set([face(String(p.font || 'Inter')), face('Inter')]), 'Segoe UI', 'Helvetica Neue', 'Arial', 'sans-serif'] };
}

/** The room that the letters of a text take, from the place of its layer. Its fonts have to be loaded. */
export function textInk(look: TextLook, assets: AssetCache): Box {
  const p = look as Record<string, PropValue>;
  const { text, families } = lettering(p, assets);
  const { lines, bounds, baseline, lineHeight, pen } = layOut(text, p, families);
  const corners = lines.flatMap((l, i): Vec2[] => {
    if (!l.text.trim()) return [];
    const { left, top, right, bottom } = ink(l.text, pen);
    const [x, y] = [bounds.x + l.x, bounds.y + i * lineHeight + baseline];
    return [[x + left, y + top], [x + right, y + bottom]];
  });
  return boxAround(corners) ?? { x: 0, y: 0, width: 0, height: 0 };
}

export class TextContent implements LayerContent {
  readonly view = new Container();
  flat = false;
  private rows: Container[] = [];
  private masks: Graphics[] = [];
  private placed: Placed[] = [];
  private pieces: Piece[][] = [];
  private sheets: TextSheet[] = [];
  private ranks: number[] = [];
  private layout: Layout | null = null;
  private layoutKey = '';
  private builtKey = '';
  private epoch = 0;

  update(frame: ContentFrame): void {
    const p = frame.props;
    const { assets } = frame.services;
    const { text, families } = lettering(p, assets);
    const res = Math.min(4, Math.max(0.5, Math.ceil(frame.viewScale * frame.worldScale * 4) / 4));
    const key = JSON.stringify([text, families[0], p.fontSize, p.fontWeight, p.fontStyle, p.align, p.fill, p.letterSpacing, p.lineHeight, p.wrapWidth, p.fitWidth, p.strokeEnabled, p.stroke, p.strokeWidth, assets.epoch]);
    if (key !== this.layoutKey || !this.layout) {
      this.layoutKey = key;
      this.epoch++;
      this.layout = layOut(text, p, families);
    }

    const look = String(p.revealStyle ?? 'type');
    const by = String(p.revealMode ?? 'characters');
    const reveal = Math.max(0, Math.min(1, num(p.reveal, 1)));
    if (look === 'type' || reveal <= 0 || reveal >= 1) this.showLines(typedLines(this.layout.lines.map((l) => l.text), reveal, look === 'type' ? by : 'lines'), res);
    else this.showParts(look, by, reveal, p, res);
  }

  /** One container per line. */
  private setRows(n: number): void {
    const { bounds } = this.layout!;
    while (this.rows.length < n) this.rows.push(this.view.addChild(new Container()));
    this.rows.forEach((row, i) => {
      row.visible = i < n;
      row.position.set(bounds.x, bounds.y);
    });
  }

  private clear(): void {
    for (const row of this.rows) {
      row.mask = null;
      for (const c of row.removeChildren()) c.destroy({ children: true });
    }
    for (const g of this.masks) if (!g.destroyed) g.destroy();
    for (const s of this.sheets) s.destroy();
    this.sheets = [];
    this.masks = [];
    this.placed = [];
    this.pieces = [];
  }

  /** Text of a line that starts `left` px into it, cut into runs that fit on a sheet. */
  private runs(text: string, left: number, res: number, room = 0): Run[] {
    const { pen, em } = this.layout!;
    const limit = MAX_SHEET / res - 2 * (room + (pen.stroke?.width ?? 0) + em * 0.5);
    let before = '';
    return fitting(text, pen, limit).map((part) => {
      before += part;
      return { text: part, left: left + (before === part ? 0 : advance(before, pen) - advance(part, pen)) };
    });
  }

  /** Texels per px. Enormous letters stay below the largest texture there is. */
  private density(res: number): number {
    return Math.min(res, MAX_SHEET / (this.layout!.em * 2));
  }

  private showLines(shown: string[], viewRes: number): void {
    const { lines, lineHeight, baseline, pen, box, em } = this.layout!;
    const key = `lines|${this.epoch}|${viewRes}`;
    if (key !== this.builtKey) {
      this.builtKey = key;
      this.clear();
      this.setRows(lines.length);
      const res = this.density(viewRes);
      // the last letter of a typed text may reach further than it does inside of the line
      const room = em * 0.2;
      this.pieces = lines.map((l, i) => {
        const node = this.rows[i].addChild(new Container());
        node.position.set(l.x, i * lineHeight);
        const pieces: Piece[] = [];
        let at = 0;
        let runs = this.runs(l.text, 0, res, room);
        while (runs.length) {
          const sheet = new TextSheet(runs, pen, baseline, res, room);
          this.sheets.push(sheet);
          sheet.runs.forEach(({ sprite, write }, k) => {
            node.addChild(sprite);
            const show = (text: string) => {
              sprite.visible = text !== '';
              if (text) write(text);
            };
            pieces.push({ text: runs[k].text, at, show });
            at += runs[k].text.length;
          });
          runs = sheet.rest;
        }
        return pieces;
      });
    }
    this.flat = this.pieces.every((pieces) => pieces.length < 2) && (lines.length < 2 || lineHeight >= box + (pen.stroke?.width ?? 0));
    this.pieces.forEach((pieces, i) => {
      const line = shown[i] ?? '';
      for (const { text, at, show } of pieces) show(line.slice(at, at + text.length));
    });
  }

  private showParts(look: string, by: string, reveal: number, p: Record<string, PropValue>, viewRes: number): void {
    const { lines, lineHeight, baseline, pen, box, em } = this.layout!;
    const clip = p.revealClip === true && (look === 'rise' || look === 'drop');
    const order = String(p.revealOrder ?? 'forward');
    const key = `parts|${this.epoch}|${viewRes}|${by}|${order}|${clip}`;
    if (key !== this.builtKey) {
      this.builtKey = key;
      this.clear();
      this.setRows(lines.length);
      const parts = textParts(lines.map((l) => l.text), by);
      this.ranks = revealRanks(parts.map((part) => part.line), order);
      const res = this.density(viewRes);
      const all: Array<Run & { node: Container; origin: number }> = [];
      this.placed = parts.map((part) => {
        const width = advance(part.text, pen);
        const left = part.before ? advance(part.before + part.text, pen) - width : 0;
        const node = this.rows[part.line].addChild(new Container());
        node.pivot.set(width / 2, lineHeight / 2);
        for (const run of this.runs(part.text, left, res)) all.push({ ...run, node, origin: left });
        return { node, x: lines[part.line].x + left + width / 2, y: (part.line + 0.5) * lineHeight };
      });
      for (let done = 0; done < all.length; ) {
        const sheet = new TextSheet(all.slice(done), pen, baseline, res);
        this.sheets.push(sheet);
        for (const { sprite } of sheet.runs) {
          const { node, origin } = all[done++];
          sprite.x -= origin;
          node.addChild(sprite);
        }
      }
      if (clip) {
        this.masks = lines.map((l, i) => {
          const g = new Graphics().rect(l.x - em * 0.3, (i + 0.5) * lineHeight - box / 2, l.width + em * 0.6, box).fill(0xffffff);
          this.rows[i].addChild(g);
          this.rows[i].mask = g;
          return g;
        });
      }
    }
    this.flat = false;
    const n = this.placed.length;
    const overlap = num(p.revealOverlap, 0.6);
    const amount = num(p.revealAmount, 1);
    this.placed.forEach(({ node, x, y }, i) => {
      const pose = partPose(look, partProgress(reveal, this.ranks[i], n, overlap), amount, em, clip ? box : 0);
      node.visible = pose.alpha > 0 && pose.scale > 0;
      node.alpha = pose.alpha;
      node.position.set(x + pose.x, y + pose.y);
      node.scale.set(pose.scale);
      node.angle = pose.rotation;
    });
  }

  bounds(): Rect {
    return this.layout?.bounds ?? { x: 0, y: 0, width: 0, height: 0 };
  }

  destroy(): void {
    this.clear();
    this.view.destroy({ children: true });
  }
}

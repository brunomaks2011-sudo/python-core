/**
 * Draws runs of text into textures. Runs share a sheet, so a title animated letter by letter
 * needs one texture instead of thirty, and all runs of a line lie on one grid of texels, so
 * a letter drawn on its own looks exactly like the same letter in its line.
 */
import { CanvasSource, Rectangle, Sprite, Texture } from 'pixi.js';
import { letters } from './reveal';

/** Longest side of a sheet (px); graphics cards refuse very large textures. */
export const MAX_SHEET = 4096;
/** Empty texels around every run, so that neighbors never shine through. */
const MARGIN = 2;

export interface Pen {
  /** CSS font. */
  font: string;
  letterSpacing: number;
  /** CSS color. */
  fill: string;
  stroke: { color: string; width: number } | null;
}

export interface Run {
  text: string;
  /** Where its first letter starts in the line (px). */
  left: number;
}

let measuring: CanvasRenderingContext2D | null = null;

function measure(text: string, pen: Pen): TextMetrics {
  measuring ??= document.createElement('canvas').getContext('2d')!;
  measuring.font = pen.font;
  return measuring.measureText(text);
}

/** Distance from the start of a run to the letter that follows it. */
export function advance(text: string, pen: Pen): number {
  return text ? measure(text, pen).width + (letters(text).length - 1) * pen.letterSpacing : 0;
}

/** Cut a run between words, or inside of a very long word, so that no piece is wider than `limit`. */
export function fitting(text: string, pen: Pen, limit: number): string[] {
  if (advance(text, pen) <= limit) return [text];
  const out: string[] = [];
  let run = '';
  const add = (part: string) => {
    if (run && advance(run + part, pen) > limit) {
      out.push(run);
      run = '';
    }
    run += part;
  };
  for (const word of text.split(/(?<=\s)/)) {
    if (advance(word, pen) <= limit) add(word);
    else letters(word).forEach(add);
  }
  return run ? [...out, run] : out;
}

/** What is painted in one go: the whole run, or its letters when they are spaced out. */
function strokes(text: string, pen: Pen): Run[] {
  if (!pen.letterSpacing) return [{ text, left: 0 }];
  let before = '';
  return letters(text).map((letter) => {
    before += letter;
    return { text: letter, left: advance(before, pen) - advance(letter, pen) };
  });
}

/** What the letters of a run cover, from where it starts on its baseline. */
export function ink(text: string, pen: Pen): { left: number; top: number; right: number; bottom: number } {
  const room = (pen.stroke?.width ?? 0) / 2;
  const all = strokes(text, pen)
    .filter((part) => part.text.trim())
    .map(({ text: part, left }) => {
      const m = measure(part, pen);
      return [left - m.actualBoundingBoxLeft, -m.actualBoundingBoxAscent, left + m.actualBoundingBoxRight, m.actualBoundingBoxDescent];
    });
  const edge = (k: number) => all.map((b) => b[k]);
  return { left: Math.min(...edge(0)) - room, top: Math.min(...edge(1)) - room, right: Math.max(...edge(2)) + room, bottom: Math.max(...edge(3)) + room };
}

interface Cell {
  /** Place on the sheet, in texels. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Texel of the line's grid that its left top corner lies on. */
  column: number;
  row: number;
}

export interface DrawnRun {
  /** Placed in the coordinates of the line: its first letter starts at `left`, its top is 0. */
  sprite: Sprite;
  /** Show another text at the same place, for example the first letters only. */
  write(text: string): void;
}

export class TextSheet {
  readonly runs: DrawnRun[];
  private readonly source: CanvasSource | null = null;
  private readonly textures: Texture[] = [];
  private readonly ctx: CanvasRenderingContext2D | null = null;
  /** Runs that found no room here. */
  readonly rest: Run[];

  /**
   * @param baseline distance of the baseline from the top of the line (px)
   * @param room extra space (px) for texts written later
   */
  constructor(runs: Run[], private readonly pen: Pen, private readonly baseline: number, private readonly resolution: number, room = 0) {
    const cells = runs.map((run) => this.cell(run, room));
    const area = cells.reduce((sum, c) => sum + c.width * c.height, 0);
    const width = Math.min(MAX_SHEET, Math.max(Math.ceil(Math.sqrt(area) * 1.1), ...cells.map((c) => c.width)));
    let [x, y, tallest, fits] = [0, 0, 0, 0];
    for (const c of cells) {
      if (x && x + c.width > width) {
        y += tallest;
        x = tallest = 0;
      }
      if (fits && y + c.height > MAX_SHEET) break;
      c.x = x;
      c.y = y;
      x += c.width;
      tallest = Math.max(tallest, c.height);
      fits++;
    }
    this.rest = runs.slice(fits);

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, width);
    canvas.height = Math.max(1, y + tallest);
    // drawn by the processor: the same pixels on every machine, and nothing to read back
    this.ctx = canvas.getContext('2d', { willReadFrequently: true });
    this.source = new CanvasSource({ resource: canvas, resolution });
    this.runs = runs.slice(0, fits).map((run, i) => this.place(run, cells[i]));
  }

  /** The space a run needs. */
  private cell({ text, left }: Run, room: number): Cell {
    const { pen, resolution: res } = this;
    const reach = (pen.stroke?.width ?? 0) / 2 + room;
    let [x0, x1, y0, y1] = [0, 0, 0, 0];
    for (const s of strokes(text, pen)) {
      const m = measure(s.text, pen);
      x0 = Math.min(x0, s.left - m.actualBoundingBoxLeft);
      x1 = Math.max(x1, s.left + m.actualBoundingBoxRight);
      y0 = Math.min(y0, -m.actualBoundingBoxAscent);
      y1 = Math.max(y1, m.actualBoundingBoxDescent);
    }
    const column = Math.floor((left + x0 - reach) * res) - MARGIN;
    const row = Math.floor((this.baseline + y0 - reach) * res) - MARGIN;
    return {
      x: 0,
      y: 0,
      width: Math.min(MAX_SHEET, Math.ceil((left + x1 + reach) * res) + MARGIN - column),
      height: Math.min(MAX_SHEET, Math.ceil((this.baseline + y1 + reach) * res) + MARGIN - row),
      column,
      row,
    };
  }

  private place(run: Run, cell: Cell): DrawnRun {
    const res = this.resolution;
    const texture = new Texture({ source: this.source!, frame: new Rectangle(cell.x / res, cell.y / res, cell.width / res, cell.height / res) });
    this.textures.push(texture);
    const sprite = new Sprite(texture);
    sprite.position.set(cell.column / res, cell.row / res);
    let written = run.text;
    this.draw(run, cell);
    return {
      sprite,
      write: (text) => {
        if (text === written) return;
        written = text;
        this.draw({ text, left: run.left }, cell);
        this.source!.update();
      },
    };
  }

  private draw({ text, left }: Run, cell: Cell): void {
    const { pen, resolution: res } = this;
    const ctx = this.ctx!;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.beginPath();
    ctx.rect(cell.x, cell.y, cell.width, cell.height);
    ctx.clip();
    ctx.clearRect(cell.x, cell.y, cell.width, cell.height);
    ctx.setTransform(res, 0, 0, res, cell.x - cell.column + left * res, cell.y - cell.row + this.baseline * res);
    ctx.font = pen.font;
    ctx.textBaseline = 'alphabetic';
    const parts = strokes(text, pen);
    if (pen.stroke?.width) {
      ctx.strokeStyle = pen.stroke.color;
      ctx.lineWidth = pen.stroke.width;
      ctx.lineJoin = 'round';
      for (const s of parts) ctx.strokeText(s.text, s.left, 0);
    }
    ctx.fillStyle = pen.fill;
    for (const s of parts) ctx.fillText(s.text, s.left, 0);
    ctx.restore();
  }

  destroy(): void {
    for (const t of this.textures) t.destroy();
    this.source?.destroy();
  }
}

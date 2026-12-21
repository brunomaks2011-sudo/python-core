/**
 * Fonts for extruded 3D text. Outlines are parsed on demand from TTF, OTF or WOFF files:
 * bundled families are split per writing system, so only the files a text needs are
 * fetched. Characters a font lacks come from the fallback family (Inter), then from the
 * built-in typeface.
 */
import type { Font, FontData } from 'three/addons/loaders/FontLoader.js';
import { findFont, type FontOutlineFile } from '@nexus/core';
import type { AssetCache } from '../assets/AssetCache';

const FALLBACK = 'Inter';

interface OutlineFile {
  data: FontData | null;
  error?: string;
}

interface Source {
  key: string;
  url: () => Promise<string>;
}

const covers = (file: FontOutlineFile, codes: number[]) => file.ranges.some(([a, b]) => codes.some((c) => c >= a && c <= b));

export class OutlineFonts {
  private files = new Map<string, OutlineFile>();
  private merged = new Map<string, { version: string; font: Font }>();

  constructor(
    private readonly FontClass: new (data: FontData) => Font,
    private readonly base: FontData,
  ) {}

  /**
   * Font able to draw `text`. Files still loading are followed by the asset cache (which
   * re-renders when they arrive); `version` changes whenever the glyphs do.
   */
  get(name: string, text: string, assets: AssetCache): { font: Font; version: string; error?: string } {
    const codes = [...new Set(text)].map((c) => c.codePointAt(0)!).filter((c) => c > 32);
    const own = this.sources(name, codes, assets);
    const fallback = name === FALLBACK ? [] : this.sources(FALLBACK, codes, assets);
    for (const s of [...own, ...fallback]) this.load(s, assets);

    const ready = (list: Source[]) => list.filter((s) => this.files.get(s.key)?.data);
    const parts = [...ready(fallback), ...ready(own)];
    const version = parts.map((s) => s.key).join('|');
    let m = this.merged.get(name);
    if (!m || m.version !== version) {
      const datas = parts.map((s) => this.files.get(s.key)!.data!);
      const main = ready(own).length ? datas[datas.length - 1] : (datas[0] ?? this.base);
      m = { version, font: new this.FontClass({ ...main, glyphs: Object.assign({}, this.base.glyphs, ...datas.map((d) => d.glyphs)) }) };
      this.merged.set(name, m);
    }
    return { font: m.font, version, error: own.map((s) => this.files.get(s.key)?.error).find(Boolean) };
  }

  private sources(name: string, codes: number[], assets: AssetCache): Source[] {
    const asset = assets.get(name);
    if (asset?.kind === 'font') return [{ key: `${asset.id}:${asset.uri}`, url: () => assets.url(asset.id)! }];
    const files = findFont(name)?.outlines ?? [];
    return files.filter((f) => covers(f, codes)).map((f) => ({ key: f.url, url: async () => f.url }));
  }

  private load(src: Source, assets: AssetCache): void {
    if (this.files.has(src.key)) return;
    const file: OutlineFile = { data: null };
    this.files.set(src.key, file);
    assets
      .follow(
        (async () => {
          const [{ TTFLoader }, res] = await Promise.all([import('three/addons/loaders/TTFLoader.js'), src.url().then((u) => fetch(u))]);
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const json = new TTFLoader().parse(await res.arrayBuffer()) as unknown as FontData & { ascender: number; descender: number };
          // TTFLoader leaves these in font units; line spacing needs them in glyph units
          file.data = { ...json, boundingBox: { xMin: 0, xMax: 0, yMin: json.descender, yMax: json.ascender }, underlineThickness: 0 };
        })(),
      )
      .catch((err) => {
        file.error = `3D text needs a TTF, OTF or WOFF font (${(err as Error).message})`;
      });
  }
}

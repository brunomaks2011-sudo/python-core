/** The files of docs/ as pages: what is in them, and where. Each is loaded when it is read first. */

const files = import.meta.glob<string>('../../../../docs/*.md', { query: '?raw', import: 'default' });

export const GUIDES = [
  { file: 'GUIDE.md', title: 'User Guide' },
  { file: 'SCRIPTING.md', title: 'Scripting' },
  { file: 'EXPRESSIONS.md', title: 'Expressions' },
  { file: 'REFERENCE.md', title: 'Reference' },
  { file: 'AI_HUB.md', title: 'AI Hub' },
  { file: 'PLUGIN_SDK.md', title: 'Plugin SDK' },
  { file: 'PROJECT_FORMAT.md', title: 'Project Format' },
  { file: 'SECURITY.md', title: 'Security' },
  { file: 'ARCHITECTURE.md', title: 'Architecture' },
  { file: 'ROADMAP.md', title: 'Roadmap' },
  { file: 'THIRD_PARTY.md', title: 'Software and Fonts' },
];

/* ------------------------------------------------------------------ pages */

export type DocBlock =
  | { kind: 'heading'; level: number; text: string; slug: string }
  | { kind: 'text'; text: string }
  /** `role` is the second word of the fence: what a listing is for (scene, macro, plugin…). */
  | { kind: 'code'; language: string; role: string; code: string };

/** Text without its marks. */
export const plain = (markdown: string) => markdown.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/[`*]/g, '').replace(/\\\|/g, '|');

/** Anchors like those on GitHub. */
export const slugOf = (heading: string) =>
  plain(heading)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .trim()
    .replace(/\s/g, '-');

export function parseDoc(source: string): DocBlock[] {
  const out: DocBlock[] = [];
  const used = new Map<string, number>();
  const lines = source.split('\n');
  let text: string[] = [];
  const flush = () => {
    if (text.some((l) => l.trim())) out.push({ kind: 'text', text: text.join('\n').trim() });
    text = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const fence = /^```(\S*)\s*(\S*)/.exec(lines[i]);
    const head = /^(#{1,6})\s+(.*)$/.exec(lines[i]);
    if (fence) {
      flush();
      const code: string[] = [];
      while (++i < lines.length && !lines[i].startsWith('```')) code.push(lines[i]);
      out.push({ kind: 'code', language: fence[1], role: fence[2], code: code.join('\n') });
    } else if (head) {
      flush();
      const slug = slugOf(head[2]);
      const n = used.get(slug) ?? 0;
      used.set(slug, n + 1);
      out.push({ kind: 'heading', level: head[1].length, text: head[2], slug: n ? `${slug}-${n}` : slug });
    } else text.push(lines[i]);
  }
  flush();
  return out;
}

const pages = new Map<string, Promise<DocBlock[]>>();

export function readDoc(file: string): Promise<DocBlock[]> {
  let page = pages.get(file);
  if (!page) {
    const load = Object.entries(files).find(([name]) => name.endsWith(`/${file}`))?.[1];
    page = load ? load().then(parseDoc) : Promise.reject(new Error(`There is no ${file}.`));
    pages.set(file, page);
    page.catch(() => pages.delete(file));
  }
  return page;
}

/* ------------------------------------------------------------------ search */

export interface DocHit {
  file: string;
  title: string;
  heading: string;
  slug: string | null;
  /** The words around the first match. */
  excerpt: string;
}

/** A text block as it reads: without marks of tables and lists. */
const words = (markdown: string) => plain(markdown.replace(/^[\s|:-]+$/gm, '').replace(/^\s*(?:[-*]|\d+\.)\s+/gm, '')).replace(/\s*\|\s*/g, ' ');

/** Whole words around a place in a text, with dots where something is left out. */
function excerpt(text: string, at: number): string {
  const before = Math.max(0, at - 60);
  const from = before && Math.max(text.lastIndexOf('\n', at), text.indexOf(' ', before)) + 1;
  const end = text.length > from + 170 ? text.lastIndexOf(' ', from + 170) : text.length;
  return `${from && text[from - 1] !== '\n' ? '… ' : ''}${text.slice(from, end).replace(/\s+/g, ' ').trim()}${end < text.length ? ' …' : ''}`;
}

/** Sections with all of the words, those that have them in the heading first. */
export async function searchDocs(query: string, limit = 40): Promise<DocHit[]> {
  const wanted = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!wanted.length) return [];
  const found: Array<DocHit & { score: number }> = [];
  for (const { file, title } of GUIDES) {
    let section: { heading: string; slug: string | null; body: string } = { heading: title, slug: null, body: '' };
    const sections = [section];
    for (const b of await readDoc(file)) {
      if (b.kind === 'heading') sections.push((section = { heading: plain(b.text), slug: b.level === 1 ? null : b.slug, body: '' }));
      else section.body += `${b.kind === 'code' ? b.code : words(b.text)}\n`;
    }
    for (const s of sections) {
      const heading = s.heading.toLowerCase();
      const body = s.body.toLowerCase();
      if (!wanted.every((w) => heading.includes(w) || body.includes(w))) continue;
      const at = body.indexOf(wanted.find((w) => body.includes(w)) ?? '');
      const score = wanted.filter((w) => heading.includes(w)).length * 10 + wanted.reduce((n, w) => n + Math.min(3, body.split(w).length - 1), 0);
      found.push({ file, title, heading: s.heading, slug: s.slug, excerpt: excerpt(s.body, Math.max(0, at)), score });
    }
  }
  return found.sort((a, b) => b.score - a.score).slice(0, limit);
}

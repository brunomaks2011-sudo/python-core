/**
 * Reading code out of model answers. Works on partial text too, so the UI can show code
 * while it is being written.
 */
export interface CodeBlock {
  /** Lower-case language from the fence ("js", "glsl"...), or ''. */
  lang: string;
  code: string;
  /** False while streaming, or when the answer was cut off inside the block. */
  closed: boolean;
}

export type Segment = { type: 'text'; text: string } | ({ type: 'code' } & CodeBlock);

const OPEN = /^ {0,3}(`{3,}|~{3,})[ \t]*([^\s`]*)[^`]*$/;

/** Split an answer into prose and fenced code blocks. */
export function parseAnswer(markdown: string): Segment[] {
  const out: Segment[] = [];
  const lines = markdown.split('\n');
  let prose: string[] = [];
  const flush = () => {
    const text = prose.join('\n').trim();
    if (text) out.push({ type: 'text', text });
    prose = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const m = OPEN.exec(lines[i].replace(/\r$/, ''));
    if (!m) {
      prose.push(lines[i]);
      continue;
    }
    flush();
    const fence = m[1];
    const end = new RegExp(`^ {0,3}${fence[0] === '`' ? '`' : '~'}{${fence.length},}[ \\t]*\\r?$`);
    const body: string[] = [];
    let closed = false;
    for (i++; i < lines.length; i++) {
      if (end.test(lines[i])) {
        closed = true;
        break;
      }
      body.push(lines[i]);
    }
    // a closing fence that has only partly arrived is not code
    if (!closed && body.length && /^ {0,3}[`~]{1,2}$/.test(body[body.length - 1])) body.pop();
    out.push({ type: 'code', lang: m[2].toLowerCase(), code: body.join('\n').replace(/\s+$/, ''), closed });
  }
  flush();
  return out;
}

export const codeBlocks = (markdown: string): CodeBlock[] => parseAnswer(markdown).flatMap((s) => (s.type === 'code' ? [{ lang: s.lang, code: s.code, closed: s.closed }] : []));

/** The prose of an answer, without its code blocks. */
export const proseOf = (markdown: string): string =>
  parseAnswer(markdown)
    .flatMap((s) => (s.type === 'text' ? [s.text] : []))
    .join('\n\n');

const JS = ['js', 'javascript', 'jsx', 'mjs', 'ts', 'typescript', 'tsx'];
const GLSL = ['glsl', 'frag', 'fragment', 'shader', 'wgsl', 'hlsl', 'c'];

export function looksLikeGLSL(code: string): boolean {
  return /\bvoid\s+mainImage\s*\(|\bvec4\s+effect\s*\(|\bgl_FragColor\b|^\s*(precision|uniform)\s/m.test(code);
}

export function kindOfBlock(b: CodeBlock): 'js' | 'glsl' | 'svg' | 'other' {
  if (/^\s*(<\?xml[\s\S]*?\?>\s*)?(<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(b.code)) return 'svg';
  if (looksLikeGLSL(b.code) && !/\bscene\.create\s*\(/.test(b.code)) return 'glsl';
  if (JS.includes(b.lang)) return 'js';
  if (GLSL.includes(b.lang)) return 'glsl';
  return b.lang === '' || b.lang === 'code' ? 'js' : 'other';
}

/** The block an answer is about: the longest one of the wanted kind. */
export function mainBlock(markdown: string, kinds: Array<'js' | 'glsl' | 'svg'>): CodeBlock | null {
  const found = codeBlocks(markdown).filter((b) => (kinds as string[]).includes(kindOfBlock(b)) && b.code.trim());
  if (found.length) return found.reduce((a, b) => (b.code.length > a.code.length ? b : a));
  // small local models sometimes forget the fence
  const bare = markdown.trim();
  if (kinds.includes('svg')) {
    const m = /<svg[\s\S]*<\/svg>/i.exec(bare);
    if (m) return { lang: 'svg', code: m[0], closed: true };
  }
  if (kinds.includes('js') && /^(\/\/|const |let |var |scene\.|comp\.|for ?\()/.test(bare) && /\b(scene|comp|selection|animate)\b/.test(bare)) return { lang: 'js', code: bare, closed: true };
  if (kinds.includes('glsl') && /^(\/\/|uniform |vec4 |void |float )/.test(bare) && looksLikeGLSL(bare)) return { lang: 'glsl', code: bare, closed: true };
  return null;
}

/** `// key: value` comments at the top of a script or shader. */
export function metaComments(code: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of code.split('\n')) {
    const t = line.trim();
    if (!t) continue;
    const m = /^\/\/\s*@?([a-z]+)\s*:\s*(.+?)\s*$/i.exec(t);
    if (!t.startsWith('//')) break;
    if (m && !(m[1].toLowerCase() in out)) out[m[1].toLowerCase()] = m[2];
  }
  return out;
}

/** A short name from the title comment, or from the prompt. */
export function titleFor(code: string, prompt: string): string {
  const title = metaComments(code).title?.replace(/["'`]/g, '').trim();
  if (title) return title.slice(0, 60);
  const words = prompt
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w && !/^(a|an|the|make|create|build|generate|me|please|with|of|and|for|to|in|on)$/i.test(w))
    .slice(0, 4);
  const name = words.join(' ');
  return name ? name[0].toUpperCase() + name.slice(1, 60) : 'Untitled';
}

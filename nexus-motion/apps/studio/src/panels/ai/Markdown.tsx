/**
 * Renders the Markdown that models write as React elements. Nothing in an answer is ever
 * interpreted as HTML, and links only open web pages.
 */
import { Fragment, memo, type ReactNode } from 'react';

const INLINE = /(`+)([^`](?:[\s\S]*?[^`])?)\1(?!`)|\*\*([^\n]+?)\*\*|(?<![\w*])[*_]([^\s*_](?:[^*_\n]*?[^\s*_])?)[*_](?![\w*])|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g;

function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let at = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index > at) out.push(text.slice(at, m.index));
    const key = m.index;
    if (m[1]) out.push(<code key={key}>{m[2]}</code>);
    else if (m[3]) out.push(<b key={key}>{inline(m[3])}</b>);
    else if (m[4]) out.push(<i key={key}>{m[4]}</i>);
    else
      out.push(
        <a key={key} href={m[6]} target="_blank" rel="noreferrer noopener" title={m[6]}>
          {m[5]}
        </a>,
      );
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}

const ITEM = /^(\s*)(?:([-*+])|(\d+)[.)])\s+(.*)$/;
const RULE = /^\s*([-*_])(?:\s*\1){2,}\s*$/;
const cells = (line: string) => line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());

export const Markdown = memo(function Markdown({ text }: { text: string }) {
  const lines = text.split('\n');
  const out: ReactNode[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const key = i;
    if (!line.trim()) {
      i++;
      continue;
    }
    const head = /^(#{1,6})\s+(.*?)\s*#*$/.exec(line);
    if (head) {
      out.push(
        <div key={key} className={`md-h md-h${Math.min(3, head[1].length)}`}>
          {inline(head[2])}
        </div>,
      );
      i++;
    } else if (RULE.test(line)) {
      out.push(<hr key={key} />);
      i++;
    } else if (/^\s*>/.test(line)) {
      const body: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) body.push(lines[i++].replace(/^\s*> ?/, ''));
      out.push(<blockquote key={key}>{inline(body.join(' '))}</blockquote>);
    } else if (line.includes('|') && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1] ?? '')) {
      const headRow = cells(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) rows.push(cells(lines[i++]));
      out.push(
        <div key={key} className="md-table">
          <table>
            <thead>
              <tr>{headRow.map((c, k) => <th key={k}>{inline(c)}</th>)}</tr>
            </thead>
            <tbody>
              {rows.map((r, k) => (
                <tr key={k}>{r.map((c, n) => <td key={n}>{inline(c)}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
    } else if (ITEM.test(line)) {
      const items: ReactNode[] = [];
      while (i < lines.length) {
        const m = ITEM.exec(lines[i]);
        if (!m) break;
        const at = i++;
        const body = [m[4]];
        // continuation lines are indented
        while (i < lines.length && lines[i].trim() && /^\s{2,}/.test(lines[i]) && !ITEM.test(lines[i])) body.push(lines[i++].trim());
        items.push(
          <div key={at} className="md-li" style={{ paddingLeft: 14 + Math.min(3, Math.floor(m[1].length / 2)) * 12 }}>
            <span className="md-mark">{m[3] ? `${m[3]}.` : '•'}</span>
            {inline(body.join(' '))}
          </div>,
        );
        while (i < lines.length && !lines[i].trim() && ITEM.test(lines[i + 1] ?? '')) i++;
      }
      out.push(<div key={key} className="md-list">{items}</div>);
    } else {
      const body: string[] = [];
      while (i < lines.length && lines[i].trim() && (!body.length || !(ITEM.test(lines[i]) || /^#{1,6}\s/.test(lines[i]) || /^\s*>/.test(lines[i])))) body.push(lines[i++]);
      out.push(
        <p key={key}>
          {body.map((l, k) => (
            <Fragment key={k}>
              {k ? ' ' : null}
              {inline(l)}
            </Fragment>
          ))}
        </p>,
      );
    }
  }
  return <div className="md">{out}</div>;
});

/* ------------------------------------------------------------------ code */

const TOKEN = /(\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$))|("(?:[^"\\\n]|\\.)*"?|'(?:[^'\\\n]|\\.)*'?|`(?:[^`\\]|\\.)*`?)|\b(\d+(?:\.\d+)?(?:e[-+]?\d+)?)\b|\b(const|let|var|function|return|for|while|if|else|of|in|new|import|export|from|class|async|await|true|false|null|undefined|void|float|int|bool|vec2|vec3|vec4|mat2|mat3|mat4|uniform|out|inout)\b/g;

/** Light highlighting for short listings; the code panel has the real editor. */
export const Listing = memo(function Listing({ code }: { code: string }) {
  const parts: ReactNode[] = [];
  let at = 0;
  if (code.length < 60_000) {
    for (const m of code.matchAll(TOKEN)) {
      if (m.index > at) parts.push(code.slice(at, m.index));
      parts.push(
        <span key={m.index} className={m[1] ? 'tk-c' : m[2] ? 'tk-s' : m[3] ? 'tk-n' : 'tk-k'}>
          {m[0]}
        </span>,
      );
      at = m.index + m[0].length;
    }
  }
  parts.push(code.slice(at));
  return <pre className="listing">{parts}</pre>;
});

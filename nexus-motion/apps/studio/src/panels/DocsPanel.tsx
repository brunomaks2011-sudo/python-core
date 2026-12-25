/** The documentation: one page at a time, with search, links between pages and examples to try. */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Play, Search, X } from 'lucide-react';
import { CopyButton, inline, Listing, Markdown, type OpenLink } from '../components/Markdown';
import { Select } from '../components/fields';
import { GUIDES, plain, readDoc, searchDocs, type DocBlock, type DocHit } from '../services/docPages';
import { docsBack, exampleAction, openDocs, resolveDocLink, useDocs } from '../services/docs';

export function DocsPanel() {
  const { at, back } = useDocs();
  const [page, setPage] = useState<{ file: string; blocks: DocBlock[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const body = useRef<HTMLDivElement>(null);
  const shown = page?.file === at.file ? page : null;

  useEffect(() => {
    let gone = false;
    setError(null);
    readDoc(at.file).then(
      (blocks) => !gone && setPage({ file: at.file, blocks }),
      (e: Error) => !gone && setError(e.message),
    );
    return () => void (gone = true);
  }, [at.file]);

  // where a link leads; without a heading, where the reader was
  useLayoutEffect(() => {
    const el = body.current;
    if (!el || !shown || query) return;
    const heading = at.slug ? el.querySelector(`[data-slug="${CSS.escape(at.slug)}"]`) : null;
    if (heading) heading.scrollIntoView({ block: 'start' });
    else el.scrollTop = at.scroll;
  }, [at, shown, query]);

  const link = useCallback<OpenLink>((href) => (resolveDocLink(href, at.file) ? () => openDocs(href) : null), [at.file]);
  const headings = useMemo(() => (shown?.blocks ?? []).filter((b): b is Extract<DocBlock, { kind: 'heading' }> => b.kind === 'heading' && b.level > 1 && b.level < 4), [shown]);
  const open = (target: string) => (setQuery(''), openDocs(target));

  return (
    <div className="panel" data-panel="docs">
      <div className="panel-toolbar">
        <button className="icon-btn" title="Back" disabled={!back.length && !query} onClick={() => (query ? setQuery('') : docsBack())}>
          <ArrowLeft />
        </button>
        <Select value={at.file} options={GUIDES.map((g) => ({ value: g.file, label: g.title }))} onChange={open} style={{ width: 152 }} />
        <Select
          value=""
          options={[{ value: '', label: 'Contents' }, ...headings.map((h) => ({ value: h.slug, label: `${h.level > 2 ? '\u2003' : ''}${plain(h.text)}` }))]}
          onChange={(slug) => slug && open(`#${slug}`)}
          style={{ width: 130 }}
        />
        <div className="search grow">
          <Search />
          <input className="input" placeholder="Search the documentation" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => (e.stopPropagation(), e.key === 'Escape' && setQuery(''))} data-testid="docs-search" />
        </div>
        {query ? (
          <button className="icon-btn" title="Clear the search" onClick={() => setQuery('')}>
            <X />
          </button>
        ) : null}
      </div>
      <div ref={body} className="panel-body docs" onScroll={(e) => !query && shown && (at.scroll = e.currentTarget.scrollTop)}>
        {query.trim() ? <Results query={query} open={open} /> : error ? <div className="empty">{error}</div> : shown ? <Page blocks={shown.blocks} link={link} /> : <div className="empty">Loading…</div>}
      </div>
    </div>
  );
}

function Page({ blocks, link }: { blocks: DocBlock[]; link: OpenLink }) {
  let title = '';
  return (
    <article>
      {blocks.map((b, i) => {
        if (b.kind === 'text') return <Markdown key={i} text={b.text} link={link} />;
        if (b.kind === 'code') return <Example key={i} block={b} title={title} />;
        title = plain(b.text);
        const Tag = `h${Math.min(4, b.level)}` as 'h1';
        return (
          <Tag key={i} data-slug={b.slug}>
            {inline(b.text, link)}
          </Tag>
        );
      })}
    </article>
  );
}

function Example({ block, title }: { block: Extract<DocBlock, { kind: 'code' }>; title: string }) {
  const action = exampleAction(block, title);
  const [busy, setBusy] = useState(false);
  return (
    <div className="snippet">
      <Listing code={block.code} />
      <CopyButton text={block.code} />
      {action ? (
        <button className="btn small" disabled={busy} onClick={() => (setBusy(true), void Promise.resolve(action.run()).finally(() => setBusy(false)))}>
          <Play size={11} /> {action.label}
        </button>
      ) : null}
    </div>
  );
}

function Results({ query, open }: { query: string; open: (target: string) => void }) {
  const [hits, setHits] = useState<DocHit[] | null>(null);
  useEffect(() => {
    let gone = false;
    void searchDocs(query).then((found) => !gone && setHits(found));
    return () => void (gone = true);
  }, [query]);
  if (!hits) return null;
  if (!hits.length) return <div className="empty">Nothing found for “{query.trim()}”.</div>;
  return (
    <div className="docs-hits">
      {hits.map((h) => (
        <button key={`${h.file}#${h.slug}`} onClick={() => open(h.slug ? `${h.file}#${h.slug}` : h.file)}>
          <b>{h.heading}</b> <span className="faint">{h.title}</span>
          <div className="faint">{h.excerpt}</div>
        </button>
      ))}
    </div>
  );
}

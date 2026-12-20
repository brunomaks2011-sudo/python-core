/** Command palette (Ctrl/Cmd+K): fuzzy search over every command, layer and script. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { useDoc } from '../state/doc';
import { editor, useEditor } from '../state/editor';
import { useUI } from '../state/ui';
import { allCommands, formatShortcut, run } from '../services/commands';

interface Item {
  id: string;
  label: string;
  hint: string;
  shortcut?: string;
  run: () => void;
  disabled?: boolean;
}

/** Subsequence match with a score that prefers word starts and contiguous runs. */
export function fuzzyScore(query: string, text: string): number {
  if (!query) return 1;
  const q = query.toLowerCase();
  const t = text.toLowerCase();
  let score = 0;
  let ti = 0;
  let run = 0;
  for (const ch of q) {
    const found = t.indexOf(ch, ti);
    if (found < 0) return -1;
    const wordStart = found === 0 || /[\s›:/.\-_(]/.test(t[found - 1]);
    run = found === ti ? run + 1 : 0;
    score += 1 + (wordStart ? 3 : 0) + run * 2 - Math.min(3, (found - ti) * 0.1);
    ti = found + 1;
  }
  return score - t.length * 0.01;
}

export function CommandPalette() {
  const open = useUI((s) => s.paletteOpen);
  if (!open) return null;
  return <Palette />;
}

function Palette() {
  const [q, setQ] = useState('');
  const [idx, setIdx] = useState(0);
  const project = useDoc((s) => s.project);
  const compId = useEditor((s) => s.compId);
  const list = useRef<HTMLDivElement>(null);
  const close = () => useUI.setState({ paletteOpen: false });

  const items = useMemo<Item[]>(() => {
    const cmds: Item[] = allCommands().map((c) => ({ id: c.id, label: c.label, hint: c.category, shortcut: c.shortcut, run: () => run(c.id), disabled: c.enabled ? !c.enabled() : false }));
    const comp = project.compositions.find((c) => c.id === compId);
    const layers: Item[] = (comp?.layers ?? []).map((l) => ({ id: `layer:${l.id}`, label: `Select layer: ${l.name}`, hint: l.type, run: () => editor.selectLayers([l.id]) }));
    const comps: Item[] = project.compositions.map((c) => ({ id: `comp:${c.id}`, label: `Open composition: ${c.name}`, hint: `${c.width}×${c.height}`, run: () => editor.openComp(c.id) }));
    const scriptItems: Item[] = project.scripts.map((s) => ({ id: `script:${s.id}`, label: `Open script: ${s.name}`, hint: s.kind, run: () => editor.openTab(s.id) }));
    return [...cmds, ...comps, ...scriptItems, ...layers];
  }, [project, compId]);

  const shown = useMemo(() => {
    const scored = items.map((it) => ({ it, s: fuzzyScore(q, `${it.hint} ${it.label}`) })).filter((x) => x.s >= 0);
    if (q) scored.sort((a, b) => b.s - a.s);
    return scored.slice(0, 80).map((x) => x.it);
  }, [items, q]);

  useEffect(() => setIdx(0), [q]);
  useEffect(() => {
    list.current?.querySelector(`[data-idx="${idx}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [idx]);

  const exec = (it: Item | undefined) => {
    if (!it || it.disabled) return;
    close();
    it.run();
  };

  return (
    <div className="overlay" style={{ alignItems: 'flex-start', paddingTop: '12vh' }} onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="palette" role="dialog" aria-label="Command palette" data-testid="palette">
        <div className="row" style={{ gap: 8, padding: '8px 10px', borderBottom: '1px solid var(--line)' }}>
          <Search size={15} className="faint" />
          <input
            autoFocus
            className="grow"
            placeholder="Type a command, layer, composition or script…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Escape') close();
              else if (e.key === 'ArrowDown') {
                e.preventDefault();
                setIdx(Math.min(shown.length - 1, idx + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setIdx(Math.max(0, idx - 1));
              } else if (e.key === 'Enter') exec(shown[idx]);
            }}
            style={{ background: 'transparent', border: 0, outline: 0, color: 'var(--text)', fontSize: 14 }}
            data-testid="palette-input"
          />
        </div>
        <div ref={list} style={{ maxHeight: '50vh', overflow: 'auto', padding: 4 }}>
          {shown.map((it, i) => (
            <div key={it.id} data-idx={i} className={`list-item${i === idx ? ' selected' : ''}`} style={{ opacity: it.disabled ? 0.45 : 1 }} onMouseMove={() => setIdx(i)} onClick={() => exec(it)}>
              <span className="faint" style={{ width: 86, fontSize: 11, flexShrink: 0 }}>
                {it.hint}
              </span>
              <span className="ellipsis grow">{it.label}</span>
              {it.shortcut ? <span className="kbd">{formatShortcut(it.shortcut)}</span> : null}
            </div>
          ))}
          {!shown.length ? <div className="empty">No matches</div> : null}
        </div>
      </div>
    </div>
  );
}

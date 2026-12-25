/** Console: script logs, runtime errors (click to jump to the line), engine and AI messages. */
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Trash2, Search, AlertTriangle, XCircle, Info } from 'lucide-react';
import { ui, useUI, type ConsoleEntry, type ConsoleLevel } from '../state/ui';
import { expressionTab, showLine, tabInfo, tabProblem } from '../services/codeTabs';
import { clock } from '../services/format';
import { doc } from '../state/doc';

const LEVELS: ConsoleLevel[] = ['log', 'info', 'warn', 'error', 'debug'];

/** A line stays as it is while more come after it. */
const Line = memo(function Line({ entry: e }: { entry: ConsoleEntry }) {
  return (
    <div className={`console-line ${e.level}${e.tab ? ' link' : ''}`} onClick={() => e.tab && showLine(e.tab, e.line, e.column)} title={e.tab ? 'Show in the code panel' : undefined}>
      {e.level === 'error' ? <XCircle size={12} /> : e.level === 'warn' ? <AlertTriangle size={12} /> : e.level === 'info' ? <Info size={12} /> : <span style={{ width: 12 }} />}
      <span className="faint mono">{clock(e.time)}</span>
      <span className="src">{e.source}</span>
      <span className="txt">
        {e.text}
        {e.line ? (
          <span className="faint">
            {' '}
            ({e.inside ? `${e.inside}, ` : ''}line {e.line})
          </span>
        ) : null}
      </span>
    </div>
  );
});

export function ConsolePanel() {
  const entries = useUI((s) => s.console);
  const diags = useUI((s) => s.engineDiagnostics);
  const exprErrors = useUI((s) => s.exprErrors);
  const [filter, setFilter] = useState('');
  const [levels, setLevels] = useState<Record<ConsoleLevel, boolean>>({ log: true, info: true, warn: true, error: true, debug: false });
  const [follow, setFollow] = useState(true);
  const body = useRef<HTMLDivElement>(null);
  const f = filter.trim().toLowerCase();
  const shown = useMemo(() => entries.filter((e) => levels[e.level] && (!f || `${e.source} ${e.text}`.toLowerCase().includes(f))), [entries, levels, f]);
  const problems = Object.entries(diags).length + Object.entries(exprErrors).length;

  useEffect(() => {
    if (follow && body.current) body.current.scrollTop = body.current.scrollHeight;
  }, [shown.length, follow]);

  return (
    <div className="panel" data-panel="console">
      <div className="panel-toolbar">
        {LEVELS.map((l) => (
          <button key={l} className={`chip${levels[l] ? ' on' : ''}`} onClick={() => setLevels({ ...levels, [l]: !levels[l] })}>
            {l}
            <span className="faint" style={{ marginLeft: 4 }}>
              {entries.filter((e) => e.level === l).length}
            </span>
          </button>
        ))}
        <span className="sep" />
        <div className="search grow">
          <Search />
          <input className="input" placeholder="Filter output" value={filter} onChange={(e) => setFilter(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
        </div>
        <button className="icon-btn" title="Clear console" onClick={() => ui.clearConsole()}>
          <Trash2 />
        </button>
      </div>
      {problems ? (
        <div style={{ borderBottom: '1px solid var(--line)', padding: '4px 8px', maxHeight: 90, overflow: 'auto', flexShrink: 0 }}>
          {Object.entries(diags).map(([k, v]) => (
            <div key={k} className="console-line warn">
              <AlertTriangle size={12} /> <span className="faint">engine</span> {v}
            </div>
          ))}
          {Object.entries(exprErrors).map(([k, v]) => {
            const [, layerId, path] = k.split('|');
            const tab = tabInfo(doc.project, expressionTab(layerId, path));
            return (
              <div key={k} className="console-line error link" onClick={() => tab && showLine(tab.id, tabProblem(tab)?.line)} title="Show in the code panel">
                <XCircle size={12} /> <span className="faint">expression {tab?.title ?? path}</span> {v}
              </div>
            );
          })}
        </div>
      ) : null}
      <div
        ref={body}
        className="console"
        onScroll={(e) => {
          const el = e.currentTarget;
          setFollow(el.scrollHeight - el.scrollTop - el.clientHeight < 24);
        }}
        data-testid="console"
      >
        {shown.map((e) => (
          <Line key={e.id} entry={e} />
        ))}
        {!shown.length ? <div className="empty">No output. console.log() in scripts and expressions appears here.</div> : null}
      </div>
    </div>
  );
}

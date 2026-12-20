/** Undo history: every document change as a step; click any step to travel there. */
import { History, Redo2, Undo2 } from 'lucide-react';
import { doc, useDoc } from '../state/doc';
import { ui } from '../state/ui';
import { projectService } from '../services/project';

export function HistoryPanel() {
  const past = useDoc((s) => s.past);
  const future = useDoc((s) => s.future);
  const time = (at: number) => new Date(at).toLocaleTimeString([], { hour12: false });
  return (
    <div className="panel" data-panel="history">
      <div className="panel-toolbar">
        <button className="icon-btn" title="Undo (Ctrl/Cmd+Z)" disabled={!past.length} onClick={() => ui.status(`Undo: ${doc.undo() ?? ''}`)}>
          <Undo2 />
        </button>
        <button className="icon-btn" title="Redo (Ctrl/Cmd+Shift+Z)" disabled={!future.length} onClick={() => ui.status(`Redo: ${doc.redo() ?? ''}`)}>
          <Redo2 />
        </button>
        <span className="faint" style={{ fontSize: 11 }}>
          {past.length} step{past.length === 1 ? '' : 's'}
          {future.length ? ` · ${future.length} redo` : ''}
        </span>
        <span className="grow" />
        <button className="btn small ghost" title="Save a named snapshot in version history" onClick={() => void projectService.saveVersion()}>
          <History size={12} /> Snapshot
        </button>
      </div>
      <div className="panel-body" style={{ padding: 0 }}>
        <div className={`list-item${past.length === 0 ? ' selected' : ''}`} onClick={() => doc.step(-past.length)}>
          <span className="grow faint">Opened project</span>
        </div>
        {past.map((e, i) => (
          <div key={`p${i}`} className={`list-item${i === past.length - 1 ? ' selected' : ''}`} onClick={() => doc.step(-(past.length - 1 - i))} title="Go to this state">
            <span className="ellipsis grow">{e.label}</span>
            <span className="faint mono" style={{ fontSize: 10.5 }}>
              {time(e.at)}
            </span>
          </div>
        ))}
        {[...future].reverse().map((e, j) => (
          <div key={`f${j}`} className="list-item" style={{ opacity: 0.45 }} onClick={() => doc.step(j + 1)} title="Redo up to here">
            <span className="ellipsis grow">{e.label}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

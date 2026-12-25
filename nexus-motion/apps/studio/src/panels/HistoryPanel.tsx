/** Undo history: every document change as a step; click any step to travel there. */
import { memo } from 'react';
import { History, Redo2, Undo2 } from 'lucide-react';
import { doc, useDoc, type HistoryEntry } from '../state/doc';
import { ui } from '../state/ui';
import { clock } from '../services/format';
import { projectService } from '../services/project';

/** A step that was made, `index` from the first. The list grows with every change, but a step stays the same. */
const Step = memo(function Step({ entry, index, current }: { entry: HistoryEntry; index: number; current: boolean }) {
  return (
    <div className={`list-item${current ? ' selected' : ''}`} onClick={() => doc.step(index + 1 - useDoc.getState().past.length)} title="Go to this state">
      <span className="ellipsis grow">{entry.label}</span>
      <span className="faint mono" style={{ fontSize: 10.5 }}>
        {clock(entry.at)}
      </span>
    </div>
  );
});

export function HistoryPanel() {
  const past = useDoc((s) => s.past);
  const future = useDoc((s) => s.future);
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
          <Step key={`p${i}`} entry={e} index={i} current={i === past.length - 1} />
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

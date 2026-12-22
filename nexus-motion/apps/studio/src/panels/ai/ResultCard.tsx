/** What a request produced, with the next steps: show it, open its code, improve it, undo it. */
import { useMemo, useState } from 'react';
import { Check, CircleAlert, Code2, Copy, Eye, FileDiff, FilePlus2, Sparkles, Undo2, Wand2, X } from 'lucide-react';
import * as A from '../../state/actions';
import { doc, useDoc, type HistoryEntry } from '../../state/doc';
import { editor, useEditor } from '../../state/editor';
import { ui } from '../../state/ui';
import { layout } from '../../services/layout';
import { tabCode, tabInfo } from '../../services/codeTabs';
import { openBroken, refine } from '../../services/ai/chat';
import { applyChange } from '../../services/ai/codeAssist';
import { showScene } from '../../services/ai/scene';
import { patchChange, useChat, type ChatMode, type CodeChange, type Frame, type ReplyEntry } from '../../services/ai/threads';

const openCode = (tab: string) => {
  editor.openTab(tab);
  layout.show('code');
};

export function Frames({ frames, onPick }: { frames: Frame[]; onPick?: (time: number) => void }) {
  if (!frames.length) return null;
  return (
    <div className="frames">
      {frames.map((f) => (
        <button key={f.time} style={{ backgroundImage: `url(${f.url})` }} title={`${Math.round(f.time * 100) / 100} s`} onClick={() => onPick?.(f.time)} aria-label={`Frame at ${Math.round(f.time * 10) / 10} seconds`}>
          <img src={f.url} alt="" />
        </button>
      ))}
    </div>
  );
}

/** Only while the change is the last one: later undos belong to the Edit menu. */
function Undo({ step }: { step: HistoryEntry | null }) {
  const last = useDoc((s) => !!step && s.past[s.past.length - 1] === step);
  if (!last) return null;
  return (
    <button className="btn small ghost" onClick={() => doc.undo()} title="Undo this change">
      <Undo2 size={12} /> Undo
    </button>
  );
}

function Warnings({ list }: { list: string[] }) {
  const [open, setOpen] = useState(false);
  if (!list.length) return null;
  return (
    <div className="hint">
      <button className="link" onClick={() => setOpen(!open)}>
        {list.length} remark{list.length > 1 ? 's' : ''}
      </button>
      {open ? list.map((w, i) => <div key={i}>• {w}</div>) : null}
    </div>
  );
}

export function ResultCard({ entry, mode }: { entry: ReplyEntry; mode: ChatMode }) {
  const project = useDoc((s) => s.project);
  const busy = useChat((s) => s.threads[mode].running);
  const r = entry.result;
  if (!r) return null;

  if (r.type === 'scene') {
    const comp = project.compositions.find((c) => c.id === r.compId);
    const script = project.scripts.find((s) => s.id === r.scriptId);
    const gone = !comp || !script;
    return (
      <div className="result" data-result="scene">
        <Frames
          frames={r.frames}
          onPick={(t) => {
            if (gone) return;
            if (useEditor.getState().compId !== comp.id) editor.openComp(comp.id);
            editor.setFrameTime(t);
          }}
        />
        <div className="result-title">
          <b className="ellipsis grow">{r.title}</b>
          <span className="faint">{gone ? 'removed' : `${r.layers} layers · ${Math.round(comp.duration * 10) / 10} s`}</span>
        </div>
        <Warnings list={r.warnings} />
        <div className="result-actions">
          <button className="btn small" disabled={gone} onClick={() => showScene(r.compId, r.scriptId)}>
            <Eye size={12} /> Show
          </button>
          <button className="btn small" disabled={gone} onClick={() => openCode(r.scriptId)}>
            <Code2 size={12} /> Code
          </button>
          {mode === 'scene' ? (
            <button className="btn small" disabled={gone || busy} onClick={() => void refine(entry.id)} title="The model looks at rendered frames and corrects what it does not like">
              <Sparkles size={12} /> Improve
            </button>
          ) : null}
          <Undo step={r.undo} />
        </div>
      </div>
    );
  }

  if (r.type === 'macro') {
    return (
      <div className="result" data-result="macro">
        <div className="result-title">
          <Check size={13} style={{ color: 'var(--ok)' }} />
          <b className="ellipsis grow">{r.title}</b>
        </div>
        <div className="hint">{r.summary}</div>
        <div className="result-actions">
          <button className="btn small" onClick={() => openCode(A.newScript('macro', { name: r.title, code: r.code, origin: 'ai' }))} title="Keep the code as a macro to change and run it again">
            <Wand2 size={12} /> Edit as macro
          </button>
          <Undo step={r.undo} />
        </div>
      </div>
    );
  }

  if (r.type === 'shader') {
    const comp = project.compositions.find((c) => c.id === r.compId);
    const layers = comp?.layers.filter((l) => r.layerIds.includes(l.id)) ?? [];
    return (
      <div className="result" data-result="shader">
        <Frames frames={r.frames} onPick={(t) => comp && useEditor.getState().compId === comp.id && editor.setFrameTime(t)} />
        <div className="result-title">
          <b className="ellipsis grow">{r.title}</b>
          <span className="faint">{layers.length ? `${r.params} setting${r.params === 1 ? '' : 's'}` : 'removed'}</span>
        </div>
        <div className="hint">{r.kind === 'generator' ? 'New shader layer' : `Effect on ${layers.map((l) => l.name).join(', ') || 'a removed layer'}`}</div>
        <div className="result-actions">
          <button
            className="btn small"
            disabled={!layers.length}
            onClick={() => {
              if (comp && useEditor.getState().compId !== comp.id) editor.openComp(comp.id);
              editor.selectLayers(layers.map((l) => l.id));
              layout.show('inspector');
            }}
          >
            <Eye size={12} /> Settings
          </button>
          <button className="btn small" disabled={!layers.length} onClick={() => openCode(r.tab)}>
            <Code2 size={12} /> Code
          </button>
          <Undo step={r.undo} />
        </div>
      </div>
    );
  }

  if (r.type === 'changes') {
    return (
      <>
        {r.changes.map((c) => (
          <Change key={c.id} c={c} entryId={entry.id} mode={mode} />
        ))}
      </>
    );
  }

  return (
    <div className="result" data-result="broken">
      <div className="hint">The last version did not work: {r.problem}</div>
      <div className="result-actions">
        <button className="btn small" disabled={r.opened} onClick={() => openBroken(mode, entry.id)} title="Add it to the project as it is, to repair it by hand">
          <Code2 size={12} /> {r.opened ? 'Opened' : 'Open the code anyway'}
        </button>
      </div>
    </div>
  );
}

function Change({ c, entryId, mode }: { c: CodeChange; entryId: string; mode: ChatMode }) {
  const project = useDoc((s) => s.project);
  const info = useMemo(() => (c.tab ? tabInfo(project, c.tab) : null), [project, c.tab]);
  const missing = !!c.tab && !info;
  const set = (state: CodeChange['state']) => patchChange(mode, entryId, c.id, { state });
  const accept = (code: string) => {
    if (applyChange({ ...c, code })) set('applied');
    else ui.toast('This code no longer exists in the project', 'warn');
  };
  return (
    <div className="result" data-result="change" data-state={c.state}>
      <div className="result-title">
        {c.tab ? <FileDiff size={13} /> : <FilePlus2 size={13} />}
        <b className="ellipsis grow">{c.name}</b>
        <span className="faint">{c.state === 'applied' ? 'applied' : c.state === 'rejected' ? 'not applied' : missing ? 'removed' : c.tab ? 'change' : `new ${c.kind}`}</span>
      </div>
      <div className="result-actions">
        {c.tab ? (
          <button
            className="btn small"
            disabled={missing}
            onClick={() => info && ui.open({ id: 'diff', title: `Change ${c.name}`, before: tabCode(info), after: c.code, language: info.language, apply: accept })}
            data-testid="review-change"
          >
            <Eye size={12} /> Compare
          </button>
        ) : null}
        {c.state === 'open' ? (
          <>
            <button className="btn small primary" disabled={missing} onClick={() => accept(c.code)} data-testid="apply-change">
              <Check size={12} /> {c.tab ? 'Apply' : 'Create script'}
            </button>
            <button className="icon-btn sm" title="Dismiss" onClick={() => set('rejected')}>
              <X />
            </button>
          </>
        ) : null}
        <span className="grow" />
        <CopyButton text={c.code} />
      </div>
    </div>
  );
}

export function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      className="icon-btn sm"
      title="Copy"
      onClick={() =>
        void navigator.clipboard.writeText(text).then(
          () => {
            setDone(true);
            setTimeout(() => setDone(false), 1200);
          },
          () => ui.toast('The browser did not allow copying', 'warn'),
        )
      }
    >
      {done ? <Check style={{ color: 'var(--ok)' }} /> : <Copy />}
    </button>
  );
}

export function ErrorNote({ entry, onRetry }: { entry: ReplyEntry; onRetry: () => void }) {
  const kind = entry.error?.kind;
  return (
    <div className="callout err" data-testid="ai-error">
      <CircleAlert size={13} style={{ verticalAlign: -2 }} /> {entry.error?.message}
      <div className="row" style={{ marginTop: 6 }}>
        <button className="btn small" onClick={onRetry}>
          Try again
        </button>
        {kind === 'no_key' || kind === 'auth' || kind === 'permission' || kind === 'quota' ? (
          <button className="btn small ghost" onClick={() => ui.open({ id: 'settings', tab: 'ai' })}>
            AI settings
          </button>
        ) : null}
      </div>
    </div>
  );
}

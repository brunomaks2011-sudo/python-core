/** Requests kept with the project, and the project's style guide. */
import { useState } from 'react';
import { Code2, Copy, FileImage, Repeat2, Trash2 } from 'lucide-react';
import type { AIHistoryEntry } from '@nexus/core';
import { isMediaTask, looksLikeGLSL } from '@nexus/ai';
import * as A from '../../state/actions';
import { doc, useDoc } from '../../state/doc';
import { editor } from '../../state/editor';
import { ui } from '../../state/ui';
import { layout } from '../../services/layout';
import { showTab } from '../../services/ai/hub';
import { patchForm } from '../../services/ai/media';
import { patchThread, type ChatMode } from '../../services/ai/threads';

const TASK: Record<AIHistoryEntry['task'], string> = { scene: 'Scene', animation: 'Animate', effect: 'Effect', code: 'Code', image: 'Image', video: 'Video', audio: 'Sound' };

function reuse(h: AIHistoryEntry) {
  if (isMediaTask(h.task)) {
    const which = h.task === 'video' ? 'video' : 'asset';
    patchForm(which, { prompt: h.prompt, ...(h.task === 'audio' ? { preset: 'sound' as const } : {}) });
    showTab(which);
  } else {
    patchThread(h.task as ChatMode, { draft: h.prompt });
    showTab(h.task as ChatMode);
  }
}

export function HistoryView() {
  const history = useDoc((s) => s.project.ai.history);
  const scripts = useDoc((s) => s.project.scripts);
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const list = [...history].reverse().filter((h) => !q || `${h.prompt} ${h.summary ?? ''} ${h.model}`.toLowerCase().includes(q));
  return (
    <div className="panel-body">
      <div className="row" style={{ padding: 10 }}>
        <input className="input grow" placeholder="Search requests" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
        <button
          className="icon-btn"
          title="Clear the history"
          disabled={!history.length}
          onClick={() =>
            void ui.confirm('Clear the AI history?', 'Prompts and generated code in this list are removed from the project. Scenes, layers and files stay.', { confirmLabel: 'Clear', danger: true }).then((ok) => {
              if (ok) doc.updateAI((ai) => void (ai.history = []));
            })
          }
        >
          <Trash2 />
        </button>
      </div>
      {list.length ? null : <div className="empty">{q ? 'Nothing found.' : 'Requests to AI services are listed here and saved with the project.'}</div>}
      {list.map((h) => {
        const script = h.scriptId ? scripts.find((s) => s.id === h.scriptId) : null;
        return (
          <div key={h.id} className="history-item" data-status={h.status}>
            <div className="row">
              <span className="badge ai">{TASK[h.task]}</span>
              {h.status === 'ok' ? null : <span className="badge err">{h.status === 'error' ? 'failed' : 'stopped'}</span>}
              <span className="faint grow ellipsis" title={`${h.provider} · ${h.model}`}>
                {new Date(h.createdAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })} · {h.model}
              </span>
              <button className="icon-btn sm" title="Use this prompt again" onClick={() => reuse(h)}>
                <Repeat2 />
              </button>
              {script ? (
                <button
                  className="icon-btn sm"
                  title={`Open ${script.name}`}
                  onClick={() => {
                    editor.openTab(script.id);
                    layout.show('code');
                  }}
                >
                  <Code2 />
                </button>
              ) : null}
              {h.assetId ? (
                <button
                  className="icon-btn sm"
                  title="Show the file in the project"
                  onClick={() => {
                    editor.select({ assets: [h.assetId!] });
                    layout.show('project');
                  }}
                >
                  <FileImage />
                </button>
              ) : null}
              {h.code && !script ? (
                <button
                  className="icon-btn sm"
                  title={h.task === 'animation' ? 'Open the code as a macro' : 'Copy the code'}
                  onClick={() => {
                    if (h.task === 'animation') {
                      A.newScript('macro', { name: h.prompt.slice(0, 40), code: h.code!, origin: 'ai' });
                      layout.show('code');
                    } else void navigator.clipboard.writeText(h.code!).then(() => ui.status(`Copied ${looksLikeGLSL(h.code!) ? 'shader' : 'code'}`));
                  }}
                >
                  {h.task === 'animation' ? <Code2 /> : <Copy />}
                </button>
              ) : null}
            </div>
            <div className="history-prompt">{h.prompt}</div>
            {h.summary ? <div className="hint">{h.summary}</div> : null}
          </div>
        );
      })}
    </div>
  );
}

export function StyleGuide() {
  const saved = useDoc((s) => s.project.ai.styleGuide ?? '');
  const [text, setText] = useState(saved);
  const save = () => {
    if (text !== saved) doc.updateAI((ai) => void (ai.styleGuide = text.trim() || undefined));
  };
  return (
    <div className="panel-body intro">
      <h3>Style guide</h3>
      <p>Colours, type, pace and tone of this project. Every new AI conversation follows it. It is saved with the project.</p>
      <textarea
        className="input"
        style={{ width: '100%', minHeight: 180, fontFamily: 'var(--font)' }}
        value={text}
        maxLength={4000}
        placeholder={'Palette: #0B0D12 background, #00E5FF accent, off-white text\nType: Inter for text, Space Grotesk for headlines\nMotion: calm, long ease-outs, no bouncing'}
        onChange={(e) => setText(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => e.key !== 'Escape' && e.stopPropagation()}
        data-testid="style-guide"
      />
      <div className="row" style={{ marginTop: 8 }}>
        <span className="hint grow">Conversations that are already running keep the guide they started with.</span>
        <button className="btn small primary" disabled={text === saved} onClick={save}>
          Save
        </button>
      </div>
    </div>
  );
}

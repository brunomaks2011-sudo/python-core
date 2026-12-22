/** Render queue: queued exports with progress, ETA, cancel, re-render and results. */
import { useEffect } from 'react';
import { Clapperboard, FolderOpen, Play, Plus, RotateCcw, Square, Trash2 } from 'lucide-react';
import { findComposition } from '@nexus/core';
import { FORMAT_INFO } from '@nexus/engine';
import { useDoc } from '../state/doc';
import { useEditor } from '../state/editor';
import { ui } from '../state/ui';
import { platform } from '../platform';
import { cancelRender, chooseOutput, probeCapabilities, removeJob, renderJob, renderQueue, resetJob, updateJob, useRender, type JobSettings } from '../services/render';
import { formatBytes } from './ProjectPanel';

function fmtTime(s: number) {
  if (!Number.isFinite(s) || s <= 0) return '–';
  const m = Math.floor(s / 60);
  return m ? `${m}m ${Math.round(s % 60)}s` : `${s.toFixed(s < 10 ? 1 : 0)}s`;
}

export function RenderQueuePanel() {
  const queue = useDoc((s) => s.project.renderQueue);
  const project = useDoc((s) => s.project);
  const jobs = useRender((s) => s.jobs);
  const running = useRender((s) => s.running);
  const caps = useRender((s) => s.capabilities);
  const ffmpeg = useRender((s) => s.ffmpeg);
  const compId = useEditor((s) => s.compId);

  useEffect(() => void probeCapabilities(), []);
  const pending = queue.filter((j) => j.enabled && jobs[j.id]?.status !== 'done').length;

  return (
    <div className="panel" data-panel="render">
      <div className="panel-toolbar">
        <button className="btn small primary" disabled={!!running || !pending} onClick={() => void renderQueue()} data-testid="render-all">
          <Play size={12} /> Render {pending ? `(${pending})` : ''}
        </button>
        {running ? (
          <button className="btn small danger" onClick={cancelRender}>
            <Square size={12} /> Stop
          </button>
        ) : null}
        <button className="btn small" disabled={!compId} onClick={() => compId && ui.open({ id: 'export', compId })}>
          <Plus size={12} /> Add active comp
        </button>
        <span className="grow" />
        <span className="faint" style={{ fontSize: 10.5 }} title="Encoders available in this runtime">
          {caps ? `WebCodecs: ${caps.video.join(', ') || 'none'}${ffmpeg ? ' · FFmpeg' : ''}` : 'Checking encoders…'}
        </span>
      </div>
      <div className="panel-body" style={{ padding: 0 }}>
        {!queue.length ? (
          <div className="empty">
            <Clapperboard size={26} style={{ opacity: 0.4 }} />
            <div style={{ marginTop: 6 }}>The render queue is empty.</div>
            <div className="faint">Composition ▸ Render (Ctrl/Cmd+M) adds the active composition.</div>
          </div>
        ) : null}
        {queue.map((j) => {
          const st = jobs[j.id] ?? { status: 'queued' as const, progress: null };
          const s = j.settings as unknown as JobSettings;
          const comp = findComposition(project, j.compositionId);
          const p = st.progress;
          const pct = p && p.total ? Math.min(100, (p.frame / p.total) * 100) : st.status === 'done' ? 100 : 0;
          return (
            <div key={j.id} className="card" style={{ margin: 6, padding: 8 }} data-job={j.id}>
              <div className="row" style={{ gap: 6 }}>
                <input type="checkbox" checked={j.enabled} onChange={(e) => updateJob(j.id, { enabled: e.target.checked })} title="Include in Render" />
                <span className="ellipsis grow" style={{ fontWeight: 600 }}>
                  {comp?.name ?? j.name}
                </span>
                <span className={`badge${st.status === 'failed' ? ' err' : st.status === 'done' ? ' ok' : ''}`}>{st.status}</span>
                {st.status === 'rendering' ? (
                  <button className="icon-btn sm" title="Cancel" onClick={cancelRender}>
                    <Square />
                  </button>
                ) : (
                  <>
                    <button className="icon-btn sm" title="Render this job" disabled={!!running} onClick={() => (st.status === 'done' || st.status === 'failed' || st.status === 'cancelled' ? (resetJob(j.id), void renderJob(j.id)) : void renderJob(j.id))}>
                      {st.status === 'queued' ? <Play /> : <RotateCcw />}
                    </button>
                    <button className="icon-btn sm" title="Remove" onClick={() => removeJob(j.id)}>
                      <Trash2 />
                    </button>
                  </>
                )}
              </div>
              <div className="faint" style={{ fontSize: 11, marginTop: 3 }}>
                {FORMAT_INFO[s.format]?.label ?? s.format} · {s.width}×{Math.round(s.height)} · {s.fps} fps · {s.start.toFixed(2)}–{s.end.toFixed(2)} s · {s.quality}
                {s.transparent ? ' · alpha' : ''}
                {s.includeAudio && FORMAT_INFO[s.format]?.audio ? ' · audio' : ''}
              </div>
              <div className="row" style={{ gap: 6, marginTop: 4 }}>
                <span className="faint" style={{ fontSize: 11 }}>
                  Output
                </span>
                <input className="input grow" value={j.output} title={j.output} onChange={(e) => updateJob(j.id, { output: e.target.value })} onKeyDown={(e) => e.stopPropagation()} style={{ height: 22, minWidth: 0 }} />
                {platform.chooseOutputs ? (
                  <button className="icon-btn sm" title="Choose where to save" disabled={st.status === 'rendering'} onClick={() => void chooseOutput(j.id)}>
                    <FolderOpen />
                  </button>
                ) : null}
              </div>
              {st.status === 'rendering' || st.status === 'done' ? (
                <>
                  <div className="progress" style={{ marginTop: 6 }}>
                    <div style={{ width: `${pct}%` }} />
                  </div>
                  <div className="faint mono" style={{ fontSize: 10.5, marginTop: 3 }}>
                    {st.status === 'rendering'
                      ? `${p?.phase ?? 'preparing'} · frame ${p?.frame ?? 0}/${p?.total ?? '?'} · ${p?.speed ? `${p.speed.toFixed(1)} fps` : '…'} · ETA ${fmtTime(p?.eta ?? 0)}`
                      : `done in ${fmtTime(((st.finishedAt ?? 0) - (st.startedAt ?? 0)) / 1000)} · ${st.result?.frames ?? 0} frames${st.result?.bytes ? ` · ${formatBytes(st.result.bytes)}` : ''}${st.result?.codec ? ` · ${st.result.codec}` : ''}`}
                  </div>
                </>
              ) : null}
              {st.status === 'done' && st.result?.path && platform.reveal ? (
                <button className="btn small ghost" style={{ marginTop: 4 }} onClick={() => void platform.reveal!(st.result!.path!)}>
                  <FolderOpen size={12} /> Show file
                </button>
              ) : null}
              {st.error ? <div className="callout err" style={{ marginTop: 6 }}>{st.error}</div> : null}
              {st.result?.warnings.length ? <div className="callout warn" style={{ marginTop: 6 }}>{st.result.warnings.join(' ')}</div> : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}

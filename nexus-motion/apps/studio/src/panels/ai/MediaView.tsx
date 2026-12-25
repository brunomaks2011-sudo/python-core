/** Pictures, sound and video: one form, and the jobs it started. */
import { useEffect, useState, type DragEvent } from 'react';
import { AudioLines, CircleAlert, Film, Image as ImageIcon, LoaderCircle, Play, Plus, RotateCw, Sparkles, Square, Wand2, X } from 'lucide-react';
import { dataUrl, type ModelInfo } from '@nexus/ai';
import type { Asset } from '@nexus/core';
import { platform } from '../../platform';
import { useDoc } from '../../state/doc';
import { useEditor } from '../../state/editor';
import { Select, Toggle } from '../../components/fields';
import { ui } from '../../state/ui';
import { dragItems } from '../../services/drags';
import { attachBlob } from '../../services/ai/images';
import { isReady, modelInfo, useChoice, useConnect } from '../../services/ai/connect';
import { showTab } from '../../services/ai/hub';
import { PRESETS, SIZES, VIDEO, generate, improvePrompt, patchForm, pickImage, placeAsset, presetInfo, removeTask, retryTask, stopTask, taskOf, useMedia, type MediaForm, type MediaTask } from '../../services/ai/media';
import type { Attachment } from '../../services/ai/threads';
import { attachMenu } from './ChatView';
import { ModelButton } from './ModelPicker';

export function MediaView({ which }: { which: 'asset' | 'video' }) {
  const projectId = useDoc((s) => s.project.id);
  const tasks = useMedia((s) => s.tasks).filter((t) => t.projectId === projectId && (which === 'video') === (t.kind === 'video'));
  return (
    <div className="panel-body">
      <Form which={which} />
      {tasks.length ? (
        <div className="jobs">
          {tasks.map((t) => (
            <Job key={t.id} t={t} />
          ))}
        </div>
      ) : (
        <div className="empty faint" style={{ paddingTop: 10 }}>
          {which === 'video' ? 'Clips are imported into the project when they are ready. You can go on working in the meantime.' : 'Results are imported into the project, with their prompt.'}
        </div>
      )}
    </div>
  );
}

function Form({ which }: { which: 'asset' | 'video' }) {
  const f = useMedia((s) => s[which]);
  const improving = useMedia((s) => s.improving === which);
  const info = which === 'video' ? VIDEO : presetInfo(f.preset);
  const task = taskOf(f.preset);
  const choice = useChoice(task);
  const s = useConnect();
  const ready = isReady(choice.provider, s);
  const model = modelInfo(choice, task, s);
  const set = (patch: Partial<MediaForm>) => patchForm(which, patch);
  const needsImage = which === 'video' && model?.imageInput === 'required' && !f.start;
  return (
    <div className="media-form">
      {which === 'asset' ? (
        <div className="segments wide" role="tablist">
          {PRESETS.map((p) => (
            <button key={p.id} className={p.id === f.preset ? 'on' : ''} onClick={() => set({ preset: p.id })} title={p.about} data-preset={p.id}>
              {p.label}
            </button>
          ))}
        </div>
      ) : null}
      <div className="hint">{info.about}</div>
      <div className="composer-box">
        <textarea
          value={f.prompt}
          placeholder={info.placeholder}
          rows={3}
          onChange={(e) => set({ prompt: e.target.value })}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              if (generate(f)) set({ prompt: f.prompt });
            } else if (e.key === 'Escape') e.currentTarget.blur();
          }}
          data-testid={`prompt-${which}`}
        />
        <div className="composer-row">
          <button className="btn small ghost" disabled={!f.prompt.trim() || improving} onClick={() => void improvePrompt(which)} title="Let the code model turn a rough idea into a detailed prompt">
            {improving ? <LoaderCircle size={12} className="spin" /> : <Wand2 size={12} />} Improve prompt
          </button>
        </div>
      </div>
      {which === 'video' ? <StartFrame f={f} model={model} /> : f.preset !== 'sound' ? <References f={f} model={model} /> : null}
      <div className="chips options">
        {info.kind !== 'audio' ? <Select value={f.size} onChange={(size) => set({ size })} options={SIZES.map((x) => ({ value: x.id, label: x.label }))} /> : null}
        {info.kind === 'image' && f.preset !== 'vector' ? <Select value={String(f.count)} onChange={(v) => set({ count: Number(v) })} options={[1, 2, 3, 4].map((n) => ({ value: String(n), label: n === 1 ? '1 picture' : `${n} pictures` }))} /> : null}
        {info.kind !== 'image' ? (
          <Select value={String(f.duration)} onChange={(v) => set({ duration: Number(v) })} options={[...(info.kind === 'audio' ? [{ value: '0', label: 'Any length' }] : []), ...(info.kind === 'audio' ? [1, 2, 3, 5, 10, 20, 30] : [2, 4, 5, 6, 8, 10, 15]).map((n) => ({ value: String(n), label: `${n} s` }))]} />
        ) : null}
        {f.preset !== 'vector' ? (
          <Select
            value={f.quality}
            onChange={(quality) => set({ quality })}
            options={[
              { value: 'fast', label: 'Fast' },
              { value: 'standard', label: 'Standard' },
              { value: 'high', label: 'Best quality' },
            ]}
          />
        ) : null}
        {info.kind === 'audio' ? (
          <button className={`chip${f.loop ? ' on' : ''}`} onClick={() => set({ loop: !f.loop })} aria-pressed={f.loop}>
            Seamless loop
          </button>
        ) : null}
      </div>
      {which === 'video' ? (
        <label className="row hint" style={{ cursor: 'pointer' }}>
          <Toggle value={f.place} onChange={(place) => set({ place })} /> Put the clip on the timeline when it is ready
        </label>
      ) : null}
      <div className="row">
        <ModelButton task={task} />
        <span className="grow" />
        <button className="btn primary" disabled={!ready || (!f.prompt.trim() && !f.start) || needsImage} onClick={() => generate(f)} title={!ready ? 'Connect a service first' : needsImage ? 'This model needs a start frame' : undefined} data-testid={`generate-${which}`}>
          <Sparkles size={13} /> Generate
        </button>
      </div>
    </div>
  );
}

const add = (which: 'asset' | 'video', role: 'start' | 'reference') => async (make: () => Promise<Attachment | null>) => {
  try {
    const a = await make();
    if (!a) return;
    const cur = useMedia.getState()[which];
    patchForm(which, role === 'start' ? { start: a } : { references: [...cur.references, a].slice(-4) });
  } catch (err) {
    ui.toast((err as Error).message, 'error');
  }
};

function StartFrame({ f, model }: { f: MediaForm; model?: ModelInfo }) {
  const none = model?.imageInput === 'none';
  return (
    <div className="row">
      {f.start ? (
        <span className="attachment big">
          <img src={dataUrl(f.start.part)} alt={f.start.name} />
          <button title="Remove" onClick={() => patchForm('video', { start: null })}>
            <X size={10} />
          </button>
        </span>
      ) : null}
      <div className="col" style={{ gap: 4 }}>
        <span className="hint">{none ? 'This model works from text only.' : f.start ? `Starts from: ${f.start.name}` : model?.imageInput === 'required' ? 'This model needs a start frame.' : 'Start frame (optional)'}</span>
        {none ? null : (
          <span className="row">
            <button className="btn small" onClick={() => void pickImage('video', 'start', 'frame')} title="Continue from the picture in the viewer">
              Current frame
            </button>
            <button className="btn small" onClick={(e) => attachMenu(e.clientX, e.clientY, add('video', 'start'), 1920)}>
              Picture…
            </button>
          </span>
        )}
      </div>
    </div>
  );
}

function References({ f, model }: { f: MediaForm; model?: ModelInfo }) {
  if (model?.imageInput === 'none') return null;
  return (
    <div className="row" style={{ flexWrap: 'wrap' }}>
      {f.references.map((a) => (
        <span key={a.id} className="attachment">
          <img src={dataUrl(a.part)} alt={a.name} title={a.name} />
          <button title="Remove" onClick={() => patchForm('asset', { references: f.references.filter((x) => x.id !== a.id) })}>
            <X size={10} />
          </button>
        </span>
      ))}
      <button className="btn small ghost" onClick={(e) => attachMenu(e.clientX, e.clientY, add('asset', 'reference'))} title="A picture whose style or subject the result should follow">
        <Plus size={12} /> Reference
      </button>
    </div>
  );
}

/* ------------------------------------------------------------------ jobs */

const ICON = { image: ImageIcon, video: Film, audio: AudioLines };

function Job({ t }: { t: MediaTask }) {
  const assets = useDoc((s) => s.project.assets).filter((a) => t.assetIds.includes(a.id));
  const hasComp = !!useEditor((s) => s.compId);
  const Icon = ICON[t.kind];
  const working = t.state === 'working';
  return (
    <div className="job" data-job={t.state}>
      <div className="job-head">
        {working ? <LoaderCircle size={13} className="spin" /> : <Icon size={13} />}
        <span className="ellipsis grow" title={t.form.prompt}>
          {t.form.prompt || 'From the start frame'}
        </span>
        {working ? <Elapsed t={t} /> : null}
        {working ? (
          <button className="icon-btn sm" title="Stop" onClick={() => stopTask(t.id)}>
            <Square />
          </button>
        ) : (
          <button className="icon-btn sm" title="Remove from this list (the files stay in the project)" onClick={() => removeTask(t.id)}>
            <X />
          </button>
        )}
      </div>
      {working ? (
        <>
          <div className="hint">
            {t.step}
            {t.progress !== null ? ` · ${Math.round(t.progress * 100)} %` : ''}
          </div>
          <div className={`progress${t.progress === null ? ' busy' : ''}`}>
            <div style={{ width: t.progress === null ? '30%' : `${t.progress * 100}%` }} />
          </div>
        </>
      ) : null}
      {t.notes.map((n, i) => (
        <div key={i} className="hint">
          {n}
        </div>
      ))}
      {assets.length ? (
        <div className="job-assets">
          {assets.map((a) => (
            <Result key={a.id} asset={a} t={t} canPlace={hasComp} />
          ))}
        </div>
      ) : t.state === 'done' ? (
        <div className="hint">The files were removed from the project.</div>
      ) : null}
      {t.state === 'failed' ? (
        <div className="callout err">
          <CircleAlert size={13} style={{ verticalAlign: -2 }} /> {t.error}
        </div>
      ) : null}
      {t.state === 'waiting' ? <div className="hint">Still at {t.provider}. Continue to fetch the result.</div> : null}
      {t.state === 'failed' || t.state === 'stopped' || t.state === 'waiting' ? (
        <button className="btn small" onClick={() => retryTask(t.id)}>
          <RotateCw size={12} /> {t.state === 'waiting' || t.job ? 'Continue' : 'Try again'}
        </button>
      ) : null}
      {t.state === 'done' && assets.length ? (
        <div className="msg-foot">
          {t.model}
          {t.job?.cost ? ` · ${t.job.cost}` : ''}
        </div>
      ) : null}
    </div>
  );
}

function Elapsed({ t }: { t: MediaTask }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const h = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(h);
  }, []);
  const s = Math.max(0, Math.round((now - t.startedAt) / 1000));
  return <span className="faint">{s < 60 ? `${s} s` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`}</span>;
}

function Result({ asset, t, canPlace }: { asset: Asset; t: MediaTask; canPlace: boolean }) {
  const [url, setUrl] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  useEffect(() => {
    let gone = false;
    void Promise.resolve(platform.assetUrl(asset)).then((u) => !gone && setUrl(u));
    return () => {
      gone = true;
    };
  }, [asset]);
  const drag = { draggable: true, onDragStart: (e: DragEvent) => dragItems(e, [asset.id]) };
  const place = () => {
    if (placeAsset(asset.id, t.form.preset)) ui.status(`Added ${asset.name}`);
  };
  return (
    <div className="job-asset">
      <div className="job-media" {...(asset.kind === 'image' || (asset.kind === 'video' && !playing) ? drag : null)}>
        {asset.kind === 'image' && url ? <img src={url} alt={asset.name} draggable={false} /> : null}
        {asset.kind === 'video' && url ? (
          playing ? (
            <video src={url} controls autoPlay loop onKeyDown={(e) => e.stopPropagation()} />
          ) : (
            <button className="job-play" onClick={() => setPlaying(true)} title="Play">
              {asset.thumbnail ? <img src={asset.thumbnail} alt="" draggable={false} /> : null}
              <Play size={20} fill="currentColor" />
            </button>
          )
        ) : null}
        {asset.kind === 'audio' && url ? <audio src={url} controls onKeyDown={(e) => e.stopPropagation()} /> : null}
      </div>
      <div className="row">
        <span className="ellipsis grow" title={`${asset.name}. Drag it to the picture or the timeline.`} {...drag}>
          {asset.name}
        </span>
        <button className="btn small" disabled={!canPlace} onClick={place} title={asset.kind === 'image' ? 'Add it to the open composition' : 'Add it at the playhead'} data-testid="place-asset">
          <Plus size={12} /> {asset.kind === 'image' ? 'Add' : 'To timeline'}
        </button>
        {asset.kind === 'image' ? (
          <button className="icon-btn sm" title="Animate this picture: use it as the start frame of a video" onClick={() => void pickImage('video', 'start', asset).then(() => showVideo())}>
            <Film />
          </button>
        ) : null}
      </div>
    </div>
  );
}

const showVideo = () => showTab('video');


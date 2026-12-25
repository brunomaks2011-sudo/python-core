/** A conversation with a code model: messages, results and the composer. */
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowUp, ChevronRight, ImagePlus, LoaderCircle, Plug, RotateCcw, Sparkles, Square, X } from 'lucide-react';
import { dataUrl, kindOfBlock, parseAnswer, type Segment } from '@nexus/ai';
import { useDoc } from '../../state/doc';
import { useEditor } from '../../state/editor';
import { ui, useUI } from '../../state/ui';
import { platform } from '../../platform';
import { openMenu } from '../../components/Menu';
import { Select } from '../../components/fields';
import { tabInfo, tabProblem } from '../../services/codeTabs';
import { dragKind, dropped, take } from '../../services/drags';
import { retry, send, stop, detach } from '../../services/ai/chat';
import { fileHeader } from '../../services/ai/codeAssist';
import { isReady, modelInfo, savePrefs, useChoice, useConnect } from '../../services/ai/connect';
import { useHub } from '../../services/ai/hub';
import { attachAsset, attachBlob, attachFrame } from '../../services/ai/images';
import { TEMPLATES, buildTemplate } from '../../services/ai/templates';
import { patchThread, setOptions, useChat, type Attachment, type ChatMode, type ReplyEntry, type Thread, type UserEntry } from '../../services/ai/threads';
import { CODE_ACTIONS, INTRO } from './examples';
import { CopyButton, Listing, Markdown } from '../../components/Markdown';
import { ModelButton } from './ModelPicker';
import { ErrorNote, ResultCard } from './ResultCard';

export function ChatView({ mode }: { mode: ChatMode }) {
  const t = useChat((s) => s.threads[mode]);
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  // follow the answer while it is written, unless someone scrolled up to read; an introduction is read from its start
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = t.entries.length ? el.scrollHeight : 0;
  }, [t.entries]);
  useEffect(() => {
    stick.current = true;
  }, [t.entries.length]);
  return (
    <>
      <div
        className="panel-body"
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        }}
      >
        {t.entries.length ? (
          <div className="chat">
            {t.entries.map((e) => (e.from === 'user' ? <UserMessage key={e.id} e={e} /> : <Reply key={e.id} e={e} mode={mode} last={e === t.entries[t.entries.length - 1]} />))}
          </div>
        ) : (
          <Intro mode={mode} />
        )}
      </div>
      <Composer t={t} />
    </>
  );
}

function Intro({ mode }: { mode: ChatMode }) {
  const text = INTRO[mode];
  const choice = useChoice(mode);
  const ready = useConnect((s) => isReady(choice.provider, s));
  return (
    <div className="intro">
      <h3>{text.title}</h3>
      <p>{text.about}</p>
      {ready ? null : (
        <div className="callout">
          Connect an AI service to start. {platform.kind === 'desktop' ? 'Your key stays on this computer.' : 'Your key is never saved.'}
          <div style={{ marginTop: 6 }}>
            <button className="btn small primary" onClick={() => ui.open({ id: 'settings', tab: 'ai' })} data-testid="connect-service">
              <Plug size={12} /> Connect a service
            </button>
          </div>
        </div>
      )}
      <div className="intro-list">
        {text.examples.map((x) => (
          <button key={x} onClick={() => patchThread(mode, { draft: x })}>
            {x}
          </button>
        ))}
      </div>
      {mode === 'scene' && TEMPLATES.length ? (
        <>
          <h4>Templates, no AI needed</h4>
          <div className="templates">
            {TEMPLATES.map((x) => (
              <button key={x.id} onClick={() => void buildTemplate(x.id)} title={x.about} data-template={x.id}>
                <b>{x.title}</b>
                <span>{x.about}</span>
              </button>
            ))}
          </div>
        </>
      ) : null}
    </div>
  );
}

const UserMessage = memo(function UserMessage({ e }: { e: UserEntry }) {
  return (
    <div className="msg user">
      {e.attachments.length ? (
        <div className="msg-images">
          {e.attachments.map((a) => (
            <img key={a.id} src={dataUrl(a.part)} alt={a.name} title={a.name} />
          ))}
        </div>
      ) : null}
      <div>{e.text}</div>
      {e.chips.length ? <div className="msg-chips">{e.chips.join(' · ')}</div> : null}
    </div>
  );
});

const seconds = (ms: number) => (ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))} s` : `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s`);
const thousands = (n: number) => (n < 1000 ? String(n) : `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}k`);

const Reply = memo(function Reply({ e, mode, last }: { e: ReplyEntry; mode: ChatMode; last: boolean }) {
  const parts = useMemo(() => parseAnswer(e.text), [e.text]);
  const working = e.state === 'working';
  return (
    <div className="msg assistant" data-state={e.state}>
      {e.fixes.map((f, i) => (
        <div key={i} className="step" title={f}>
          <RotateCcw size={11} />
          <span className="ellipsis">{f}</span>
          <span className="faint">sent back</span>
        </div>
      ))}
      {parts.map((p, i) => (p.type === 'text' ? <Markdown key={i} text={p.text} /> : <Block key={i} b={p} mode={mode} live={working && i === parts.length - 1} />))}
      {e.notices.map((n, i) => (
        <div key={i} className="hint">
          {n}
        </div>
      ))}
      {working ? <Working e={e} /> : null}
      <ResultCard entry={e} mode={mode} />
      {e.state === 'stopped' ? <div className="hint">Stopped. The request is back in the text field.</div> : null}
      {e.error ? <ErrorNote entry={e} onRetry={() => void retry(mode)} /> : null}
      {working || !last ? null : (
        <div className="msg-foot">
          {e.model} · {seconds(e.ms)}
          {e.usage ? ` · ${thousands(e.usage.input + e.usage.output)} tokens` : ''}
        </div>
      )}
    </div>
  );
});

function Working({ e }: { e: ReplyEntry }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  return (
    <div className="step live" data-testid="ai-working">
      <LoaderCircle size={12} className="spin" />
      <span className="ellipsis">{e.step}</span>
      <span className="faint">{seconds(now - e.startedAt)}</span>
    </div>
  );
}

/** Generated code is folded: the result matters first. In the code assistant, snippets are the answer. */
function Block({ b, mode, live }: { b: Extract<Segment, { type: 'code' }>; mode: ChatMode; live: boolean }) {
  const header = mode === 'code' ? fileHeader(b.code) : null;
  const folds = mode !== 'code' || !!header;
  const [open, setOpen] = useState(false);
  const lines = b.code ? b.code.split('\n').length : 0;
  const kind = kindOfBlock(b);
  const what = header ? header.name : kind === 'glsl' ? 'Shader' : mode === 'animation' ? 'Macro' : kind === 'svg' ? 'Drawing' : 'Script';
  if (!folds) {
    return (
      <div className="snippet">
        <Listing code={b.code} />
        {live ? null : <CopyButton text={b.code} />}
      </div>
    );
  }
  return (
    <div className="fold">
      <button onClick={() => setOpen(!open)} aria-expanded={open}>
        <ChevronRight size={12} style={{ transform: open ? 'rotate(90deg)' : undefined }} />
        <span className="ellipsis">{what}</span>
        <span className="faint">
          {live ? 'writing, ' : ''}
          {lines} line{lines === 1 ? '' : 's'}
        </span>
        <span className="grow" />
      </button>
      {open ? (
        <div className="snippet">
          <Listing code={b.code} />
          {live ? null : <CopyButton text={b.code} />}
        </div>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ composer */

function Composer({ t }: { t: Thread }) {
  const { mode } = t;
  const field = useRef<HTMLTextAreaElement>(null);
  const focus = useHub((s) => s.focus);
  const choice = useChoice(mode);
  const s = useConnect();
  const ready = isReady(choice.provider, s);
  const vision = modelInfo(choice, mode, s)?.vision !== false;
  const seen = useRef(focus);
  useEffect(() => {
    if (focus === seen.current) return;
    seen.current = focus;
    field.current?.focus();
  }, [focus]);
  useLayoutEffect(() => {
    const el = field.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(180, Math.max(44, el.scrollHeight + 2))}px`;
  }, [t.draft]);
  const attach = async (make: () => Promise<Attachment | null>) => {
    try {
      const a = await make();
      if (a) patchThread(mode, (x) => ({ attachments: [...x.attachments, a].slice(-6) }));
    } catch (err) {
      ui.toast((err as Error).message, 'error');
    }
  };
  const files = (list: Iterable<File>) => {
    for (const f of list) if (f.type.startsWith('image/')) void attach(() => attachBlob(f, f.name || 'Pasted image'));
  };
  const go = () => void send(mode);
  return (
    <div
      className="composer"
      onDragOver={(e) => {
        if (vision && dragKind(e) === 'files') take(e);
      }}
      onDrop={(e) => {
        if (!vision || dragKind(e) !== 'files') return;
        take(e);
        files(dropped(e).files);
      }}
    >
      <Options t={t} />
      <div className="composer-box">
        {t.attachments.length ? (
          <div className="msg-images">
            {t.attachments.map((a) => (
              <span key={a.id} className="attachment">
                <img src={dataUrl(a.part)} alt={a.name} title={a.name} />
                <button title="Remove" onClick={() => patchThread(mode, { attachments: t.attachments.filter((x) => x.id !== a.id) })}>
                  <X size={10} />
                </button>
              </span>
            ))}
          </div>
        ) : null}
        <textarea
          ref={field}
          value={t.draft}
          placeholder={t.entries.length ? 'Ask for changes' : INTRO[mode].placeholder}
          rows={2}
          spellCheck
          onChange={(e) => patchThread(mode, { draft: e.target.value })}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              go();
            } else if (e.key === 'Escape') {
              if (t.running) stop(mode);
              else e.currentTarget.blur();
            }
          }}
          onPaste={(e) => {
            const images = [...e.clipboardData.files].filter((f) => f.type.startsWith('image/'));
            if (!images.length || !vision) return;
            e.preventDefault();
            files(images);
          }}
          data-testid={`prompt-${mode}`}
        />
        <div className="composer-row">
          <button className="icon-btn" disabled={!vision} title={vision ? 'Attach a picture as a reference' : 'This model cannot read pictures'} onClick={(e) => attachMenu(e.clientX, e.clientY, attach)}>
            <ImagePlus />
          </button>
          <ModelButton task={mode} />
          <span className="grow" />
          {t.running ? (
            <button className="send stop" onClick={() => stop(mode)} title="Stop (Esc)" data-testid="ai-stop">
              <Square size={11} fill="currentColor" />
            </button>
          ) : (
            <button className="send" disabled={!t.draft.trim() || !ready} onClick={go} title={ready ? 'Send (Enter)' : 'Connect a service first'} data-testid="ai-send">
              <ArrowUp size={14} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export function attachMenu(x: number, y: number, attach: (make: () => Promise<Attachment | null>) => Promise<void>, max?: number): void {
  const images = useDoc.getState().project.assets.filter((a) => a.kind === 'image');
  openMenu(x, y, [
    {
      label: 'Image file…',
      run: () =>
        void platform.pickFiles('image/*', true).then((list) => {
          for (const f of list) void attach(() => attachBlob(f, f.name, max));
        }),
    },
    { label: 'Frame at the playhead', run: () => void attach(() => attachFrame(max)) },
    ...(images.length ? [{ separator: true }, ...images.slice(-12).reverse().map((a) => ({ label: a.name, run: () => void attach(() => attachAsset(a, max)) }))] : []),
  ]);
}

const SIZE_OPTIONS = [
  { value: '1920x1080', label: '16:9 · 1920×1080' },
  { value: '3840x2160', label: '16:9 · 4K' },
  { value: '1080x1920', label: '9:16 · 1080×1920' },
  { value: '1080x1080', label: '1:1 · 1080×1080' },
  { value: '1080x1350', label: '4:5 · 1080×1350' },
];
const LENGTHS = [3, 5, 8, 10, 15, 20, 30, 60];

/** What goes along with the request and where the result will go. */
function Options({ t }: { t: Thread }) {
  if (t.mode === 'scene') return <SceneOptions t={t} />;
  if (t.mode === 'animation') return <SelectionLine />;
  if (t.mode === 'effect') return <EffectOptions t={t} />;
  return <CodeOptions t={t} />;
}

function RefineChip() {
  const polish = useConnect((s) => s.prefs.polish);
  return (
    <button className={`chip${polish ? ' on' : ''}`} onClick={() => savePrefs({ polish: !polish })} title="Ask for more polished visuals. Takes longer and uses more tokens." aria-pressed={polish}>
      <Sparkles size={10} style={{ verticalAlign: -1 }} /> Refined
    </button>
  );
}

function SceneOptions({ t }: { t: Thread }) {
  const project = useDoc((s) => s.project);
  const compId = useEditor((s) => s.compId);
  const comp = project.compositions.find((c) => c.id === compId);
  const { target, size, length } = t.options;
  const empty = !!comp && !comp.layers.length;
  const scenes = project.scripts.filter((s) => s.kind === 'scene' && s.compositionId);
  const known = target.startsWith('script:') ? scenes.some((s) => `script:${s.id}` === target) : true;
  const value = known ? target : 'auto';
  const making = value === 'new' || (value === 'auto' && (!empty || !!size || !!length));
  return (
    <div className="chips options">
      <Select
        value={value}
        onChange={(v) => setOptions('scene', { target: v })}
        options={[
          { value: 'auto', label: empty && !size && !length ? `Into ${comp.name}` : 'New composition' },
          ...(empty ? [{ value: 'new', label: 'New composition' }] : []),
          ...(comp && !empty ? [{ value: 'comp', label: `Add to ${comp.name}` }] : []),
          ...scenes.map((s) => ({ value: `script:${s.id}`, label: `Change ${s.name}` })),
        ].filter((o, i, all) => all.findIndex((x) => x.label === o.label) === i || o.value === value)}
      />
      {making ? (
        <>
          <Select value={size} onChange={(v) => setOptions('scene', { size: v })} options={[{ value: '', label: comp ? `${comp.width}×${comp.height}` : 'Project size' }, ...SIZE_OPTIONS]} />
          <Select value={String(length)} onChange={(v) => setOptions('scene', { length: Number(v) })} options={[{ value: '0', label: 'Any length' }, ...LENGTHS.map((s) => ({ value: String(s), label: `${s} s` }))]} />
        </>
      ) : null}
      <RefineChip />
    </div>
  );
}

function SelectionLine() {
  const project = useDoc((s) => s.project);
  const compId = useEditor((s) => s.compId);
  const ids = useEditor((s) => s.selection.layers);
  const names = project.compositions.find((c) => c.id === compId)?.layers.filter((l) => ids.includes(l.id)).map((l) => l.name) ?? [];
  return (
    <div className="chips options">
      <span className="context ellipsis" title={names.join(', ')}>
        {names.length ? (
          <>
            Selected: <b>{names.slice(0, 3).join(', ')}</b>
            {names.length > 3 ? ` and ${names.length - 3} more` : ''}
          </>
        ) : (
          'Nothing selected: name the layers you mean'
        )}
      </span>
    </div>
  );
}

function EffectOptions({ t }: { t: Thread }) {
  const project = useDoc((s) => s.project);
  const compId = useEditor((s) => s.compId);
  const ids = useEditor((s) => s.selection.layers);
  const names = project.compositions.find((c) => c.id === compId)?.layers.filter((l) => ids.includes(l.id)).map((l) => l.name) ?? [];
  return (
    <div className="chips options">
      {t.subject ? (
        <span className="chip on subject" title="Follow-up messages change this result">
          <span className="ellipsis">Changing {t.subject.title}</span>
          <button title="Make something new instead" onClick={() => detach('effect')}>
            <X size={10} />
          </button>
        </span>
      ) : (
        <>
          <Select
            value={t.options.effectKind}
            onChange={(v) => setOptions('effect', { effectKind: v })}
            options={[
              { value: 'auto', label: 'Whatever fits' },
              { value: 'effect', label: names.length ? 'Effect on the selection' : 'Effect on everything' },
              { value: 'generator', label: 'Generated picture' },
              { value: 'system', label: 'System of layers' },
            ]}
          />
          <span className="context ellipsis" title={names.join(', ')}>
            {names.length ? <b>{names.slice(0, 2).join(', ')}</b> : 'Nothing selected'}
          </span>
        </>
      )}
      <RefineChip />
    </div>
  );
}

function CodeOptions({ t }: { t: Thread }) {
  const project = useDoc((s) => s.project);
  const active = useEditor((s) => s.activeTab);
  useUI((s) => (active ? s.scripts[active]?.error : null));
  const info = active ? tabInfo(project, active) : null;
  const problem = info ? tabProblem(info) : null;
  const on = t.options.attachCode && !!info;
  return (
    <div className="chips options">
      <button className={`chip${on ? ' on' : ''}`} disabled={!info} onClick={() => setOptions('code', { attachCode: !t.options.attachCode })} title="Send the file that is open in the code editor along" aria-pressed={on}>
        {info ? info.title : 'No file open'}
      </button>
      {on
        ? CODE_ACTIONS.filter((a) => !a.needsProblem || problem).map((a) => (
            <button key={a.label} className={`chip${a.needsProblem ? ' alert' : ''}`} disabled={t.running} onClick={() => void send('code', a.prompt)} title={a.needsProblem ? problem?.message : a.prompt}>
              {a.label}
            </button>
          ))
        : null}
    </div>
  );
}

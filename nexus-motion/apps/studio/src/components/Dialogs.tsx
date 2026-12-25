/**
 * Modal dialogs: welcome/recent projects, new composition, composition settings, export,
 * settings (general, AI keys, shortcuts, about), version history, confirm/prompt and
 * crash recovery.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { BookOpen, Clapperboard, FileUp, FolderOpen, Play, Plus, Sparkles, Trash2, X } from 'lucide-react';
import { findComposition, type Composition, type ExportFormat, type RenderSettings } from '@nexus/core';
import { FORMAT_INFO } from '@nexus/engine';
import * as A from '../state/actions';
import { useDoc } from '../state/doc';
import { useUI, ui, type DialogId } from '../state/ui';
import { platform, type StoredProjectInfo, type VersionInfo } from '../platform';
import type { PackageLicense } from '../../licenses';
import { openDocs } from '../services/docs';
import { projectService } from '../services/project';
import { pickAndImport } from '../services/assets';
import { allCommands, formatShortcut, type Command } from '../services/commands';
import { addJob, defaultSettings, outputName, probeCapabilities, renderQueue, useRender } from '../services/render';
import { SHOWREEL } from '../services/showreel';
import { AISettings } from './AISettings';
import { DiffDialog } from './DiffDialog';
import { PluginToolDialog } from './PluginToolDialog';
import { ColorField, NumberField, Select, Toggle } from './fields';
import { counted } from '../services/format';

export function Dialogs() {
  const dialogs = useUI((s) => s.dialogs);
  return (
    <>
      {dialogs.map((d) => (
        <DialogSwitch key={d.id} d={d} />
      ))}
    </>
  );
}

function DialogSwitch({ d }: { d: DialogId }) {
  switch (d.id) {
    case 'welcome':
      return <Welcome />;
    case 'new-comp':
      return <CompDialog />;
    case 'comp-settings':
      return <CompDialog compId={d.compId} />;
    case 'export':
      return <ExportDialog compId={d.compId} />;
    case 'settings':
      return <SettingsDialog tab={d.tab ?? 'general'} />;
    case 'versions':
      return <VersionsDialog />;
    case 'confirm':
      return <ConfirmDialog d={d} />;
    case 'prompt':
      return <PromptDialog d={d} />;
    case 'unsaved':
      return <UnsavedDialog d={d} />;
    case 'recovery':
      return <RecoveryDialog d={d} />;
    case 'shortcuts':
      return <SettingsDialog tab="shortcuts" id="shortcuts" />;
    case 'diff':
      return <DiffDialog d={d} />;
    case 'plugin-tool':
      return <PluginToolDialog d={d} />;
  }
}

/** `onClose` null: the question has to be answered with one of its buttons. */
export function Modal({ id, title, children, footer, width = 520, onClose, testId }: { id: DialogId['id']; title: ReactNode; children: ReactNode; footer?: ReactNode; width?: number; onClose?: (() => void) | null; testId?: string }) {
  const close = onClose === null ? () => {} : (onClose ?? (() => ui.close(id)));
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        close();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="dialog" style={{ width }} role="dialog" aria-label={typeof title === 'string' ? title : undefined} data-testid={testId ?? `dialog-${id}`}>
        <div className="dialog-head">
          <span className="grow">{title}</span>
          {onClose === null ? null : (
            <button className="icon-btn" onClick={close} title="Close (Esc)">
              <X />
            </button>
          )}
        </div>
        <div className="dialog-body">{children}</div>
        {footer ? <div className="dialog-foot">{footer}</div> : null}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ welcome */

function Welcome() {
  const [recent, setRecent] = useState<StoredProjectInfo[] | null>(null);
  useEffect(() => {
    void platform.recentProjects().then(setRecent, () => setRecent([]));
  }, []);
  const close = () => ui.close('welcome');
  return (
    <Modal id="welcome" title={<span className="brand-title">NEXUS MOTION</span>} width={760}>
      <button className="showreel" onClick={() => (close(), void projectService.openShowreel())} data-testid="welcome-showreel">
        <img src={SHOWREEL.picture} alt="" width={300} height={169} />
        <span className="col">
          <strong>Every frame is code</strong>
          <span className="muted">{SHOWREEL.about}</span>
          <span className="go">
            <Play size={12} /> Open the showreel
          </span>
        </span>
      </button>
      <div className="welcome">
        <div className="col" style={{ gap: 8, minWidth: 240 }}>
          <button className="tile" onClick={() => (close(), void projectService.newProject())} data-testid="welcome-new">
            <Plus /> <span>New empty project</span>
          </button>
          <button className="tile" onClick={() => (close(), void projectService.newProject({ example: true }))} data-testid="welcome-example">
            <Sparkles /> <span>New project with a starter scene</span>
          </button>
          <button className="tile" onClick={() => (close(), void projectService.openFile())}>
            <FolderOpen /> <span>Open project file…</span>
          </button>
          <button className="tile" onClick={() => (close(), void pickAndImport())}>
            <FileUp /> <span>Import media…</span>
          </button>
          <button className="tile" onClick={() => (close(), openDocs('GUIDE.md'))} data-testid="welcome-guide">
            <BookOpen /> <span>User guide</span>
          </button>
        </div>
        <div className="col grow" style={{ minWidth: 0 }}>
          <div className="section-head" style={{ padding: '0 0 6px', background: 'none' }}>
            Recent projects <span className="faint" style={{ fontWeight: 400 }}>· {platform.storageLabel}</span>
          </div>
          <div className="col" style={{ gap: 4, maxHeight: 220, overflow: 'auto' }}>
            {recent === null ? <div className="faint">Loading…</div> : null}
            {recent?.length === 0 ? <div className="faint">No saved projects yet.</div> : null}
            {recent?.map((r) => (
              <div key={r.id} className="list-item" style={{ height: 'auto', padding: 6 }} onClick={() => (close(), void projectService.open(r.id))}>
                {r.thumbnail ? <img src={r.thumbnail} alt="" style={{ width: 64, height: 36, objectFit: 'cover', borderRadius: 3, background: '#000' }} /> : <Clapperboard size={18} />}
                <div className="col grow" style={{ minWidth: 0 }}>
                  <span className="ellipsis">{r.name}</span>
                  <span className="faint ellipsis" style={{ fontSize: 10.5 }}>
                    {new Date(r.modifiedAt).toLocaleString()}
                    {r.path ? ` · ${r.path}` : ''}
                  </span>
                </div>
                <button
                  className="icon-btn sm"
                  title={platform.kind === 'web' ? 'Delete project' : 'Remove from list'}
                  onClick={(e) => {
                    e.stopPropagation();
                    void ui.confirm('Remove project?', platform.kind === 'web' ? `Delete "${r.name}" from browser storage? This cannot be undone.` : `Remove "${r.name}" from the recent list? The file stays on disk.`, { confirmLabel: 'Remove', danger: platform.kind === 'web' }).then(async (ok) => {
                      if (!ok) return;
                      await platform.deleteProject(r.id);
                      setRecent(await platform.recentProjects());
                    });
                  }}
                >
                  <Trash2 />
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ composition */

const COMP_PRESETS: Array<{ label: string; w: number; h: number; fps?: number }> = [
  { label: 'HD 1080p · 1920×1080', w: 1920, h: 1080 },
  { label: '4K UHD · 3840×2160', w: 3840, h: 2160 },
  { label: 'HD 720p · 1280×720', w: 1280, h: 720 },
  { label: 'Vertical 9:16 · 1080×1920', w: 1080, h: 1920 },
  { label: 'Square · 1080×1080', w: 1080, h: 1080 },
  { label: 'Portrait 4:5 · 1080×1350', w: 1080, h: 1350 },
  { label: 'Cinema 2.39:1 · 2048×858', w: 2048, h: 858, fps: 24 },
  { label: 'Social 480p · 854×480', w: 854, h: 480 },
];
const FPS = [23.976, 24, 25, 29.97, 30, 50, 59.94, 60];

function CompDialog({ compId }: { compId?: string }) {
  const project = useDoc((s) => s.project);
  const existing = compId ? findComposition(project, compId) : undefined;
  const st = project.settings;
  const [v, setV] = useState(() => ({
    name: existing?.name ?? `Comp ${project.compositions.length + 1}`,
    width: existing?.width ?? st.defaultWidth,
    height: existing?.height ?? st.defaultHeight,
    fps: existing?.fps ?? st.defaultFps,
    duration: existing?.duration ?? st.defaultDuration,
    background: existing?.background ?? '#0B0D12',
    transparent: !!existing?.transparent,
  }));
  const [lock, setLock] = useState(true);
  const id = compId ? 'comp-settings' : 'new-comp';
  const preset = COMP_PRESETS.find((p) => p.w === v.width && p.h === v.height);
  const ok = () => {
    if (existing) A.updateComposition(existing.id, { ...v });
    else A.newComposition({ ...v, open: true });
    ui.close(id);
  };
  return (
    <Modal
      id={id}
      title={existing ? `Composition Settings — ${existing.name}` : 'New Composition'}
      footer={
        <>
          <span className="grow faint" style={{ fontSize: 11 }}>
            {(v.width / v.height).toFixed(3)}:1 · {Math.round(v.duration * v.fps)} frames
          </span>
          <button className="btn" onClick={() => ui.close(id)}>
            Cancel
          </button>
          <button className="btn primary" onClick={ok} data-testid="comp-ok">
            {existing ? 'Apply' : 'Create'}
          </button>
        </>
      }
    >
      <div className="form-grid wide">
        <label>Name</label>
        <input className="input" autoFocus value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && ok()} />
        <label>Preset</label>
        <Select
          value={preset ? preset.label : 'custom'}
          options={[...COMP_PRESETS.map((p) => ({ value: p.label, label: p.label })), { value: 'custom', label: 'Custom' }]}
          onChange={(label) => {
            const p = COMP_PRESETS.find((x) => x.label === label);
            if (p) setV({ ...v, width: p.w, height: p.h, fps: p.fps ?? v.fps });
          }}
        />
        <label>Size</label>
        <div className="row" style={{ gap: 6 }}>
          <NumberField value={v.width} unit="px" decimals={0} min={16} max={8192} step={1} onEdit={(w) => setV({ ...v, width: Math.round(w), height: lock ? Math.round((w * v.height) / v.width) : v.height })} />
          <span className="faint">×</span>
          <NumberField value={v.height} unit="px" decimals={0} min={16} max={8192} step={1} onEdit={(h) => setV({ ...v, height: Math.round(h), width: lock ? Math.round((h * v.width) / v.height) : v.width })} />
          <label className="row faint" style={{ gap: 4, fontSize: 11 }}>
            <input type="checkbox" checked={lock} onChange={(e) => setLock(e.target.checked)} /> lock aspect
          </label>
        </div>
        <label>Frame rate</label>
        <Select value={String(v.fps)} options={[...new Set([...FPS, v.fps])].sort((a, b) => a - b).map((f) => ({ value: String(f), label: `${f} fps` }))} onChange={(f) => setV({ ...v, fps: Number(f) })} />
        <label>Duration</label>
        <NumberField value={v.duration} unit="s" min={0.04} step={0.5} decimals={2} onEdit={(d) => setV({ ...v, duration: d })} />
        <label>Background</label>
        <ColorField value={v.background} onEdit={(c) => setV({ ...v, background: c })} />
        <label>Transparent</label>
        <Toggle value={v.transparent} onChange={(t) => setV({ ...v, transparent: t })} title="Render with alpha" />
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ export */

const FORMATS: ExportFormat[] = ['mp4', 'webm', 'mov', 'gif', 'png-sequence', 'jpeg-sequence', 'wav'];
const NATIVE_CODECS = { mp4: ['avc', 'hevc'], mov: ['avc', 'hevc', 'prores'], webm: ['vp9'] };
const CODEC_NAMES: Record<string, string> = { avc: 'H.264', hevc: 'H.265 (HEVC)', av1: 'AV1', vp9: 'VP9', vp8: 'VP8', prores: 'ProRes 422 HQ' };

function ExportDialog({ compId }: { compId: string }) {
  const comp = useDoc((s) => findComposition(s.project, compId));
  const caps = useRender((s) => s.capabilities);
  const ffmpeg = useRender((s) => s.ffmpeg);
  const [s, setS] = useState<RenderSettings>(() => defaultSettings(compId));
  const [range, setRange] = useState<'work' | 'all' | 'custom'>('work');
  const [output, setOutput] = useState(() => outputName(comp?.name ?? 'render', 'mp4'));
  useEffect(() => void probeCapabilities(), []);
  if (!comp) return null;
  const info = FORMAT_INFO[s.format];
  const scale = s.width / comp.width;
  const height = Math.round((s.width * comp.height) / comp.width / 2) * 2;
  const frames = Math.max(0, Math.round((s.end - s.start) * s.fps));
  const setFormat = (format: ExportFormat) => {
    setS({ ...s, format, transparent: FORMAT_INFO[format].alpha ? s.transparent : false });
    setOutput(outputName(comp.name, format));
  };
  const setRangeMode = (m: typeof range) => {
    setRange(m);
    if (m === 'work') setS({ ...s, start: comp.workArea[0], end: comp.workArea[1] });
    if (m === 'all') setS({ ...s, start: 0, end: comp.duration });
  };
  const video = s.format === 'mp4' || s.format === 'mov' || s.format === 'webm';
  // without an H.264 encoder in the runtime (common on Linux), FFmpeg makes the file that plays everywhere
  const encoder = s.encoder ?? (ffmpeg && caps && !caps.video.includes('avc') && (s.format === 'mp4' || s.format === 'mov') ? 'ffmpeg' : 'webcodecs');
  const native = video && ffmpeg && (encoder === 'ffmpeg' || (s.format === 'mov' && s.transparent));
  const codecs = !video ? [] : native ? NATIVE_CODECS[s.format as 'mp4'] : s.format === 'mp4' ? ['avc', 'hevc', 'av1'] : s.format === 'webm' ? ['vp9', 'av1', 'vp8'] : ['avc', 'hevc'];
  const usable = codecs.filter((c) => native || !caps || caps.video.includes(c));
  const submit = (start: boolean) => {
    addJob(comp.id, { ...s, encoder: native ? 'ffmpeg' : 'webcodecs', codec: s.codec && codecs.includes(s.codec) ? s.codec : undefined, height }, output);
    ui.close('export');
    if (start) void renderQueue();
    else ui.toast('Added to the render queue', 'info', { action: { label: 'Render', run: () => void renderQueue() } });
  };
  const noEncoder = video && caps && !usable.length;
  return (
    <Modal
      id="export"
      title={`Render — ${comp.name}`}
      width={600}
      footer={
        <>
          <span className="grow faint" style={{ fontSize: 11 }}>
            {info.video ? `${s.width}×${height} · ${counted(frames, 'frame')} · ${(frames / s.fps).toFixed(2)} s` : `${(s.end - s.start).toFixed(2)} s of audio`}
          </span>
          <button className="btn" onClick={() => submit(false)}>
            Add to Queue
          </button>
          <button className="btn primary" disabled={!!noEncoder} onClick={() => submit(true)} data-testid="export-render">
            Render
          </button>
        </>
      }
    >
      <div className="form-grid wide">
        <label>Format</label>
        <Select value={s.format} options={FORMATS.map((f) => ({ value: f, label: FORMAT_INFO[f].label }))} onChange={(f) => setFormat(f as ExportFormat)} />
        {ffmpeg && video ? (
          <>
            <label>Encoder</label>
            <Select value={native ? 'ffmpeg' : 'webcodecs'} options={[{ value: 'webcodecs', label: 'Built in (WebCodecs)' }, { value: 'ffmpeg', label: 'FFmpeg on this computer' }]} onChange={(e) => setS({ ...s, encoder: e as RenderSettings['encoder'], codec: undefined })} />
          </>
        ) : null}
        {codecs.length ? (
          <>
            <label>Codec</label>
            {native && s.format === 'mov' && s.transparent ? (
              <span className="faint">ProRes 4444, the one with transparency</span>
            ) : (
              <Select
                value={s.codec && codecs.includes(s.codec) ? s.codec : 'auto'}
                options={[{ value: 'auto', label: 'Auto (best available)' }, ...codecs.map((c) => ({ value: c, label: `${CODEC_NAMES[c] ?? c}${usable.includes(c) ? '' : ' (unavailable)'}` }))]}
                onChange={(c) => setS({ ...s, codec: c })}
              />
            )}
          </>
        ) : null}
        {info.video ? (
          <>
            <label>Resolution</label>
            <div className="row" style={{ gap: 6 }}>
              <Select
                value={[1, 0.5, 0.25].includes(scale) ? String(scale) : 'custom'}
                options={[
                  { value: '1', label: `Full (${comp.width}×${comp.height})` },
                  { value: '0.5', label: 'Half' },
                  { value: '0.25', label: 'Quarter' },
                  { value: 'custom', label: 'Custom width' },
                ]}
                onChange={(v) => v !== 'custom' && setS({ ...s, width: Math.round(comp.width * Number(v)) })}
              />
              <NumberField value={s.width} unit="px" decimals={0} min={16} max={8192} step={2} onEdit={(w) => setS({ ...s, width: Math.round(w / 2) * 2 })} />
            </div>
            <label>Frame rate</label>
            <Select value={String(s.fps)} options={[...new Set([...FPS, comp.fps, 12, 15])].sort((a, b) => a - b).map((f) => ({ value: String(f), label: `${f} fps${f === comp.fps ? ' (comp)' : ''}` }))} onChange={(f) => setS({ ...s, fps: Number(f) })} />
            <label>Quality</label>
            <Select
              value={s.quality}
              options={[
                { value: 'draft', label: 'Draft (small file)' },
                { value: 'standard', label: 'Standard' },
                { value: 'high', label: 'High' },
                { value: 'lossless', label: 'Very high (large file)' },
              ]}
              onChange={(q) => setS({ ...s, quality: q as RenderSettings['quality'] })}
            />
          </>
        ) : null}
        <label>Range</label>
        <div className="row" style={{ gap: 6 }}>
          <Select
            value={range}
            options={[
              { value: 'work', label: `Work area (${comp.workArea[0].toFixed(2)}–${comp.workArea[1].toFixed(2)} s)` },
              { value: 'all', label: `Entire composition (${comp.duration.toFixed(2)} s)` },
              { value: 'custom', label: 'Custom' },
            ]}
            onChange={(m) => setRangeMode(m as typeof range)}
          />
          {range === 'custom' ? (
            <>
              <NumberField value={s.start} unit="s" min={0} max={comp.duration} step={1 / comp.fps} decimals={2} onEdit={(v) => setS({ ...s, start: Math.min(v, s.end) })} />
              <NumberField value={s.end} unit="s" min={0} max={comp.duration} step={1 / comp.fps} decimals={2} onEdit={(v) => setS({ ...s, end: Math.max(v, s.start) })} />
            </>
          ) : null}
        </div>
        {info.alpha || s.format === 'mov' ? (
          <>
            <label>Transparency</label>
            <Toggle value={s.transparent} onChange={(t) => setS({ ...s, transparent: t })} title={s.format === 'mov' ? 'ProRes 4444 through FFmpeg (desktop)' : 'Keep the alpha channel'} />
          </>
        ) : null}
        {info.audio && info.video ? (
          <>
            <label>Audio</label>
            <Toggle value={s.includeAudio} onChange={(a) => setS({ ...s, includeAudio: a })} />
          </>
        ) : null}
        {info.video ? (
          <>
            <label>Motion blur</label>
            <Toggle value={s.motionBlur} onChange={(m) => setS({ ...s, motionBlur: m })} title="Sub-frame accumulation (slower)" />
          </>
        ) : null}
        {s.format === 'jpeg-sequence' ? (
          <>
            <label>JPEG quality</label>
            <NumberField value={s.jpegQuality ?? 0.92} percent min={0.1} max={1} step={0.01} onEdit={(q) => setS({ ...s, jpegQuality: q })} />
          </>
        ) : null}
        {s.format === 'gif' ? (
          <>
            <label>Loop</label>
            <Toggle value={s.gifLoop !== false} onChange={(l) => setS({ ...s, gifLoop: l })} />
          </>
        ) : null}
        <label>Output</label>
        <input className="input" value={output} onChange={(e) => setOutput(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
      </div>
      {noEncoder ? <div className="callout warn" style={{ marginTop: 10 }}>This runtime cannot encode {info.label} video with WebCodecs. Try WebM, a PNG sequence, or the desktop app with FFmpeg.</div> : null}
      {s.width > 3840 ? <div className="callout warn" style={{ marginTop: 10 }}>Output above 4K depends on GPU and encoder support.</div> : null}
      <div className="hint" style={{ marginTop: 10 }}>
        Rendering runs on a separate GPU context — keep working while it renders. {platform.kind === 'web' ? 'The file downloads when finished.' : 'You choose where to save when it starts.'}
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ settings */

type SettingsTab = 'general' | 'ai' | 'shortcuts' | 'about';

function SettingsDialog({ tab: initial, id = 'settings' }: { tab: SettingsTab; id?: DialogId['id'] }) {
  const [tab, setTab] = useState<SettingsTab>(initial);
  return (
    <Modal id={id} title="Settings" width={720}>
      <div className="row" style={{ alignItems: 'stretch', gap: 12, minHeight: 380 }}>
        <div className="col" style={{ width: 140, gap: 2, flexShrink: 0 }}>
          {(['general', 'ai', 'shortcuts', 'about'] as SettingsTab[]).map((t) => (
            <button key={t} className={`list-item${t === tab ? ' selected' : ''}`} onClick={() => setTab(t)} data-testid={`settings-${t}`}>
              {t === 'ai' ? 'AI Providers' : t === 'general' ? 'General' : t === 'shortcuts' ? 'Shortcuts' : 'About'}
            </button>
          ))}
        </div>
        <div className="grow" style={{ minWidth: 0, maxHeight: 520, overflow: 'auto' }}>
          {tab === 'general' ? <GeneralSettings /> : tab === 'ai' ? <AISettings /> : tab === 'shortcuts' ? <ShortcutList /> : <About />}
        </div>
      </div>
    </Modal>
  );
}

function GeneralSettings() {
  const st = useDoc((s) => s.project.settings);
  const set = (patch: Partial<typeof st>) => A.updateProjectSettings(patch);
  return (
    <div className="form-grid wide">
      <label>Autosave</label>
      <Select
        value={String(st.autosaveMinutes)}
        options={[
          { value: '0', label: 'Off (recovery snapshots only)' },
          { value: '1', label: 'Every minute' },
          { value: '2', label: 'Every 2 minutes' },
          { value: '5', label: 'Every 5 minutes' },
          { value: '10', label: 'Every 10 minutes' },
        ]}
        onChange={(v) => set({ autosaveMinutes: Number(v) })}
      />
      <label>New comp size</label>
      <div className="row" style={{ gap: 6 }}>
        <NumberField value={st.defaultWidth} unit="px" decimals={0} min={16} max={8192} onEdit={(v, p) => p === 'set' && set({ defaultWidth: Math.round(v) })} />
        <NumberField value={st.defaultHeight} unit="px" decimals={0} min={16} max={8192} onEdit={(v, p) => p === 'set' && set({ defaultHeight: Math.round(v) })} />
      </div>
      <label>New comp fps</label>
      <Select value={String(st.defaultFps)} options={FPS.map((f) => ({ value: String(f), label: `${f} fps` }))} onChange={(v) => set({ defaultFps: Number(v) })} />
      <label>New comp duration</label>
      <NumberField value={st.defaultDuration} unit="s" min={0.1} step={0.5} onEdit={(v, p) => p === 'set' && set({ defaultDuration: v })} />
      <label>Storage</label>
      <span className="faint">{platform.storageLabel}</span>
      <label>Recovery</label>
      <span className="faint" style={{ fontSize: 11.5 }}>
        Unsaved changes are stored every 20 seconds and offered back after a crash. The last 50 automatic versions of a project are kept, and all that you named.
      </span>
    </div>
  );
}

function ShortcutList() {
  const [filter, setFilter] = useState('');
  const f = filter.toLowerCase();
  const keysOf = (c: Command) => [c.shortcut, c.also].flatMap((k) => (k ? [formatShortcut(k)] : []));
  const cmds = allCommands().filter((c) => c.shortcut && `${c.label} ${c.category} ${keysOf(c).join(' ')}`.toLowerCase().includes(f));
  const cats = [...new Set(cmds.map((c) => c.category))];
  return (
    <div>
      <input className="input" placeholder="Search shortcuts" value={filter} onChange={(e) => setFilter(e.target.value)} onKeyDown={(e) => e.stopPropagation()} style={{ width: '100%', marginBottom: 8 }} autoFocus />
      {cats.map((cat) => (
        <div key={cat} style={{ marginBottom: 8 }}>
          <div className="list-group">{cat}</div>
          {cmds
            .filter((c) => c.category === cat)
            .map((c) => (
              <div key={c.id} className="row" style={{ padding: '2px 8px', fontSize: 12 }}>
                <span className="grow">{c.label}</span>
                {keysOf(c).map((keys) => (
                  <span key={keys} className="kbd" style={{ marginLeft: 4 }}>
                    {keys}
                  </span>
                ))}
              </div>
            ))}
        </div>
      ))}
    </div>
  );
}

function About() {
  return (
    <div className="col" style={{ gap: 8, fontSize: 12.5 }}>
      <div className="brand-title" style={{ fontSize: 20 }}>
        NEXUS MOTION
      </div>
      <div className="faint">Version {window.nexus?.version ?? '0.1.0'} · {platform.kind === 'desktop' ? `Desktop (${window.nexus?.platform})` : 'Web'}</div>
      <p>A programmable motion graphics studio: every composition is data you can edit visually, in code, or with AI — and all three stay in sync.</p>
      <ul style={{ margin: 0, paddingLeft: 18, lineHeight: 1.7 }}>
        <li>GPU compositor (WebGL2) with 2D layers, 3D scenes, 40+ effects, masks, mattes and motion blur.</li>
        <li>Scripts, macros and expressions run in an isolated sandbox worker with no DOM, network or file access, and are stopped when they hang.</li>
        <li>Rendering to MP4, WebM, MOV, GIF, image sequences and WAV with WebCodecs, or native FFmpeg on desktop.</li>
        <li>AI providers are pluggable; keys never leave secure storage and are only sent to the provider’s API host.</li>
      </ul>
      <div>
        <button className="btn small" onClick={() => (ui.close('settings'), openDocs())}>
          <BookOpen size={12} /> Documentation
        </button>
      </div>
      <Licenses />
    </div>
  );
}

/** What the app is made of; the texts of the licenses are only loaded when somebody looks. */
function Licenses() {
  const [list, setList] = useState<PackageLicense[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  if (!list) {
    return (
      <div>
        <button className="btn small" onClick={() => void import('virtual:licenses').then((m) => setList(m.default))} data-testid="licenses">
          Software and Fonts in This App
        </button>
      </div>
    );
  }
  return (
    <div data-testid="license-list">
      <div className="faint" style={{ marginBottom: 6 }}>
        NEXUS MOTION is built on the work of others. Click a name to read its license.
      </div>
      {list.map((l) => {
        const id = `${l.name}@${l.version}`;
        return (
          <div key={id}>
            <button className="list-item" style={{ width: 'calc(100% - 8px)' }} aria-expanded={open === id} onClick={() => setOpen(open === id ? null : id)}>
              <span className="ellipsis">{l.name}</span>
              <span className="faint">{l.version}</span>
              <span className="grow" />
              <span className="faint">{l.license}</span>
            </button>
            {open === id ? (
              <div style={{ padding: '4px 8px 10px' }}>
                <a href={l.homepage} target="_blank" rel="noreferrer noopener" style={{ color: 'var(--accent)' }}>
                  {l.homepage}
                </a>
                <pre className="listing" style={{ marginTop: 6, whiteSpace: 'pre-wrap', maxHeight: 260 }}>
                  {l.text}
                </pre>
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------ versions */

function VersionsDialog() {
  const fileId = useDoc((s) => s.fileId ?? s.project.id);
  const [list, setList] = useState<VersionInfo[] | null>(null);
  const refresh = () => void platform.listVersions(fileId).then(setList, () => setList([]));
  useEffect(refresh, [fileId]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Modal
      id="versions"
      title="Version History"
      width={560}
      footer={
        <>
          <span className="grow faint" style={{ fontSize: 11 }}>
            A version is stored on every save; restoring is undoable.
          </span>
          <button className="btn" onClick={() => void projectService.saveVersion().then(refresh)}>
            Save version now
          </button>
        </>
      }
    >
      {list === null ? <div className="faint">Loading…</div> : null}
      {list?.length === 0 ? <div className="faint">No versions yet. Save the project (Ctrl/Cmd+S) to create one.</div> : null}
      <div className="col" style={{ gap: 2, maxHeight: 380, overflow: 'auto' }}>
        {list?.map((v) => (
          <div key={v.id} className="list-item" style={{ height: 'auto', padding: '6px 8px' }}>
            <div className="col grow">
              <span>{v.label}</span>
              <span className="faint" style={{ fontSize: 10.5 }}>
                {new Date(v.createdAt).toLocaleString()} · {(v.bytes / 1024).toFixed(0)} KB
              </span>
            </div>
            <button
              className="btn small"
              onClick={() => {
                void projectService.restoreVersion(v.id).then(() => ui.close('versions'));
              }}
            >
              Restore
            </button>
          </div>
        ))}
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ confirm / prompt / recovery */

function ConfirmDialog({ d }: { d: Extract<DialogId, { id: 'confirm' }> }) {
  const done = (answer: boolean | null) => {
    ui.close('confirm');
    d.resolve(answer);
  };
  return (
    <Modal
      id="confirm"
      title={d.title}
      width={420}
      onClose={() => done(null)}
      footer={
        <>
          <button className="btn" onClick={() => done(null)}>
            Cancel
          </button>
          {d.otherLabel ? (
            <button className="btn" onClick={() => done(false)} data-testid="confirm-other">
              {d.otherLabel}
            </button>
          ) : null}
          <button className={`btn ${d.danger ? 'danger' : 'primary'}`} autoFocus onClick={() => done(true)} data-testid="confirm-ok">
            {d.confirmLabel ?? 'OK'}
          </button>
        </>
      }
    >
      <div style={{ whiteSpace: 'pre-wrap', lineHeight: 1.5 }}>{d.message}</div>
    </Modal>
  );
}

function UnsavedDialog({ d }: { d: Extract<DialogId, { id: 'unsaved' }> }) {
  const done = (answer: 'save' | 'discard' | 'cancel') => {
    ui.close('unsaved');
    d.resolve(answer);
  };
  return (
    <Modal
      id="unsaved"
      title={`Save changes to “${d.name}”?`}
      width={440}
      onClose={() => done('cancel')}
      footer={
        <>
          <button className="btn" onClick={() => done('discard')}>
            Don’t Save
          </button>
          <span className="grow" />
          <button className="btn" onClick={() => done('cancel')}>
            Cancel
          </button>
          <button className="btn primary" autoFocus onClick={() => done('save')}>
            Save
          </button>
        </>
      }
    >
      Changes since the last save are lost if you don’t save them.
    </Modal>
  );
}

function PromptDialog({ d }: { d: Extract<DialogId, { id: 'prompt' }> }) {
  const [v, setV] = useState(d.value);
  const done = (value: string | null) => {
    ui.close('prompt');
    d.resolve(value);
  };
  return (
    <Modal
      id="prompt"
      title={d.title}
      width={400}
      onClose={() => done(null)}
      footer={
        <>
          <button className="btn" onClick={() => done(null)}>
            Cancel
          </button>
          <button className="btn primary" onClick={() => done(v)} data-testid="prompt-ok">
            OK
          </button>
        </>
      }
    >
      <label className="faint" style={{ fontSize: 11.5 }}>
        {d.label}
      </label>
      <input
        className="input"
        style={{ width: '100%', marginTop: 4 }}
        autoFocus
        value={v}
        onFocus={(e) => e.target.select()}
        onChange={(e) => setV(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter') done(v);
          if (e.key === 'Escape') done(null);
        }}
        data-testid="prompt-input"
      />
    </Modal>
  );
}

function RecoveryDialog({ d }: { d: Extract<DialogId, { id: 'recovery' }> }) {
  const done = (ok: boolean) => {
    ui.close('recovery');
    d.resolve(ok);
  };
  return (
    <Modal
      id="recovery"
      title="Recover unsaved work?"
      width={440}
      onClose={null}
      footer={
        <>
          <button className="btn" onClick={() => done(false)}>
            Discard
          </button>
          <button className="btn primary" onClick={() => done(true)}>
            Recover
          </button>
        </>
      }
    >
      NEXUS MOTION closed with unsaved changes. A recovery snapshot from <b>{new Date(d.savedAt).toLocaleString()}</b> is available.
    </Modal>
  );
}

export type { Composition };

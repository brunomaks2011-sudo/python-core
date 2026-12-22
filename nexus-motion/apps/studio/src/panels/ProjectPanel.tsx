/**
 * Project panel: compositions, scripts and imported / AI-generated assets.
 * Items can be opened, renamed, deleted, dragged into the viewer or timeline, and files
 * can be dropped here to import them.
 */
import { useMemo, useState } from 'react';
import { Clapperboard, FilePlus2, FolderInput, Plus, Search, Sparkles } from 'lucide-react';
import { type Asset, type AssetKind, type Composition, type Script } from '@nexus/core';
import * as A from '../state/actions';
import { useDoc } from '../state/doc';
import { editor, useEditor } from '../state/editor';
import { ui, useUI } from '../state/ui';
import { openHub } from '../services/ai/hub';
import { pickImage } from '../services/ai/media';
import { importFiles, pickAndImport, replaceMedia } from '../services/assets';
import { layout } from '../services/layout';
import { installPlugin, newPlugin } from '../services/pluginTools';
import { platform } from '../platform';
import { openMenu, SEP, type MenuItem } from '../components/Menu';
import { ASSET_ICONS, SCRIPT_ICONS } from '../components/icons';
import { Section } from '../components/fields';

const KIND_LABEL: Record<AssetKind, string> = { image: 'Images', video: 'Video', audio: 'Audio', model: '3D Models', font: 'Fonts', other: 'Other' };

export function formatDuration(s: number | undefined): string {
  if (s == null || !Number.isFinite(s)) return '';
  const m = Math.floor(s / 60);
  const sec = s - m * 60;
  return m ? `${m}:${sec.toFixed(0).padStart(2, '0')}` : `${sec.toFixed(sec < 10 ? 2 : 1)}s`;
}

export function formatBytes(n: number | undefined): string {
  if (!n) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}

export function ProjectPanel() {
  const project = useDoc((s) => s.project);
  const compId = useEditor((s) => s.compId);
  const selected = useEditor((s) => s.selection.assets);
  const activeTab = useEditor((s) => s.activeTab);
  const [filter, setFilter] = useState('');
  const [dropping, setDropping] = useState(false);
  const f = filter.trim().toLowerCase();
  const match = (name: string) => !f || name.toLowerCase().includes(f);

  const groups = useMemo(() => {
    const m = new Map<string, Asset[]>();
    for (const a of project.assets) {
      if (!match(a.name)) continue;
      const g = a.origin === 'ai' ? 'AI Generated' : KIND_LABEL[a.kind];
      if (!m.has(g)) m.set(g, []);
      m.get(g)!.push(a);
    }
    return [...m.entries()];
  }, [project.assets, f]); // eslint-disable-line react-hooks/exhaustive-deps

  const select = (id: string, e: React.MouseEvent) => {
    const cur = useEditor.getState().selection.assets;
    const next = e.shiftKey || e.metaKey || e.ctrlKey ? (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]) : [id];
    editor.select({ assets: next });
  };

  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setDropping(false);
    if (e.dataTransfer.files.length) {
      const ids = await importFiles([...e.dataTransfer.files]);
      if (ids.length) ui.toast(`Imported ${ids.length} file${ids.length > 1 ? 's' : ''}`, 'success');
    }
  };

  const details = project.assets.find((a) => a.id === selected[selected.length - 1]);

  return (
    <div
      className="panel"
      data-panel="project"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setDropping(true);
        }
      }}
      onDragLeave={() => setDropping(false)}
      onDrop={onDrop}
    >
      <div className="panel-toolbar">
        <button className="icon-btn" title="Import files (images, video, audio, GLTF, fonts)" onClick={() => void pickAndImport()} data-testid="import">
          <FolderInput />
        </button>
        <button className="icon-btn" title="New composition" onClick={() => ui.open({ id: 'new-comp' })}>
          <Clapperboard />
        </button>
        <button
          className="icon-btn"
          title="New script"
          onClick={(e) =>
            openMenu(e.clientX, e.clientY, [
              { label: 'Scene script', run: () => openScript(A.newScript('scene')) },
              { label: 'Module (shared helpers)', run: () => openScript(A.newScript('module')) },
              { label: 'Macro (one-shot edit)', run: () => openScript(A.newScript('macro')) },
              { label: 'Plugin (tools, effects, layers)', run: newPlugin },
            ])
          }
        >
          <FilePlus2 />
        </button>
        <span className="sep" />
        <div className="search grow">
          <Search />
          <input className="input" placeholder="Search project" value={filter} onChange={(e) => setFilter(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
        </div>
      </div>
      <div className="panel-body" style={{ padding: 0 }}>
        <Section id="project.comps" title={`Compositions (${project.compositions.length})`} actions={<AddButton title="New composition" onClick={() => ui.open({ id: 'new-comp' })} />}>
          {project.compositions.filter((c) => match(c.name)).map((c) => (
            <CompItem key={c.id} comp={c} active={c.id === compId} selected={selected.includes(c.id)} onSelect={select} />
          ))}
        </Section>
        <Section id="project.scripts" title={`Scripts (${project.scripts.length})`} actions={<AddButton title="New scene script" onClick={() => openScript(A.newScript('scene'))} />}>
          {project.scripts.filter((s) => match(s.name)).map((s) => (
            <ScriptItem key={s.id} script={s} active={activeTab === s.id} selected={selected.includes(s.id)} onSelect={select} />
          ))}
          {!project.scripts.length ? <div className="faint" style={{ padding: '4px 10px', fontSize: 11.5 }}>Scene scripts build compositions in code. Create one with +.</div> : null}
        </Section>
        <Section id="project.assets" title={`Assets (${project.assets.length})`} actions={<AddButton title="Import" onClick={() => void pickAndImport()} />}>
          {groups.map(([g, list]) => (
            <div key={g}>
              <div className="list-group">
                {g === 'AI Generated' ? <Sparkles size={11} style={{ marginRight: 4, verticalAlign: -1 }} /> : null}
                {g}
              </div>
              {list.map((a) => (
                <AssetItem key={a.id} asset={a} selected={selected.includes(a.id)} onSelect={select} />
              ))}
            </div>
          ))}
          {!project.assets.length ? (
            <div className="import-hint" role="button" tabIndex={0} onClick={() => void pickAndImport()} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') void pickAndImport(); }}>
              Drop images, video, audio, GLTF models or fonts here — or click to import.
            </div>
          ) : null}
        </Section>
      </div>
      {details ? <AssetDetails asset={details} /> : null}
      {dropping ? <div className="drop-overlay">Drop to import</div> : null}
    </div>
  );
}

function AddButton({ title, onClick }: { title: string; onClick: () => void }) {
  return (
    <button
      className="icon-btn sm"
      title={title}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
    >
      <Plus />
    </button>
  );
}

function openScript(id: string) {
  editor.openTab(id);
  layout.show('code');
}

function CompItem({ comp, active, selected, onSelect }: { comp: Composition; active: boolean; selected: boolean; onSelect: (id: string, e: React.MouseEvent) => void }) {
  const menu = (): MenuItem[] => [
    { title: comp.name },
    { label: 'Open', run: () => editor.openComp(comp.id) },
    { label: 'Add to Active Composition', disabled: active, run: () => A.addPrecompLayer(comp.id) },
    { label: 'Composition Settings…', run: () => ui.open({ id: 'comp-settings', compId: comp.id }) },
    { label: 'Rename…', run: () => void ui.prompt('Rename composition', 'Name', comp.name).then((n) => n && A.updateComposition(comp.id, { name: n }, 'Rename composition')) },
    { label: 'Duplicate', run: () => A.duplicateComposition(comp.id) },
    { label: 'View as Code', run: () => openScript(`comp-code:${comp.id}`) },
    { label: 'Add to Render Queue…', run: () => ui.open({ id: 'export', compId: comp.id }) },
    SEP,
    {
      label: 'Delete',
      run: () =>
        void ui.confirm('Delete composition?', `"${comp.name}" and its layers will be removed. Precomp layers that use it lose their source.`, { confirmLabel: 'Delete', danger: true }).then((ok) => ok && A.deleteComposition(comp.id)),
    },
  ];
  return (
    <div
      className={`list-item${selected ? ' selected' : ''}`}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData('application/x-nexus-comp', comp.id);
        e.dataTransfer.effectAllowed = 'copy';
      }}
      onClick={(e) => onSelect(comp.id, e)}
      onDoubleClick={() => editor.openComp(comp.id)}
      onContextMenu={(e) => {
        e.preventDefault();
        onSelect(comp.id, e);
        openMenu(e.clientX, e.clientY, menu());
      }}
      data-comp={comp.id}
    >
      <Clapperboard size={14} style={{ color: active ? 'var(--accent)' : 'var(--text-2)', flexShrink: 0 }} />
      <span className="name ellipsis" style={{ color: active ? 'var(--accent)' : undefined }}>
        {comp.name}
      </span>
      <span className="meta" title={`${comp.width}×${comp.height} · ${comp.fps} fps · ${formatDuration(comp.duration)}`}>
        {comp.width}×{comp.height} · {comp.fps}fps · {formatDuration(comp.duration)}
      </span>
    </div>
  );
}

function ScriptItem({ script, active, selected, onSelect }: { script: Script; active: boolean; selected: boolean; onSelect: (id: string, e: React.MouseEvent) => void }) {
  const status = useUIStatus(script.id);
  const Icon = SCRIPT_ICONS[script.kind];
  const menu = (): MenuItem[] => [
    { title: script.name },
    { label: 'Open in Code Editor', run: () => openScript(script.id) },
    ...(script.kind === 'scene'
      ? [{ label: 'Run', run: () => void import('../services/scripts').then(({ scripts }) => scripts.runScene(script.id)) }, { label: script.live ? 'Disable Live Run' : 'Enable Live Run', run: () => A.updateScript(script.id, { live: !script.live }) }]
      : []),
    ...(script.kind === 'macro' ? [{ label: 'Run Macro', run: () => void import('../services/scripts').then(({ scripts }) => scripts.runMacro(script.code, { name: script.name, language: script.language, scriptId: script.id })) }] : []),
    ...(script.kind === 'plugin' ? [{ label: 'Install for All Projects…', run: () => void installPlugin(script, script.name) }] : []),
    { label: 'Rename…', run: () => void ui.prompt('Rename script', 'Name', script.name).then((n) => n && A.updateScript(script.id, { name: n }, { label: 'Rename script' })) },
    SEP,
    {
      label: 'Delete',
      run: async () => {
        const generated = useDoc.getState().project.compositions.some((c) => c.layers.some((l) => l.script?.scriptId === script.id));
        if (!(await ui.confirm('Delete script?', `"${script.name}" will be deleted.`, { confirmLabel: 'Delete', danger: true }))) return;
        const removeLayers =
          generated && (await ui.confirm('Remove generated layers?', `"${script.name}" generated layers. Remove them too? Choose Cancel to keep them as regular, editable layers.`, { confirmLabel: 'Remove layers', danger: true }));
        A.deleteScript(script.id, removeLayers);
      },
    },
  ];
  return (
    <div
      className={`list-item${selected || active ? ' selected' : ''}`}
      onClick={(e) => onSelect(script.id, e)}
      onDoubleClick={() => openScript(script.id)}
      onContextMenu={(e) => {
        e.preventDefault();
        openMenu(e.clientX, e.clientY, menu());
      }}
      data-script={script.id}
    >
      <Icon size={14} style={{ color: script.kind === 'scene' ? 'var(--accent-2)' : 'var(--text-2)', flexShrink: 0 }} />
      <span className="name ellipsis">{script.name}</span>
      {script.origin === 'ai' ? <span className="badge ai">AI</span> : null}
      {script.live ? <span className="badge" title="Re-runs on every edit">live</span> : null}
      <span className="faint" style={{ fontSize: 10.5 }}>
        {script.kind}
      </span>
      {status ? <span title={status.title} style={{ width: 7, height: 7, borderRadius: 4, background: status.color, flexShrink: 0 }} /> : null}
    </div>
  );
}

function useUIStatus(scriptId: string): { color: string; title: string } | null {
  const s = useUIScripts(scriptId);
  if (!s) return null;
  if (s.running) return { color: 'var(--warn)', title: 'Running…' };
  if (s.error) return { color: 'var(--danger)', title: s.error.message };
  if (s.ok) return { color: 'var(--ok)', title: `OK · ${Math.round(s.durationMs ?? 0)} ms` };
  return null;
}

function useUIScripts(id: string) {
  return useUI((s) => s.scripts[id]);
}

function AssetItem({ asset, selected, onSelect }: { asset: Asset; selected: boolean; onSelect: (id: string, e: React.MouseEvent) => void }) {
  const Icon = ASSET_ICONS[asset.kind];
  const menu = (): MenuItem[] => [
    { title: asset.name },
    { label: 'Add to Composition', disabled: asset.kind === 'font' || asset.kind === 'other', run: () => A.addAssetLayer(asset.id) },
    ...(asset.kind === 'image' ? [{ label: 'Make a Video from It with AI…', run: () => void pickImage('video', 'start', asset).then(() => openHub('video')) }] : []),
    { label: 'New Composition from Asset', disabled: !(asset.kind === 'image' || asset.kind === 'video'), run: () => compFromAsset(asset) },
    { label: 'Rename…', run: () => void ui.prompt('Rename asset', 'Name', asset.name).then((n) => n && A.renameAsset(asset.id, n)) },
    { label: 'Replace File…', run: () => void replaceMedia(asset.id) },
    ...(platform.reveal && asset.uri.startsWith('file://') ? [{ label: 'Reveal in Folder', run: () => void platform.reveal!(asset.uri) }] : []),
    SEP,
    { label: 'Delete', run: () => void ui.confirm('Delete asset?', `"${asset.name}" — layers using it will show as missing.`, { confirmLabel: 'Delete', danger: true }).then((ok) => ok && A.deleteAssets([asset.id])) },
  ];
  const meta = [asset.width && asset.height ? `${asset.width}×${asset.height}` : '', formatDuration(asset.duration)].filter(Boolean).join(' · ');
  return (
    <div
      className={`list-item${selected ? ' selected' : ''}`}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData('application/x-nexus-asset', asset.id);
        e.dataTransfer.effectAllowed = 'copy';
      }}
      onClick={(e) => onSelect(asset.id, e)}
      onDoubleClick={() => asset.kind !== 'font' && A.addAssetLayer(asset.id)}
      onContextMenu={(e) => {
        e.preventDefault();
        openMenu(e.clientX, e.clientY, menu());
      }}
      title={`${asset.name}\n${meta}\nDouble-click or drag into the viewer/timeline to use`}
      data-asset={asset.id}
    >
      {asset.thumbnail ? <img className="thumb" src={asset.thumbnail} alt="" /> : <Icon size={14} style={{ color: 'var(--text-2)', flexShrink: 0 }} />}
      <span className="name ellipsis">{asset.name}</span>
      {asset.origin === 'ai' ? <span className="badge ai">AI</span> : null}
      <span className="meta">{meta}</span>
    </div>
  );
}

function compFromAsset(asset: Asset) {
  const id = A.newComposition({
    name: asset.name.replace(/\.[^.]+$/, ''),
    width: asset.width ?? 1920,
    height: asset.height ?? 1080,
    duration: asset.duration ?? 10,
    fps: asset.fps ? Math.round(asset.fps) : 30,
    open: true,
  });
  A.addAssetLayer(asset.id, { compId: id, time: 0 });
}

function AssetDetails({ asset }: { asset: Asset }) {
  return (
    <div style={{ borderTop: '1px solid var(--line)', padding: 8, display: 'flex', gap: 8, fontSize: 11.5, flexShrink: 0 }}>
      {asset.thumbnail ? <img src={asset.thumbnail} alt="" style={{ width: 72, height: 48, objectFit: 'cover', borderRadius: 4, background: '#000' }} /> : null}
      <div className="col" style={{ minWidth: 0, gap: 2 }}>
        <span className="ellipsis" style={{ fontWeight: 600 }}>
          {asset.name}
        </span>
        <span className="faint">
          {[asset.kind, asset.width && asset.height ? `${asset.width}×${asset.height}` : '', asset.fps ? `${+asset.fps.toFixed(2)} fps` : '', formatDuration(asset.duration), formatBytes(asset.bytes), asset.hasAudio ? 'with sound' : ''].filter(Boolean).join(' · ')}
        </span>
        {asset.ai ? (
          <span className="faint ellipsis" title={asset.ai.prompt}>
            {asset.ai.provider} · “{asset.ai.prompt}”
          </span>
        ) : null}
      </div>
    </div>
  );
}

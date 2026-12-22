/**
 * Project panel: compositions, scripts and imported / AI-generated files, in folders if you
 * like. Items can be opened, renamed, deleted, sorted, and dragged into the viewer or the
 * timeline, several at a time. Files that are dropped here are imported.
 */
import { useRef, useState, type ReactNode } from 'react';
import { ChevronRight, Clapperboard, FilePlus2, Folder as FolderIcon, FolderInput, FolderPlus, Plus, Search, Sparkles } from 'lucide-react';
import { folderPaths, isInFolder, projectItems, type Asset, type AssetKind, type Composition, type Folder, type Script } from '@nexus/core';
import * as A from '../state/actions';
import { doc, useDoc } from '../state/doc';
import { editor, useEditor } from '../state/editor';
import { ui, useUI } from '../state/ui';
import { openHub } from '../services/ai/hub';
import { pickImage } from '../services/ai/media';
import { importFiles, pickAndImport, replaceMedia } from '../services/assets';
import { layout } from '../services/layout';
import { installPlugin, newPlugin } from '../services/pluginTools';
import { carriesItems, deleteItems, dragItems, droppedItems, newFolder, removeUnusedFiles } from '../services/projectItems';
import { platform } from '../platform';
import { openMenu, SEP, type MenuItem } from '../components/Menu';
import { ASSET_ICONS, SCRIPT_ICONS } from '../components/icons';
import { Section, useOpen } from '../components/fields';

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

interface View {
  select: (id: string, e: React.MouseEvent) => void;
  selected: string[];
  /** While searching, folders are open and show only what was found. */
  filter: string;
}

const matches = (x: { name: string }, filter: string) => !filter || x.name.toLowerCase().includes(filter);

/** Items that can be dropped here, and files to import. */
function useDrop(folder: string | null) {
  const [over, setOver] = useState<'items' | 'files' | null>(null);
  return {
    over,
    on: {
      onDragOver: (e: React.DragEvent) => {
        const kind = carriesItems(e) ? 'items' : e.dataTransfer.types.includes('Files') ? 'files' : null;
        if (!kind) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = kind === 'items' ? 'move' : 'copy';
        setOver(kind);
      },
      onDragLeave: () => setOver(null),
      onDrop: async (e: React.DragEvent) => {
        setOver(null);
        const items = droppedItems(e);
        const files = [...e.dataTransfer.files];
        if (!items.length && !files.length) return;
        e.preventDefault();
        e.stopPropagation();
        if (items.length) {
          A.moveItems(items, folder);
          return;
        }
        const ids = await importFiles(files, { folder });
        if (ids.length) ui.toast(`Imported ${ids.length} file${ids.length > 1 ? 's' : ''}`, 'success');
      },
    },
  };
}

export function ProjectPanel() {
  const project = useDoc((s) => s.project);
  const selected = useEditor((s) => s.selection.items);
  const [search, setSearch] = useState('');
  const body = useRef<HTMLDivElement>(null);
  /** Where a range that is selected with Shift begins. */
  const from = useRef<string | null>(null);
  const drop = useDrop(null);
  const filter = search.trim().toLowerCase();

  const select = (id: string, e: React.MouseEvent) => {
    const order = [...body.current!.querySelectorAll<HTMLElement>('[data-item]')].map((el) => el.dataset.item!);
    const start = order.indexOf(from.current ?? '');
    if (e.shiftKey && start >= 0) {
      const end = order.indexOf(id);
      editor.select({ items: order.slice(Math.min(start, end), Math.max(start, end) + 1) });
      return;
    }
    from.current = id;
    const toggle = e.metaKey || e.ctrlKey || e.shiftKey;
    editor.select({ items: !toggle ? [id] : selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id] });
  };
  const view: View = { select, selected, filter };

  const loose = <T extends { name: string; folder?: string | null }>(list: T[]) => list.filter((x) => !x.folder && matches(x, filter));
  const comps = loose(project.compositions);
  const scripts = loose(project.scripts);
  const files = loose(project.assets);
  const groups = new Map<string, Asset[]>();
  for (const a of files) {
    const g = a.origin === 'ai' ? 'AI Generated' : KIND_LABEL[a.kind];
    groups.set(g, [...(groups.get(g) ?? []), a]);
  }
  const details = project.assets.find((a) => a.id === selected[selected.length - 1]);

  return (
    <div className="panel" data-panel="project" {...drop.on}>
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
        <button className="icon-btn" title={selected.length ? 'New folder with the selected items' : 'New folder'} onClick={() => void newFolder({ items: selected })} data-testid="new-folder">
          <FolderPlus />
        </button>
        <span className="sep" />
        <div className="search grow">
          <Search />
          <input className="input" placeholder="Search project" value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
        </div>
      </div>
      <div
        className="panel-body"
        style={{ padding: 0 }}
        ref={body}
        onContextMenu={(e) => {
          e.preventDefault();
          openMenu(e.clientX, e.clientY, [
            { label: 'Import Files…', run: () => void pickAndImport() },
            { label: 'New Composition…', run: () => ui.open({ id: 'new-comp' }) },
            { label: 'New Folder…', run: () => void newFolder() },
            SEP,
            { label: 'Remove Unused Files', disabled: !project.assets.length, run: removeUnusedFiles },
          ]);
        }}
      >
        <Folders parent={null} depth={0} view={view} />
        <Section id="project.comps" title={`Compositions (${comps.length})`} actions={<AddButton title="New composition" onClick={() => ui.open({ id: 'new-comp' })} />}>
          {comps.map((c) => (
            <CompItem key={c.id} comp={c} view={view} />
          ))}
        </Section>
        <Section id="project.scripts" title={`Scripts (${scripts.length})`} actions={<AddButton title="New scene script" onClick={() => openScript(A.newScript('scene'))} />}>
          {scripts.map((s) => (
            <ScriptItem key={s.id} script={s} view={view} />
          ))}
          {!project.scripts.length ? <div className="faint" style={{ padding: '4px 10px', fontSize: 11.5 }}>Scene scripts build compositions in code. Create one with +.</div> : null}
        </Section>
        <Section id="project.assets" title={`Assets (${files.length})`} actions={<AddButton title="Import" onClick={() => void pickAndImport()} />}>
          {[...groups].map(([g, list]) => (
            <div key={g}>
              <div className="list-group">
                {g === 'AI Generated' ? <Sparkles size={11} style={{ marginRight: 4, verticalAlign: -1 }} /> : null}
                {g}
              </div>
              {list.map((a) => (
                <AssetItem key={a.id} asset={a} view={view} />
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
      {drop.over === 'files' ? <div className="drop-overlay">Drop to import</div> : null}
    </div>
  );
}

/* ------------------------------------------------------------------ folders */

function Folders({ parent, depth, view }: { parent: string | null; depth: number; view: View }) {
  const folders = useDoc((s) => s.project.folders);
  return folders
    .filter((f) => (f.parentId ?? null) === parent)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((f) => <FolderView key={f.id} folder={f} depth={depth} view={view} />);
}

/** Does a search find the folder or anything in it? */
function found(folder: Folder, filter: string): boolean {
  const p = doc.project;
  if (matches(folder, filter)) return true;
  if (projectItems(p).some((x) => x.folder === folder.id && matches(x, filter))) return true;
  return p.folders.some((f) => f.parentId === folder.id && found(f, filter));
}

/** Entries of "Move to Folder". */
function folderMenu(ids: string[]): MenuItem[] {
  const p = doc.project;
  const places = new Set([...projectItems(p).filter((x) => ids.includes(x.id)).map((x) => x.folder ?? null), ...p.folders.filter((f) => ids.includes(f.id)).map((f) => f.parentId ?? null)]);
  const into = folderPaths(p).filter(({ folder }) => !ids.some((id) => isInFolder(p, folder.id, id)));
  return [
    ...into.map(({ folder, path }) => ({ label: path, checked: places.size === 1 && places.has(folder.id), run: () => A.moveItems(ids, folder.id) })),
    ...(into.length ? [SEP] : []),
    { label: 'New Folder…', run: () => void newFolder({ items: ids }) },
    { label: 'No Folder', disabled: places.size === 1 && places.has(null), run: () => A.moveItems(ids, null) },
  ];
}

function FolderView({ folder, depth, view }: { folder: Folder; depth: number; view: View }) {
  const project = useDoc((s) => s.project);
  const [open, setOpen] = useOpen(`folder.${folder.id}`);
  const drop = useDrop(folder.id);
  const all = !view.filter || matches(folder, view.filter);
  if (!all && !found(folder, view.filter)) return null;
  // a folder that was found by its name shows everything in it
  const inside: View = all ? { ...view, filter: '' } : view;
  const mine = <T extends { name: string; folder?: string | null }>(list: T[]) => list.filter((x) => x.folder === folder.id && matches(x, inside.filter));
  const unfolded = open || !!view.filter;
  const count = projectItems(project).filter((x) => x.folder === folder.id).length + project.folders.filter((f) => f.parentId === folder.id).length;
  const menu = (): MenuItem[] => [
    { title: folder.name },
    { label: 'New Folder Inside…', run: () => void newFolder({ parentId: folder.id }) },
    { label: 'Rename…', run: () => rename(folder, 'folder') },
    { label: 'Move to Folder', submenu: folderMenu([folder.id]) },
    SEP,
    { label: 'Remove Folder, Keep Contents', run: () => A.deleteFolder(folder.id) },
  ];
  return (
    <div className={`folder${drop.over ? ' over' : ''}`} {...drop.on} data-folder={folder.id}>
      <div
        className="list-item"
        style={indent(depth)}
        draggable
        onDragStart={(e) => dragItems(e, [folder.id])}
        onClick={() => setOpen(!open)}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          openMenu(e.clientX, e.clientY, menu());
        }}
        aria-expanded={unfolded}
      >
        <ChevronRight size={12} className={`chev${unfolded ? ' open' : ''}`} />
        <FolderIcon size={14} />
        <span className="name ellipsis">{folder.name}</span>
        <span className="meta">{count || 'empty'}</span>
      </div>
      {unfolded ? (
        <>
          <Folders parent={folder.id} depth={depth + 1} view={inside} />
          {mine(project.compositions).map((c) => (
            <CompItem key={c.id} comp={c} view={view} depth={depth + 1} />
          ))}
          {mine(project.scripts).map((s) => (
            <ScriptItem key={s.id} script={s} view={view} depth={depth + 1} />
          ))}
          {mine(project.assets).map((a) => (
            <AssetItem key={a.id} asset={a} view={view} depth={depth + 1} />
          ))}
        </>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ rows */

const indent = (depth: number) => (depth ? { paddingLeft: 8 + depth * 16 } : undefined);

const rename = (item: { id: string; name: string }, what: string) => void ui.prompt(`Rename ${what}`, 'Name', item.name).then((n) => n && A.renameItem(item.id, n));

/** One composition, script or file. `menu` is used while it is the only one selected. */
function Row({ id, attr, view, depth = 0, title, menu, open, children }: { id: string; attr: Record<string, string>; view: View; depth?: number; title?: string; menu: () => MenuItem[]; open: () => void; children: ReactNode }) {
  const chosen = view.selected.includes(id);
  /** What an action on this row is about: the selection, if the row is part of it. */
  const ids = chosen ? view.selected : [id];
  const many = (): MenuItem[] => [
    { title: `${ids.length} items` },
    { label: 'Add to Composition', run: () => void A.placeItems(ids) },
    { label: 'Move to Folder', submenu: folderMenu(ids) },
    SEP,
    { label: `Delete ${ids.length} Items`, run: () => void deleteItems(ids) },
  ];
  return (
    <div
      className={`list-item${chosen ? ' selected' : ''}`}
      style={indent(depth)}
      draggable
      onDragStart={(e) => dragItems(e, ids)}
      onClick={(e) => view.select(id, e)}
      onDoubleClick={open}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!chosen) editor.select({ items: [id] });
        openMenu(e.clientX, e.clientY, ids.length > 1 ? many() : [...menu(), { label: 'Move to Folder', submenu: folderMenu(ids) }, SEP, { label: 'Delete', run: () => void deleteItems(ids) }]);
      }}
      title={title}
      data-item={id}
      {...attr}
    >
      {children}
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

function CompItem({ comp, view, depth }: { comp: Composition; view: View; depth?: number }) {
  const active = useEditor((s) => s.compId === comp.id);
  const menu = (): MenuItem[] => [
    { title: comp.name },
    { label: 'Open', run: () => editor.openComp(comp.id) },
    { label: 'Add to Active Composition', disabled: active, run: () => A.addPrecompLayer(comp.id) },
    { label: 'Composition Settings…', run: () => ui.open({ id: 'comp-settings', compId: comp.id }) },
    { label: 'Rename…', run: () => rename(comp, 'composition') },
    { label: 'Duplicate', run: () => A.duplicateComposition(comp.id) },
    { label: 'View as Code', run: () => openScript(`comp-code:${comp.id}`) },
    { label: 'Add to Render Queue…', run: () => ui.open({ id: 'export', compId: comp.id }) },
  ];
  const facts = `${comp.width}×${comp.height} · ${comp.fps} fps · ${formatDuration(comp.duration)}`;
  return (
    <Row id={comp.id} attr={{ 'data-comp': comp.id }} view={view} depth={depth} menu={menu} open={() => editor.openComp(comp.id)}>
      <Clapperboard size={14} style={{ color: active ? 'var(--accent)' : 'var(--text-2)', flexShrink: 0 }} />
      <span className="name ellipsis" style={{ color: active ? 'var(--accent)' : undefined }}>
        {comp.name}
      </span>
      <span className="meta" title={facts}>
        {facts}
      </span>
    </Row>
  );
}

function ScriptItem({ script, view, depth }: { script: Script; view: View; depth?: number }) {
  const active = useEditor((s) => s.activeTab === script.id);
  const status = useScriptStatus(script.id);
  const Icon = SCRIPT_ICONS[script.kind];
  const menu = (): MenuItem[] => [
    { title: script.name },
    { label: 'Open in Code Editor', run: () => openScript(script.id) },
    ...(script.kind === 'scene'
      ? [{ label: 'Run', run: () => void import('../services/scripts').then(({ scripts }) => scripts.runScene(script.id)) }, { label: script.live ? 'Disable Live Run' : 'Enable Live Run', run: () => A.updateScript(script.id, { live: !script.live }) }]
      : []),
    ...(script.kind === 'macro' ? [{ label: 'Run Macro', run: () => void import('../services/scripts').then(({ scripts }) => scripts.runMacro(script.code, { name: script.name, language: script.language, scriptId: script.id })) }] : []),
    ...(script.kind === 'plugin' ? [{ label: 'Install for All Projects…', run: () => void installPlugin(script, script.name) }] : []),
    { label: 'Rename…', run: () => rename(script, 'script') },
  ];
  return (
    <Row id={script.id} attr={{ 'data-script': script.id }} view={view} depth={depth} menu={menu} open={() => openScript(script.id)}>
      <Icon size={14} style={{ color: script.kind === 'scene' ? 'var(--accent-2)' : 'var(--text-2)', flexShrink: 0 }} />
      <span className="name ellipsis" style={{ color: active ? 'var(--accent)' : undefined }}>
        {script.name}
      </span>
      {script.origin === 'ai' ? <span className="badge ai">AI</span> : null}
      {script.live ? <span className="badge" title="Re-runs on every edit">live</span> : null}
      <span className="faint" style={{ fontSize: 10.5 }}>
        {script.kind}
      </span>
      {status ? <span title={status.title} style={{ width: 7, height: 7, borderRadius: 4, background: status.color, flexShrink: 0 }} /> : null}
    </Row>
  );
}

function useScriptStatus(id: string): { color: string; title: string } | null {
  const s = useUI((x) => x.scripts[id]);
  if (!s) return null;
  if (s.running) return { color: 'var(--warn)', title: 'Running…' };
  if (s.error) return { color: 'var(--danger)', title: s.error.message };
  if (s.ok) return { color: 'var(--ok)', title: `OK · ${Math.round(s.durationMs ?? 0)} ms` };
  return null;
}

function AssetItem({ asset, view, depth }: { asset: Asset; view: View; depth?: number }) {
  const Icon = ASSET_ICONS[asset.kind];
  const menu = (): MenuItem[] => [
    { title: asset.name },
    { label: 'Add to Composition', disabled: asset.kind === 'font' || asset.kind === 'other', run: () => A.addAssetLayer(asset.id) },
    ...(asset.kind === 'image' ? [{ label: 'Make a Video from It with AI…', run: () => void pickImage('video', 'start', asset).then(() => openHub('video')) }] : []),
    { label: 'New Composition from Asset', disabled: !(asset.kind === 'image' || asset.kind === 'video'), run: () => compFromAsset(asset) },
    { label: 'Rename…', run: () => rename(asset, 'asset') },
    { label: 'Replace File…', run: () => void replaceMedia(asset.id) },
    ...(platform.reveal && asset.uri.startsWith('file://') ? [{ label: 'Reveal in Folder', run: () => void platform.reveal!(asset.uri) }] : []),
  ];
  const meta = [asset.width && asset.height ? `${asset.width}×${asset.height}` : '', formatDuration(asset.duration)].filter(Boolean).join(' · ');
  return (
    <Row
      id={asset.id}
      attr={{ 'data-asset': asset.id }}
      view={view}
      depth={depth}
      title={`${asset.name}\n${meta}\nDouble-click or drag into the viewer/timeline to use`}
      menu={menu}
      open={() => void (asset.kind !== 'font' && A.addAssetLayer(asset.id))}
    >
      {asset.thumbnail ? <img className="thumb" src={asset.thumbnail} alt="" draggable={false} /> : <Icon size={14} style={{ color: 'var(--text-2)', flexShrink: 0 }} />}
      <span className="name ellipsis">{asset.name}</span>
      {asset.origin === 'ai' ? <span className="badge ai">AI</span> : null}
      <span className="meta">{meta}</span>
    </Row>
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
          {[asset.kind, asset.width && asset.height ? `${asset.width}×${asset.height}` : '', asset.fps ? `${+asset.fps.toFixed(2)} fps` : '', formatDuration(asset.duration), formatBytes(asset.bytes), asset.hasAudio ? 'with sound' : '', asset.sound?.tempo ? `${Math.round(asset.sound.tempo)} bpm` : ''].filter(Boolean).join(' · ')}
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

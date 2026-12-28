/**
 * Application shell: title bar with menus, the dockable panel workspace, status bar,
 * dialogs, toasts, context menus and the command palette.
 */
import { useEffect, useState, type FunctionComponent } from 'react';
import { DockviewReact, type DockviewReadyEvent, type DockviewTheme, type IDockviewPanelProps } from 'dockview';
import { CircleAlert, Cpu, Save } from 'lucide-react';
import { useDoc } from './state/doc';
import { editor, useEditor } from './state/editor';
import { useUI } from './state/ui';
import { run } from './services/commands';
import { GUIDES } from './services/docPages';
import { openDocs } from './services/docs';
import { layout, PANEL_TITLES } from './services/layout';
import { useRender } from './services/render';
import { TEMPLATES } from './services/ai/templates';
import { platform } from './platform';
import { MenuHost, openMenu, closeMenu, useMenu, cmd, SEP, type MenuItem } from './components/Menu';
import { newLayerMenu, pluginMenus } from './components/pluginMenus';
import { Dialogs } from './components/Dialogs';
import { Toasts } from './components/Toasts';
import { CommandPalette } from './components/CommandPalette';
import { ViewerPanel } from './viewer/ViewerPanel';
import { TimelinePanel } from './timeline/TimelinePanel';
import { ProjectPanel } from './panels/ProjectPanel';
import { EffectsPanel } from './panels/EffectsPanel';
import { InspectorPanel } from './panels/InspectorPanel';
import { CodePanel } from './panels/CodePanel';
import { ConsolePanel } from './panels/ConsolePanel';
import { HistoryPanel } from './panels/HistoryPanel';
import { DocsPanel } from './panels/DocsPanel';
import { RenderQueuePanel } from './panels/RenderQueuePanel';
import { AIHubPanel } from './panels/AIHubPanel';
import { PluginsPanel } from './panels/PluginsPanel';

const wrap = (C: FunctionComponent) => {
  const W = (_: IDockviewPanelProps) => <C />;
  W.displayName = `Panel(${C.name})`;
  return W;
};

const COMPONENTS: Record<string, FunctionComponent<IDockviewPanelProps>> = {
  project: wrap(ProjectPanel),
  effects: wrap(EffectsPanel),
  plugins: wrap(PluginsPanel),
  viewer: wrap(ViewerPanel),
  timeline: wrap(TimelinePanel),
  inspector: wrap(InspectorPanel),
  code: wrap(CodePanel),
  console: wrap(ConsolePanel),
  render: wrap(RenderQueuePanel),
  ai: wrap(AIHubPanel),
  history: wrap(HistoryPanel),
  docs: wrap(DocsPanel),
};

const THEME: DockviewTheme = { name: 'nexus', className: 'dockview-theme-nexus', gap: 4 };

/* ------------------------------------------------------------------ menus */

const MENUS: Array<{ id: string; label: string; items: () => MenuItem[] }> = [
  {
    id: 'file',
    label: 'File',
    items: () => [
      cmd('file.new'),
      cmd('file.newExample'),
      cmd('file.open'),
      cmd('file.welcome', 'Recent Projects…'),
      cmd('file.showreel'),
      SEP,
      cmd('file.save'),
      cmd('file.saveAs'),
      cmd('file.saveVersion'),
      cmd('file.versions'),
      SEP,
      cmd('file.import'),
      cmd('file.newFolder'),
      cmd('file.removeUnused'),
      cmd('file.exportProject'),
      SEP,
      cmd('file.render'),
      cmd('file.snapshot'),
      SEP,
      cmd('file.settings'),
      ...(platform.kind === 'desktop' ? [SEP, cmd('file.quit')] : []),
    ],
  },
  {
    id: 'edit',
    label: 'Edit',
    items: () => [
      { ...cmd('edit.undo'), label: `Undo${useDoc.getState().past.length ? ` ${useDoc.getState().past[useDoc.getState().past.length - 1].label}` : ''}` },
      { ...cmd('edit.redo'), label: `Redo${useDoc.getState().future.length ? ` ${useDoc.getState().future[useDoc.getState().future.length - 1].label}` : ''}` },
      { label: 'History', run: () => layout.show('history') },
      SEP,
      cmd('edit.cut'),
      cmd('edit.copy'),
      cmd('edit.paste'),
      cmd('edit.duplicate'),
      cmd('edit.delete'),
      SEP,
      cmd('edit.selectAll'),
      cmd('edit.deselect'),
      SEP,
      cmd('edit.palette', 'Command Palette…'),
    ],
  },
  {
    id: 'comp',
    label: 'Composition',
    items: () => [
      cmd('comp.new'),
      { label: 'New from Template', submenu: TEMPLATES.map((t) => cmd(`template.${t.id}`, t.title)), disabled: !TEMPLATES.length },
      cmd('comp.settings'),
      cmd('comp.duplicate'),
      SEP,
      cmd('comp.workAreaStart'),
      cmd('comp.workAreaEnd'),
      cmd('comp.workAreaReset'),
      cmd('comp.marker'),
      SEP,
      cmd('comp.code'),
      cmd('file.render', 'Add to Render Queue…'),
    ],
  },
  {
    id: 'layer',
    label: 'Layer',
    items: () => [
      { label: 'New', submenu: newLayerMenu() },
      SEP,
      cmd('layer.precompose'),
      cmd('layer.plane3d'),
      cmd('layer.group'),
      cmd('layer.ungroup'),
      cmd('layer.split'),
      SEP,
      cmd('layer.inToPlayhead'),
      cmd('layer.outToPlayhead'),
      cmd('layer.trimIn'),
      cmd('layer.trimOut'),
      SEP,
      { label: 'Arrange', submenu: [cmd('layer.front'), cmd('layer.forward'), cmd('layer.backward'), cmd('layer.back')] },
      { label: 'Switches', submenu: [cmd('layer.hide'), cmd('layer.mute'), cmd('layer.solo'), cmd('layer.lock')] },
      SEP,
      { label: 'Time', submenu: [cmd('layer.reverse'), cmd('layer.freeze'), cmd('layer.timeRemap')] },
      cmd('layer.mask'),
      cmd('layer.separate'),
      cmd('layer.orient'),
      cmd('layer.aimCamera'),
      cmd('layer.detach'),
    ],
  },
  {
    id: 'anim',
    label: 'Animation',
    items: () => [
      cmd('key.easyEase'),
      cmd('key.easyEaseIn'),
      cmd('key.easyEaseOut'),
      cmd('key.linear'),
      cmd('key.hold'),
      cmd('key.reverse'),
      SEP,
      { label: 'Motion Path', submenu: [cmd('key.smoothPath'), cmd('key.straightPath'), cmd('key.evenSpeed'), SEP, cmd('layer.orient'), cmd('view.motionPaths')] },
      SEP,
      cmd('key.prev'),
      cmd('key.next'),
      SEP,
      cmd('key.graph'),
      { label: 'Animation Presets…', run: () => layout.show('effects') },
    ],
  },
  {
    id: 'view',
    label: 'View',
    items: () => [
      cmd('view.fit'),
      cmd('view.100'),
      cmd('view.zoomIn'),
      cmd('view.zoomOut'),
      SEP,
      cmd('view.grid'),
      cmd('view.safe'),
      cmd('view.checker'),
      cmd('view.motionPaths'),
      SEP,
      cmd('view.timelineZoomIn'),
      cmd('view.timelineZoomOut'),
      cmd('view.timelineFit'),
      cmd('view.animatedOnly'),
      SEP,
      { label: 'Tools', submenu: [cmd('tool.select'), cmd('tool.hand'), cmd('tool.zoom'), cmd('tool.rotate'), cmd('tool.anchor'), cmd('tool.rect'), cmd('tool.pen'), cmd('tool.text'), cmd('tool.orbit')] },
      SEP,
      cmd('play.toggle'),
      cmd('play.loop'),
      cmd('play.mute'),
    ],
  },
  {
    id: 'code',
    label: 'Code',
    items: () => [cmd('script.newScene'), cmd('script.newModule'), cmd('script.newMacro'), cmd('script.newPlugin'), SEP, cmd('script.run'), cmd('comp.code')],
  },
  {
    id: 'ai',
    label: 'AI',
    items: () => [
      cmd('ai.hub'),
      SEP,
      cmd('ai.scene'),
      cmd('ai.animation'),
      cmd('ai.effect'),
      cmd('ai.code'),
      SEP,
      cmd('ai.asset'),
      cmd('ai.video'),
      SEP,
      cmd('ai.history'),
      cmd('ai.style'),
      cmd('ai.settings'),
    ],
  },
  {
    id: 'plugins',
    label: 'Plugins',
    items: () => {
      const added = pluginMenus();
      return [cmd('plugins.manage'), cmd('script.newPlugin'), cmd('plugins.install'), ...(added.length ? [SEP, ...added] : [])];
    },
  },
  {
    id: 'window',
    label: 'Window',
    items: () => [...Object.keys(PANEL_TITLES).map((p) => cmd(`window.${p}`, PANEL_TITLES[p])), SEP, cmd('window.fullscreen'), cmd('window.reset')],
  },
  {
    id: 'help',
    label: 'Help',
    items: () => [cmd('help.docs'), { label: 'Guides', submenu: GUIDES.map((g) => ({ label: g.title, run: () => openDocs(g.file) })) }, SEP, cmd('help.shortcuts'), cmd('edit.palette', 'Command Palette…'), SEP, cmd('file.showreel'), cmd('help.about')],
  },
];

function MenuBar() {
  const owner = useMenu((s) => s.open?.owner);
  const show = (m: (typeof MENUS)[number], el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    openMenu(r.left, r.bottom + 2, m.items(), `menubar:${m.id}`);
  };
  return (
    <nav className="menubar" aria-label="Main menu">
      {MENUS.map((m) => (
        <button
          key={m.id}
          className={owner === `menubar:${m.id}` ? 'open' : ''}
          onMouseDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
            if (owner === `menubar:${m.id}`) closeMenu();
            else show(m, e.currentTarget);
          }}
          onMouseEnter={(e) => owner?.startsWith('menubar:') && owner !== `menubar:${m.id}` && show(m, e.currentTarget)}
          data-menu={m.id}
        >
          {m.label}
        </button>
      ))}
    </nav>
  );
}

/* ------------------------------------------------------------------ title + status */

function TitleBar() {
  const name = useDoc((s) => s.project.name);
  const dirty = useDoc((s) => s.version !== s.savedVersion);
  const filePath = useDoc((s) => s.filePath);
  useEffect(() => {
    const title = `${dirty ? '• ' : ''}${name} — NEXUS MOTION`;
    document.title = title;
    platform.setTitle?.(title);
  }, [name, dirty]);
  return (
    <header className="titlebar">
      <div className="brand" title="NEXUS MOTION">
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden>
          <defs>
            <linearGradient id="nx" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#00e5ff" />
              <stop offset="1" stopColor="#7c4dff" />
            </linearGradient>
          </defs>
          <path d="M3 20V4l9 10V4m0 16 9-16v16" fill="none" stroke="url(#nx)" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <span>NEXUS</span>
      </div>
      <MenuBar />
      <span className="spacer" />
      <span className="doc-title" title={filePath ?? platform.storageLabel}>
        {name}
        {dirty ? <span className="faint"> — edited</span> : null}
      </span>
      <span className="spacer" />
      <button className="icon-btn" title="Save (Ctrl/Cmd+S)" onClick={() => run('file.save')}>
        <Save />
      </button>
    </header>
  );
}

function StatusBar() {
  const status = useUI((s) => s.status);
  const renderMs = useUI((s) => s.renderMs);
  const fps = useUI((s) => s.fps);
  const playing = useEditor((s) => s.playing);
  const diags = useUI((s) => Object.keys(s.engineDiagnostics).length + Object.keys(s.exprErrors).length);
  const comp = useDoc((s) => s.project.compositions.find((c) => c.id === useEditor.getState().compId));
  const layers = useEditor((s) => s.selection.layers.length);
  const rendering = useRender((s) => (s.running ? s.jobs[s.running] : null));
  return (
    <footer className="statusbar" data-testid="statusbar">
      <span className="ellipsis" style={{ maxWidth: '40%' }}>
        {status}
      </span>
      <span className="grow" />
      {rendering ? (
        <span className="ok" title="Rendering in the background">
          Rendering {rendering.progress ? `${rendering.progress.frame}/${rendering.progress.total}` : '…'}
        </span>
      ) : null}
      {diags ? (
        <button className="link err" onClick={() => layout.show('console')} title="Show problems in the console">
          <CircleAlert size={12} /> {diags} problem{diags > 1 ? 's' : ''}
        </button>
      ) : null}
      {layers ? <span>{layers} selected</span> : null}
      {comp ? (
        <span className="mono">
          {comp.width}×{comp.height} · {comp.fps} fps
        </span>
      ) : null}
      <span className="mono" title="Viewer render time">
        <Cpu size={11} style={{ verticalAlign: -1 }} /> {renderMs.toFixed(1)} ms{playing ? ` · ${fps.toFixed(0)} fps` : ''}
      </span>
      <span className="faint">{platform.kind === 'desktop' ? 'Desktop' : 'Web'}</span>
    </footer>
  );
}

/* ------------------------------------------------------------------ app */

/** Panels draw their own context menus; text fields and the code editor keep the native one. */
function blockNativeMenu(e: React.MouseEvent) {
  if (!(e.target as HTMLElement).closest('input, textarea, [contenteditable=true], .monaco-editor')) e.preventDefault();
}

export function App() {
  const [ready, setReady] = useState(false);
  const onReady = (e: DockviewReadyEvent) => {
    void layout.attach(e.api).then(() => setReady(true));
  };

  // reveal the code panel when a code tab is opened from elsewhere
  useEffect(
    () =>
      useEditor.subscribe((s, prev) => {
        if (s.activeTab && s.activeTab !== prev.activeTab && !layout.isOpen('code')) layout.show('code');
      }),
    [],
  );

  return (
    <div className="app" data-ready={ready ? 'true' : undefined} onContextMenu={blockNativeMenu}>
      <TitleBar />
      <main className="workspace">
        <DockviewReact className="dockview-theme-nexus" theme={THEME} components={COMPONENTS} onReady={onReady} disableFloatingGroups={false} />
      </main>
      <StatusBar />
      <MenuHost />
      <Dialogs />
      <Toasts />
      <CommandPalette />
    </div>
  );
}

export { editor };

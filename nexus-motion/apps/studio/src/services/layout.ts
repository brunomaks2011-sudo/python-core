/** Dockable workspace: default arrangement, persistence and "show panel" commands. */
import type { DockviewApi, SerializedDockview } from 'dockview';
import { platform } from '../platform';

export const PANEL_TITLES: Record<string, string> = {
  project: 'Project',
  effects: 'Effects & Presets',
  plugins: 'Plugins',
  viewer: 'Viewer',
  timeline: 'Timeline',
  inspector: 'Properties',
  code: 'Code',
  console: 'Console',
  render: 'Render Queue',
  ai: 'AI Hub',
  history: 'History',
  docs: 'Documentation',
};

const LAYOUT_KEY = 'layout.v2';
let api: DockviewApi | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;

function add(id: string, opts: Record<string, unknown> = {}) {
  if (!api || api.getPanel(id)) return;
  api.addPanel({ id, component: id, title: PANEL_TITLES[id] ?? id, ...opts });
}

function buildDefault() {
  if (!api) return;
  api.clear();
  add('viewer');
  add('code', { position: { referencePanel: 'viewer', direction: 'right' } });
  add('inspector', { position: { referencePanel: 'code', direction: 'right' } });
  add('ai', { position: { referencePanel: 'inspector' }, inactive: true });
  add('project', { position: { referencePanel: 'viewer', direction: 'left' } });
  add('effects', { position: { referencePanel: 'project' }, inactive: true });
  add('timeline', { position: { direction: 'below' } });
  add('console', { position: { referencePanel: 'timeline' }, inactive: true });
  add('render', { position: { referencePanel: 'timeline' }, inactive: true });
  add('history', { position: { referencePanel: 'timeline' }, inactive: true });
  const w = api.width || window.innerWidth;
  const h = api.height || window.innerHeight;
  const clamp = (v: number, lo: number, hi: number) => Math.round(Math.max(lo, Math.min(hi, v)));
  const project = clamp(w * 0.15, 200, 280);
  const inspector = clamp(w * 0.19, 270, 340);
  // in a very small window the code gives way
  const code = Math.max(220, Math.min(clamp(w * 0.25, 320, 560), w - project - inspector - 332));
  api.getPanel('timeline')?.group.api.setSize({ height: clamp(h * 0.36, 220, 420) });
  // A column takes the space it needs from the one to its right, so size them left to
  // right; the inspector ends up with exactly what is left.
  const viewer = Math.max(320, w - project - code - inspector - 12);
  api.getPanel('project')?.group.api.setSize({ width: project });
  api.getPanel('viewer')?.group.api.setSize({ width: viewer });
  api.getPanel('code')?.group.api.setSize({ width: code });
  api.getPanel('viewer')?.api.setActive();
}

/** Dockview hides tabs behind a list when there is little room. The active one stays in sight. */
function keepTabsInSight(a: DockviewApi) {
  const rows = new ResizeObserver((sized) => {
    for (const { target } of sized) target.querySelector('.dv-active-tab')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });
  // observing a row again reports it once more
  a.onDidActivePanelChange(() => document.querySelectorAll('.dv-tabs-container').forEach((row) => rows.observe(row)));
}

export const layout = {
  async attach(a: DockviewApi): Promise<void> {
    api = a;
    const saved = await platform.getSetting<SerializedDockview>(LAYOUT_KEY);
    let restored = false;
    if (saved) {
      try {
        api.fromJSON(saved);
        restored = Object.keys(PANEL_TITLES).every((id) => !!api!.getPanel(id)) || !!api.getPanel('viewer');
      } catch {
        restored = false;
      }
    }
    if (!restored) buildDefault();
    keepTabsInSight(api);
    api.onDidLayoutChange(() => {
      if (saveTimer) clearTimeout(saveTimer);
      saveTimer = setTimeout(() => api && void platform.setSetting(LAYOUT_KEY, api.toJSON()), 600);
    });
  },
  reset(): void {
    buildDefault();
  },
  show(id: string): void {
    if (!api) return;
    const existing = api.getPanel(id);
    if (existing) {
      existing.api.setActive();
      return;
    }
    if (id === 'docs') {
      // over the code and the properties, so that examples can be seen in the viewer next to it
      const width = Math.min(640, api.width - 40);
      add(id, { floating: { position: { right: 16, top: 8 }, width, height: Math.min(api.height - 60, 620) } });
      return;
    }
    const anchor = id === 'timeline' || id === 'console' || id === 'render' || id === 'history' ? 'timeline' : id === 'project' || id === 'effects' || id === 'plugins' ? 'project' : 'inspector';
    if (api.getPanel(anchor)) add(id, { position: { referencePanel: anchor } });
    else add(id, { position: { direction: 'right' } });
  },
  isOpen(id: string): boolean {
    return !!api?.getPanel(id);
  },
  /** Is it the panel in use, the one that was clicked last? */
  isActive(id: string): boolean {
    return api?.activePanel?.id === id;
  },
  /** Can it be seen right now, or is it closed or behind another tab? */
  isVisible(id: string): boolean {
    return !!api?.getPanel(id)?.api.isVisible;
  },
};

/** Dockable workspace: default arrangement, persistence and "show panel" commands. */
import type { DockviewApi, SerializedDockview } from 'dockview';
import { platform } from '../platform';

export const PANEL_TITLES: Record<string, string> = {
  project: 'Project',
  effects: 'Effects & Presets',
  viewer: 'Viewer',
  timeline: 'Timeline',
  inspector: 'Properties',
  code: 'Code',
  console: 'Console',
  render: 'Render Queue',
  ai: 'AI Hub',
  history: 'History',
};

const LAYOUT_KEY = 'layout.v1';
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
  api.getPanel('timeline')?.group.api.setSize({ height: Math.round(Math.max(240, h * 0.36)) });
  api.getPanel('project')?.group.api.setSize({ width: Math.round(Math.max(220, Math.min(300, w * 0.17))) });
  api.getPanel('inspector')?.group.api.setSize({ width: Math.round(Math.max(280, Math.min(360, w * 0.21))) });
  api.getPanel('code')?.group.api.setSize({ width: Math.round(Math.max(340, w * 0.27)) });
  api.getPanel('viewer')?.api.setActive();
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
    const anchor = id === 'timeline' || id === 'console' || id === 'render' || id === 'history' ? 'timeline' : id === 'project' || id === 'effects' ? 'project' : 'inspector';
    if (api.getPanel(anchor)) add(id, { position: { referencePanel: anchor } });
    else add(id, { position: { direction: 'right' } });
  },
  isOpen(id: string): boolean {
    return !!api?.getPanel(id);
  },
};

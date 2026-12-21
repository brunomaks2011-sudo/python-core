/**
 * Studio entry point: fonts and styles, global keyboard shortcuts, the GPU engine, the
 * script sandbox, crash recovery and the initial project.
 */
import '@fontsource-variable/inter';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/600.css';
import 'dockview/dist/styles/dockview.css';
import './styles/theme.css';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { installKeyboard } from './services/commands';
import { engineHost } from './services/engineHost';
import { projectService } from './services/project';
import { scripts } from './services/scripts';
import { platform } from './platform';
import { ui } from './state/ui';
import { exposeDevHandle } from './devtools';

async function boot() {
  exposeDevHandle();
  installKeyboard();
  createRoot(document.getElementById('root')!).render(<App />);
  engineHost.init().catch((err) => ui.toast('The GPU renderer could not start', 'error', { detail: `${(err as Error)?.message ?? err}. NEXUS MOTION needs WebGL2.`, ms: 15000 }));
  scripts.prewarm();
  const recovered = await projectService.checkRecovery();
  if (!recovered) {
    await projectService.newProject({ example: true, skipConfirm: true });
    const launched = await platform.getSetting<boolean>('app.launched');
    if (launched && (await platform.recentProjects()).length) ui.open({ id: 'welcome' });
    await platform.setSetting('app.launched', true);
  }
  projectService.startAutosave();
  ui.status('Ready');
}

void boot();

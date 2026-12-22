/**
 * Studio entry point: fonts and styles, global keyboard shortcuts, the GPU engine, the
 * script sandbox, crash recovery and the initial project.
 */
import 'dockview/dist/styles/dockview.css';
import './styles/theme.css';
import './styles/ai.css';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { installKeyboard } from './services/commands';
import { engineHost } from './services/engineHost';
import { registerBundledFonts } from './services/fonts';
import { initConnections } from './services/ai/connect';
import { restoreJobs } from './services/ai/media';
import { plugins } from './services/plugins';
import { projectService } from './services/project';
import { scripts } from './services/scripts';
import { sounds } from './services/sounds';
import { platform } from './platform';
import { ui } from './state/ui';
import { exposeDevHandle } from './devtools';

async function boot() {
  registerBundledFonts();
  exposeDevHandle();
  installKeyboard();
  createRoot(document.getElementById('root')!).render(<App />);
  engineHost.init().catch((err) => ui.toast('The GPU renderer could not start', 'error', { detail: `${(err as Error)?.message ?? err}. NEXUS MOTION needs WebGL2.`, ms: 15000 }));
  scripts.prewarm();
  await plugins.start();
  sounds.start();
  const startup = (await platform.startupProject?.()) ?? null;
  const recovered = await projectService.checkRecovery();
  const opened = !!startup && (await projectService.open(startup));
  if (!recovered && !opened) {
    await projectService.newProject({ example: true, skipConfirm: true });
    const launched = await platform.getSetting<boolean>('app.launched');
    if (launched && (await platform.recentProjects()).length) ui.open({ id: 'welcome' });
    await platform.setSetting('app.launched', true);
  }
  projectService.startAutosave();
  platform.onOpenRequest?.((id) => void projectService.open(id));
  void initConnections()
    .then(restoreJobs)
    .catch((err) => ui.log('warn', `AI services: ${(err as Error).message}`, 'ai'));
  ui.status('Ready');
}

void boot();

/**
 * `window.studio`: a handle for the DevTools console and for automated UI tests, exposing
 * the same state stores and actions the panels use. It adds no privileges. User and AI
 * scripts never run in this window (they run in sandboxed workers, see
 * packages/scripting), and the desktop bridge (`window.nexus`) is unchanged.
 */
import { effectRegistry } from '@nexus/core';
import { platform } from './platform';
import * as actions from './state/actions';
import { doc, useDoc } from './state/doc';
import { editor, useEditor } from './state/editor';
import { ui, useUI } from './state/ui';
import { run } from './services/commands';
import { importFiles } from './services/assets';
import { engineHost } from './services/engineHost';
import { projectService } from './services/project';
import { addJob, cancelRender, defaultSettings, renderJob, renderQueue, useRender } from './services/render';
import { scripts } from './services/scripts';

const handle = {
  doc,
  docState: () => useDoc.getState(),
  project: () => useDoc.getState().project,
  editor,
  editorState: () => useEditor.getState(),
  ui,
  uiState: () => useUI.getState(),
  actions,
  run,
  engine: engineHost,
  scripts,
  importFiles,
  projects: projectService,
  platform: platform.kind,
  effectTypes: () => effectRegistry.all().map((e) => e.type),
  render: { state: () => useRender.getState(), renderJob, renderQueue, cancelRender, addJob, defaultSettings },
};

declare global {
  interface Window {
    studio?: typeof handle;
  }
}

export function exposeDevHandle(): void {
  window.studio = handle;
}

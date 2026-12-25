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
import { openDocs } from './services/docs';
import { engineHost } from './services/engineHost';
import { plugins, usePlugins } from './services/plugins';
import * as pluginTools from './services/pluginTools';
import { projectService } from './services/project';
import { addJob, cancelRender, defaultSettings, renderJob, renderQueue, useRender } from './services/render';
import { scripts } from './services/scripts';
import * as chat from './services/ai/chat';
import * as connect from './services/ai/connect';
import * as hub from './services/ai/hub';
import * as media from './services/ai/media';
import * as templates from './services/ai/templates';
import * as threads from './services/ai/threads';

const handle = {
  /** The app has started, and its first project is open. */
  started: false,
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
  openDocs,
  plugins: { service: plugins, state: () => usePlugins.getState(), tools: pluginTools },
  platform: platform.kind,
  assetUrl: platform.assetUrl.bind(platform),
  effectTypes: () => effectRegistry.all().map((e) => e.type),
  ai: { chat, connect, hub, media, templates, threads },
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

export function markStarted(): void {
  handle.started = true;
}

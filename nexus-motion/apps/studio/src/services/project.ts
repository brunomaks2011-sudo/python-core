/**
 * Project lifecycle: new / open / save / save as, autosave, crash recovery and version
 * history. Storage itself is delegated to the platform (IndexedDB or files on disk).
 */
import { createProject, createScript, DEFAULT_SCENE_SCRIPT, type Project } from '@nexus/core';
import { platform, type OpenedProject } from '../platform';
import { doc, useDoc } from '../state/doc';
import { EMPTY_SELECTION, editor, useEditor } from '../state/editor';
import { ui, useUI } from '../state/ui';
import { engineHost } from './engineHost';
import { plugins } from './plugins';
import { useRender } from './render';
import { scripts } from './scripts';
import { readShowreel } from './showreel';

const RECOVERY_INTERVAL_MS = 20_000;

/** The whole picture has one color. */
function isEmpty(picture: HTMLCanvasElement): boolean {
  const small = Object.assign(document.createElement('canvas'), { width: 32, height: 18 });
  const ctx = small.getContext('2d')!;
  ctx.drawImage(picture, 0, 0, small.width, small.height);
  const { data } = ctx.getImageData(0, 0, small.width, small.height);
  return data.every((v, i) => Math.abs(v - data[i % 4]) < 8);
}

/** What the list of recent projects shows: the frame in the viewer, or one from the middle while that is empty. */
function thumbnail(): string | undefined {
  try {
    const now = engineHost.quickFrame(240);
    const [from, to] = editor.comp()?.workArea ?? [0, 0];
    const picture = now && isEmpty(now) ? engineHost.quickFrame(240, (from + to) / 2) : now;
    return picture?.toDataURL('image/jpeg', 0.7);
  } catch {
    return undefined;
  }
}

function resetEditor(project: Project) {
  const compId = project.activeCompositionId ?? project.compositions[0]?.id ?? null;
  const scenes = project.scripts.filter((s) => s.kind === 'scene');
  const first = scenes.find((s) => s.compositionId === compId) ?? scenes[0] ?? project.scripts[0];
  useEditor.setState({
    compId,
    times: {},
    selection: EMPTY_SELECTION,
    playing: false,
    openTabs: first ? [first.id] : [],
    activeTab: first?.id ?? null,
    compTrail: [],
  });
  // what is known about scripts belongs to the project that was open, even if it was the same file
  useUI.setState(({ scripts }) => ({ scripts: Object.fromEntries(Object.entries(scripts).filter(([id]) => project.scripts.some((s) => s.id === id && s.kind === 'plugin'))) }));
}

/**
 * Media inside of a project file goes to where imported files are. As a part of the project,
 * every snapshot and version would carry all of its bytes.
 */
async function storeEmbedded(project: Project): Promise<void> {
  for (const a of project.assets) {
    if (!a.uri.startsWith('data:')) continue;
    try {
      const data = await (await fetch(a.uri)).blob();
      Object.assign(a, await platform.storeBytes(a.name, data, a.mime || data.type));
    } catch (err) {
      // it can be used from inside of the project as well
      ui.log('info', `${a.name} stays in the project file: ${(err as Error).message}`, 'project');
    }
  }
}

/** The project as it is written to a file: with the plugins it uses, and what is open. */
function packed(project: Project): Project {
  return plugins.packed({ ...project, activeCompositionId: useEditor.getState().compId ?? project.activeCompositionId });
}

/** Show a project that was read, and say which of its media is gone. */
async function show(r: OpenedProject, { id = r.id, dirty = false }: { id?: string | null; dirty?: boolean } = {}) {
  await plugins.prepare(r.project);
  await storeEmbedded(r.project);
  engineHost.pause();
  doc.load(r.project, { id, path: r.path }, { dirty });
  resetEditor(r.project);
  ui.log('info', `Opened ${r.project.name}`, 'project');
  const { missing = [] } = r;
  if (!missing.length) return;
  for (const name of missing) ui.log('warn', `Missing media: ${name}`, 'project');
  ui.toast(missing.length === 1 ? `“${missing[0]}” was not found` : `${missing.length} media files were not found`, 'warn', { detail: 'Put them back, or next to the project file, and open the project again. Replacing a file in the Project panel works too.', ms: 12_000 });
}

/** Before the project is left: save unsaved work or drop it. False: stay here. */
async function leaveProject(): Promise<boolean> {
  if (!doc.dirty) return true;
  const answer = await ui.unsaved(doc.project.name);
  if (answer === 'save') return projectService.save();
  if (answer === 'cancel') return false;
  await platform.clearRecovery().catch(() => {});
  return true;
}

export const projectService = {
  /** New project; with `example`, adds the starter scene script and runs it. */
  async newProject(opts: { example?: boolean; name?: string; width?: number; height?: number; fps?: number; duration?: number; skipConfirm?: boolean } = {}): Promise<void> {
    if (!opts.skipConfirm && !(await leaveProject())) return;
    engineHost.pause();
    const project = createProject({ name: opts.name ?? 'Untitled Project', width: opts.width, height: opts.height, fps: opts.fps, duration: opts.duration });
    if (opts.example) {
      const comp = project.compositions[0];
      comp.duration = 6;
      comp.workArea = [0, 6];
      project.scripts.push(createScript({ name: 'Intro', kind: 'scene', code: DEFAULT_SCENE_SCRIPT, compositionId: comp.id, live: true, origin: 'template' }));
    }
    doc.load(project);
    resetEditor(project);
    if (opts.example) {
      await scripts.runScene(project.scripts[0].id);
      // at the start nothing has come in yet
      editor.setTime(2.5);
    }
    // the example run is part of the initial state, not an undo step
    useDoc.setState((s) => ({ past: [], future: [], savedVersion: s.version }));
    await platform.clearRecovery();
  },

  /** The film that comes with the app, as a project without a file. */
  async openShowreel(): Promise<boolean> {
    if (!(await leaveProject())) return false;
    try {
      await show({ project: await readShowreel(), id: '' }, { id: null });
      await platform.clearRecovery();
      return true;
    } catch (err) {
      ui.toast('Could not open the showreel', 'error', { detail: (err as Error).message });
      return false;
    }
  },

  async open(id: string): Promise<boolean> {
    if (!(await leaveProject())) return false;
    try {
      const r = await platform.loadProject(id);
      if (!r) {
        ui.toast('Project not found', 'error');
        return false;
      }
      await show(r);
      return true;
    } catch (err) {
      ui.toast('Could not open project', 'error', { detail: (err as Error).message });
      return false;
    }
  },

  /** Open a .nexus file: from the picker, or `file` when one was dropped on the window. */
  async openFile(file?: File): Promise<boolean> {
    if (!(await leaveProject())) return false;
    try {
      const r = file ? await platform.readProjectFile(file) : await platform.openProjectFile();
      if (!r) return false;
      // in the browser it is not stored yet
      await show(r, platform.kind === 'web' ? { id: null, dirty: true } : {});
      return true;
    } catch (err) {
      ui.toast('Could not open project file', 'error', { detail: (err as Error).message });
      return false;
    }
  },

  /** Save (or Save As when the project has never been saved). */
  async save(opts: { saveAs?: boolean; silent?: boolean } = {}): Promise<boolean> {
    let name: string | undefined;
    // the browser has no file dialog: ask for a name on the first save and on Save As
    if (platform.kind === 'web' && !opts.silent && (opts.saveAs || !useDoc.getState().fileId)) {
      const current = useDoc.getState().project.name;
      const answer = await ui.prompt(opts.saveAs ? 'Save project as' : 'Save project', 'Project name', opts.saveAs ? `${current} copy` : current);
      if (answer == null) return false;
      name = answer.trim() || current;
    }
    await plugins.ready();
    const s = useDoc.getState();
    const project = packed({ ...s.project, name: name ?? s.project.name });
    const versionAtSave = s.version;
    try {
      const res = await platform.saveProject(project, { id: s.fileId, path: s.filePath, saveAs: opts.saveAs || (platform.kind === 'desktop' && !s.filePath), name, thumbnail: thumbnail() });
      if (!res) return false;
      // edits made while saving keep the document dirty
      const cur = useDoc.getState();
      useDoc.setState({
        savedVersion: cur.version === versionAtSave ? cur.version : cur.savedVersion,
        fileId: res.id,
        filePath: res.path ?? cur.filePath,
        project: res.name && res.name !== cur.project.name ? { ...cur.project, name: res.name } : cur.project,
      });
      await platform.saveVersion(res.id, project, opts.saveAs ? 'Saved as' : opts.silent ? 'Autosave' : 'Saved').catch(() => {});
      await platform.clearRecovery();
      if (!opts.silent) ui.toast(`Saved ${res.name ?? project.name}`, 'success', { ms: 1800 });
      return true;
    } catch (err) {
      ui.toast('Save failed', 'error', { detail: (err as Error).message });
      return false;
    }
  },

  async saveVersion(): Promise<void> {
    const label = await ui.prompt('Save version', 'Describe this version', `Version ${new Date().toLocaleString()}`);
    if (label == null) return;
    const s = useDoc.getState();
    if (!s.fileId && !(await projectService.save())) return;
    const id = useDoc.getState().fileId!;
    await plugins.ready();
    await platform.saveVersion(id, packed(useDoc.getState().project), label || 'Version');
    ui.toast('Version saved', 'success');
  },

  async restoreVersion(versionId: string): Promise<void> {
    const id = useDoc.getState().fileId;
    if (!id) return;
    const p = await platform.loadVersion(id, versionId);
    if (!p) {
      ui.toast('Version not found', 'error');
      return;
    }
    await plugins.prepare(p);
    doc.replace('Restore version', { ...p, id: useDoc.getState().project.id });
    ui.toast('Version restored (undo to go back)', 'success');
  },

  async exportProjectFile(): Promise<void> {
    await plugins.ready();
    const done = await platform.exportProjectFile(packed(useDoc.getState().project));
    if (!done) return;
    const { name, left } = done;
    if (!left.length) {
      ui.toast(`Exported ${name}`, 'success');
      return;
    }
    const why = platform.kind === 'web' ? 'They are too large for a project file and stay in this browser. Import them again where you open the project.' : 'They were not found.';
    ui.log('warn', `Exported ${name} without ${left.join(', ')}. ${why}`, 'project');
    ui.toast(`Exported ${name} without ${left.length === 1 ? `“${left[0]}”` : `${left.length} files`}`, 'warn', { detail: why, ms: 12_000 });
  },

  /** Ask to restore unsaved work after a crash. Returns true when restored. */
  async checkRecovery(): Promise<boolean> {
    const rec = await platform.readRecovery().catch(() => null);
    if (!rec) return false;
    const ok = await new Promise<boolean>((resolve) => ui.open({ id: 'recovery', savedAt: rec.savedAt, resolve }));
    if (!ok) {
      await platform.clearRecovery();
      return false;
    }
    await plugins.prepare(rec.project);
    doc.load(rec.project, { id: rec.id ?? null, path: rec.path ?? null }, { dirty: true });
    resetEditor(rec.project);
    ui.toast('Recovered unsaved work', 'success');
    return true;
  },

  /** Store a recovery snapshot of unsaved work now. */
  async writeRecovery(): Promise<void> {
    const s = useDoc.getState();
    if (doc.dirty) await platform.writeRecovery(packed(s.project), { id: s.fileId, path: s.filePath });
  },

  startAutosave(): void {
    let lastRecovery = -1;
    let lastAutosave = Date.now();
    setInterval(() => {
      const s = useDoc.getState();
      if (s.txn) return;
      if (doc.dirty && s.version !== lastRecovery) {
        lastRecovery = s.version;
        void projectService.writeRecovery().catch(() => {});
      }
      const minutes = s.project.settings.autosaveMinutes || 0;
      if (minutes > 0 && doc.dirty && (s.fileId || s.filePath) && Date.now() - lastAutosave > minutes * 60_000) {
        lastAutosave = Date.now();
        void projectService.save({ silent: true });
      }
    }, RECOVERY_INTERVAL_MS);
    platform.onBeforeClose?.(async () => {
      if (useRender.getState().running && !(await ui.confirm('A render is running', 'Quitting stops it, and the unfinished file is deleted.', { confirmLabel: 'Stop and Quit', danger: true }))) return false;
      return leaveProject();
    });
    window.addEventListener('beforeunload', (e) => {
      if (platform.kind !== 'web') return;
      if (doc.dirty) void projectService.writeRecovery();
      if (doc.dirty || useRender.getState().running) e.preventDefault();
    });
  },
};

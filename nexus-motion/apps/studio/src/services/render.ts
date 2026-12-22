/**
 * Render queue: jobs are stored in the project (project.renderQueue) and rendered one
 * after another by the engine Exporter on its own offscreen engine, so the editor stays
 * interactive. Expressions are baked by a dedicated sandbox worker. Results are
 * downloaded (web) or written to disk (desktop, optionally through native FFmpeg).
 */
import { create } from 'zustand';
import { findComposition, uid, type ExportFormat as CoreFormat, type RenderJobSpec, type RenderSettings } from '@nexus/core';
import { Exporter, FORMAT_INFO, type ExportFormat, type ExportProgress, type ExportQuality, type ExportSettings } from '@nexus/engine';
import { ExpressionService } from '@nexus/scripting';
import { doc } from '../state/doc';
import { ui } from '../state/ui';
import { platform } from '../platform';
import { engineHost } from './engineHost';
import { plugins, usePlugins } from './plugins';
import { createSandboxWorker } from './workers';

export type JobStatus = 'queued' | 'rendering' | 'done' | 'failed' | 'cancelled';

export interface JobState {
  status: JobStatus;
  progress: ExportProgress | null;
  error?: string;
  startedAt?: number;
  finishedAt?: number;
  result?: { file: string; bytes: number; warnings: string[]; codec?: string; frames: number; path?: string | null };
}

interface RenderStore {
  jobs: Record<string, JobState>;
  running: string | null;
  capabilities: { video: string[]; audio: string[] } | null;
  ffmpeg: boolean;
}

export const useRender = create<RenderStore>(() => ({ jobs: {}, running: null, capabilities: null, ffmpeg: false }));

/** Output formats the UI offers (engine formats incl. WAV). */
export type OutputFormat = ExportFormat;

/** Job settings as stored in the project; `format` may be 'wav' (engine only). */
export type JobSettings = Omit<RenderSettings, 'format'> & { format: OutputFormat; codec?: string; encoder?: 'webcodecs' | 'ffmpeg' };

const QUALITY: Record<RenderSettings['quality'], ExportQuality> = { draft: 'low', standard: 'medium', high: 'high', lossless: 'very-high' };

export function defaultSettings(compId: string): JobSettings {
  const comp = findComposition(doc.project, compId);
  const [a, b] = comp?.workArea ?? [0, comp?.duration ?? 5];
  return {
    format: 'mp4',
    width: comp?.width ?? 1920,
    height: comp?.height ?? 1080,
    fps: comp?.fps ?? 30,
    start: a,
    end: b,
    quality: 'high',
    transparent: false,
    includeAudio: true,
    motionBlur: !!comp?.motionBlur.enabled,
    jpegQuality: 0.92,
    gifLoop: true,
  };
}

export function outputName(compName: string, format: OutputFormat): string {
  const safe = compName.replace(/[^\w\- ]+/g, '').trim() || 'render';
  return `${safe}.${FORMAT_INFO[format].extension}`;
}

/* ------------------------------------------------------------------ queue editing */

export function addJob(compId: string, settings: JobSettings, output?: string): string {
  const comp = findComposition(doc.project, compId);
  const id = uid('job');
  doc.apply('Add to render queue', (p) => {
    p.renderQueue.push({
      id,
      compositionId: compId,
      name: comp?.name ?? 'Render',
      settings: settings as unknown as RenderSettings,
      output: output ?? outputName(comp?.name ?? 'render', settings.format),
      enabled: true,
    });
  });
  useRender.setState((s) => ({ jobs: { ...s.jobs, [id]: { status: 'queued', progress: null } } }));
  return id;
}

export function updateJob(id: string, patch: Partial<Pick<RenderJobSpec, 'enabled' | 'output' | 'name'>> & { settings?: Partial<JobSettings> }): void {
  doc.apply('Edit render job', (p) => {
    const j = p.renderQueue.find((x) => x.id === id);
    if (!j) return;
    if (patch.enabled !== undefined) j.enabled = patch.enabled;
    if (patch.output !== undefined) j.output = patch.output;
    if (patch.name !== undefined) j.name = patch.name;
    if (patch.settings) Object.assign(j.settings, patch.settings);
  });
}

export function removeJob(id: string): void {
  if (useRender.getState().running === id) cancelRender();
  doc.apply('Remove render job', (p) => {
    p.renderQueue = p.renderQueue.filter((x) => x.id !== id);
  });
  useRender.setState((s) => {
    const jobs = { ...s.jobs };
    delete jobs[id];
    return { jobs };
  });
}

export function resetJob(id: string): void {
  useRender.setState((s) => ({ jobs: { ...s.jobs, [id]: { status: 'queued', progress: null } } }));
}

/* ------------------------------------------------------------------ rendering */

let abort: AbortController | null = null;
let queueRunning = false;

export async function probeCapabilities(): Promise<void> {
  if (useRender.getState().capabilities) return;
  const [caps, ff] = await Promise.all([Exporter.capabilities().catch(() => ({ video: [], audio: [] })), platform.ffmpeg?.available().catch(() => false) ?? Promise.resolve(false)]);
  useRender.setState({ capabilities: caps, ffmpeg: !!ff });
}

export function cancelRender(): void {
  abort?.abort();
}

const isSequence = (f: OutputFormat) => f === 'png-sequence' || f === 'jpeg-sequence';

/**
 * Desktop: ask where jobs go before the first one starts, so that a long queue never waits
 * for an answer. False when the question was cancelled.
 */
async function chooseDestinations(jobs: RenderJobSpec[], fresh = false): Promise<boolean> {
  if (!platform.chooseOutputs) return true;
  const items = jobs.map((j) => {
    const format = (j.settings as unknown as JobSettings).format;
    const name = j.output || outputName(j.name, format);
    return { name: fresh ? name.replace(/^.*[\\/]/, '') : name, extension: isSequence(format) ? '' : FORMAT_INFO[format].extension };
  });
  const paths = await platform.chooseOutputs(items);
  if (!paths) return false;
  const changed = new Map(jobs.map((j, i) => [j.id, paths[i]] as const).filter(([id, path]) => jobs.find((j) => j.id === id)!.output !== path));
  if (changed.size) {
    doc.apply('Choose render output', (p) => {
      for (const j of p.renderQueue) if (changed.has(j.id)) j.output = changed.get(j.id)!;
    });
  }
  return true;
}

/** Desktop: choose another place for a job. */
export async function chooseOutput(id: string): Promise<void> {
  const job = doc.project.renderQueue.find((j) => j.id === id);
  if (job) await chooseDestinations([job], true);
}

/** Render every enabled job that has not finished yet, in order, with those added meanwhile. */
export async function renderQueue(): Promise<void> {
  if (queueRunning) return;
  queueRunning = true;
  const tried = new Set<string>();
  try {
    for (;;) {
      const open = doc.project.renderQueue.filter((j) => j.enabled && !tried.has(j.id) && useRender.getState().jobs[j.id]?.status !== 'done');
      if (!open.length || !(await chooseDestinations(open))) return;
      for (const job of open) {
        tried.add(job.id);
        const ok = await run(job.id);
        if (!ok && useRender.getState().jobs[job.id]?.status === 'cancelled') return;
      }
    }
  } finally {
    queueRunning = false;
  }
}

/** Render one job now. */
export async function renderJob(id: string): Promise<boolean> {
  const job = doc.project.renderQueue.find((j) => j.id === id);
  if (!job || queueRunning || useRender.getState().running) return false;
  queueRunning = true;
  try {
    return (await chooseDestinations([job])) && (await run(id));
  } finally {
    queueRunning = false;
  }
}

function setJob(id: string, patch: Partial<JobState>) {
  useRender.setState((s) => ({ jobs: { ...s.jobs, [id]: { ...(s.jobs[id] ?? { status: 'queued', progress: null }), ...patch } } }));
}

async function run(id: string): Promise<boolean> {
  await plugins.ready();
  const job = doc.project.renderQueue.find((j) => j.id === id);
  if (!job) return false;
  const project = doc.project; // snapshot: edits during the render don't affect it
  const comp = findComposition(project, job.compositionId);
  if (!comp) {
    setJob(id, { status: 'failed', error: 'Composition no longer exists' });
    return false;
  }
  const s = job.settings as unknown as JobSettings;
  const format = s.format;
  // desktop: the destination was chosen before, so that a long render is not wasted
  const target = platform.chooseOutputs ? job.output : null;
  const folder = target && isSequence(format) ? target : null;
  const ff = platform.ffmpeg;

  abort = new AbortController();
  const ac = abort;
  useRender.setState({ running: id });
  setJob(id, { status: 'rendering', progress: null, error: undefined, startedAt: Date.now(), result: undefined });
  ui.status(`Rendering ${job.name}…`);
  const exprSvc = new ExpressionService({ createWorker: createSandboxWorker, cacheSize: 2000 });
  exprSvc.setPlugins(usePlugins.getState().active);
  let lastUpdate = 0;
  try {
    const settings: ExportSettings = {
      compId: comp.id,
      format,
      width: s.width,
      fps: s.fps,
      start: s.start,
      end: s.end,
      quality: QUALITY[s.quality] ?? 'high',
      bitrate: s.bitrate,
      codec: (s.codec as ExportSettings['codec']) ?? 'auto',
      transparent: s.transparent,
      audio: s.includeAudio,
      motionBlur: s.motionBlur,
      jpegQuality: s.jpegQuality,
      gifRepeat: s.gifLoop === false ? -1 : 0,
      encoder: s.encoder,
      name: comp.name.replace(/[^\w-]+/g, '_'),
    };
    const exporter = new Exporter({ resolveAssetUrl: (a) => platform.assetUrl(a), assets: engineHost.assetCache ?? undefined });
    const result = await exporter.export(project, settings, {
      signal: ac.signal,
      ffmpeg: ff && target ? { available: () => ff.available(), begin: (j) => ff.begin({ ...j, output: target }) } : ff,
      openFile: target && !folder && platform.openOutput ? () => platform.openOutput!(target) : undefined,
      onProgress: (p) => {
        const now = performance.now();
        if (now - lastUpdate < 100 && p.phase === 'rendering' && p.frame < p.total) return;
        lastUpdate = now;
        setJob(id, { progress: p });
        platform.setProgress?.(p.total ? p.frame / p.total : 0);
      },
      prepareExpressions: async (times) => {
        exprSvc.setProject(project);
        if (!exprSvc.active) return undefined;
        exprSvc.prefetch(comp.id, times);
        await exprSvc.flush();
        return exprSvc.resolver;
      },
      writeFile: folder && platform.writeOutputFile ? (name, data) => platform.writeOutputFile!(folder, name, data) : undefined,
    });
    let savedTo: string | null = result.path ?? folder;
    if (result.data) savedTo = await platform.saveOutput(result.data, job.output || outputName(comp.name, format), result.mime, { path: target });
    const bytes = result.bytes ?? result.data?.byteLength ?? 0;
    setJob(id, {
      status: 'done',
      finishedAt: Date.now(),
      progress: { phase: 'done', frame: result.frames, total: result.frames, speed: 0, eta: 0 },
      result: { file: savedTo ?? job.output, bytes, warnings: result.warnings, codec: [result.videoCodec, result.audioCodec].filter(Boolean).join(' + '), frames: result.frames, path: savedTo },
    });
    platform.setProgress?.(null, `Render finished: ${job.name}`);
    for (const w of result.warnings) ui.log('warn', w, 'render');
    ui.log('info', `Rendered ${job.name}: ${result.frames} frames ${result.width}×${result.height} @ ${result.fps} fps${result.videoCodec ? ` (${result.videoCodec})` : ''}`, 'render');
    ui.toast(`Render finished: ${job.name}`, 'success', {
      detail: savedTo ?? undefined,
      action: platform.reveal && savedTo ? { label: 'Show', run: () => void platform.reveal!(savedTo!) } : undefined,
    });
    return true;
  } catch (e) {
    const err = e as Error;
    if (err.name === 'AbortError' || ac.signal.aborted) {
      setJob(id, { status: 'cancelled', finishedAt: Date.now() });
      ui.status('Render cancelled');
      return false;
    }
    platform.setProgress?.(null, `Render failed: ${job.name}`);
    setJob(id, { status: 'failed', error: err.message, finishedAt: Date.now() });
    ui.log('error', `Render failed (${job.name}): ${err.message}`, 'render');
    ui.toast(`Render failed: ${err.message}`, 'error');
    return false;
  } finally {
    exprSvc.dispose();
    if (abort === ac) abort = null;
    platform.setProgress?.(null);
    useRender.setState({ running: null });
    ui.status('Ready');
  }
}

/** Convenience used by the export dialog: queue and start immediately. */
export function renderNow(compId: string, settings: JobSettings, output?: string): string {
  const id = addJob(compId, settings, output);
  void renderQueue();
  return id;
}

export function isCoreFormat(f: OutputFormat): f is CoreFormat {
  return f !== 'wav';
}

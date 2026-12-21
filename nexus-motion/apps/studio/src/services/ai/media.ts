/**
 * Pictures, sound and video from generation services. A request becomes a background job;
 * its results are imported as project assets with the prompt that made them. Jobs belong
 * to a project: when another one is opened they pause, and they go on when it is opened
 * again, also after a restart (as long as the service keeps the files).
 */
import { create } from 'zustand';
import { uid, type Asset } from '@nexus/core';
import {
  MEDIA_PROMPT_SYSTEM,
  SVG_SYSTEM,
  downloadOutput,
  extensionFor,
  isAbort,
  mainBlock,
  requireProvider,
  runWorkflow,
  sanitizeSvg,
  toAIError,
  userMessage,
  waitForJob,
  type MediaImage,
  type MediaJob,
  type MediaKind,
  type MediaRequest,
} from '@nexus/ai';
import { platform } from '../../platform';
import * as A from '../../state/actions';
import { doc, useDoc } from '../../state/doc';
import { editor } from '../../state/editor';
import { ui } from '../../state/ui';
import { addGeneratedAsset } from '../assets';
import { remember } from './chat';
import { choiceFor, contextFor, isReady, modelInfo } from './connect';
import { attachAsset, attachFrame } from './images';
import type { Attachment } from './threads';

export type Preset = 'image' | 'texture' | 'background' | 'cutout' | 'vector' | 'sound' | 'video';

export interface PresetInfo {
  id: Preset;
  label: string;
  kind: MediaKind;
  about: string;
  placeholder: string;
  /** Added to the prompt; the asset keeps the prompt as it was typed. */
  wrap?: string;
}

export const PRESETS: PresetInfo[] = [
  { id: 'image', label: 'Image', kind: 'image', about: 'A picture of anything', placeholder: 'A glass sphere on black sand at dusk, cinematic light' },
  { id: 'background', label: 'Background', kind: 'image', about: 'A calm plate that leaves room for text and graphics', placeholder: 'Deep blue paper mountains in layers, soft fog', wrap: 'A background plate for motion graphics: calm composition with open space for text and graphics in front, nothing important near the edges, no text, no watermark.' },
  { id: 'texture', label: 'Texture', kind: 'image', about: 'Even, tileable material for shaders, 3D objects and overlays', placeholder: 'Brushed copper with fine scratches', wrap: 'Seamless tileable texture, seen straight on, even lighting without shadows or vignette, detail spread evenly over the picture, no text.' },
  { id: 'cutout', label: 'Cutout', kind: 'image', about: 'One subject on a transparent background', placeholder: 'A paper aeroplane, folded from a map', wrap: 'One isolated subject, complete and centred, on a transparent background, without a ground shadow.' },
  { id: 'vector', label: 'Vector', kind: 'image', about: 'An SVG drawing, written by the code model', placeholder: 'A minimal line icon of a lighthouse' },
  { id: 'sound', label: 'Sound', kind: 'audio', about: 'Sound effects and music, depending on the model', placeholder: 'A deep whoosh that ends in a soft metallic hit' },
];

export const VIDEO: PresetInfo = { id: 'video', label: 'Video', kind: 'video', about: 'A clip from a description, a start frame or both', placeholder: 'Slow push in through neon-lit rain, reflections on the street' };

export const presetInfo = (id: Preset): PresetInfo => (id === 'video' ? VIDEO : PRESETS.find((p) => p.id === id)!);

export const SIZES: Array<{ id: string; label: string; size: [number, number] | null }> = [
  { id: 'comp', label: 'Like the composition', size: null },
  { id: '16:9', label: '16:9 landscape', size: [1920, 1080] },
  { id: '1:1', label: '1:1 square', size: [1080, 1080] },
  { id: '9:16', label: '9:16 portrait', size: [1080, 1920] },
  { id: '4:5', label: '4:5 feed', size: [1080, 1350] },
  { id: '21:9', label: '21:9 cinema', size: [2520, 1080] },
];

export interface MediaForm {
  preset: Preset;
  prompt: string;
  size: string;
  count: number;
  quality: NonNullable<MediaRequest['quality']>;
  /** Seconds; 0 leaves it to the model (sound). */
  duration: number;
  loop: boolean;
  /** Style or subject references. */
  references: Attachment[];
  /** First frame of a video. */
  start: Attachment | null;
  /** Put a finished clip on the timeline at the playhead. */
  place: boolean;
}

export type TaskState = 'working' | 'waiting' | 'done' | 'failed' | 'stopped';

export interface MediaTask {
  id: string;
  projectId: string;
  form: MediaForm;
  kind: MediaKind;
  provider: string;
  model: string;
  state: TaskState;
  step: string;
  progress: number | null;
  job: MediaJob | null;
  assetIds: string[];
  error: string | null;
  notes: string[];
  startedAt: number;
  ms: number;
}

interface MediaState {
  asset: MediaForm;
  video: MediaForm;
  tasks: MediaTask[];
  improving: 'asset' | 'video' | null;
}

const blank = (preset: Preset): MediaForm => ({ preset, prompt: '', size: 'comp', count: 1, quality: 'standard', duration: preset === 'video' ? 5 : 0, loop: false, references: [], start: null, place: false });

export const useMedia = create<MediaState>(() => ({ asset: blank('image'), video: blank('video'), tasks: [], improving: null }));

export function patchForm(which: 'asset' | 'video', patch: Partial<MediaForm>): void {
  useMedia.setState((s) => ({ [which]: { ...s[which], ...patch } }) as Partial<MediaState>);
}

const task = (id: string) => useMedia.getState().tasks.find((t) => t.id === id);

function patchTask(id: string, patch: Partial<MediaTask>): void {
  useMedia.setState((s) => ({ tasks: s.tasks.map((t) => (t.id === id ? { ...t, ...patch } : t)) }));
}

const controllers = new Map<string, AbortController>();

/** The task whose model choice applies: drawings are written by a code model. */
export const taskOf = (preset: Preset): MediaKind | 'code' => (preset === 'vector' ? 'code' : presetInfo(preset).kind);

export function sizeFor(id: string): [number, number] {
  const fixed = SIZES.find((s) => s.id === id)?.size;
  if (fixed) return fixed;
  const c = editor.comp();
  return c ? [c.width, c.height] : [1920, 1080];
}

/* ------------------------------------------------------------------ start */

const nameFor = (prompt: string, preset: Preset): string => {
  const words = prompt.replace(/[^\p{L}\p{N}\s-]/gu, ' ').split(/\s+/).filter((w) => w && !/^(a|an|the|of|with|and|in|on|at|for|to)$/i.test(w)).slice(0, 4).join(' ');
  return words ? words[0].toUpperCase() + words.slice(1, 48) : presetInfo(preset).label;
};

/** Start a job. Returns its id, or null when no service is connected. */
export function generate(form: MediaForm): string | null {
  const prompt = form.prompt.trim();
  const kind = presetInfo(form.preset).kind;
  if (!prompt && !form.start) return null;
  const choice = choiceFor(taskOf(form.preset));
  if (!isReady(choice.provider)) {
    ui.open({ id: 'settings', tab: 'ai' });
    return null;
  }
  const t: MediaTask = {
    id: uid('job'),
    projectId: doc.project.id,
    form: { ...form, prompt },
    kind,
    provider: choice.provider,
    model: choice.model,
    state: 'working',
    step: 'Sending',
    progress: null,
    job: null,
    assetIds: [],
    error: null,
    notes: [],
    startedAt: Date.now(),
    ms: 0,
  };
  useMedia.setState((s) => ({ tasks: [t, ...s.tasks] }));
  void work(t.id);
  return t.id;
}

function requestOf(t: MediaTask, signal: AbortSignal): MediaRequest {
  const f = t.form;
  const [width, height] = sizeFor(f.size);
  const info = modelInfo({ provider: t.provider, model: t.model }, t.kind);
  const images: MediaImage[] = [];
  if (info?.imageInput !== 'none') {
    if (f.start) images.push({ mime: f.start.part.mime, data: f.start.part.data, role: 'start' });
    for (const r of f.references) images.push({ mime: r.part.mime, data: r.part.data, role: 'reference' });
  }
  const wrap = presetInfo(f.preset).wrap;
  return {
    kind: t.kind,
    model: t.model,
    prompt: [f.prompt, wrap].filter(Boolean).join('\n\n'),
    ...(t.kind === 'audio' ? {} : { width, height }),
    ...(f.duration > 0 && t.kind !== 'image' ? { duration: f.duration } : {}),
    ...(t.kind === 'image' ? { count: f.count, transparent: f.preset === 'cutout' } : {}),
    ...(t.kind === 'audio' && f.loop ? { loop: true } : {}),
    quality: f.quality,
    images,
    signal,
  };
}

/** Send a task, or go on with one that was already sent. */
async function work(id: string): Promise<void> {
  const first = task(id);
  if (!first || controllers.has(id)) return;
  const ac = new AbortController();
  controllers.set(id, ac);
  const began = performance.now();
  const spent = first.ms;
  const time = () => spent + performance.now() - began;
  patchTask(id, { state: 'working', error: null });
  try {
    if (first.form.preset === 'vector') await draw(first, ac.signal);
    else {
      const p = requireProvider(first.provider);
      const ctx = contextFor(first.provider);
      if (!p.submit) throw new Error(`${p.label} cannot generate this.`);
      let job = first.job;
      if (!job) {
        job = await p.submit(requestOf(first, ac.signal), ctx);
        patchTask(id, { job, notes: job.notes ?? [], ...describe(job) });
        void persist();
      }
      job = await waitForJob(job, ctx, { signal: ac.signal, onUpdate: (j) => patchTask(id, { job: j, ...describe(j) }) });
      if (job.status === 'cancelled') throw new DOMException('Stopped', 'AbortError');
      if (job.status !== 'succeeded') throw new Error(job.error ?? 'The service could not generate this.');
      if (!job.outputs.length) throw new Error('The service returned no file.');
      patchTask(id, { job, step: 'Importing', progress: null });
      const files: Array<{ blob: Blob; mime: string }> = [];
      for (const o of job.outputs) {
        const blob = await downloadOutput(first.provider, o, ctx, ac.signal);
        files.push({ blob, mime: (blob.type || o.mime).split(';')[0] });
      }
      await deliver(id, files);
    }
    patchTask(id, { ms: time() });
  } catch (err) {
    if (isAbort(err) || ac.signal.aborted) {
      const paused = task(id)?.projectId !== doc.project.id;
      patchTask(id, { state: paused ? 'waiting' : 'stopped', step: '', progress: null, ms: time() });
      if (!paused) log(id, 'cancelled');
    } else {
      const e = toAIError(first.provider, err);
      // keep a job that is still running at the service when only the connection failed
      const again = e.kind === 'network' && task(id)?.job;
      patchTask(id, { state: 'failed', step: '', progress: null, error: e.message, ms: time(), ...(again ? {} : { job: null }) });
      ui.log('error', e.message, 'ai');
      log(id, 'error', e.message);
    }
  } finally {
    controllers.delete(id);
    void persist();
  }
}

function describe(j: MediaJob): Partial<MediaTask> {
  const progress = j.progress !== undefined && j.progress > 0 ? j.progress : null;
  return { progress, step: j.status === 'queued' ? 'Waiting in the queue' : j.status === 'running' ? 'Generating' : '' };
}

/** Import finished files, or keep them until their project is open again. */
async function deliver(id: string, files: Array<{ blob: Blob; mime: string }>): Promise<void> {
  const t = task(id);
  if (!t) return;
  if (doc.project.id !== t.projectId) {
    held.set(id, files);
    patchTask(id, { state: 'waiting', step: '', progress: null });
    return;
  }
  const { form } = t;
  const name = nameFor(form.prompt, form.preset);
  const ids: string[] = [];
  for (let i = 0; i < files.length; i++) {
    const { blob, mime } = files[i];
    const ai: Asset['ai'] = { provider: t.provider, model: t.model, prompt: form.prompt, createdAt: new Date().toISOString(), ...(t.job?.id ? { jobId: t.job.id } : {}) };
    ids.push(await addGeneratedAsset(`${name}${files.length > 1 ? ` ${i + 1}` : ''}.${extensionFor(mime)}`, blob, mime, { origin: 'ai', ai }));
  }
  held.delete(id);
  patchTask(id, { state: 'done', step: '', progress: null, assetIds: ids });
  remember({ id: uid('ai'), task: t.kind, provider: t.provider, model: t.model, prompt: form.prompt, createdAt: new Date().toISOString(), status: 'ok', assetId: ids[0], summary: `${ids.length > 1 ? `${ids.length} files` : name}` });
  if (form.place && ids[0]) placeAsset(ids[0], form.preset);
  ui.toast(`${ids.length > 1 ? `${ids.length} files` : `“${name}”`} added to the project`, 'success');
}

function log(id: string, status: 'cancelled' | 'error', summary?: string): void {
  const t = task(id);
  if (t && t.projectId === doc.project.id) remember({ id: uid('ai'), task: t.kind, provider: t.provider, model: t.model, prompt: t.form.prompt, createdAt: new Date().toISOString(), status, summary });
}

export function stopTask(id: string): void {
  const t = task(id);
  if (!t) return;
  const p = requireProvider(t.provider);
  if (t.job && p.cancel) void p.cancel(t.job, contextFor(t.provider)).catch(() => {});
  if (controllers.has(id)) controllers.get(id)!.abort();
  else patchTask(id, { state: 'stopped', step: '' });
}

export function retryTask(id: string): void {
  void work(id);
}

export function removeTask(id: string): void {
  if (controllers.has(id)) stopTask(id);
  held.delete(id);
  useMedia.setState((s) => ({ tasks: s.tasks.filter((t) => t.id !== id) }));
  void persist();
}

/* ------------------------------------------------------------------ drawings */

async function draw(t: MediaTask, signal: AbortSignal): Promise<void> {
  const [width, height] = sizeFor(t.form.size);
  const r = await runWorkflow<{ svg: string }>({
    provider: requireProvider(t.provider),
    ctx: contextFor(t.provider),
    model: t.model,
    effort: 'medium',
    system: SVG_SYSTEM,
    messages: [userMessage(...t.form.references.map((x) => x.part), `Size: ${width}x${height}\n\n${t.form.prompt}`)],
    what: 'drawing',
    signal,
    complete: (a) => !!mainBlock(a, ['svg'])?.closed,
    check: async (answer) => {
      const block = mainBlock(answer, ['svg']);
      if (!block) return { ok: false, report: 'The answer contains no svg block.', label: 'The answer contained no drawing' };
      try {
        const clean = sanitizeSvg(block.code, { width, height });
        if (!(await visible(clean.svg))) return { ok: false, report: 'Nothing is visible when the SVG is rendered.', label: 'The drawing was empty' };
        return { ok: true, value: clean };
      } catch (err) {
        return { ok: false, report: (err as Error).message, label: (err as Error).message };
      }
    },
    onEvent: (e) => {
      if (e.type === 'text') patchTask(t.id, { step: 'Drawing' });
      else if (e.type === 'repair') patchTask(t.id, { notes: [...(task(t.id)?.notes ?? []), e.label] });
    },
  });
  if (!r.value) throw new Error('The answer contained no drawing.');
  await deliver(t.id, [{ blob: new Blob([r.value.svg], { type: 'image/svg+xml' }), mime: 'image/svg+xml' }]);
}

/** Does the browser draw anything? */
async function visible(svg: string): Promise<boolean> {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = c.height = 96;
    const g = c.getContext('2d', { willReadFrequently: true })!;
    g.drawImage(img, 0, 0, 96, 96);
    const d = g.getImageData(0, 0, 96, 96).data;
    for (let i = 3; i < d.length; i += 4) if (d[i] > 8) return true;
    return false;
  } catch {
    throw new Error('The browser cannot draw this SVG.');
  } finally {
    URL.revokeObjectURL(url);
  }
}

/* ------------------------------------------------------------------ results */

/** Put a generated file into the open composition where it makes sense. */
export function placeAsset(assetId: string, preset: Preset): string | null {
  const comp = editor.comp();
  const asset = doc.project.assets.find((a) => a.id === assetId);
  if (!comp || !asset) return null;
  const behind = preset === 'background' || preset === 'texture';
  const id = A.addAssetLayer(assetId, { time: asset.kind === 'image' ? 0 : editor.time(), index: behind ? comp.layers.length : 0 });
  // plates cover the frame instead of fitting inside it
  if (id && (behind || preset === 'video') && asset.width && asset.height) {
    const k = Math.max(comp.width / asset.width, comp.height / asset.height);
    A.setProp([id], 'transform.scale', [k, k], { label: `Add ${asset.name}`, merge: `place:${id}` });
  }
  return id;
}

/** Rewrite the prompt with the code model. */
export async function improvePrompt(which: 'asset' | 'video'): Promise<void> {
  const form = useMedia.getState()[which];
  const choice = choiceFor('code');
  const p = requireProvider(choice.provider);
  if (!form.prompt.trim() || useMedia.getState().improving) return;
  if (!isReady(choice.provider) || !p.chat) {
    ui.open({ id: 'settings', tab: 'ai' });
    return;
  }
  useMedia.setState({ improving: which });
  try {
    const info = presetInfo(form.preset);
    const what = info.kind === 'audio' ? 'a sound' : info.kind === 'video' ? `a video of about ${form.duration || 5} seconds${form.start ? ' that starts from a given picture' : ''}` : `an image (${info.about.toLowerCase()})`;
    const r = await p.chat({ model: choice.model, system: MEDIA_PROMPT_SYSTEM, effort: 'low', messages: [userMessage(`For ${what}:\n\n${form.prompt.trim()}`)] }, contextFor(choice.provider));
    const text = r.text.trim().replace(/^["“]|["”]$/g, '');
    if (text && useMedia.getState()[which].prompt === form.prompt) patchForm(which, { prompt: text });
  } catch (err) {
    ui.toast('The prompt could not be improved', 'error', { detail: toAIError(choice.provider, err).message });
  } finally {
    useMedia.setState({ improving: null });
  }
}

/** Use the frame at the playhead, or an image asset, in a form. */
export async function pickImage(which: 'asset' | 'video', role: 'start' | 'reference', from: Asset | 'frame'): Promise<void> {
  try {
    const a = from === 'frame' ? await attachFrame(role === 'start' ? 1920 : undefined) : await attachAsset(from, role === 'start' ? 1920 : undefined);
    if (!a) return;
    const f = useMedia.getState()[which];
    patchForm(which, role === 'start' ? { start: a } : { references: [...f.references, a].slice(-4) });
  } catch (err) {
    ui.toast('The picture could not be used', 'error', { detail: (err as Error).message });
  }
}

/* ------------------------------------------------------------------ projects and restarts */

/** Finished files whose project is not open. */
const held = new Map<string, Array<{ blob: Blob; mime: string }>>();

const KEY = 'ai.jobs';
/** Services delete their files after a day or two. */
const EXPIRES_MS = 48 * 3600_000;

type Stored = Pick<MediaTask, 'id' | 'projectId' | 'kind' | 'provider' | 'model' | 'job' | 'startedAt' | 'ms'> & { form: Pick<MediaForm, 'preset' | 'prompt' | 'place'> };

/** Remember jobs that are running at a service. Pictures and results are not stored here. */
async function persist(): Promise<void> {
  // a finished job whose files could not be fetched yet is kept as well: it has been paid for
  const open = useMedia.getState().tasks.filter((t) => t.job?.id && t.state !== 'done' && t.state !== 'stopped');
  const jobs: Stored[] = open.map((t) => ({
    id: t.id,
    projectId: t.projectId,
    kind: t.kind,
    provider: t.provider,
    model: t.model,
    startedAt: t.startedAt,
    ms: t.ms,
    job: { ...t.job!, outputs: t.job!.outputs.flatMap((o) => (o.url ? [{ mime: o.mime, url: o.url }] : [])) },
    form: { preset: t.form.preset, prompt: t.form.prompt, place: t.form.place },
  }));
  await platform.setSetting(KEY, jobs).catch(() => {});
}

function resumeFor(projectId: string): void {
  for (const t of useMedia.getState().tasks) {
    if (t.projectId !== projectId || t.state !== 'waiting' || controllers.has(t.id)) continue;
    const files = held.get(t.id);
    if (files) void deliver(t.id, files);
    // a job without a connection stays listed; it can be continued once a key is set
    else if (t.job && isReady(t.provider)) void work(t.id);
    else if (!t.job) patchTask(t.id, { state: 'stopped' });
  }
}

/** Pick up jobs from the last session. Called once, after the connections are known. */
export async function restoreJobs(): Promise<void> {
  const saved = await platform.getSetting<Stored[]>(KEY).catch(() => null);
  const have = new Set(useMedia.getState().tasks.map((t) => t.id));
  const tasks = (Array.isArray(saved) ? saved : [])
    .filter((s) => s?.job?.id && !have.has(s.id) && Date.now() - s.startedAt < EXPIRES_MS)
    .map((s): MediaTask => ({ ...s, form: { ...blank(s.form.preset), ...s.form }, state: 'waiting', step: '', progress: null, assetIds: [], error: null, notes: s.job?.notes ?? [] }));
  if (tasks.length) useMedia.setState((s) => ({ tasks: [...s.tasks, ...tasks] }));
  resumeFor(doc.project.id);
}

let openProject = doc.project.id;
useDoc.subscribe((s) => {
  if (s.project.id === openProject) return;
  openProject = s.project.id;
  for (const t of useMedia.getState().tasks) {
    // a request that has not been answered yet keeps running: its result is held back
    if (t.projectId !== openProject && t.job) controllers.get(t.id)?.abort();
  }
  useMedia.setState((m) => ({ asset: { ...m.asset, references: [] }, video: { ...m.video, start: null, references: [] } }));
  resumeFor(openProject);
});

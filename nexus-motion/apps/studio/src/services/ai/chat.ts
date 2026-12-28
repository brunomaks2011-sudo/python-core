/**
 * Conversations with the code models. Every mode works the same way: describe the project,
 * ask, try the answer in the studio, send problems back, apply the result as one undo
 * step. What differs per mode is a `Job`.
 */
import { uid, type AIHistoryEntry } from '@nexus/core';
import {
  WorkflowError,
  codeBlocks,
  isAbort,
  mainBlock,
  projectContext,
  proseOf,
  requestTurn,
  requireProvider,
  reviewTurn,
  runWorkflow,
  systemPrompt,
  text as textPart,
  titleFor,
  toAIError,
  type Artifact,
  type ChatMessage,
  type Usage,
  type Verdict,
  type WorkflowEvent,
} from '@nexus/ai';
import * as A from '../../state/actions';
import { doc, useDoc } from '../../state/doc';
import { editor, useEditor } from '../../state/editor';
import { ui } from '../../state/ui';
import { tabCode, tabInfo, tabProblem } from '../codeTabs';
import { renderFrames } from '../frames';
import { scripts } from '../scripts';
import { commitMacro, tryMacro } from './animate';
import { changesIn, tryChanges } from './codeAssist';
import { choiceFor, contextFor, effortFor, isReady, modelInfo, useConnect } from './connect';
import { commitShader, kindOfEffect, subjectLayers, subjectTab, tryEffect, type EffectPlan } from './effect';
import { imageOf } from './images';
import { commitScene, planScene, showScene, tryScene, withScene, type ScenePlan } from './scene';
import { patchReply, patchThread, resetAllThreads, resetThread, setOptions, thread, type Attachment, type ChatMode, type ReplyEntry, type Result, type Thread } from './threads';

interface Applied {
  result: Result | null;
  /** For the project's history. */
  scriptId?: string;
  code?: string;
}

interface Job {
  turn: ChatMessage;
  what: Artifact;
  /** Shown under the request: what was sent along. */
  chips: string[];
  /** Shown while an answer is being tried. */
  checking: string;
  check(answer: string, signal: AbortSignal): Promise<Verdict<unknown>>;
  complete(answer: string): boolean;
  apply(value: unknown, answer: string): Applied | Promise<Applied>;
  /** What is left when no attempt worked. */
  broken(answer: string, problem: string): Result | null;
}

const controllers = new Map<ChatMode, AbortController>();

export const MODE_LABEL: Record<ChatMode, string> = { scene: 'Scene', animation: 'Animate', effect: 'Effect', code: 'Code' };

/* ------------------------------------------------------------------ jobs */

const images = (t: Thread) => t.attachments.map((a) => a.part);
const polish = () => useConnect.getState().prefs.polish;
const closed = (kinds: Array<'js' | 'glsl' | 'svg'>) => (answer: string) => !!mainBlock(answer, kinds)?.closed;

function sceneChecks(plan: ScenePlan, request: string, startedIn: string | null): Pick<Job, 'what' | 'checking' | 'check' | 'complete' | 'apply' | 'broken'> {
  return {
    what: 'script',
    checking: 'Running the script and looking at the result',
    complete: closed(['js']),
    check: async (answer, signal) => {
      const block = mainBlock(answer, ['js']);
      return block ? tryScene(plan, block.code, { signal }) : { ok: true, value: null };
    },
    apply: (value) => {
      const v = value as Parameters<typeof commitScene>[0];
      const title = v.plan.script.code ? v.plan.script.name : titleFor(v.code, request);
      const done = commitScene(v, { title, label: v.plan.script.code ? `AI: change ${title}` : `AI scene: ${title}` });
      patchThread('scene', (t) => ({ options: { ...t.options, target: `script:${done.scriptId}` }, known: { ...t.known, [done.scriptId]: v.code } }));
      present(startedIn, done.compId, done.scriptId, `Scene “${title}” is ready`);
      return { result: { type: 'scene', title, frames: v.frames, warnings: v.warnings, ...done }, scriptId: done.scriptId };
    },
    broken: (answer, problem) => {
      const code = mainBlock(answer, ['js'])?.code;
      return code ? { type: 'broken', artifact: 'scene', title: titleFor(code, request), code, problem, compId: plan.isNew ? null : plan.comp.id } : null;
    },
  };
}

/** Open the result, unless the user has moved on to another composition in the meantime. */
function present(startedIn: string | null, compId: string, scriptId: string, message: string) {
  if (useEditor.getState().compId === startedIn || useEditor.getState().compId === compId) showScene(compId, scriptId);
  else ui.toast(message, 'success', { action: { label: 'Show', run: () => showScene(compId, scriptId) }, ms: 12_000 });
}

const EDITED = 'as it is now, after edits by the user';

function sceneJob(t: Thread, request: string): Job {
  const o = t.options;
  const plan = planScene(o.target, o);
  const { script, comp } = plan;
  const notes: string[] = [];
  if (o.length && plan.isNew) notes.push(`The scene lasts ${o.length} seconds.`);
  if (plan.additive) {
    notes.push(
      script.code
        ? 'The composition also has layers that this script does not make. Leave them to the user.'
        : 'The composition already has the layers listed above. Your script adds to them and its layers are drawn on top of them, so do not draw a background and do not repeat what is there.',
    );
  }
  const missing = Object.keys(script.released ?? {}).slice(0, 40);
  if (missing.length) notes.push(`The user took these layers from the script by hand (deleted them, or made them ordinary layers), so what the script makes under these names does not show: ${missing.map((key) => JSON.stringify(key)).join(', ')}.`);
  const seen = t.known[script.id];
  const code = script.code && seen !== script.code ? [{ name: script.name, about: seen ? `the scene script ${EDITED}` : 'the scene script to change', code: script.code }] : [];
  const project = plan.isNew ? withScene(doc.project, comp, script) : doc.project;
  return {
    turn: requestTurn({ request, context: projectContext({ project, compId: comp.id, layers: plan.additive || !script.code }), code, notes, images: images(t), polish: polish() }),
    chips: [script.code ? `changes ${script.name}` : plan.isNew ? 'new composition' : `into ${comp.name}`, `${comp.width}×${comp.height}`, ...(o.length && plan.isNew ? [`${o.length} s`] : [])],
    ...sceneChecks(plan, request, useEditor.getState().compId),
  };
}

function animationJob(t: Thread, request: string): Job {
  const comp = editor.comp();
  if (!comp) throw new Error('Open a composition first.');
  const ctx = scripts.macroContext('AI macro');
  const picked = comp.layers.filter((l) => ctx.selection.includes(l.id));
  return {
    turn: requestTurn({ request, context: projectContext({ project: doc.project, compId: comp.id, selection: ctx.selection, time: ctx.time }), images: images(t) }),
    what: 'script',
    chips: [picked.length ? picked.slice(0, 3).map((l) => l.name).join(', ') + (picked.length > 3 ? ` +${picked.length - 3}` : '') : `${comp.name}, nothing selected`, `at ${Math.round(ctx.time * 100) / 100} s`],
    checking: 'Trying it on a copy of the project',
    complete: closed(['js']),
    check: async (answer, signal) => {
      const block = mainBlock(answer, ['js']);
      return block ? tryMacro(block.code, ctx, signal) : { ok: true, value: null };
    },
    apply: async (value) => {
      const v = value as Parameters<typeof commitMacro>[0];
      const title = titleFor(v.code, request);
      const undo = await commitMacro(v, `AI: ${title}`);
      return { result: { type: 'macro', title, code: v.code, summary: v.summary, undo }, code: v.code };
    },
    broken: (answer, problem) => {
      const code = mainBlock(answer, ['js'])?.code;
      return code ? { type: 'broken', artifact: 'macro', title: titleFor(code, request), code, problem, compId: comp.id } : null;
    },
  };
}

const WANT: Record<Exclude<EffectPlan['want'], 'auto'>, string> = {
  effect: 'Make this an effect (kind: effect).',
  generator: 'Make this a generated picture (kind: generator).',
  system: 'Make this a system of layers (kind: system).',
};

function effectJob(t: Thread, request: string): Job {
  const comp = editor.comp();
  if (!comp) throw new Error('Open a composition first.');
  const selection = useEditor.getState().selection.layers;
  const picked = comp.layers.filter((l) => selection.includes(l.id));
  const want = t.options.effectKind;
  const plan: EffectPlan = { compId: comp.id, layerIds: picked.map((l) => l.id), subject: t.subject, want };
  const startedIn = comp.id;

  // follow-ups work on the code as it is now
  const s = t.subject;
  const code: Array<{ name: string; about: string; code: string }> = [];
  if (s) {
    const id = s.kind === 'system' ? s.scriptId : subjectTab(s);
    const info = tabInfo(doc.project, id);
    const now = info ? tabCode(info) : null;
    if (now && t.known[id] !== now) code.push({ name: s.title, about: `the ${s.kind === 'system' ? 'script' : 'shader'} ${EDITED}`, code: now });
  }
  const names = picked.map((l) => JSON.stringify(l.name)).join(', ');
  const notes = [
    s ? '' : picked.length ? `If you make an effect, it goes on the selected layer${picked.length > 1 ? 's' : ''} ${names}.` : 'No layer is selected: an effect will apply to the whole picture.',
    want === 'auto' || s ? '' : WANT[want],
  ];
  return {
    turn: requestTurn({ request, context: projectContext({ project: doc.project, compId: comp.id, selection, limit: 12_000 }), code, notes, images: images(t), polish: polish() }),
    what: 'shader',
    chips: [s ? `changes ${s.title}` : picked.length ? picked.slice(0, 3).map((l) => l.name).join(', ') + (picked.length > 3 ? ` +${picked.length - 3}` : '') : comp.name],
    checking: 'Compiling and rendering it',
    complete: closed(['glsl', 'js']),
    check: (answer, signal) => tryEffect(answer, request, plan, signal),
    apply: (value) => {
      const v = value as NonNullable<Extract<Awaited<ReturnType<typeof tryEffect>>, { value: unknown }>['value']>;
      if (v.kind === 'system') {
        const done = commitScene(v.scene, { title: v.title, label: `AI effect: ${v.title}` });
        patchThread('effect', (x) => ({ subject: { kind: 'system', title: v.title, scriptId: done.scriptId }, known: { ...x.known, [done.scriptId]: v.scene.code } }));
        present(startedIn, done.compId, done.scriptId, `“${v.title}” is ready`);
        return { result: { type: 'scene', title: v.title, frames: v.scene.frames, warnings: v.scene.warnings, ...done }, scriptId: done.scriptId };
      }
      const undo = commitShader(v, `AI ${v.kind === 'effect' ? 'effect' : 'layer'}: ${v.title}`);
      const layerIds = subjectLayers(v.subject);
      const tab = subjectTab(v.subject);
      patchThread('effect', (x) => ({ subject: v.subject, known: { ...x.known, [tab]: v.code } }));
      if (useEditor.getState().compId === v.subject.compId) {
        editor.selectLayers(layerIds);
        if (v.subject.kind === 'effect' && v.subject.targets.length === 1) editor.select({ effect: v.subject.targets[0] });
      }
      const info = tabInfo(doc.project, tab);
      const count = info?.kind === 'prop' ? Object.keys(v.subject.kind === 'effect' ? (info.layer.effects.find((e) => info.path.includes(e.id))?.params ?? {}) : info.layer.props).filter((k) => new RegExp(`\\b${k}\\b`).test(v.code)).length : 0;
      return { result: { type: 'shader', kind: v.kind, title: v.title, compId: v.subject.compId, layerIds, tab, params: count, frames: v.frames, undo }, code: v.code };
    },
    broken: (answer, problem) => {
      const block = mainBlock(answer, ['glsl', 'js']);
      if (!block) return null;
      const kind = kindOfEffect(block.code, /scene\.create/.test(block.code) ? 'js' : 'glsl');
      return { type: 'broken', artifact: kind === 'system' ? 'scene' : kind, title: titleFor(block.code, request), code: block.code, problem, compId: comp.id };
    },
  };
}

function codeJob(t: Thread, request: string): Job {
  const tab = t.options.attachCode ? useEditor.getState().activeTab : null;
  const info = tab ? tabInfo(doc.project, tab) : null;
  const code: Array<{ name: string; about: string; code: string }> = [];
  const notes: string[] = [];
  if (info) {
    const what = info.kind === 'script' ? `${info.script.kind} script${info.language === 'typescript' ? ', TypeScript' : ''}` : info.kind === 'comp' ? 'the composition as declarative code' : info.kind === 'expr' ? `expression of ${info.path} on the layer ${JSON.stringify(info.layer.name)}` : `GLSL, ${info.path.startsWith('effects.') ? 'effect on a layer' : 'shader layer'}`;
    const now = tabCode(info);
    if (t.known[info.id] !== now) code.push({ name: info.title, about: `${what}, open in the editor`, code: now });
    else notes.push(`The file open in the editor is ${JSON.stringify(info.title)}, unchanged since you last saw it.`);
    const problem = tabProblem(info);
    if (problem) notes.push(`<report>\nRunning ${JSON.stringify(info.title)} failed: ${problem.line ? `line ${problem.line}: ` : ''}${problem.message}\n</report>`);
    patchThread('code', (x) => ({ known: { ...x.known, [info.id]: now } }));
  }
  return {
    turn: requestTurn({ request, context: projectContext({ project: doc.project, compId: useEditor.getState().compId, selection: useEditor.getState().selection.layers, time: editor.time(), limit: 8000 }), code, notes, images: images(t) }),
    what: 'code',
    chips: info ? [info.title] : [],
    checking: 'Trying the code',
    complete: (answer) => codeBlocks(answer).every((b) => b.closed),
    check: (answer, signal) => tryChanges(answer, tab, signal),
    apply: (value) => ({ result: { type: 'changes', changes: value as ReturnType<typeof changesIn> } }),
    // a proposal that fails its test is still worth reading; it can be copied from the answer
    broken: () => null,
  };
}

const JOBS: Record<ChatMode, (t: Thread, request: string) => Job> = { scene: sceneJob, animation: animationJob, effect: effectJob, code: codeJob };

/* ------------------------------------------------------------------ conversation */

/** Send a request (default: what is in the composer). */
export async function send(mode: ChatMode, text = thread(mode).draft): Promise<void> {
  const t = thread(mode);
  const request = text.trim();
  if (t.running || !request) return;
  if (!isReady(choiceFor(mode).provider)) {
    ui.open({ id: 'settings', tab: 'ai' });
    return;
  }
  let job: Job;
  try {
    job = JOBS[mode](t, request);
  } catch (err) {
    ui.toast((err as Error).message, 'warn');
    return;
  }
  patchThread(mode, { attachments: [], ...(text === t.draft ? { draft: '' } : {}) });
  await converse(mode, job, { text: request, attachments: t.attachments });
}

export function stop(mode: ChatMode): void {
  controllers.get(mode)?.abort();
}

export function newChat(mode: ChatMode): void {
  stop(mode);
  resetThread(mode);
}

/** Send the last request again after an error or a stop. */
export async function retry(mode: ChatMode): Promise<void> {
  const t = thread(mode);
  const at = t.entries.map((e) => e.from).lastIndexOf('user');
  const last = t.entries[at];
  if (t.running || last?.from !== 'user') return;
  patchThread(mode, { entries: t.entries.slice(0, at), attachments: last.attachments });
  await send(mode, last.text);
}

/** Let the model look at its scene and improve it. */
export async function refine(entryId: string): Promise<void> {
  const t = thread('scene');
  const entry = t.entries.find((e) => e.id === entryId);
  const r = entry?.from === 'assistant' ? entry.result : null;
  if (t.running || r?.type !== 'scene') return;
  const plan = planScene(`script:${r.scriptId}`);
  if (plan.isNew || !plan.script.code) {
    ui.toast('This scene is no longer in the project', 'warn');
    return;
  }
  if (!isReady(choiceFor('scene').provider)) {
    ui.open({ id: 'settings', tab: 'ai' });
    return;
  }
  const { comp, script } = plan;
  const times = [0.06, 0.25, 0.5, 0.75, 0.96].map((k) => k * comp.duration);
  let turn: ChatMessage;
  try {
    const shots = await renderFrames(doc.project, comp.id, times, 768);
    turn = reviewTurn(await Promise.all(shots.map(async (c, i) => ({ time: times[i], image: (await imageOf(c, 768)).part }))));
  } catch (err) {
    ui.toast('The frames could not be rendered', 'error', { detail: (err as Error).message });
    return;
  }
  if (t.known[script.id] !== script.code) turn = { ...turn, content: [...turn.content, textPart(`<code name="${script.name.replace(/["<>]/g, ' ')}" about="the scene script ${EDITED}">\n${script.code}\n</code>`)] };
  await converse('scene', { turn, chips: [script.name, `${times.length} frames`], ...sceneChecks(plan, script.name, comp.id) }, { text: 'Look at the result and improve it.', attachments: [] });
}

async function converse(mode: ChatMode, job: Job, shown: { text: string; attachments: Attachment[] }): Promise<void> {
  const choice = choiceFor(mode);
  const provider = requireProvider(choice.provider);
  const ac = new AbortController();
  controllers.set(mode, ac);
  const projectId = doc.project.id;
  const t = thread(mode);
  // the first message fixes the system prompt; changing it later would invalidate the conversation
  const system = t.system ?? systemPrompt(mode, { styleGuide: doc.project.ai.styleGuide });
  const reply: ReplyEntry = {
    id: uid('msg'),
    from: 'assistant',
    state: 'working',
    step: `Waiting for ${modelInfo(choice, mode)?.label ?? choice.model}`,
    fixes: [],
    text: '',
    notices: [],
    result: null,
    error: null,
    provider: choice.provider,
    model: choice.model,
    usage: null,
    startedAt: Date.now(),
    ms: 0,
  };
  patchThread(mode, { system, running: true, entries: [...t.entries, { id: uid('msg'), from: 'user', text: shown.text, chips: job.chips, attachments: shown.attachments }, reply] });
  const live = progress(mode, reply.id, job.checking);
  const started = performance.now();
  const finish = (patch: Partial<ReplyEntry>) => {
    live.end();
    patchReply(mode, reply.id, { step: '', ms: performance.now() - started, ...patch });
  };
  const log = (status: AIHistoryEntry['status'], extra: Partial<AIHistoryEntry> = {}) =>
    remember({ id: uid('ai'), task: mode, provider: choice.provider, model: extra.model ?? choice.model, prompt: shown.text, createdAt: new Date().toISOString(), status, ...extra });
  try {
    const r = await runWorkflow<unknown>({
      provider,
      ctx: contextFor(choice.provider),
      model: choice.model,
      effort: effortFor(mode),
      system,
      messages: [...t.messages, job.turn],
      what: job.what,
      check: (answer) => job.check(answer, ac.signal),
      complete: job.complete,
      signal: ac.signal,
      onEvent: live.event,
    });
    if (doc.project.id !== projectId) return;
    const done = r.value === null ? { result: null } : await job.apply(r.value, r.text);
    patchThread(mode, { messages: r.messages });
    finish({ state: 'done', text: r.text, result: done.result, usage: r.usage, model: r.model });
    log('ok', { model: r.model, summary: proseOf(r.text).slice(0, 400), scriptId: (done as Applied).scriptId, code: (done as Applied).code });
  } catch (err) {
    if (doc.project.id !== projectId) return;
    if (isAbort(err) || ac.signal.aborted) {
      // the exchange is dropped: the conversation continues from the last answer that worked
      finish({ state: 'stopped' });
      patchThread(mode, (x) => (x.draft ? {} : { draft: shown.text, attachments: shown.attachments }));
      log('cancelled');
    } else if (err instanceof WorkflowError) {
      patchThread(mode, { messages: err.messages });
      finish({ state: 'failed', text: err.answer, usage: err.usage, result: job.broken(err.answer, err.message), error: { kind: err.kind, message: err.message } });
      log('error', { summary: err.message, code: mainBlock(err.answer, ['js', 'glsl'])?.code });
    } else {
      const e = toAIError(choice.provider, err);
      finish({ state: 'failed', error: { kind: e.kind, message: e.message } });
      ui.log('error', e.info.requestId ? `${e.message} (request ${e.info.requestId})` : e.message, 'ai');
      log('error', { summary: e.message });
    }
  } finally {
    live.end();
    if (controllers.get(mode) === ac) controllers.delete(mode);
    if (doc.project.id === projectId) patchThread(mode, { running: false });
  }
}

const PAINT_MS = 60;

/** Turns workflow events into what the panel shows, at a pace React can follow. */
function progress(mode: ChatMode, id: string, checking: string) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let next: Partial<ReplyEntry> = {};
  let fixes: string[] = [];
  let notices: string[] = [];
  let over = false;
  const flush = () => {
    timer = null;
    if (over) return;
    patchReply(mode, id, next);
    next = {};
  };
  const show = (patch: Partial<ReplyEntry>, now = false) => {
    if (over) return;
    next = { ...next, ...patch };
    if (now) {
      if (timer) clearTimeout(timer);
      flush();
    } else timer ??= setTimeout(flush, PAINT_MS);
  };
  return {
    event: (e: WorkflowEvent) => {
      if (e.type === 'text') show({ text: e.text, step: 'Writing' });
      else if (e.type === 'thinking') show({ step: e.text.replace(/\s+/g, ' ').trim().slice(0, 140) || 'Thinking' });
      else if (e.type === 'notice') show({ notices: (notices = [...notices, e.text]) });
      else if (e.type === 'attempt' && e.attempt > 1) show({ text: '', step: 'Asking for a correction' }, true);
      else if (e.type === 'checking') show({ step: checking }, true);
      else if (e.type === 'repair') show({ fixes: (fixes = [...fixes, e.label]) }, true);
    },
    end: () => {
      over = true;
      if (timer) clearTimeout(timer);
    },
  };
}

/* ------------------------------------------------------------------ history */

const HISTORY = 200;
const WITH_CODE = 60;

/** Keep a request in the project. Old entries lose their code first, then disappear. */
export function remember(entry: AIHistoryEntry): void {
  doc.updateAI((ai) => {
    ai.history.push(JSON.parse(JSON.stringify(entry)) as AIHistoryEntry);
    if (ai.history.length > HISTORY) ai.history.splice(0, ai.history.length - HISTORY);
    for (const h of ai.history.slice(0, -WITH_CODE)) delete h.code;
  });
}

/** Add up what a conversation has used. */
export function threadUsage(t: Thread): Usage {
  return t.entries.reduce<Usage>((a, e) => (e.from === 'assistant' && e.usage ? { input: a.input + e.usage.input, output: a.output + e.usage.output } : a), { input: 0, output: 0 });
}

/* ------------------------------------------------------------------ results */

/** Put code that failed its test into the project anyway, to be fixed by hand. */
export function openBroken(mode: ChatMode, entryId: string): void {
  const e = thread(mode).entries.find((x) => x.id === entryId);
  const r = e?.from === 'assistant' ? e.result : null;
  if (r?.type !== 'broken') return;
  const comp = doc.project.compositions.find((c) => c.id === r.compId) ?? editor.comp();
  if (r.artifact === 'macro') A.newScript('macro', { name: r.title, code: r.code, origin: 'ai' });
  else if (r.artifact === 'scene') A.newScript('scene', { name: r.title, code: r.code, origin: 'ai', live: false, compositionId: comp?.id });
  else {
    const layerId =
      r.artifact === 'generator'
        ? A.addLayer('shader', { name: r.title, compId: comp?.id, props: { code: r.code } })
        : A.addLayer('adjustment', { name: r.title, compId: comp?.id });
    if (layerId && r.artifact === 'effect') {
      const fx = A.addEffect('customShader', [layerId]);
      if (fx) A.setShaderCode(layerId, `effects.${fx}.code`, r.code, 'Add shader');
      if (fx) editor.openTab(`prop:${layerId}|effects.${fx}.code`);
    } else if (layerId) editor.openTab(`prop:${layerId}|props.code`);
  }
  patchReply(mode, entryId, { result: { ...r, opened: true } });
}

/** Ask from elsewhere in the app: opens the mode, optionally sends straight away. */
export async function ask(mode: ChatMode, text: string, opts: { send?: boolean } = {}): Promise<void> {
  if (opts.send && isReady(choiceFor(mode).provider)) await send(mode, text);
  else patchThread(mode, { draft: text });
}

/** Follow-ups start something new instead of changing the last result. */
export function detach(mode: ChatMode): void {
  if (mode === 'effect') patchThread(mode, { subject: null });
  else setOptions(mode, { target: 'auto' });
}

let openProject = doc.project.id;
useDoc.subscribe((s) => {
  if (s.project.id === openProject) return;
  openProject = s.project.id;
  for (const c of controllers.values()) c.abort();
  controllers.clear();
  resetAllThreads();
});

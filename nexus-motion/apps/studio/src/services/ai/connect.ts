/**
 * Connections to AI services: which credentials are available (never their values), which
 * models an account offers, and which service handles which task.
 */
import { create } from 'zustand';
import {
  CODE_TASKS,
  CREDENTIALS,
  credentialSpec,
  defaultModel,
  getProvider,
  hostOf,
  providersFor,
  requireProvider,
  toAIError,
  type AIProvider,
  type AITask,
  type Effort,
  type ModelInfo,
  type ProviderContext,
} from '@nexus/ai';
import { platform, type SecretStatus } from '../../platform';
import { doc, useDoc } from '../../state/doc';

export interface ModelList {
  state: 'loading' | 'ready' | 'error';
  models: ModelInfo[];
  error?: string;
}

export interface CompatibleEndpoint {
  baseUrl: string;
  model: string;
  /** The address comes from NEXUS_COMPATIBLE_BASE_URL. */
  fromEnv: boolean;
}

export type Choice = { provider: string; model: string };

/** Personal defaults, kept with the app settings (a project can override the choices). */
export interface AIPrefs {
  routing: Partial<Record<AITask, Choice>>;
  effort: Partial<Record<AITask, Effort>>;
  /** Ask for more refined visuals. */
  polish: boolean;
  /** One model choice for scenes, animation, effects and code. */
  shared: boolean;
}

interface ConnectState {
  /** Credential source by provider id; null: none. Undefined until checked. */
  keys: Record<string, SecretStatus['source'] | undefined>;
  compatible: CompatibleEndpoint;
  models: Record<string, ModelList | undefined>;
  prefs: AIPrefs;
}

export const useConnect = create<ConnectState>(() => ({
  keys: {},
  compatible: { baseUrl: '', model: '', fromEnv: false },
  models: {},
  prefs: { routing: {}, effort: {}, polish: true, shared: true },
}));

const get = useConnect.getState;
const set = useConnect.setState;

/** Load saved settings and look for credentials. Called once at startup. */
export async function initConnections(): Promise<void> {
  const [prefs, saved] = await Promise.all([platform.getSetting<Partial<AIPrefs>>('ai.prefs'), platform.getSetting<{ baseUrl?: string; model?: string }>('ai.compatible')]);
  set((s) => ({ prefs: { ...s.prefs, ...prefs, routing: prefs?.routing ?? {}, effort: prefs?.effort ?? {} } }));
  await applyEndpoint({ baseUrl: saved?.baseUrl ?? '', model: saved?.model ?? '' }).catch(() => {});
  await refreshKeys();
}

async function applyEndpoint(v: { baseUrl: string; model: string }) {
  const env = v.baseUrl ? null : await platform.compatibleBaseUrl().catch(() => null);
  const baseUrl = v.baseUrl || env || '';
  const host = baseUrl ? hostOf(baseUrl) : null;
  await platform.setCompatibleHosts(host ? [host] : []);
  set({ compatible: { baseUrl: host ? baseUrl : '', model: v.model, fromEnv: !!env } });
}

/** Save the address of an OpenAI-compatible server. Returns a message when it is not usable. */
export async function saveCompatible(v: { baseUrl: string; model: string }): Promise<string | null> {
  const baseUrl = v.baseUrl.trim();
  if (baseUrl && !hostOf(baseUrl)) return 'Use an https:// address, or http:// for a server on this computer or your local network.';
  try {
    await applyEndpoint({ baseUrl, model: v.model.trim() });
  } catch (err) {
    set({ compatible: { baseUrl: '', model: v.model.trim(), fromEnv: false } });
    return (err as Error).message;
  }
  await platform.setSetting('ai.compatible', { baseUrl, model: v.model.trim() });
  set((s) => ({ models: { ...s.models, compatible: undefined } }));
  // on the desktop a key belongs to the server it was entered for
  await refreshKeys();
  return null;
}

export async function refreshKeys(): Promise<void> {
  const status = await platform.secretStatus(CREDENTIALS.map((c) => c.envVar));
  set({ keys: Object.fromEntries(CREDENTIALS.map((c) => [c.provider, status.find((s) => s.name === c.envVar)?.source ?? null])) });
}

export async function saveKey(provider: string, value: string): Promise<void> {
  const spec = credentialSpec(provider);
  if (!spec) return;
  if (value.trim()) await platform.setSecret(spec.envVar, value.trim());
  else await platform.deleteSecret(spec.envVar);
  set((s) => ({ models: { ...s.models, [provider]: undefined } }));
  await refreshKeys();
}

/** Can this service be used right now? */
export function isReady(provider: string, s: ConnectState = get()): boolean {
  if (provider === 'compatible') return !!s.compatible.baseUrl;
  return credentialSpec(provider) ? !!s.keys[provider] : !!getProvider(provider);
}

/** What an adapter gets: requests go through the platform, which adds the credential. */
export function contextFor(provider: string): ProviderContext {
  return {
    fetch: platform.providerFetch(provider),
    download: (url, signal) => platform.providerDownload(provider, url, signal),
    baseUrl: provider === 'compatible' ? get().compatible.baseUrl || undefined : undefined,
  };
}

/* ------------------------------------------------------------------ models */

export async function loadModels(provider: string, force = false): Promise<void> {
  const p = getProvider(provider);
  const cur = get().models[provider];
  if (!p?.listModels || !isReady(provider) || (cur && cur.state !== 'error' && !force) || cur?.state === 'loading') return;
  set((s) => ({ models: { ...s.models, [provider]: { state: 'loading', models: cur?.models ?? [] } } }));
  let next: ModelList;
  try {
    next = { state: 'ready', models: await p.listModels(contextFor(provider)) };
  } catch (err) {
    next = { state: 'error', models: cur?.models ?? [], error: toAIError(provider, err).message };
  }
  set((s) => ({ models: { ...s.models, [provider]: next } }));
}

/** Models for a task: the suggestions first, then everything else the account offers. */
export function modelsFor(p: AIProvider, task: AITask, s: ConnectState = get()): { suggested: ModelInfo[]; more: ModelInfo[] } {
  const live = s.models[p.id]?.models.filter((m) => m.tasks.includes(task)) ?? [];
  const byId = new Map(live.map((m) => [m.id, m]));
  let suggested = p.models.filter((m) => m.tasks.includes(task));
  // a loaded list knows better than the built-in one which models exist
  if (live.length && suggested.some((m) => byId.has(m.id))) suggested = suggested.filter((m) => byId.has(m.id)).map((m) => ({ ...m, ...byId.get(m.id)!, label: m.label, hint: m.hint ?? byId.get(m.id)!.hint }));
  if (p.id === 'compatible' && s.compatible.model && task !== 'image') {
    const m = s.compatible.model;
    suggested = [byId.get(m) ?? { id: m, label: m, tasks: [task], vision: true }];
  }
  const shown = new Set(suggested.map((m) => m.id));
  return { suggested, more: live.filter((m) => !shown.has(m.id)) };
}

export function modelInfo(c: Choice, task: AITask, s: ConnectState = get()): ModelInfo | undefined {
  const p = getProvider(c.provider);
  if (!p) return undefined;
  const { suggested, more } = modelsFor(p, task, s);
  return suggested.find((m) => m.id === c.model) ?? more.find((m) => m.id === c.model);
}

/* ------------------------------------------------------------------ routing */

const firstModel = (p: AIProvider, task: AITask, s: ConnectState): string => {
  const { suggested, more } = modelsFor(p, task, s);
  return suggested[0]?.id ?? more[0]?.id ?? defaultModel(p, task);
};

const usable = (c: Choice | undefined, task: AITask): c is Choice => !!c && !!getProvider(c.provider)?.tasks.includes(task);

/**
 * Service and model for a task: what the project says, else the personal default, else the
 * first service that is ready.
 */
export function choiceFor(task: AITask, s: ConnectState = get(), project = doc.project): Choice {
  const own = project.ai.routing[task];
  if (usable(own, task)) return own.model ? own : { provider: own.provider, model: firstModel(requireProvider(own.provider), task, s) };
  const pref = s.prefs.routing[task];
  if (usable(pref, task) && isReady(pref.provider, s)) return pref.model ? pref : { provider: pref.provider, model: firstModel(requireProvider(pref.provider), task, s) };
  const candidates = providersFor(task);
  const p = candidates.find((x) => isReady(x.id, s)) ?? candidates[0];
  return p ? { provider: p.id, model: firstModel(p, task, s) } : { provider: '', model: '' };
}

/** React hook version of `choiceFor`. */
export function useChoice(task: AITask): Choice {
  const s = useConnect();
  const project = useDoc((d) => d.project);
  return choiceFor(task, s, project);
}

export function choose(task: AITask, c: Choice): void {
  const prefs = get().prefs;
  const tasks = prefs.shared && CODE_TASKS.includes(task) ? CODE_TASKS : [task];
  const patch = Object.fromEntries(tasks.map((t) => [t, c]));
  doc.updateAI((ai) => void Object.assign(ai.routing, patch));
  savePrefs({ routing: { ...prefs.routing, ...patch } });
}

export function savePrefs(patch: Partial<AIPrefs>): void {
  const prefs = { ...get().prefs, ...patch };
  set({ prefs });
  void platform.setSetting('ai.prefs', prefs);
}

export const effortFor = (task: AITask): Effort => get().prefs.effort[task] ?? 'medium';

/** All services, ready ones first. */
export const servicesFor = (task: AITask, s: ConnectState = get()): AIProvider[] => [...providersFor(task)].sort((a, b) => Number(isReady(b.id, s)) - Number(isReady(a.id, s)));

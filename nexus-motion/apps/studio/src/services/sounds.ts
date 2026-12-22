/**
 * Listens to the files of the project in the background: tempo, beats, and how loud it is
 * at every moment. What is found stays with the file (Asset.sound), where scripts,
 * expressions and the timeline find it.
 */
import { listenTo } from '@nexus/engine';
import type { Asset, Project, SoundFacts } from '@nexus/core';
import { expressionSites } from '@nexus/scripting';
import { platform } from '../platform';
import { doc, useDoc } from '../state/doc';
import { ui } from '../state/ui';

export const canSound = (a: Asset): boolean => a.kind === 'audio' || (a.kind === 'video' && !!a.hasAudio);

/** By file; null when there was nothing to hear. */
const known = new Map<string, SoundFacts | null>();
const queue: Asset[] = [];
let current: { asset: Asset; stop: AbortController; done: Promise<void> } | null = null;
let seen: Asset[] | null = null;

const inProject = (uri: string) => doc.project.assets.some((a) => a.uri === uri);

/** Look for files that nobody has listened to. */
function look(): void {
  const { assets } = doc.project;
  if (assets === seen) return;
  seen = assets;
  if (current && !inProject(current.asset.uri)) current.stop.abort();
  for (const a of assets) {
    if (!canSound(a)) continue;
    if (a.sound) known.set(a.uri, a.sound);
    else if (known.has(a.uri)) {
      const sound = known.get(a.uri);
      // an older state without it came back, for example a saved version
      if (sound) return doc.learn(a.uri, { sound });
    } else if (current?.asset.uri !== a.uri && !queue.some((q) => q.uri === a.uri)) queue.push(a);
  }
  next();
}

function next(): void {
  if (current) return;
  const asset = queue.shift();
  if (!asset) return;
  if (!inProject(asset.uri)) return next();
  const stop = new AbortController();
  const done = listen(asset, stop.signal).finally(() => {
    current = null;
    next();
  });
  current = { asset, stop, done };
}

async function listen(asset: Asset, signal: AbortSignal): Promise<void> {
  try {
    const sound = await listenTo(await platform.assetUrl(asset), asset.kind === 'video', signal);
    known.set(asset.uri, sound);
    if (sound) doc.learn(asset.uri, { sound });
    else ui.log('warn', `${asset.name}: the sound could not be read, so scripts and expressions cannot follow it`, 'project');
  } catch (err) {
    if (signal.aborted) return;
    known.set(asset.uri, null);
    ui.log('warn', `${asset.name}: ${(err as Error).message}`, 'project');
  }
}

export const sounds = {
  start(): void {
    useDoc.subscribe(look);
    look();
  },

  /**
   * The project with everything that is known about its sounds. Waits for the rest when it
   * is needed: by this code, or else by the expressions of the project.
   */
  async complete(project: Project, code: string[] = project.compositions.flatMap((c) => expressionSites(c).map((s) => s.code))): Promise<Project> {
    look();
    if (current && code.some((c) => /\baudio\b/.test(c))) {
      while (current) {
        ui.status(`Listening to ${current.asset.name}…`);
        await current.done;
      }
      ui.status('Ready');
    }
    if (!project.assets.some((a) => !a.sound && known.get(a.uri))) return project;
    return { ...project, assets: project.assets.map((a) => (a.sound ? a : { ...a, sound: known.get(a.uri) ?? undefined })) };
  },
};

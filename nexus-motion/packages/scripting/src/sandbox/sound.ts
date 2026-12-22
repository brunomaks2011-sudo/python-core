/** audio(): what can be heard of a file or in a layer, for scripts, macros and expressions. */
import { readSound, soundPlace, type Asset, type Layer, type Project, type Sound } from '@nexus/core';

export interface FoundSound {
  sound: Sound;
  file: Asset;
}

const canSound = (a: Asset | undefined): a is Asset => !!a && (a.kind === 'audio' || (a.kind === 'video' && a.hasAudio !== false));

/** The file that is heard in a layer. */
function fileOf(project: Project, layer: Layer): Asset | undefined {
  const file = layer.type === 'audio' || layer.type === 'video' ? project.assets.find((a) => a.id === layer.source?.assetId) : undefined;
  return canSound(file) ? file : undefined;
}

/** What is heard of a file in these layers: times of the composition. */
const heardIn = (file: Asset, layers: readonly Layer[]): FoundSound => ({ sound: readSound(file, layers.map(soundPlace)), file });

/** The sound of one layer, or a message when it has none. */
export function layerSound(project: Project, layer: Layer): FoundSound | string {
  const file = fileOf(project, layer);
  return file ? heardIn(file, [layer]) : `The layer "${layer.name}" has no sound`;
}

/**
 * The sound of a layer or a file by name, or without a name of the first layer that has one
 * (music and speech go before videos). Several layers that play the same file, such as the
 * parts of a split one, count together. A file that no layer plays has its own times.
 * Returns a message when there is no such sound.
 */
export function findSound(project: Project, layers: readonly Layer[], what: unknown): FoundSound | string {
  const playing = (file: Asset, among: readonly Layer[]) => among.filter((l) => fileOf(project, l) === file);
  if (what === undefined || what === null) {
    const first = layers.find((l) => l.type === 'audio' && fileOf(project, l)) ?? layers.find((l) => fileOf(project, l));
    if (!first) return 'audio(): no layer of this composition has sound. Name a file: audio("music.mp3")';
    const file = fileOf(project, first)!;
    return heardIn(file, playing(file, layers));
  }
  const named = layers.filter((l) => l.name === what || l.id === what);
  for (const layer of named) {
    const file = fileOf(project, layer);
    if (file) return heardIn(file, playing(file, named));
  }
  const files = project.assets.filter(canSound);
  const file = files.find((a) => a.id === what || a.name === what) ?? files.find((a) => a.name.replace(/\.[^.]+$/, '') === what);
  if (file) {
    const players = playing(file, layers);
    return players.length ? heardIn(file, players) : { sound: readSound(file), file };
  }
  if (named.length || project.assets.some((a) => a.id === what || a.name === what)) return `audio(): "${String(what)}" has no sound`;
  return `audio(): there is no layer or file "${String(what)}"${files.length ? `. Files with sound: ${files.map((a) => a.name).join(', ')}` : '. Import a sound in the Project panel first'}`;
}

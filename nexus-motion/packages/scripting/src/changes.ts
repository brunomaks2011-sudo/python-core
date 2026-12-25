/**
 * The project on its way to a worker that has an earlier state of it.
 *
 * Projects are never changed in place, so what is still the same object is still the same
 * thing. Of that, only the id goes over: one changed layer among a thousand is one layer to copy.
 */
import type { Asset, Composition, Layer, Project } from '@nexus/core';

type Entry<T> = string | T;

export interface ProjectChanges {
  project: Omit<Project, 'assets' | 'compositions'>;
  assets: Entry<Asset>[];
  compositions: Entry<{ composition: Omit<Composition, 'layers'>; layers: Entry<Layer>[] }>[];
}

const byId = <T extends { id: string }>(list: T[] | undefined) => new Map(list?.map((x) => [x.id, x]));

/** Thumbnails, AI history, the render queue and carried plugins are not needed in the sandbox. */
export function forSandbox(project: Omit<Project, 'assets' | 'compositions'>): typeof project {
  return { ...project, ai: { routing: {}, history: [] }, renderQueue: [], plugins: {} };
}
export const assetForSandbox = ({ thumbnail: _t, ai: _ai, ...asset }: Asset): Asset => asset;

/** What a worker has to know that has `before`. */
export function changesSince(before: Project | null, now: Project): ProjectChanges {
  const { assets, compositions, ...project } = now;
  const oldAssets = byId(before?.assets);
  const oldCompositions = byId(before?.compositions);
  return {
    project: forSandbox(project),
    assets: assets.map((a) => (oldAssets.get(a.id) === a ? a.id : assetForSandbox(a))),
    compositions: compositions.map((c) => {
      const old = oldCompositions.get(c.id);
      if (old === c) return c.id;
      const oldLayers = byId(old?.layers);
      const { layers, ...composition } = c;
      return { composition, layers: layers.map((l) => (oldLayers.get(l.id) === l ? l.id : l)) };
    }),
  };
}

/** The new state, made of `before` and what has changed since. */
export function withChanges(before: Project | null, { project, assets, compositions }: ProjectChanges): Project {
  const find = <T extends { id: string }>(list: T[] | undefined) => {
    const known = byId(list);
    return (id: string): T => {
      const found = known.get(id);
      if (!found) throw new Error(`The sandbox does not know ${id}`);
      return found;
    };
  };
  const oldAsset = find(before?.assets);
  const oldComposition = find(before?.compositions);
  return {
    ...project,
    assets: assets.map((a) => (typeof a === 'string' ? oldAsset(a) : a)),
    compositions: compositions.map((c) => {
      if (typeof c === 'string') return oldComposition(c);
      const oldLayer = find(before?.compositions.find((x) => x.id === c.composition.id)?.layers);
      return { ...c.composition, layers: c.layers.map((l) => (typeof l === 'string' ? oldLayer(l) : l)) };
    }),
  };
}

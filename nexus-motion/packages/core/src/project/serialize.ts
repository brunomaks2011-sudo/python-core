/**
 * Reading and writing projects.
 *
 * The native format is a UTF-8 JSON document (`*.nexus`), described in docs/PROJECT_FORMAT.md.
 * Media files are referenced, or part of it as data: addresses when it has to travel alone.
 */
import { nowIso } from '../model/ids';
import { PROJECT_FORMAT, PROJECT_VERSION, type Project } from '../model/types';
import { isObj, repairProject } from './repair';

export const PROJECT_EXTENSION = '.nexus';
export const PROJECT_MIME = 'application/x-nexus-motion+json';

/** Pure serialization; callers that save set `modifiedAt` themselves (see touchProject). */
export function serializeProject(project: Project, pretty = true): string {
  return JSON.stringify(project, null, pretty ? 2 : undefined);
}

/** Copy of a project stamped with the current modification time. */
export function touchProject(project: Project): Project {
  return { ...project, modifiedAt: nowIso() };
}

export class ProjectFormatError extends Error {}

export function parseProject(text: string): Project {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (e) {
    throw new ProjectFormatError(`Not a valid NEXUS MOTION project (JSON error: ${(e as Error).message})`);
  }
  return migrateProject(data);
}

/** A project from data of any origin: older versions are brought up to date, damage is repaired. */
export function migrateProject(data: unknown): Project {
  if (!isObj(data)) throw new ProjectFormatError('Project file is empty or not an object');
  if (data.format !== undefined && data.format !== PROJECT_FORMAT) throw new ProjectFormatError(`Unsupported format "${String(data.format)}"`);
  if (data.format === undefined && !Array.isArray(data.compositions)) throw new ProjectFormatError('This file is not a NEXUS MOTION project');
  const version = typeof data.version === 'number' ? data.version : 1;
  if (version > PROJECT_VERSION) throw new ProjectFormatError(`Project was saved by a newer version of NEXUS MOTION (format v${version}).`);
  const p = data as unknown as Project;
  p.format = PROJECT_FORMAT;
  p.version = PROJECT_VERSION;
  return repairProject(p);
}

/** Collect asset ids actually used by the project (for "collect files" / cleanup). */
export function usedAssetIds(project: Project): Set<string> {
  const used = new Set<string>();
  for (const c of project.compositions)
    for (const l of c.layers) {
      if (l.source?.assetId) used.add(l.source.assetId);
      for (const o of l.objects ?? []) {
        if (o.assetId) used.add(o.assetId);
        const a = o.props.asset?.value;
        if (typeof a === 'string' && a) used.add(a);
        const m = o.props.map?.value;
        if (typeof m === 'string' && m) used.add(m);
      }
      for (const e of l.effects) {
        const m = e.params.map?.value;
        if (typeof m === 'string' && m) used.add(m);
      }
    }
  return used;
}

/**
 * Browser implementation of the platform: projects, versions, recovery data and asset
 * bytes live in IndexedDB; output is downloaded. API keys stay in memory for the session,
 * or in the environment of the local server that serves the page.
 */
import { migrateProject, parseProject, serializeProject, uid, versionsToDrop, type Asset, type Project } from '@nexus/core';
import { CREDENTIALS, localServerOf, WebAccess } from '@nexus/ai';
import { REMOTE_FILE } from './assetUrl';
import { idb } from './idb';
import type { ImportedFile, Platform, ProviderFetch, SaveResult, SecretStatus, StoredProjectInfo, VersionInfo } from './types';

interface ProjectRecord extends StoredProjectInfo {
  json: string;
}

interface VersionRecord {
  key: string;
  projectId: string;
  id: string;
  label: string;
  createdAt: string;
  json: string;
}

const MB = 1024 * 1024;
/** Media in an exported project file; a text cannot be of any length in a browser. */
const MAX_EMBEDDED = { each: 64 * MB, together: 256 * MB };

function download(data: Blob, name: string) {
  const url = URL.createObjectURL(data);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function pick(accept: string, multiple = true): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.multiple = multiple;
    input.style.display = 'none';
    let done = false;
    const finish = (files: File[]) => {
      if (done) return;
      done = true;
      input.remove();
      resolve(files);
    };
    input.onchange = () => finish([...(input.files ?? [])]);
    input.addEventListener('cancel', () => finish([]));
    document.body.appendChild(input);
    input.click();
  });
}

/**
 * Remove media that nothing refers to: of projects that were deleted or never saved, and
 * files that were taken out of all versions of their project.
 */
async function removeStrayMedia(): Promise<void> {
  const stored = await idb.keys('blobs');
  if (!stored.length) return;
  const used = new Set<string>();
  const look = ({ json }: { json?: string }) => {
    for (const [, id] of (json ?? '').matchAll(/"idb:\/\/([^"]+)"/g)) used.add(id);
  };
  for (const name of ['projects', 'versions', 'kv'] as const) await idb.each(name, look);
  for (const id of stored) if (!used.has(String(id))) await idb.delete('blobs', id);
}

/**
 * Windows of the studio share their storage. The first one tidies it up; while another one is
 * open that must not happen, because its project may not be saved yet.
 */
async function joinWindows(): Promise<void> {
  const locks = globalThis.navigator?.locks;
  if (!locks) return;
  await locks.request('nexus-studio', { ifAvailable: true }, (first) => (first ? removeStrayMedia() : undefined)).catch(() => {});
  await new Promise<void>((joined) => {
    // held until the window is closed
    void locks.request('nexus-studio', { mode: 'shared' }, () => (joined(), new Promise(() => {}))).catch(() => joined());
  });
}

export class WebPlatform implements Platform {
  readonly kind = 'web' as const;
  readonly storageLabel = 'this browser (IndexedDB)';
  private readonly joined = joinWindows();
  readonly ffmpeg = null;
  private blobUrls = new Map<string, Promise<string>>();
  /** Holds session-only keys: never persisted, never part of a project. */
  private readonly ai = new WebAccess({ server: localServerOf(location) });

  /* ------------------------------------------------------------ projects */

  async recentProjects(): Promise<StoredProjectInfo[]> {
    const all = await idb.all<ProjectRecord>('projects');
    return all
      .map(({ json: _json, ...info }) => info)
      .sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
  }

  async loadProject(id: string) {
    const rec = await idb.get<ProjectRecord>('projects', id);
    if (!rec) return null;
    return { project: parseProject(rec.json), id };
  }

  async saveProject(project: Project, opts: { id?: string | null; saveAs?: boolean; name?: string; thumbnail?: string }): Promise<SaveResult | null> {
    // a project that was opened from a file may be an older copy of one that is stored here
    const taken = async () => !!(await idb.get('projects', project.id));
    const id = opts.saveAs || (!opts.id && (await taken())) ? uid('prj') : (opts.id ?? project.id);
    const name = opts.name?.trim() || project.name;
    const toSave = { ...project, id, name, modifiedAt: new Date().toISOString() };
    const rec: ProjectRecord = { id, name, modifiedAt: toSave.modifiedAt, thumbnail: opts.thumbnail, json: serializeProject(toSave, false) };
    await idb.put('projects', rec);
    return { id, name };
  }

  async openProjectFile() {
    const [file] = await pick('.nexus,.json,application/json', false);
    return file ? this.readProjectFile(file) : null;
  }

  async readProjectFile(file: File) {
    const project = parseProject(await file.text());
    return { project, id: project.id };
  }

  async deleteProject(id: string): Promise<void> {
    await idb.delete('projects', id);
    for (const v of await idb.byIndex<VersionRecord>('versions', 'projectId', id)) await idb.delete('versions', v.key);
  }

  async exportProjectFile(project: Project): Promise<{ name: string; left: string[] }> {
    // embed idb:// assets so the file is self-contained
    const copy: Project = JSON.parse(JSON.stringify(project));
    const left: string[] = [];
    let room = MAX_EMBEDDED.together;
    for (const a of copy.assets) {
      if (!a.uri.startsWith('idb://')) continue;
      const blob = await idb.get<Blob>('blobs', a.uri.slice(6));
      if (blob && blob.size <= Math.min(room, MAX_EMBEDDED.each)) {
        a.uri = await blobToDataUrl(blob);
        room -= blob.size;
      } else left.push(a.name);
    }
    const name = `${safeName(project.name)}.nexus`;
    download(new Blob([serializeProject(copy)], { type: 'application/json' }), name);
    return { name, left };
  }

  /* ------------------------------------------------------------ recovery + versions */

  async writeRecovery(project: Project, meta: { id?: string | null }): Promise<void> {
    await idb.put('kv', { json: serializeProject(project, false), savedAt: new Date().toISOString(), id: meta.id ?? null }, 'recovery');
  }

  async readRecovery() {
    const rec = await idb.get<{ json: string; savedAt: string; id: string | null }>('kv', 'recovery');
    if (!rec) return null;
    try {
      return { project: parseProject(rec.json), savedAt: rec.savedAt, id: rec.id };
    } catch {
      return null;
    }
  }

  async clearRecovery(): Promise<void> {
    await idb.delete('kv', 'recovery');
  }

  async saveVersion(projectId: string, project: Project, label: string): Promise<void> {
    const id = uid('ver');
    await idb.put('versions', { key: `${projectId}:${id}`, projectId, id, label, createdAt: new Date().toISOString(), json: serializeProject(project, false) } satisfies VersionRecord);
    for (const old of versionsToDrop(await idb.byIndex<VersionRecord>('versions', 'projectId', projectId))) await idb.delete('versions', old.key);
  }

  async listVersions(projectId: string): Promise<VersionInfo[]> {
    const all = await idb.byIndex<VersionRecord>('versions', 'projectId', projectId);
    return all.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((v) => ({ id: v.id, label: v.label, createdAt: v.createdAt, bytes: v.json.length }));
  }

  async loadVersion(projectId: string, versionId: string): Promise<Project | null> {
    const v = await idb.get<VersionRecord>('versions', `${projectId}:${versionId}`);
    return v ? migrateProject(JSON.parse(v.json)) : null;
  }

  /* ------------------------------------------------------------ assets */

  pickFiles(accept: string, multiple = true): Promise<File[]> {
    return pick(accept, multiple);
  }

  async importFile(file: File): Promise<ImportedFile> {
    const { uri, bytes } = await this.storeBytes(file.name, file, file.type);
    return { name: file.name, mime: file.type, bytes, uri, previewUrl: await this.resolveUri(uri), file };
  }

  async storeBytes(_name: string, data: Blob, mime: string): Promise<{ uri: string; bytes: number }> {
    await this.joined;
    const id = uid('blob', 16);
    const blob = data.type === mime || !mime ? data : new Blob([data], { type: mime });
    await idb.put('blobs', blob, id);
    return { uri: `idb://${id}`, bytes: blob.size };
  }

  private resolveUri(uri: string): Promise<string> {
    let p = this.blobUrls.get(uri);
    if (!p) {
      p = idb.get<Blob>('blobs', uri.slice(6)).then((blob) => {
        if (!blob) throw new Error('Asset data is missing from this browser storage');
        return URL.createObjectURL(blob);
      });
      p.catch(() => this.blobUrls.delete(uri));
      this.blobUrls.set(uri, p);
    }
    return p;
  }

  assetUrl(asset: Asset): string | Promise<string> {
    if (asset.uri.startsWith('idb://')) return this.resolveUri(asset.uri);
    if (/^(data|blob):/.test(asset.uri)) return asset.uri;
    // a project must not be able to call other computers
    throw new Error(/^https?:/.test(asset.uri) ? REMOTE_FILE : 'This file is on the computer where the project was saved. Import it again, or open the project in the desktop app');
  }

  /* ------------------------------------------------------------ export */

  async saveOutput(data: Uint8Array | Blob, suggestedName: string, mime: string): Promise<string | null> {
    const blob = data instanceof Blob ? data : new Blob([data as BlobPart], { type: mime });
    download(blob, suggestedName);
    return suggestedName;
  }

  /* ------------------------------------------------------------ secrets */

  async secretStatus(names: string[]): Promise<SecretStatus[]> {
    await this.ai.server(true);
    return Promise.all(
      names.map(async (name) => {
        const spec = CREDENTIALS.find((c) => c.envVar === name);
        const source = spec ? await this.ai.source(spec.provider) : null;
        return { name, set: !!source, source };
      }),
    );
  }

  async setSecret(name: string, value: string): Promise<void> {
    this.ai.setKey(name, value);
  }

  async deleteSecret(name: string): Promise<void> {
    this.ai.setKey(name, '');
  }

  setCompatibleHosts(hosts: string[]) {
    this.ai.setCompatibleHosts(hosts);
  }

  async hasLocalKeys(): Promise<boolean> {
    return !!(await this.ai.server());
  }

  async compatibleBaseUrl(): Promise<string | null> {
    return (await this.ai.server())?.compatibleBaseUrl ?? null;
  }

  providerFetch(provider: string): ProviderFetch {
    return this.ai.fetchFor(provider);
  }

  providerDownload(provider: string, url: string, signal?: AbortSignal): Promise<Blob> {
    return this.ai.download(provider, url, signal);
  }

  /* ------------------------------------------------------------ settings */

  async getSetting<T>(key: string): Promise<T | undefined> {
    try {
      const raw = localStorage.getItem(`nexus:${key}`);
      return raw == null ? undefined : (JSON.parse(raw) as T);
    } catch {
      return undefined;
    }
  }

  async setSetting(key: string, value: unknown): Promise<void> {
    try {
      if (value === undefined) localStorage.removeItem(`nexus:${key}`);
      else localStorage.setItem(`nexus:${key}`, JSON.stringify(value));
    } catch {
      /* storage full or disabled */
    }
  }

  setTitle(title: string) {
    document.title = title;
  }
}

export function safeName(name: string): string {
  return name.replace(/[\\/:*?"<>|]+/g, '_').trim() || 'untitled';
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

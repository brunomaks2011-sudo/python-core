/**
 * Browser implementation of the platform: projects, versions, recovery data and asset
 * bytes live in IndexedDB; output is downloaded; API keys stay in memory for the session.
 */
import { migrateProject, parseProject, serializeProject, uid, type Asset, type Project } from '@nexus/core';
import { CREDENTIAL_HEADERS, credentialHeader, credentialSpec, hostAllowed } from '@nexus/ai';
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

const MAX_VERSIONS = 50;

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

export class WebPlatform implements Platform {
  readonly kind = 'web' as const;
  readonly storageLabel = 'this browser (IndexedDB)';
  readonly ffmpeg = null;
  private blobUrls = new Map<string, Promise<string>>();
  /** Session-only credentials. Never persisted, never part of a project. */
  private secrets = new Map<string, string>();
  private compatibleHosts: string[] = [];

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

  async saveProject(project: Project, opts: { id?: string | null; saveAs?: boolean; thumbnail?: string }): Promise<SaveResult | null> {
    let id = opts.id ?? project.id;
    let name = project.name;
    if (opts.saveAs) {
      const answer = window.prompt('Save project as', `${project.name}`);
      if (!answer) return null;
      name = answer.trim() || project.name;
      id = uid('prj');
    }
    const toSave = { ...project, id, name, modifiedAt: new Date().toISOString() };
    const rec: ProjectRecord = { id, name, modifiedAt: toSave.modifiedAt, thumbnail: opts.thumbnail, json: serializeProject(toSave, false) };
    await idb.put('projects', rec);
    return { id, name };
  }

  async openProjectFile() {
    const [file] = await pick('.nexus,.json,application/json', false);
    if (!file) return null;
    const project = parseProject(await file.text());
    return { project, id: project.id };
  }

  async deleteProject(id: string): Promise<void> {
    await idb.delete('projects', id);
    for (const v of await idb.byIndex<VersionRecord>('versions', 'projectId', id)) await idb.delete('versions', v.key);
  }

  async exportProjectFile(project: Project): Promise<string | null> {
    // embed idb:// assets so the file is self-contained
    const copy: Project = JSON.parse(JSON.stringify(project));
    for (const a of copy.assets) {
      if (!a.uri.startsWith('idb://')) continue;
      const blob = await idb.get<Blob>('blobs', a.uri.slice(6));
      if (blob && blob.size < 64 * 1024 * 1024) a.uri = await blobToDataUrl(blob);
    }
    const name = `${safeName(project.name)}.nexus`;
    download(new Blob([serializeProject(copy)], { type: 'application/json' }), name);
    return name;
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
    const all = (await idb.byIndex<VersionRecord>('versions', 'projectId', projectId)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    for (const old of all.slice(MAX_VERSIONS)) await idb.delete('versions', old.key);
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
    if (asset.uri.startsWith('builtin://')) return new URL(`./samples/${asset.uri.slice(10)}`, document.baseURI).href;
    if (asset.uri.startsWith('file://')) throw new Error('Local files can only be opened in the desktop app');
    return asset.uri;
  }

  /* ------------------------------------------------------------ export */

  async saveOutput(data: Uint8Array | Blob, suggestedName: string, mime: string): Promise<string | null> {
    const blob = data instanceof Blob ? data : new Blob([data as BlobPart], { type: mime });
    download(blob, suggestedName);
    return suggestedName;
  }

  /* ------------------------------------------------------------ secrets */

  async secretStatus(names: string[]): Promise<SecretStatus[]> {
    return names.map((name) => ({ name, set: this.secrets.has(name), source: this.secrets.has(name) ? 'session' : null }));
  }

  async setSecret(name: string, value: string): Promise<void> {
    if (value.trim()) this.secrets.set(name, value.trim());
    else this.secrets.delete(name);
  }

  async deleteSecret(name: string): Promise<void> {
    this.secrets.delete(name);
  }

  setCompatibleHosts(hosts: string[]) {
    this.compatibleHosts = hosts;
  }

  providerFetch(provider: string): ProviderFetch {
    return async (input, init) => {
      const spec = credentialSpec(provider);
      const req = new Request(input, init);
      const headers = new Headers(req.headers);
      for (const h of CREDENTIAL_HEADERS) headers.delete(h);
      if (spec) {
        const key = this.secrets.get(spec.envVar);
        if (!key) throw new Error(`No ${spec.label} API key for this session. Add one in Settings ▸ AI Providers.`);
        if (!hostAllowed(spec, req.url, provider === 'compatible' ? this.compatibleHosts : [])) throw new Error(`Refusing to send the ${spec.label} key to ${new URL(req.url).host}`);
        const [h, v] = credentialHeader(spec, key);
        headers.set(h, v);
        if (provider === 'anthropic') headers.set('anthropic-dangerous-direct-browser-access', 'true');
      }
      return fetch(new Request(req, { headers }));
    };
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

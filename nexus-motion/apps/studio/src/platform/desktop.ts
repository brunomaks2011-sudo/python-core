/**
 * Desktop (Electron) implementation of the platform. Everything privileged happens in the
 * main process (apps/desktop/src/main.ts); this file only speaks the IPC protocol through
 * the preload bridge, which exposes a fixed list of channels.
 */
import { parseProject, serializeProject, type Asset, type Project } from '@nexus/core';
import { AIError } from '@nexus/ai';
import type { ExportFile, FfmpegBridge, FfmpegJob, FfmpegSession } from '@nexus/engine';
import { localAssetUrl } from './assetUrl';
import type { ImportedFile, NexusBridge, OpenedProject, OutputItem, Platform, ProviderFetch, SaveResult, SecretStatus, StoredProjectInfo, VersionInfo } from './types';

/** Head of a provider response; the body follows as ai:chunk messages. */
type WireResponse = { status: number; statusText: string; headers: Record<string, string> } | { error: { code: string; message: string } };

interface WireProject {
  json: string;
  path: string;
  missing: string[];
}

const opened = (r: WireProject): OpenedProject => ({ project: parseProject(r.json), id: r.path, path: r.path, missing: r.missing });

export class DesktopPlatform implements Platform {
  readonly kind = 'desktop' as const;
  readonly storageLabel = 'your computer';
  readonly ffmpeg: FfmpegBridge;
  private closeHandler: (() => boolean | Promise<boolean>) | null = null;
  private aiStreams = new Map<string, ReadableStreamDefaultController<Uint8Array>>();
  private nextStream = 1;

  constructor(private readonly bridge: NexusBridge) {
    const b = bridge;
    this.ffmpeg = {
      available: () => b.invoke<boolean>('ffmpeg:available'),
      async begin(job: FfmpegJob): Promise<FfmpegSession> {
        const id = await b.invoke<string>('ffmpeg:begin', job);
        return {
          write: (rgba) => b.invoke('ffmpeg:write', id, rgba),
          finish: () => b.invoke<{ path: string; bytes: number }>('ffmpeg:finish', id),
          abort: () => b.invoke('ffmpeg:abort', id),
        };
      },
    };
    bridge.on('app:before-close', () => {
      void Promise.resolve(this.closeHandler ? this.closeHandler() : true)
        .catch(() => true)
        .then((allow) => bridge.send('app:close-response', allow));
    });
    bridge.on('ai:chunk', (id, chunk) => this.aiStreams.get(String(id))?.enqueue(chunk as Uint8Array));
    bridge.on('ai:end', (id, error) => {
      const c = this.aiStreams.get(String(id));
      if (!c) return;
      this.aiStreams.delete(String(id));
      if (error) c.error(new Error(String(error)));
      else c.close();
    });
  }

  /* ------------------------------------------------------------ projects */

  recentProjects(): Promise<StoredProjectInfo[]> {
    return this.bridge.invoke('project:recent');
  }

  async loadProject(id: string) {
    const r = await this.bridge.invoke<WireProject | null>('project:load', id);
    return r ? opened(r) : null;
  }

  async saveProject(project: Project, opts: { path?: string | null; saveAs?: boolean; thumbnail?: string }): Promise<SaveResult | null> {
    const r = await this.bridge.invoke<{ path: string; name: string } | null>('project:save', {
      json: serializeProject({ ...project, modifiedAt: new Date().toISOString() }),
      path: opts.saveAs ? null : (opts.path ?? null),
      name: project.name,
      thumbnail: opts.thumbnail,
    });
    return r ? { id: r.path, path: r.path, name: r.name } : null;
  }

  async openProjectFile() {
    const r = await this.bridge.invoke<WireProject | null>('project:open');
    return r ? opened(r) : null;
  }

  async readProjectFile(file: File) {
    const path = this.bridge.pathForFile?.(file);
    const r = path ? await this.loadProject(path) : null;
    if (r) return r;
    const project = parseProject(await file.text());
    return { project, id: '' };
  }

  async deleteProject(id: string): Promise<void> {
    await this.bridge.invoke('project:forget', id);
  }

  exportProjectFile(project: Project): Promise<string | null> {
    return this.bridge.invoke('project:collect', serializeProject(project));
  }

  /* ------------------------------------------------------------ recovery + versions */

  async writeRecovery(project: Project, meta: { id?: string | null; path?: string | null }): Promise<void> {
    await this.bridge.invoke('recovery:write', { json: serializeProject(project, false), id: meta.id ?? null, path: meta.path ?? null });
  }

  async readRecovery() {
    const r = await this.bridge.invoke<{ json: string; savedAt: string; id: string | null; path: string | null } | null>('recovery:read');
    if (!r) return null;
    try {
      return { project: parseProject(r.json), savedAt: r.savedAt, id: r.id, path: r.path };
    } catch {
      return null;
    }
  }

  async clearRecovery(): Promise<void> {
    await this.bridge.invoke('recovery:clear');
  }

  async saveVersion(projectId: string, project: Project, label: string): Promise<void> {
    await this.bridge.invoke('version:save', { projectId, json: serializeProject(project, false), label });
  }

  listVersions(projectId: string): Promise<VersionInfo[]> {
    return this.bridge.invoke('version:list', projectId);
  }

  async loadVersion(projectId: string, versionId: string): Promise<Project | null> {
    const json = await this.bridge.invoke<string | null>('version:load', projectId, versionId);
    return json ? parseProject(json) : null;
  }

  /* ------------------------------------------------------------ assets */

  pickFiles(accept: string, multiple = true): Promise<File[]> {
    return new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = accept;
      input.multiple = multiple;
      input.onchange = () => resolve([...(input.files ?? [])]);
      input.addEventListener('cancel', () => resolve([]));
      input.click();
    });
  }

  async importFile(file: File): Promise<ImportedFile> {
    const path = this.bridge.pathForFile?.(file) ?? '';
    if (path) {
      const uri = await this.bridge.invoke<string>('asset:register', path);
      return { name: file.name, mime: file.type, bytes: file.size, uri, previewUrl: localAssetUrl(uri), file };
    }
    const stored = await this.storeBytes(file.name, file, file.type);
    return { name: file.name, mime: file.type, bytes: stored.bytes, uri: stored.uri, previewUrl: localAssetUrl(stored.uri), file };
  }

  async storeBytes(name: string, data: Blob, mime: string): Promise<{ uri: string; bytes: number }> {
    const bytes = new Uint8Array(await data.arrayBuffer());
    return this.bridge.invoke('asset:store', { name, mime, bytes });
  }

  assetUrl(asset: Asset): string {
    if (asset.uri.startsWith('file://')) return localAssetUrl(asset.uri);
    if (asset.uri.startsWith('builtin://')) return new URL(`./samples/${asset.uri.slice(10)}`, document.baseURI).href;
    if (asset.uri.startsWith('data:') || asset.uri.startsWith('blob:')) return asset.uri;
    throw new Error(asset.uri.startsWith('idb://') ? 'This file is in the storage of a web browser. Export the project there to get it with its media.' : 'Files on other computers are not loaded. Import a copy instead.');
  }

  /* ------------------------------------------------------------ export */

  saveOutput(data: Uint8Array | Blob, suggestedName: string, mime: string, opts: { path?: string | null } = {}): Promise<string | null> {
    const send = async () => (data instanceof Blob ? new Uint8Array(await data.arrayBuffer()) : data);
    return send().then((bytes) => this.bridge.invoke<string | null>('output:save', { data: bytes, name: suggestedName, mime, path: opts.path ?? null }));
  }

  chooseOutputs(items: OutputItem[]): Promise<string[] | null> {
    return this.bridge.invoke('output:choose', items);
  }

  async openOutput(path: string): Promise<ExportFile> {
    const id = await this.bridge.invoke<string>('output:open', path);
    return {
      write: (data, position) => this.bridge.invoke('output:chunk', id, data, position),
      close: () => this.bridge.invoke('output:close', id, true),
      abort: () => this.bridge.invoke('output:close', id, false),
    };
  }

  async writeOutputFile(folder: string, name: string, data: Uint8Array): Promise<void> {
    await this.bridge.invoke('output:write', { folder, name, data });
  }

  async reveal(path: string): Promise<void> {
    await this.bridge.invoke('shell:reveal', path);
  }

  /* ------------------------------------------------------------ secrets */

  secretStatus(names: string[]): Promise<SecretStatus[]> {
    return this.bridge.invoke('secrets:status', names);
  }

  async setSecret(name: string, value: string): Promise<void> {
    await this.bridge.invoke('secrets:set', name, value);
  }

  async deleteSecret(name: string): Promise<void> {
    await this.bridge.invoke('secrets:delete', name);
  }

  async setCompatibleHosts(hosts: string[]): Promise<void> {
    await this.bridge.invoke('ai:compatible-hosts', hosts);
  }

  /**
   * Requests are performed by the main process, which adds the key from the keychain or
   * environment. The response body is streamed back over IPC.
   */
  providerFetch(provider: string): ProviderFetch {
    return async (input, init) => {
      const req = new Request(input, init);
      const id = `s${this.nextStream++}`;
      const body = req.body ? new Uint8Array(await req.arrayBuffer()) : null;
      const headers: Record<string, string> = {};
      req.headers.forEach((v, k) => (headers[k] = v));
      let controller!: ReadableStreamDefaultController<Uint8Array>;
      const stream = new ReadableStream<Uint8Array>({
        start: (c) => {
          controller = c;
        },
        cancel: () => {
          this.aiStreams.delete(id);
          void this.bridge.invoke('ai:abort', id);
        },
      });
      this.aiStreams.set(id, controller);
      const abort = () => void this.bridge.invoke('ai:abort', id);
      init?.signal?.addEventListener('abort', abort, { once: true });
      const head = await this.bridge.invoke<WireResponse>('ai:fetch', { id, provider, url: req.url, method: req.method, headers, body });
      if ('error' in head) {
        this.aiStreams.delete(id);
        if (req.signal.aborted) throw new DOMException('Stopped', 'AbortError');
        throw new AIError(head.error.code === 'no_key' ? 'no_key' : head.error.code === 'network' ? 'network' : 'bad_request', head.error.message, { provider });
      }
      return new Response(head.status === 204 ? null : stream, { status: head.status, statusText: head.statusText, headers: head.headers });
    };
  }

  async providerDownload(provider: string, url: string, signal?: AbortSignal): Promise<Blob> {
    const id = `s${this.nextStream++}`;
    signal?.throwIfAborted();
    signal?.addEventListener('abort', () => void this.bridge.invoke('ai:abort', id), { once: true });
    const r = await this.bridge.invoke<{ mime: string; bytes: Uint8Array } | { error: { code: string; message: string } }>('ai:download', { id, provider, url });
    if (!('error' in r)) return new Blob([r.bytes as BlobPart], { type: r.mime });
    signal?.throwIfAborted();
    throw new AIError('network', r.error.message, { provider });
  }

  async hasLocalKeys(): Promise<boolean> {
    return true;
  }

  compatibleBaseUrl(): Promise<string | null> {
    return this.bridge.invoke('ai:compatible-base-url');
  }

  /* ------------------------------------------------------------ settings */

  getSetting<T>(key: string): Promise<T | undefined> {
    return this.bridge.invoke('settings:get', key);
  }

  async setSetting(key: string, value: unknown): Promise<void> {
    await this.bridge.invoke('settings:set', key, value);
  }

  onBeforeClose(handler: () => boolean | Promise<boolean>): void {
    this.closeHandler = handler;
    this.bridge.send('app:ready');
  }

  startupProject(): Promise<string | null> {
    return this.bridge.invoke('project:startup');
  }

  onOpenRequest(handler: (id: string) => void): void {
    this.bridge.on('project:open-request', (path) => path && handler(String(path)));
  }

  setProgress(value: number | null, message?: string): void {
    this.bridge.send('window:progress', value, message);
  }

  setTitle(title: string): void {
    document.title = title;
    this.bridge.send('window:title', title);
  }
}

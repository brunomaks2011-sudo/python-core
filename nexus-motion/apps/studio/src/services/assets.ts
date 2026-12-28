/** Asset import: store bytes through the platform, probe metadata, make thumbnails. */
import { createAsset, type Asset, type AssetKind, type SourceKind } from '@nexus/core';
import { videoFacts } from '@nexus/engine';
import { platform } from '../platform';
import * as A from '../state/actions';
import { doc } from '../state/doc';
import { ui } from '../state/ui';
import { installPluginFiles, isCodeFile, openWithTool, toolFileTypes } from './pluginTools';
import { projectService } from './project';

const ACCEPTED = 'image/*,video/*,audio/*,.glb,.gltf,.ttf,.otf,.woff,.woff2,.nexus,.js,.mjs,.ts';

/** What can be imported, including the files that plugins open. */
const importAccept = async () => [ACCEPTED, ...(await toolFileTypes()).map((x) => `.${x}`)].join(',');

export function kindOf(name: string, mime: string): AssetKind {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  if (mime.startsWith('image/') || ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'avif', 'bmp'].includes(ext)) return 'image';
  if (mime.startsWith('video/') || ['mp4', 'mov', 'webm', 'mkv', 'm4v'].includes(ext)) return 'video';
  if (mime.startsWith('audio/') || ['mp3', 'wav', 'ogg', 'm4a', 'aac', 'flac', 'opus'].includes(ext)) return 'audio';
  if (['glb', 'gltf'].includes(ext)) return 'model';
  if (['ttf', 'otf', 'woff', 'woff2'].includes(ext) || mime.startsWith('font/')) return 'font';
  return 'other';
}

const THUMB = 160;

function thumbFrom(src: CanvasImageSource, w: number, h: number): string {
  const k = Math.min(1, THUMB / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * k));
  c.height = Math.max(1, Math.round(h * k));
  c.getContext('2d')!.drawImage(src, 0, 0, c.width, c.height);
  // keeps transparency, unlike JPEG
  return c.toDataURL('image/webp', 0.8);
}

function probeImage(url: string): Promise<Partial<Asset>> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const w = img.naturalWidth || 512;
      const h = img.naturalHeight || 512;
      let thumbnail: string | undefined;
      try {
        thumbnail = thumbFrom(img, w, h);
      } catch {
        /* tainted */
      }
      resolve({ width: w, height: h, thumbnail });
    };
    img.onerror = () => resolve({});
    img.src = url;
  });
}

function probeMedia(url: string, kind: 'video' | 'audio'): Promise<Partial<Asset>> {
  return new Promise((resolve) => {
    const el = document.createElement(kind);
    el.preload = 'metadata';
    el.muted = true;
    el.crossOrigin = 'anonymous';
    let settled = false;
    const done = (v: Partial<Asset>) => {
      if (settled) return;
      settled = true;
      el.removeAttribute('src');
      el.load();
      resolve(v);
    };
    const timer = setTimeout(() => done({}), 8000);
    el.onloadedmetadata = () => {
      const duration = Number.isFinite(el.duration) ? el.duration : undefined;
      if (kind === 'audio') {
        clearTimeout(timer);
        done({ duration });
        return;
      }
      const v = el as HTMLVideoElement;
      const meta = { duration, width: v.videoWidth, height: v.videoHeight, hasAudio: true };
      v.currentTime = Math.min(0.5, (duration ?? 1) / 3);
      v.onseeked = () => {
        clearTimeout(timer);
        let thumbnail: string | undefined;
        try {
          thumbnail = thumbFrom(v, v.videoWidth, v.videoHeight);
        } catch {
          /* tainted */
        }
        done({ ...meta, thumbnail });
      };
    };
    el.onerror = () => {
      clearTimeout(timer);
      done({});
    };
    el.src = url;
  });
}

/** What can be said about a file: size, length, a small preview. */
async function probe(url: string, kind: AssetKind): Promise<Partial<Asset>> {
  if (kind === 'image') return probeImage(url);
  if (kind === 'audio') return probeMedia(url, kind);
  if (kind !== 'video') return {};
  // the file knows its frame rate and whether it has sound; elements do not tell
  const [seen, facts] = await Promise.all([probeMedia(url, kind), videoFacts(url)]);
  return { ...seen, ...facts };
}

/** Store a picked file and find out what is in it. */
async function readMedia(file: File, kind: AssetKind): Promise<Partial<Asset> & { uri: string }> {
  const stored = await platform.importFile(file);
  const meta = await probe(stored.previewUrl, kind);
  return { uri: stored.uri, mime: file.type || undefined, bytes: stored.bytes, ...meta };
}

/** Code: a plugin to install, or a script for this project. */
async function openCode(file: File): Promise<boolean> {
  if (!isCodeFile(file.name)) return false;
  const code = await file.text();
  if (/\bdefinePlugin\s*\(/.test(code)) {
    await installPluginFiles([file]);
    return true;
  }
  const kind = /\bscene\s*\./.test(code) ? 'scene' : /^\s*export\s/m.test(code) ? 'module' : 'macro';
  A.newScript(kind, { name: file.name.replace(/\.[^.]+$/, ''), code, language: /\.ts$/i.test(file.name) ? 'typescript' : 'javascript' }, { label: `Import ${file.name}` });
  return true;
}

/** Import files into the project. Returns the new asset ids. A .nexus file is opened instead. */
export async function importFiles(files: File[], opts: { folder?: string | null } = {}): Promise<string[]> {
  const projectFile = files.find((f) => /\.nexus$/i.test(f.name));
  if (projectFile) {
    await projectService.openFile(projectFile);
    return [];
  }
  const assets: Asset[] = [];
  for (const file of files) {
    try {
      const kind = kindOf(file.name, file.type);
      if (kind === 'other') {
        if (!(await openCode(file)) && !(await openWithTool(file))) ui.toast(`${file.name}: unsupported file type`, 'warn');
        continue;
      }
      assets.push(createAsset({ name: file.name, kind, origin: 'import', folder: opts.folder ?? null, ...(await readMedia(file, kind)) }));
    } catch (err) {
      ui.toast(`Could not import ${file.name}`, 'error', { detail: (err as Error).message });
    }
  }
  if (assets.length) {
    doc.apply(assets.length > 1 ? `Import ${assets.length} files` : `Import ${assets[0].name}`, (p) => {
      p.assets.push(...assets);
    });
    ui.log('info', `Imported ${assets.map((a) => a.name).join(', ')}`, 'project');
  }
  return assets.map((a) => a.id);
}

const ACCEPT: Partial<Record<AssetKind, string>> = { image: 'image/*', video: 'video/*', audio: 'audio/*', model: '.glb,.gltf', font: '.ttf,.otf,.woff,.woff2' };

/**
 * Give an asset another file: a new version of it, or the place where a missing one is now.
 * It keeps its name, because scripts use it to find the asset.
 */
export async function replaceMedia(id: string): Promise<boolean> {
  const asset = doc.project.assets.find((a) => a.id === id);
  if (!asset) return false;
  const [file] = await platform.pickFiles(ACCEPT[asset.kind] ?? (await importAccept()), false);
  if (!file) return false;
  if (kindOf(file.name, file.type) !== asset.kind) {
    ui.toast(`${file.name} cannot replace ${asset.name}`, 'warn', { detail: `Choose another ${asset.kind} file.` });
    return false;
  }
  try {
    const next = await readMedia(file, asset.kind);
    doc.apply(`Replace ${asset.name}`, (p) => {
      const a = p.assets.find((x) => x.id === id);
      if (a) Object.assign(a, { width: undefined, height: undefined, duration: undefined, hasAudio: undefined, transparent: undefined, thumbnail: undefined, sound: undefined }, next);
    });
    return true;
  } catch (err) {
    ui.toast(`Could not read ${file.name}`, 'error', { detail: (err as Error).message });
    return false;
  }
}

/** Store generated bytes (AI output, snapshots) as a new asset. */
export async function addGeneratedAsset(name: string, data: Blob, mime: string, extra: Partial<Asset> = {}): Promise<string> {
  const stored = await platform.storeBytes(name, data, mime);
  const kind = kindOf(name, mime);
  let meta: Partial<Asset> = {};
  const url = URL.createObjectURL(data);
  try {
    meta = await probe(url, kind);
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }
  const asset = createAsset({ name, kind, uri: stored.uri, mime, bytes: stored.bytes, origin: 'generated', ...meta, ...extra });
  doc.apply(`Add ${name}`, (p) => {
    p.assets.push(asset);
  });
  return asset.id;
}

/** Let somebody choose files and import them. With kinds, it is a single file for something. */
export async function pickAndImport(kinds?: readonly SourceKind[]): Promise<string[]> {
  const accept = kinds?.map((k) => ACCEPT[k as AssetKind]).filter(Boolean).join(',');
  const files = await platform.pickFiles(accept || (await importAccept()), !kinds);
  return files.length ? importFiles(files) : [];
}

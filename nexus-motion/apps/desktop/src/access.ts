/**
 * Which files the page may use. It runs the interface, but also displays projects and
 * scripts of unknown origin, so it is never trusted with a path of its own making:
 *
 *  - media can be read if someone picked it, or if an opened project uses it and it is a
 *    media file,
 *  - projects can be read and written if someone opened or saved them,
 *  - output can only go where a save dialog said.
 */
import { extname, resolve } from 'node:path';

export const MEDIA_TYPES: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.svg': 'image/svg+xml', '.avif': 'image/avif', '.bmp': 'image/bmp',
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.mkv': 'video/x-matroska',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.flac': 'audio/flac',
  '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json',
  '.ttf': 'font/ttf', '.otf': 'font/otf', '.woff': 'font/woff', '.woff2': 'font/woff2',
};

export const PROJECT_EXTENSIONS = ['.nexus', '.json'];

export const mediaType = (path: string): string | undefined => MEDIA_TYPES[extname(path).toLowerCase()];

export class FileAccess {
  private readonly picked = new Set<string>();
  private readonly media = new Set<string>();
  private readonly projects = new Set<string>();
  private readonly outputs = new Set<string>();

  /** Someone chose this file in a dialog or dropped it on the window. */
  pick(path: string): void {
    this.picked.add(resolve(path));
  }

  wasPicked(path: string): boolean {
    return this.picked.has(resolve(path));
  }

  /** Allow a media file to be shown. False for everything that is not media. */
  allowMedia(path: string): boolean {
    if (!mediaType(path)) return false;
    this.media.add(resolve(path));
    return true;
  }

  mayShow(path: string): boolean {
    return this.media.has(resolve(path));
  }

  allowProject(path: string): void {
    this.projects.add(resolve(path));
  }

  isProject(path: string): boolean {
    return this.projects.has(resolve(path));
  }

  allowOutput(path: string): void {
    this.outputs.add(resolve(path));
  }

  isOutput(path: string): boolean {
    return this.outputs.has(resolve(path));
  }
}

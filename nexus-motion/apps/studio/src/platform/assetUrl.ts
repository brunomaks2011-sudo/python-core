/** Files are part of the project or on this computer; other computers are never asked for them. */
export const REMOTE_FILE = 'Files on other computers are not loaded. Import a copy instead.';

/** Address of a media file on this computer; the main process answers it (apps/desktop/src/media.ts). */
export const localAssetUrl = (fileUri: string): string => `nexus-asset://local/${encodeURIComponent(fileUri)}`;

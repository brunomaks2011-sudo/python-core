/** Address of a media file on this computer; the main process answers it (apps/desktop/src/media.ts). */
export const localAssetUrl = (fileUri: string): string => `nexus-asset://local/${encodeURIComponent(fileUri)}`;

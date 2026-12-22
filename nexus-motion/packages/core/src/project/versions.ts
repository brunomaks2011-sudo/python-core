/** Which stored versions of a project can go. */

/** Labels given by the studio. Any other label was typed by someone. */
export const AUTOMATIC_VERSIONS = ['Autosave', 'Saved', 'Saved as'];

export const MAX_VERSIONS = 50;

/** Keeps every named version and the newest `max` automatic ones. */
export function versionsToDrop<T extends { label: string; createdAt: string }>(versions: T[], max = MAX_VERSIONS): T[] {
  return versions
    .filter((v) => AUTOMATIC_VERSIONS.includes(v.label))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(max);
}

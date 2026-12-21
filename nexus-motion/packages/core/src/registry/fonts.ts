/**
 * Font families the host application ships. A font property holds a family name ("Space
 * Grotesk") or the id of an imported font asset. Registered families look the same on
 * every machine; any other name falls back to the fonts installed on the system.
 */
import { Registry } from './descriptors';

/** Outline file (TTF, OTF or WOFF) used to extrude 3D text. */
export interface FontOutlineFile {
  url: string;
  /** Code point ranges the file covers, so only the needed writing systems are loaded. */
  ranges: Array<[number, number]>;
}

export interface FontFamilyDescriptor {
  [k: string]: unknown;
  name: string;
  category: 'sans' | 'serif' | 'display' | 'mono' | 'script';
  /** CSS family that provides the font, when it differs from `name`. */
  css?: string;
  outlines?: FontOutlineFile[];
}

export const fontRegistry = new Registry<FontFamilyDescriptor>((f) => f.name.toLowerCase());

export function findFont(name: string): FontFamilyDescriptor | undefined {
  return fontRegistry.get(name.trim().toLowerCase());
}

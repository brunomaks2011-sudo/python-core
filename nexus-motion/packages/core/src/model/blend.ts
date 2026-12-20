import type { BlendMode } from './types';

/** Blend modes grouped as in compositing apps (separators between groups in menus). */
export const BLEND_MODE_GROUPS: readonly (readonly BlendMode[])[] = [
  ['normal'],
  ['darken', 'multiply', 'color-burn', 'linear-burn'],
  ['lighten', 'screen', 'color-dodge', 'add'],
  ['overlay', 'soft-light', 'hard-light', 'vivid-light', 'linear-light', 'pin-light', 'hard-mix'],
  ['difference', 'exclusion', 'subtract', 'divide'],
  ['hue', 'saturation', 'color', 'luminosity'],
];

export const BLEND_MODES: readonly BlendMode[] = BLEND_MODE_GROUPS.flat();

export function blendModeLabel(mode: BlendMode): string {
  if (mode === 'add') return 'Add (Linear Dodge)';
  return mode
    .split('-')
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(' ');
}

export function isBlendMode(v: unknown): v is BlendMode {
  return typeof v === 'string' && (BLEND_MODES as readonly string[]).includes(v);
}

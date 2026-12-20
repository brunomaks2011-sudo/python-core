import { DesktopPlatform } from './desktop';
import type { Platform } from './types';
import { WebPlatform } from './web';

/** The platform the studio runs on (Electron when the preload bridge is present). */
export const platform: Platform = typeof window !== 'undefined' && window.nexus ? new DesktopPlatform(window.nexus) : new WebPlatform();

export type * from './types';

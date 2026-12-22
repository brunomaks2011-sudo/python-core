/**
 * Everything the page can ask of the main process. The preload script refuses any other
 * channel, and main.ts registers exactly these handlers.
 */
export const INVOKE = [
  'project:recent', 'project:load', 'project:save', 'project:open', 'project:forget', 'project:collect', 'project:startup',
  'recovery:write', 'recovery:read', 'recovery:clear',
  'version:save', 'version:list', 'version:load',
  'asset:register', 'asset:store',
  'output:choose', 'output:save', 'output:write', 'output:open', 'output:chunk', 'output:close',
  'ffmpeg:available', 'ffmpeg:begin', 'ffmpeg:write', 'ffmpeg:finish', 'ffmpeg:abort',
  'secrets:status', 'secrets:set', 'secrets:delete',
  'ai:fetch', 'ai:abort', 'ai:download', 'ai:compatible-hosts', 'ai:compatible-base-url',
  'settings:get', 'settings:set',
  'shell:reveal',
] as const;

/** Messages without an answer, page to main. */
export const SEND = ['window:title', 'window:progress', 'app:close-response', 'app:ready'] as const;

/** Messages from main to the page. */
export const EVENTS = ['ai:chunk', 'ai:end', 'app:before-close', 'project:open-request'] as const;

/** Sent by the preload script itself, never on behalf of the page: the person picked this file. */
export const GRANT = 'file:grant';

export type InvokeChannel = (typeof INVOKE)[number];
export type SendChannel = (typeof SEND)[number];
export type EventChannel = (typeof EVENTS)[number];

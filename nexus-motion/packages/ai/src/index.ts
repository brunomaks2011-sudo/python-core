/**
 * @nexus/ai — AI Hub: provider adapters, credential handling and generators that turn
 * prompts into editable NEXUS artifacts (scene scripts, macros, shaders, assets).
 *
 * Node-only parts (`node/server.ts`, `node/anthropicLogin.ts`) are not exported here; the
 * local server and the desktop main process import them by path.
 */
export * from './credentials';
export * from './types';
export * from './errors';
export * from './sse';
export * from './http';
export * from './schema';
export * from './broker';
export * from './proxyProtocol';
export * from './webAccess';
export * from './providers';
export * from './extract';
export * from './prompts';
export * from './workflow';
export * from './svg';

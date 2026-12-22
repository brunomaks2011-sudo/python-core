/**
 * Content security policies: what the pages of the studio may load and run. Used by the
 * web build (vite.config.ts) and by the desktop app (apps/desktop/src/security.ts).
 *
 * No page may turn text into code. Only the script sandbox can: a worker without access to
 * the page, whose own policy allows nothing but that, and no connection to anywhere.
 */
const policy = (rules: Record<string, string>) => Object.entries(rules).map(([k, v]) => `${k} ${v}`).join('; ');

/** `nexus-asset:` are media files of the desktop app; browsers do not know such addresses. */
const LOCAL = "'self' data: blob: nexus-asset:";

const PAGE = {
  'default-src': "'none'",
  'script-src': "'self'",
  'worker-src': "'self' blob:",
  'style-src': "'self' 'unsafe-inline'",
  'img-src': LOCAL,
  'media-src': LOCAL,
  'font-src': LOCAL,
  'connect-src': LOCAL,
  'object-src': "'none'",
  'frame-src': "'none'",
  'form-action': "'none'",
  'base-uri': "'none'",
};

/**
 * In a browser the page talks to AI services itself, and the address of a compatible
 * service can be any https server or one on this computer.
 */
export const WEB_POLICY = policy({
  ...PAGE,
  'img-src': `${LOCAL} https:`,
  'media-src': `${LOCAL} https:`,
  'connect-src': `${LOCAL} https: http://localhost:* http://127.0.0.1:*`,
});

/** On the desktop everything goes through the main process: there is no address to load from. */
export const DESKTOP_POLICY = policy({ ...PAGE, 'frame-ancestors': "'none'" });

/** Policy of the sandbox worker; it has to come with the answer that delivers the file. */
export const SANDBOX_POLICY = policy({ 'default-src': "'none'", 'script-src': "'self' 'unsafe-eval'" });

export const isSandboxFile = (pathname: string): boolean => /^\/assets\/sandboxWorker-[\w-]+\.js$/.test(pathname);

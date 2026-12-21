/**
 * Credential specs for AI providers: which environment variable holds the key, which
 * HTTP header carries it and which hosts may receive it.
 *
 * Keys are never part of the project, the bundle or the renderer's code. They come from
 * environment variables or the OS keychain (injected by the desktop main process or the
 * local server) or are typed in for the current session only (web). A key is only ever
 * attached to requests whose host belongs to its provider, so code that asks for a request
 * to another host cannot make the platform leak it.
 *
 * This file has no imports: it is also loaded by Node (local server, Electron main).
 */
export interface CredentialSpec {
  provider: string;
  label: string;
  envVar: string;
  /** Lower-case header name. */
  header: string;
  /** Prefix such as "Bearer" (null: raw key). */
  scheme: string | null;
  /** Hosts allowed to receive the key. Empty: the user-configured base URL host. */
  hosts: string[];
  keyUrl?: string;
  /** Requests work without a key (local servers). */
  optional?: boolean;
  /** The API accepts requests from web pages (CORS); others need the desktop app or local server. */
  browser: boolean;
}

export const CREDENTIALS: CredentialSpec[] = [
  { provider: 'anthropic', label: 'Anthropic (Claude)', envVar: 'ANTHROPIC_API_KEY', header: 'x-api-key', scheme: null, hosts: ['api.anthropic.com'], keyUrl: 'https://platform.claude.com/settings/keys', browser: true },
  { provider: 'openai', label: 'OpenAI', envVar: 'OPENAI_API_KEY', header: 'authorization', scheme: 'Bearer', hosts: ['api.openai.com'], keyUrl: 'https://platform.openai.com/api-keys', browser: true },
  { provider: 'gemini', label: 'Google Gemini', envVar: 'GEMINI_API_KEY', header: 'x-goog-api-key', scheme: null, hosts: ['generativelanguage.googleapis.com'], keyUrl: 'https://aistudio.google.com/apikey', browser: true },
  { provider: 'replicate', label: 'Replicate', envVar: 'REPLICATE_API_TOKEN', header: 'authorization', scheme: 'Bearer', hosts: ['api.replicate.com'], keyUrl: 'https://replicate.com/account/api-tokens', browser: false },
  { provider: 'runway', label: 'Runway', envVar: 'RUNWAYML_API_SECRET', header: 'authorization', scheme: 'Bearer', hosts: ['api.dev.runwayml.com'], keyUrl: 'https://dev.runwayml.com/', browser: false },
  { provider: 'compatible', label: 'OpenAI-compatible endpoint', envVar: 'NEXUS_COMPATIBLE_API_KEY', header: 'authorization', scheme: 'Bearer', hosts: [], optional: true, browser: true },
];

export function credentialSpec(provider: string): CredentialSpec | undefined {
  return CREDENTIALS.find((c) => c.provider === provider);
}

/** This machine or a private network, where plain http is acceptable. */
export function isPrivateHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h === '::1' || /^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h) || /^169\.254\./.test(h) || h === '0.0.0.0' || /^f[cd][0-9a-f]{2}:/.test(h) || /^fe80:/.test(h);
}

/** Host of a base URL as stored in the allowlist ("localhost:11434"), or null when unusable. */
export function hostOf(baseUrl: string): string | null {
  try {
    const u = new URL(baseUrl);
    return u.protocol === 'https:' || (u.protocol === 'http:' && isPrivateHost(u.hostname)) ? u.host.toLowerCase() : null;
  } catch {
    return null;
  }
}

/** True when `url` may receive the credential of `spec`. `extraHosts` may include a port. */
export function hostAllowed(spec: CredentialSpec, url: string, extraHosts: string[] = []): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.username || u.password) return false;
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && isPrivateHost(u.hostname))) return false;
  if (spec.hosts.some((h) => u.host.toLowerCase() === h)) return true;
  return extraHosts.some((h) => !!h && u.host.toLowerCase() === h.toLowerCase());
}

/** Header value for a key. */
export function credentialHeader(spec: CredentialSpec, key: string): [string, string] {
  return [spec.header, spec.scheme ? `${spec.scheme} ${key}` : key];
}

/** Headers that might carry credentials; removed from requests before the real key is added. */
export const CREDENTIAL_HEADERS = ['authorization', 'x-api-key', 'x-goog-api-key', 'api-key'];

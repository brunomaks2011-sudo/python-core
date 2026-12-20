/**
 * Credential specs for AI providers: which environment variable holds the key, which
 * HTTP header carries it and which hosts may receive it.
 *
 * Keys are never part of the project, the bundle or the renderer's code. They come from
 * environment variables or the OS keychain (desktop, injected by the main process) or are
 * typed in for the current session only (web). A key is only ever attached to requests
 * whose host belongs to its provider, so code that asks for a request to another host
 * cannot make the platform leak it.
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
}

export const CREDENTIALS: CredentialSpec[] = [
  { provider: 'anthropic', label: 'Anthropic (Claude)', envVar: 'ANTHROPIC_API_KEY', header: 'x-api-key', scheme: null, hosts: ['api.anthropic.com'], keyUrl: 'https://console.anthropic.com/settings/keys' },
  { provider: 'openai', label: 'OpenAI', envVar: 'OPENAI_API_KEY', header: 'authorization', scheme: 'Bearer', hosts: ['api.openai.com'], keyUrl: 'https://platform.openai.com/api-keys' },
  { provider: 'gemini', label: 'Google Gemini', envVar: 'GEMINI_API_KEY', header: 'x-goog-api-key', scheme: null, hosts: ['generativelanguage.googleapis.com'], keyUrl: 'https://aistudio.google.com/apikey' },
  { provider: 'replicate', label: 'Replicate', envVar: 'REPLICATE_API_TOKEN', header: 'authorization', scheme: 'Bearer', hosts: ['api.replicate.com'], keyUrl: 'https://replicate.com/account/api-tokens' },
  { provider: 'runway', label: 'Runway', envVar: 'RUNWAYML_API_SECRET', header: 'authorization', scheme: 'Bearer', hosts: ['api.dev.runwayml.com'], keyUrl: 'https://dev.runwayml.com/' },
  { provider: 'compatible', label: 'OpenAI-compatible endpoint', envVar: 'NEXUS_COMPATIBLE_API_KEY', header: 'authorization', scheme: 'Bearer', hosts: [] },
];

export function credentialSpec(provider: string): CredentialSpec | undefined {
  return CREDENTIALS.find((c) => c.provider === provider);
}

/** True when `url` may receive the credential of `spec`. */
export function hostAllowed(spec: CredentialSpec, url: string, extraHosts: string[] = []): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
  if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) return false;
  return [...spec.hosts, ...extraHosts].some((h) => h && u.hostname.toLowerCase() === h.toLowerCase());
}

/** Header value for a key. */
export function credentialHeader(spec: CredentialSpec, key: string): [string, string] {
  return [spec.header, spec.scheme ? `${spec.scheme} ${key}` : key];
}

/** Headers that might carry credentials; removed from requests before the real key is added. */
export const CREDENTIAL_HEADERS = ['authorization', 'x-api-key', 'x-goog-api-key', 'api-key'];

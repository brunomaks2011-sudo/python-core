/**
 * Claude without an API key: when someone signed in with `ant auth login` on this
 * computer, the official SDK can turn that profile into short-lived tokens.
 */
import { defaultCredentials } from '@anthropic-ai/sdk/lib/credentials/credential-chain';
import type { CredentialResult } from '@anthropic-ai/sdk/lib/credentials/types';
import type { Credential } from '../broker';

const BASE_URL = 'https://api.anthropic.com';
const OAUTH_BETA = 'oauth-2025-04-20';
/** Look for a new sign-in at most this often. */
const RECHECK_MS = 5_000;

export function createAnthropicLogin(request: (url: string, init: RequestInit) => Promise<Response> = (url, init) => fetch(url, init)): () => Promise<Credential | null> {
  let profile: Promise<CredentialResult | null> | null = null;
  let at = 0;
  return async () => {
    if (!profile || (Date.now() - at > RECHECK_MS && !(await profile))) {
      at = Date.now();
      profile = defaultCredentials({ baseURL: BASE_URL, fetch: (url, init) => request(String(url), init as RequestInit) }).catch(() => null);
    }
    const p = await profile;
    // a profile for another API host is not ours to use
    if (!p || (p.baseURL && new URL(p.baseURL).host !== 'api.anthropic.com')) return null;
    try {
      const { token } = await p.provider();
      return { headers: { ...p.extraHeaders, authorization: `Bearer ${token}`, 'anthropic-beta': OAUTH_BETA } };
    } catch {
      profile = null;
      return null;
    }
  };
}

/**
 * API keys. They are encrypted with the key store of the system (Keychain, Credential
 * Manager, Secret Service) and only ever read here, in the main process. Without such a
 * store a key is kept in memory until the app closes; it is never written unprotected.
 */
import { CREDENTIALS, credentialSpec, type CredentialSpec } from '../../../packages/ai/src/credentials';
import type { JsonFile } from './store';

export interface KeyStore {
  /** False when the system has no real protection to offer. */
  available(): Promise<boolean>;
  encrypt(text: string): Promise<Buffer>;
  /** `renew`: the system has a new master key, the text should be encrypted again. */
  decrypt(data: Buffer): Promise<{ text: string; renew: boolean }>;
}

export type SecretSource = 'env' | 'login' | 'keychain' | 'session';

interface StoredSecret {
  data: string;
  /** Compatible servers: the only host this key may be sent to. */
  host?: string | null;
}

export type SecretFile = JsonFile<Record<string, StoredSecret>>;

export class Secrets {
  private readonly session = new Map<string, { key: string; host?: string | null }>();
  private compatibleHost: string | null = null;

  constructor(
    private readonly opts: { file: SecretFile; store: KeyStore; env: NodeJS.ProcessEnv; envHost: string | null; login?: () => Promise<boolean> },
  ) {}

  /** The server that keys for compatible services are used with from now on. */
  async setCompatibleHost(host: string | null): Promise<void> {
    this.compatibleHost = host;
    if (!host) return;
    // a key that was entered before any address belongs to the first one
    const name = credentialSpec('compatible')!.envVar;
    const typed = this.session.get(name);
    if (typed && !typed.host) typed.host = host;
    if ((await this.opts.file.read())[name]?.host === null) await this.opts.file.update((all) => ({ ...all, [name]: { ...all[name], host } }));
  }

  private spec(name: string): CredentialSpec {
    const spec = CREDENTIALS.find((c) => c.envVar === name);
    if (!spec) throw new Error(`Unknown key "${name}"`);
    return spec;
  }

  private belongs(spec: CredentialSpec, host: string | null | undefined): boolean {
    return spec.provider !== 'compatible' || (!!host && host === this.compatibleHost);
  }

  async get(provider: string): Promise<{ key: string; source: SecretSource } | null> {
    const spec = credentialSpec(provider);
    if (!spec) return null;
    const typed = this.session.get(spec.envVar);
    if (typed && this.belongs(spec, typed.host)) return { key: typed.key, source: 'session' };
    const stored = (await this.opts.file.read())[spec.envVar];
    if (stored && this.belongs(spec, stored.host) && (await this.opts.store.available())) {
      try {
        const { text: key, renew } = await this.opts.store.decrypt(Buffer.from(stored.data, 'base64'));
        if (renew) await this.write(spec.envVar, key, stored.host);
        return { key, source: 'keychain' };
      } catch {
        /* the key store was reset: the key has to be entered again */
      }
    }
    const env = this.opts.env[spec.envVar]?.trim();
    return env && this.belongs(spec, this.opts.envHost) ? { key: env, source: 'env' } : null;
  }

  async status(names: string[]): Promise<Array<{ name: string; set: boolean; source: SecretSource | null }>> {
    return Promise.all(
      names.map(async (name) => {
        const spec = this.spec(name);
        const found = await this.get(spec.provider);
        const source = found?.source ?? (spec.provider === 'anthropic' && (await this.opts.login?.()) ? 'login' : null);
        return { name, set: !!source, source };
      }),
    );
  }

  async set(name: string, value: string): Promise<void> {
    const spec = this.spec(name);
    const key = value.trim();
    if (!key) return this.delete(name);
    if (/[\r\n\0]/.test(key) || key.length > 4096) throw new Error('This does not look like an API key');
    const host = spec.provider === 'compatible' ? this.compatibleHost : undefined;
    if (await this.opts.store.available()) {
      await this.write(name, key, host);
      await this.opts.file.flush();
      this.session.delete(name);
    } else this.session.set(name, { key, host });
  }

  private async write(name: string, key: string, host: string | null | undefined): Promise<void> {
    const data = (await this.opts.store.encrypt(key)).toString('base64');
    await this.opts.file.update((all) => ({ ...all, [name]: { data, host } }));
  }

  async delete(name: string): Promise<void> {
    this.spec(name);
    this.session.delete(name);
    await this.opts.file.update((all) => {
      const { [name]: _, ...rest } = all;
      return rest;
    });
    await this.opts.file.flush();
  }
}

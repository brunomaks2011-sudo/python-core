import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { Secrets, type KeyStore, type SecretFile } from '../src/secrets';
import { JsonFile } from '../src/store';
import { tempDir } from './helpers';

/** Stands for the key store of the system; "encrypts" by reversing. */
const store = (available = true): KeyStore => ({
  available: async () => available,
  encrypt: async (s) => Buffer.from([...s].reverse().join('')),
  decrypt: async (d) => {
    if (!d.length) throw new Error('unreadable');
    const text = d.toString().replace(/^old:/, '');
    return { text: [...text].reverse().join(''), renew: d.toString().startsWith('old:') };
  },
});

let path: string;
beforeEach(async () => {
  path = join(await tempDir(), 'keys.json');
});
const start = (o: { env?: Record<string, string>; available?: boolean; envHost?: string | null; login?: boolean } = {}) =>
  new Secrets({ file: new JsonFile(path, () => ({})) as SecretFile, store: store(o.available), env: o.env ?? {}, envHost: o.envHost ?? null, login: async () => !!o.login });

describe('keys', () => {
  it('are stored encrypted and survive a restart', async () => {
    await start().set('OPENAI_API_KEY', '  sk-secret-123 ');
    expect(await readFile(path, 'utf8')).not.toContain('sk-secret-123');
    const s = start({ env: { OPENAI_API_KEY: 'from-env' } });
    expect(await s.get('openai')).toEqual({ key: 'sk-secret-123', source: 'keychain' });
    await s.delete('OPENAI_API_KEY');
    expect(await s.get('openai')).toEqual({ key: 'from-env', source: 'env' });
    expect(await readFile(path, 'utf8')).toBe('{}');
  });

  it('are never written when the system cannot protect them', async () => {
    const s = start({ available: false });
    await s.set('OPENAI_API_KEY', 'sk-secret-123');
    expect(await s.get('openai')).toEqual({ key: 'sk-secret-123', source: 'session' });
    await expect(readFile(path)).rejects.toThrow();
    expect(await start().get('openai')).toBeNull();
  });

  it('that cannot be read any more count as missing', async () => {
    const f = new JsonFile(path, () => ({})) as SecretFile;
    await f.update(() => ({ OPENAI_API_KEY: { data: '' } }));
    await f.flush();
    expect(await start().get('openai')).toBeNull();
  });

  it('are encrypted again when the system has a new master key', async () => {
    const f = new JsonFile(path, () => ({})) as SecretFile;
    await f.update(() => ({ OPENAI_API_KEY: { data: Buffer.from('old:321-ks').toString('base64') } }));
    await f.flush();
    const file = new JsonFile(path, () => ({})) as SecretFile;
    const s = new Secrets({ file, store: store(), env: {}, envHost: null });
    expect(await s.get('openai')).toEqual({ key: 'sk-123', source: 'keychain' });
    await file.flush();
    expect(JSON.parse(await readFile(path, 'utf8'))).toEqual({ OPENAI_API_KEY: { data: Buffer.from('321-ks').toString('base64') } });
  });

  it('report where they come from, never what they are', async () => {
    const s = start({ env: { GEMINI_API_KEY: ' g ' }, login: true });
    await s.set('OPENAI_API_KEY', 'sk-1');
    const status = await s.status(['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'RUNWAYML_API_SECRET']);
    expect(status.map((x) => x.source)).toEqual(['keychain', 'login', 'env', null]);
    expect(JSON.stringify(status)).not.toContain('sk-1');
  });

  it('exist only for known services', async () => {
    const s = start({ env: { HOME: '/root' } });
    await expect(s.status(['HOME'])).rejects.toThrow('Unknown key');
    await expect(s.set('PATH', 'x')).rejects.toThrow('Unknown key');
    await expect(s.set('OPENAI_API_KEY', 'a\r\nX-Evil: 1')).rejects.toThrow('does not look like');
    expect(await s.get('nobody')).toBeNull();
  });
});

describe('the key of a compatible server', () => {
  const NAME = 'NEXUS_COMPATIBLE_API_KEY';
  it('is only used with the server it was entered for', async () => {
    const s = start();
    await s.setCompatibleHost('one.example.com');
    await s.set(NAME, 'k1');
    expect((await s.get('compatible'))?.key).toBe('k1');
    await s.setCompatibleHost('two.example.com');
    expect(await s.get('compatible')).toBeNull();
    await s.setCompatibleHost(null);
    expect(await s.get('compatible')).toBeNull();
    await s.setCompatibleHost('one.example.com');
    expect((await s.get('compatible'))?.key).toBe('k1');
  });
  it('from the environment belongs to the server from the environment', async () => {
    const s = start({ env: { [NAME]: 'k' }, envHost: 'env.example.com' });
    await s.setCompatibleHost('other.example.com');
    expect(await s.get('compatible')).toBeNull();
    await s.setCompatibleHost('env.example.com');
    expect(await s.get('compatible')).toEqual({ key: 'k', source: 'env' });
  });
  it.each([true, false])('entered before the server belongs to the first one (key store: %s)', async (available) => {
    const s = start({ available });
    await s.set(NAME, 'k');
    expect(await s.get('compatible')).toBeNull();
    await s.setCompatibleHost('one.example.com');
    expect((await s.get('compatible'))?.key).toBe('k');
    await s.setCompatibleHost('two.example.com');
    expect(await s.get('compatible')).toBeNull();
  });
});

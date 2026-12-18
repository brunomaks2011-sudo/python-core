/** Short, URL-safe, collision-resistant ids (no dependency). */
const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz';

function randomBytes(n: number): Uint8Array {
  const out = new Uint8Array(n);
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c?.getRandomValues) c.getRandomValues(out);
  else for (let i = 0; i < n; i++) out[i] = Math.floor(Math.random() * 256);
  return out;
}

export function uid(prefix = '', size = 10): string {
  const bytes = randomBytes(size);
  let s = '';
  for (let i = 0; i < size; i++) s += ALPHABET[bytes[i] % ALPHABET.length];
  return prefix ? `${prefix}_${s}` : s;
}

export const nowIso = (): string => new Date().toISOString();

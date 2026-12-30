// Хранилище: IndexedDB → localStorage → память. Любой сбой не мешает игре.
const DB = 'air-defense-command', MEM = new Map();
let dbp = null, kind = 'память';
function open() {
  return dbp ||= new Promise(ok => {
    try {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => { kind = 'браузер'; ok(r.result); };
      r.onerror = () => ok(null); r.onblocked = () => ok(null);
      setTimeout(() => ok(null), 2500);
    } catch { ok(null); }
  });
}
const tx = async (mode, f) => {
  const d = await open(); if (!d) throw 0;
  return new Promise((ok, no) => { const t = d.transaction('kv', mode), q = f(t.objectStore('kv')); t.oncomplete = () => ok(q.result); t.onerror = t.onabort = () => no(t.error); });
};
const LS = k => `adc:${k}`;
export const store = {
  get kind() { return kind; },
  async get(k) {
    try { const v = await tx('readonly', s => s.get(k)); if (v !== undefined) return v; } catch { /* дальше — запасной путь */ }
    try { const v = localStorage.getItem(LS(k)); if (v) { if (kind === 'память') kind = 'браузер'; return JSON.parse(v); } } catch { /* хранилище закрыто */ }
    return MEM.get(k);
  },
  async set(k, v) {
    MEM.set(k, v);
    try { await tx('readwrite', s => s.put(v, k)); return true; } catch { /* дальше */ }
    try { localStorage.setItem(LS(k), JSON.stringify(v)); kind = 'браузер'; return true; } catch { return false; }
  },
  async del(k) { MEM.delete(k); try { await tx('readwrite', s => s.delete(k)); } catch { /* */ } try { localStorage.removeItem(LS(k)); } catch { /* */ } },
  async keys(p = '') {
    const out = new Set([...MEM.keys()]);
    try { for (const k of await tx('readonly', s => s.getAllKeys())) out.add(k); } catch { /* */ }
    try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k.startsWith('adc:')) out.add(k.slice(4)); } } catch { /* */ }
    return [...out].filter(k => String(k).startsWith(p));
  },
};
/** Сжатие в текстовый код для переноса между устройствами. */
export async function pack(obj, tag = 'ADC1') {
  const raw = new TextEncoder().encode(JSON.stringify(obj));
  let b = raw, z = 0;
  if (typeof CompressionStream === 'function') { b = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer()); z = 1; }
  let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return `${tag}${z ? 'Z' : 'R'}.${btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;
}
export async function unpack(code, tag = 'ADC1') {
  const c = String(code).replace(/\s+/g, ''), m = c.match(/^([A-Z0-9]+)([ZR])\.([\w-]+)$/);
  if (!m || m[1] !== tag) throw new Error('Код не распознан');
  const s = atob(m[3].replace(/-/g, '+').replace(/_/g, '/')); let b = Uint8Array.from(s, q => q.charCodeAt(0));
  if (m[2] === 'Z') b = new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
  return JSON.parse(new TextDecoder().decode(b));
}

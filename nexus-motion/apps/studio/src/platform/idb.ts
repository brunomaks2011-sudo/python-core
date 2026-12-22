/** Minimal promise wrapper around IndexedDB (web build storage). */

export type StoreName = 'projects' | 'blobs' | 'versions' | 'kv';

const DB_NAME = 'nexus-motion';
const DB_VERSION = 1;

let dbPromise: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('projects')) db.createObjectStore('projects', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('blobs')) db.createObjectStore('blobs');
      if (!db.objectStoreNames.contains('versions')) {
        const s = db.createObjectStore('versions', { keyPath: 'key' });
        s.createIndex('projectId', 'projectId');
      }
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function wrap<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function store(name: StoreName, mode: IDBTransactionMode): Promise<IDBObjectStore> {
  const db = await open();
  return db.transaction(name, mode).objectStore(name);
}

export const idb = {
  async get<T>(name: StoreName, key: IDBValidKey): Promise<T | undefined> {
    return wrap((await store(name, 'readonly')).get(key)) as Promise<T | undefined>;
  },
  async put(name: StoreName, value: unknown, key?: IDBValidKey): Promise<void> {
    await wrap((await store(name, 'readwrite')).put(value, key));
  },
  async delete(name: StoreName, key: IDBValidKey): Promise<void> {
    await wrap((await store(name, 'readwrite')).delete(key));
  },
  async all<T>(name: StoreName): Promise<T[]> {
    return wrap((await store(name, 'readonly')).getAll()) as Promise<T[]>;
  },
  async byIndex<T>(name: StoreName, index: string, key: IDBValidKey): Promise<T[]> {
    return wrap((await store(name, 'readonly')).index(index).getAll(key)) as Promise<T[]>;
  },
  /** One after another, so that large stores do not have to fit into memory. */
  async each<T>(name: StoreName, visit: (value: T) => void): Promise<void> {
    const req = (await store(name, 'readonly')).openCursor();
    return new Promise((resolve, reject) => {
      req.onsuccess = () => {
        if (!req.result) return resolve();
        visit(req.result.value as T);
        req.result.continue();
      };
      req.onerror = () => reject(req.error);
    });
  },
  async keys(name: StoreName): Promise<IDBValidKey[]> {
    return wrap((await store(name, 'readonly')).getAllKeys());
  },
};

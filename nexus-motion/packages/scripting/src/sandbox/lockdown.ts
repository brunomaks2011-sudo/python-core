/**
 * Hardening for the script worker. Runs before any user code.
 *
 * The worker is already isolated from the DOM, the file system, Node and the app's
 * state; this removes the remaining ways out: network APIs, storage, nested workers
 * and channels, and code loading through import()/importScripts. It also guards the
 * Function/eval family so code smuggled in strings cannot call import().
 *
 * Defense in depth: the desktop app additionally blocks every network request from the
 * renderer that is not app-internal, and the pages ship a strict Content-Security-Policy.
 */

export interface LockedIntrinsics {
  post: (msg: unknown, transfer?: Transferable[]) => void;
  Function: FunctionConstructor;
  AsyncFunction: FunctionConstructor;
  eval: (code: string) => unknown;
}

const BLOCKED_GLOBALS = [
  'fetch',
  'XMLHttpRequest',
  'WebSocket',
  'WebSocketStream',
  'EventSource',
  'WebTransport',
  'importScripts',
  'indexedDB',
  'IDBFactory',
  'caches',
  'CacheStorage',
  'BroadcastChannel',
  'MessageChannel',
  'Worker',
  'SharedWorker',
  'ServiceWorker',
  'navigator',
  'Notification',
  'FileSystemHandle',
  'FileSystemDirectoryHandle',
  'FileSystemFileHandle',
  'StorageManager',
  'Request',
  'Response',
  'Headers',
  'WebGLRenderingContext',
  'WebGL2RenderingContext',
  'OffscreenCanvas',
  'GPU',
  'webkitRequestFileSystem',
  'requestFileSystem',
];

const IMPORT_RE = /\bimport\s*\(|\bimportScripts\b/;

function remove(scope: Record<string, unknown>, name: string): void {
  let proto: object | null = scope;
  while (proto) {
    if (Object.prototype.hasOwnProperty.call(proto, name)) {
      try {
        delete (proto as Record<string, unknown>)[name];
      } catch {
        /* non-configurable */
      }
    }
    proto = Object.getPrototypeOf(proto);
  }
  if (name in scope) {
    try {
      Object.defineProperty(scope, name, { value: undefined, writable: false, configurable: false });
    } catch {
      /* ignore */
    }
  }
}

export function lockdown(): LockedIntrinsics {
  const g = globalThis as unknown as Record<string, unknown> & { postMessage: (m: unknown, t?: Transferable[]) => void };
  const post = g.postMessage.bind(globalThis);
  const OrigFunction = Function;
  const OrigAsync = Object.getPrototypeOf(async function () {}).constructor as FunctionConstructor;
  const OrigGenerator = Object.getPrototypeOf(function* () {}).constructor as FunctionConstructor;
  const OrigAsyncGenerator = Object.getPrototypeOf(async function* () {}).constructor as FunctionConstructor;
  const origEval = g.eval as (code: string) => unknown;

  for (const name of BLOCKED_GLOBALS) remove(g, name);

  // user code must not be able to fake results by posting its own messages
  remove(g, 'postMessage');

  const check = (src: unknown[]) => {
    if (src.some((s) => IMPORT_RE.test(String(s)))) throw new EvalError('Loading code is not allowed in the NEXUS sandbox');
  };
  const guardCtor = (Ctor: FunctionConstructor): FunctionConstructor => {
    const guarded = function (this: unknown, ...args: unknown[]) {
      check(args);
      return Reflect.construct(Ctor, args);
    } as unknown as FunctionConstructor;
    Object.defineProperty(guarded, 'prototype', { value: Ctor.prototype });
    return guarded;
  };
  const guardedFunction = guardCtor(OrigFunction);
  const pairs: Array<[FunctionConstructor, FunctionConstructor]> = [
    [OrigFunction, guardedFunction],
    [OrigAsync, guardCtor(OrigAsync)],
    [OrigGenerator, guardCtor(OrigGenerator)],
    [OrigAsyncGenerator, guardCtor(OrigAsyncGenerator)],
  ];
  for (const [Ctor, guarded] of pairs) {
    try {
      Object.defineProperty(Ctor.prototype, 'constructor', { value: guarded, writable: false, configurable: false });
    } catch {
      /* ignore */
    }
  }
  Object.defineProperty(g, 'Function', { value: guardedFunction, writable: false, configurable: false });
  const indirectEval = origEval; // called through another name: global-scope (indirect) eval
  const guardedEval = (code: string) => {
    check([code]);
    return indirectEval(code);
  };
  Object.defineProperty(g, 'eval', { value: guardedEval, writable: false, configurable: false });

  // string forms of timers compile code
  for (const name of ['setTimeout', 'setInterval'] as const) {
    const orig = g[name] as (h: unknown, ms?: number, ...a: unknown[]) => number;
    if (typeof orig !== 'function') continue;
    const wrapped = (handler: unknown, ms?: number, ...a: unknown[]) => {
      if (typeof handler !== 'function') throw new EvalError(`${name}() needs a function`);
      return orig.call(globalThis, handler, ms, ...a);
    };
    Object.defineProperty(g, name, { value: wrapped, writable: false, configurable: false });
  }

  return { post, Function: OrigFunction, AsyncFunction: OrigAsync, eval: origEval };
}

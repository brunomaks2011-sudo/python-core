/**
 * Hardening for the script worker. Runs before any user code.
 *
 * The worker is already isolated from the DOM, the file system, Node and the app's
 * state; this removes the remaining ways out: network APIs, storage, nested workers
 * and channels, and code loading through import()/importScripts. What stays is on a
 * list. It also guards the Function/eval family so code smuggled in strings cannot
 * call import().
 *
 * Defense in depth: the desktop app additionally blocks every network request from the
 * renderer that is not app-internal, and the pages ship a strict Content-Security-Policy.
 */

import { loadsCode } from './imports';

export interface LockedIntrinsics {
  post: (msg: unknown, transfer?: Transferable[]) => void;
  /** Hear what the app has to say. Messages made up by a script are ignored. */
  listen: (handler: (msg: unknown) => void) => void;
  Function: FunctionConstructor;
  AsyncFunction: FunctionConstructor;
  eval: (code: string) => unknown;
}

/**
 * What code in the sandbox may use: the language itself, and helpers that only calculate.
 * Everything else is taken away, also what browsers will add in the future.
 */
const ALLOWED = new Set(
  `
  globalThis self undefined NaN Infinity console
  Object Function Boolean Symbol Number BigInt Math Date Temporal Intl String RegExp JSON Reflect Proxy
  Array Map Set WeakMap WeakSet WeakRef FinalizationRegistry Iterator Promise DisposableStack AsyncDisposableStack
  Error AggregateError EvalError RangeError ReferenceError SuppressedError SyntaxError TypeError URIError
  ArrayBuffer SharedArrayBuffer DataView Atomics WebAssembly
  Int8Array Uint8Array Uint8ClampedArray Int16Array Uint16Array Int32Array Uint32Array
  BigInt64Array BigUint64Array Float16Array Float32Array Float64Array
  eval isFinite isNaN parseFloat parseInt decodeURI decodeURIComponent encodeURI encodeURIComponent escape unescape
  setTimeout clearTimeout setInterval clearInterval queueMicrotask structuredClone atob btoa performance crypto
  URL URLSearchParams URLPattern TextEncoder TextDecoder Blob File FileReader FileReaderSync
  ReadableStream ReadableStreamDefaultReader ReadableStreamDefaultController ReadableStreamBYOBReader ReadableStreamBYOBRequest
  ReadableByteStreamController WritableStream WritableStreamDefaultWriter WritableStreamDefaultController
  TransformStream TransformStreamDefaultController ByteLengthQueuingStrategy CountQueuingStrategy
  CompressionStream DecompressionStream TextEncoderStream TextDecoderStream
  Event EventTarget CustomEvent MessageEvent ErrorEvent ProgressEvent AbortController AbortSignal DOMException QuotaExceededError
  DOMMatrix DOMMatrixReadOnly DOMPoint DOMPointReadOnly DOMQuad DOMRect DOMRectReadOnly
  `
    .trim()
    .split(/\s+/),
);

/** The global object and what it inherits from, up to what other objects inherit from as well. */
function globalChain(): object[] {
  const chain: object[] = [];
  for (let o: object | null = globalThis; o && o !== Object.prototype && o !== EventTarget.prototype; o = Object.getPrototypeOf(o) as object | null) chain.push(o);
  return chain;
}

function takeAway(name: string, chain: object[]): void {
  for (const o of chain) {
    try {
      delete (o as Record<string, unknown>)[name];
    } catch {
      /* cannot be deleted, but covered */
    }
  }
  if (!(name in globalThis)) return;
  try {
    Object.defineProperty(globalThis, name, { value: undefined, writable: false, configurable: false });
  } catch {
    /* belongs to the browser for good, like `location` in some of them */
  }
}

export function lockdown(): LockedIntrinsics {
  const g = globalThis as unknown as Record<string, unknown> & { postMessage: (m: unknown, t?: Transferable[]) => void };
  const post = g.postMessage.bind(globalThis);
  const addListener = globalThis.addEventListener.bind(globalThis);
  const listen: LockedIntrinsics['listen'] = (handler) => addListener('message', (e) => e.isTrusted && handler((e as MessageEvent).data));
  const OrigFunction = Function;
  const OrigAsync = Object.getPrototypeOf(async function () {}).constructor as FunctionConstructor;
  const OrigGenerator = Object.getPrototypeOf(function* () {}).constructor as FunctionConstructor;
  const OrigAsyncGenerator = Object.getPrototypeOf(async function* () {}).constructor as FunctionConstructor;
  const origEval = g.eval as (code: string) => unknown;

  const chain = globalChain();
  const names = new Set(chain.flatMap((o) => Object.getOwnPropertyNames(o)));
  for (const name of ['addEventListener', 'removeEventListener', 'dispatchEvent']) names.add(name);
  names.delete('constructor');
  for (const name of names) if (!ALLOWED.has(name)) takeAway(name, chain);
  // addresses of data in memory, which could be loaded
  for (const name of ['createObjectURL', 'revokeObjectURL']) delete (URL as unknown as Record<string, unknown>)[name];

  const check = (code: string) => {
    if (loadsCode(code)) throw new EvalError('Loading code is not allowed in the NEXUS sandbox');
  };
  const { construct } = Reflect;
  const guardCtor = (Ctor: FunctionConstructor): FunctionConstructor => {
    const guarded = function (this: unknown, ...args: unknown[]) {
      // Turned into text once: an object could show harmless code first and other code later.
      // Without a prototype, whose setters a script could have changed.
      const parts = { __proto__: null, length: args.length } as { [i: number]: string; length: number };
      let all = '';
      for (let i = 0; i < args.length; i++) all += `${(parts[i] = `${args[i] as string}`)}\n`;
      check(all);
      return construct(Ctor, parts);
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
  const guardedEval = (code: unknown) => {
    if (typeof code !== 'string') return code;
    check(code);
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

  return { post, listen, Function: OrigFunction, AsyncFunction: OrigAsync, eval: origEval };
}

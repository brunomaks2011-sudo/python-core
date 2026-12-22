/** Files of a plugin's command: the one it was given, and those it makes with save(). */
import type { PluginFile } from '../protocol';
import { describe, ScriptError } from './values';

const MAX_FILES = 200;
const MAX_BYTES = 500_000_000;

/** Text of a file from anywhere: UTF-8, UTF-16 with a byte order mark, or else Windows-1252. */
export function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

function toBytes(data: unknown): Uint8Array {
  if (typeof data === 'string') return new TextEncoder().encode(data);
  if (data instanceof ArrayBuffer) return new Uint8Array(data.slice(0));
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer);
  const json = JSON.stringify(data, null, 2);
  if (json === undefined) throw new ScriptError(`save(name, data): data must be text, bytes or an object, got ${describe(data)}`);
  return new TextEncoder().encode(json);
}

export function commandFiles(given?: PluginFile): { globals: Record<string, unknown>; saved: PluginFile[] } {
  const saved: PluginFile[] = [];
  let total = 0;
  const file = given && Object.freeze({ name: given.name, bytes: given.bytes, text: decodeText(given.bytes) });
  return {
    saved,
    globals: {
      file: file ?? null,
      save(name: unknown, data: unknown) {
        const base = String(name ?? '').split(/[\\/]/).pop()!.trim();
        if (!base) throw new ScriptError('save(name, data): name must be a file name such as "subtitles.srt"');
        const bytes = toBytes(data);
        total += bytes.length;
        if (saved.length >= MAX_FILES || total > MAX_BYTES) throw new ScriptError(`save(): at most ${MAX_FILES} files and ${MAX_BYTES / 1e6} MB`);
        saved.push({ name: base.slice(0, 200), bytes });
      },
    },
  };
}

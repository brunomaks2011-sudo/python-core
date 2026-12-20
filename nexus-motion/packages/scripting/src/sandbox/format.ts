/** console.log formatting for values coming out of user scripts. */
export function formatValue(v: unknown, depth = 0, seen: Set<unknown> = new Set()): string {
  if (v === null) return 'null';
  if (v === undefined) return 'undefined';
  if (typeof v === 'string') return depth === 0 ? v : JSON.stringify(v);
  if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'bigint') return String(v);
  if (typeof v === 'symbol') return v.toString();
  if (typeof v === 'function') return `[Function ${(v as { name?: string }).name || 'anonymous'}]`;
  if (v instanceof Error) return `${v.name}: ${v.message}`;
  if (v instanceof Number || v instanceof String || v instanceof Boolean) return formatValue(v.valueOf(), depth, seen);
  if (seen.has(v)) return '[Circular]';
  const custom = (v as { toString?: () => string }).toString;
  if (typeof custom === 'function' && custom !== Object.prototype.toString && custom !== Array.prototype.toString) {
    try {
      const s = custom.call(v);
      if (typeof s === 'string' && s.startsWith('[')) return s;
    } catch {
      /* fall through */
    }
  }
  if (depth > 3) return Array.isArray(v) ? '[Array]' : '[Object]';
  seen.add(v);
  try {
    if (Array.isArray(v)) {
      const items = v.slice(0, 50).map((x) => formatValue(x, depth + 1, seen));
      if (v.length > 50) items.push(`… ${v.length - 50} more`);
      return `[${items.join(', ')}]`;
    }
    const entries = Object.entries(v as Record<string, unknown>).slice(0, 40);
    return `{ ${entries.map(([k, x]) => `${k}: ${formatValue(x, depth + 1, seen)}`).join(', ')} }`;
  } finally {
    seen.delete(v);
  }
}

export function formatArgs(args: unknown[]): string {
  const s = args.map((a) => formatValue(a)).join(' ');
  return s.length > 10_000 ? `${s.slice(0, 10_000)}…` : s;
}

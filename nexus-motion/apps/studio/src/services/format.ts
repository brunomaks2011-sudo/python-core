/** Times and sizes as people read them. */

// made once: a new formatter for every line of a long list would take most of its time
const CLOCK = new Intl.DateTimeFormat([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });

/** Time of day of a timestamp: "14:05:09". */
export const clock = (at: number): string => CLOCK.format(at);

export function formatDuration(s: number | undefined): string {
  if (s == null || !Number.isFinite(s)) return '';
  if (s < 59.95) return `${s.toFixed(s < 9.995 ? 2 : 1)}s`;
  const whole = Math.round(s);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

export function formatBytes(n: number | undefined): string {
  if (!n) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}

/** "1 layer", "2 layers" */
export const counted = (n: number, what: string): string => `${n} ${what}${n === 1 ? '' : 's'}`;

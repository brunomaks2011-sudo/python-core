/** Provider-neutral errors with messages meant for the person using the app. */

export type AIErrorKind =
  | 'no_key'
  | 'auth'
  | 'permission'
  | 'rate_limit'
  | 'overloaded'
  | 'quota'
  | 'refusal'
  | 'bad_request'
  | 'not_found'
  | 'network'
  | 'server'
  | 'aborted'
  | 'unsupported'
  | 'invalid_output';

export class AIError extends Error {
  constructor(
    readonly kind: AIErrorKind,
    message: string,
    readonly info: { provider?: string; status?: number; requestId?: string; retryAfter?: number; detail?: string } = {},
  ) {
    super(message);
    this.name = 'AIError';
  }
}

export function isAbort(err: unknown): boolean {
  if (err instanceof AIError) return err.kind === 'aborted';
  const name = (err as { name?: string } | null)?.name;
  return name === 'AbortError' || name === 'APIUserAbortError';
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

/** Find the human-readable message in the error shapes the providers use. */
export function errorMessage(body: unknown): string | undefined {
  if (typeof body === 'string') return str(body);
  if (!body || typeof body !== 'object') return undefined;
  if (Array.isArray(body)) return errorMessage(body[0]);
  const b = body as Record<string, unknown>;
  if (b.error && typeof b.error === 'object') return errorMessage(b.error);
  // validation issues (Runway, FastAPI) say more than the generic message next to them
  const issues = b.issues ?? b.detail;
  if (Array.isArray(issues) && issues.length) {
    const lines = issues.slice(0, 4).map((i) => {
      const o = i as { path?: unknown[]; loc?: unknown[]; message?: string; msg?: string };
      const at = (o.path ?? o.loc ?? []).join('.');
      return [at, o.message ?? o.msg].filter(Boolean).join(': ');
    });
    return [str(b.error) ?? str(b.title), lines.join('; ')].filter(Boolean).join(' — ');
  }
  return str(b.message) ?? str(b.error) ?? str(b.detail) ?? str(b.title) ?? str(b.error_description);
}

function kindOf(status: number, text: string): AIErrorKind {
  if (status === 401) return 'auth';
  if (status === 402 || /insufficient[_ ](quota|credit|funds)|credit balance|billing|payment required/i.test(text)) return 'quota';
  if (status === 403) return 'permission';
  if (status === 404) return 'not_found';
  if (status === 429) return 'rate_limit';
  if (status === 529 || status === 503) return 'overloaded';
  if (status >= 500) return 'server';
  if (/api key not valid|invalid.{0,12}api.?key|api_key_invalid/i.test(text)) return 'auth';
  return 'bad_request';
}

const ADVICE: Partial<Record<AIErrorKind, string>> = {
  auth: 'The API key was rejected. Check it in Settings ▸ AI Providers.',
  permission: 'This key is not allowed to use that model or endpoint.',
  quota: 'The account has no credit or quota left.',
  rate_limit: 'Rate limit reached. Wait a moment and try again.',
  overloaded: 'The service is overloaded right now. Try again shortly.',
  not_found: 'The model or endpoint was not found. Pick another model.',
};

export function errorFromStatus(provider: string, status: number, body: unknown, headers?: Headers): AIError {
  const detail = errorMessage(body);
  const kind = kindOf(status, detail ?? '');
  const retry = Number(headers?.get('retry-after'));
  const advice = ADVICE[kind];
  const message = advice ? (detail ? `${advice} (${detail})` : advice) : (detail ?? `The service answered with HTTP ${status}.`);
  return new AIError(kind, message, {
    provider,
    status,
    detail,
    requestId: headers?.get('request-id') ?? headers?.get('x-request-id') ?? undefined,
    retryAfter: Number.isFinite(retry) && retry > 0 ? retry : undefined,
  });
}

/** Turn anything thrown on the way to a provider into an AIError. */
export function toAIError(provider: string, err: unknown): AIError {
  if (err instanceof AIError) return err;
  if (isAbort(err)) return new AIError('aborted', 'Stopped', { provider });
  const e = err as { status?: number; error?: unknown; headers?: Headers; message?: string } | null;
  if (typeof e?.status === 'number') return errorFromStatus(provider, e.status, e.error ?? e.message, e.headers instanceof Headers ? e.headers : undefined);
  // SDK connection errors wrap the reason
  const cause = (err as { cause?: unknown })?.cause;
  if (cause instanceof AIError) return cause;
  const msg = (cause as Error | undefined)?.message ?? e?.message ?? String(err);
  if (/failed to fetch|networkerror|load failed|fetch failed|econnrefused|enotfound|connection error|terminated|socket/i.test(msg)) {
    return new AIError('network', `Could not reach the service (${msg}).`, { provider, detail: msg });
  }
  return new AIError('server', msg, { provider, detail: msg });
}

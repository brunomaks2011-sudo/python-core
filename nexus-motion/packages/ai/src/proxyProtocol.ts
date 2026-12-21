/** Wire format between the web edition and the local server's credential broker. */
export const AI_PROXY_PATH = '/__nexus/ai';

/** Response header with an error code: the broker itself failed, not the AI service. */
export const AI_PROXY_ERROR = 'x-nexus-error';

export interface ProxyStatus {
  version: 1;
  /** Services the server holds a credential for, and where it comes from. Never the value. */
  providers: Record<string, 'env' | 'login'>;
  compatibleBaseUrl: string | null;
}

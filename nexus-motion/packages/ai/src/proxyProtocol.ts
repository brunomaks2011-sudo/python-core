/** Wire format between the web edition and the local server's credential broker. */
export const AI_PROXY_PATH = '/__nexus/ai';

export interface ProxyStatus {
  version: 1;
  /** Services the server holds a credential for, and where it comes from. Never the value. */
  providers: Record<string, 'env' | 'login'>;
  compatibleBaseUrl: string | null;
}

/**
 * Contracts of the AI Hub. A provider adapter translates these shapes to one vendor's
 * HTTP API; everything above it (prompts, repair loop, UI) is provider-neutral.
 */
import type { AITask } from '@nexus/core';

export type { AITask };

/** A `fetch` that adds the provider's credential. Adapters never see a key. */
export type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export interface ProviderContext {
  fetch: FetchLike;
  /** Download a file the provider returned a URL for. No credentials are attached. */
  download(url: string, signal?: AbortSignal): Promise<Blob>;
  /** Base URL of the OpenAI-compatible endpoint. */
  baseUrl?: string;
}

/* ------------------------------------------------------------------ chat */

export type TextPart = { type: 'text'; text: string };
export type ImagePart = { type: 'image'; mime: string; /** base64 without the data: prefix */ data: string };
export type ContentPart = TextPart | ImagePart;

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: ContentPart[];
  /**
   * The provider's own representation of an assistant turn. It is sent back unchanged on
   * later turns with the same provider (reasoning state is bound to it); other providers
   * get `content`.
   */
  native?: { provider: string; payload: unknown };
}

export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';
export const EFFORTS: Effort[] = ['low', 'medium', 'high', 'xhigh', 'max'];

export type ChatEvent =
  | { type: 'text'; delta: string; text: string }
  /** What the model is doing before it writes (a short title or summary line). */
  | { type: 'thinking'; text: string }
  /** Proof of life without content. */
  | { type: 'activity' }
  | { type: 'notice'; text: string };

export interface ChatRequest {
  model: string;
  system: string;
  messages: ChatMessage[];
  effort?: Effort;
  maxTokens?: number;
  signal?: AbortSignal;
  onEvent?: (e: ChatEvent) => void;
}

export interface Usage {
  input: number;
  output: number;
  cacheRead?: number;
}

export interface ChatResult {
  text: string;
  /** The model that answered (differs from the requested one after a fallback). */
  model: string;
  stop: 'end' | 'max_tokens' | 'context';
  usage?: Usage;
  native?: unknown;
}

/* ------------------------------------------------------------------ media */

export type MediaKind = 'image' | 'video' | 'audio';

export interface MediaImage {
  mime: string;
  data: string;
  /** 'reference': style or subject; 'start'/'end': first/last video frame. */
  role: 'reference' | 'start' | 'end';
}

export interface MediaRequest {
  kind: MediaKind;
  model: string;
  prompt: string;
  /** Wanted size in pixels; adapters pick the closest size the model offers. */
  width?: number;
  height?: number;
  /** Seconds (video and audio). */
  duration?: number;
  count?: number;
  transparent?: boolean;
  /** Seamless loop (audio). */
  loop?: boolean;
  seed?: number;
  images?: MediaImage[];
  quality?: 'fast' | 'standard' | 'high';
  signal?: AbortSignal;
}

export interface MediaOutput {
  mime: string;
  /** base64 */
  data?: string;
  url?: string;
  /** Text returned next to the media, such as a revised prompt. */
  note?: string;
}

/** Plain data, so a running job can be stored and polled again after a restart. */
export interface MediaJob {
  provider: string;
  kind: MediaKind;
  model: string;
  id: string;
  status: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';
  /** 0..1 when the provider reports it. */
  progress?: number;
  outputs: MediaOutput[];
  error?: string;
  /** Provider's own price estimate, e.g. "25 credits". */
  cost?: string;
  /** Things the adapter had to change to fit the model, for the user. */
  notes?: string[];
}

/* ------------------------------------------------------------------ providers */

export interface ModelInfo {
  id: string;
  label: string;
  tasks: AITask[];
  /** One line for the picker. */
  hint?: string;
  vision?: boolean;
  /** Accepts a start frame or reference images (media models). */
  imageInput?: 'none' | 'optional' | 'required';
  efforts?: Effort[];
  deprecated?: boolean;
}

export interface AIProvider {
  id: string;
  label: string;
  description: string;
  /** What the adapter can do, whether or not a model list is loaded. */
  tasks: AITask[];
  /** The API answers browser requests (CORS). Others need the desktop app or the local proxy. */
  browser: boolean;
  /** Works without a key (local servers). */
  keyOptional?: boolean;
  /** Suggestions shown before (or instead of) the live list. The first match is the default. */
  models: ModelInfo[];
  /** Seconds between status requests. */
  pollSeconds?: number;
  /** Ask the API which models this account can use. */
  listModels?(ctx: ProviderContext, signal?: AbortSignal): Promise<ModelInfo[]>;
  chat?(req: ChatRequest, ctx: ProviderContext): Promise<ChatResult>;
  /** Start a generation. Providers that answer directly return a finished job. */
  submit?(req: MediaRequest, ctx: ProviderContext): Promise<MediaJob>;
  poll?(job: MediaJob, ctx: ProviderContext, signal?: AbortSignal): Promise<MediaJob>;
  cancel?(job: MediaJob, ctx: ProviderContext): Promise<void>;
  /** Fetch output bytes (default: inline data or an anonymous download). */
  fetchOutput?(output: MediaOutput, ctx: ProviderContext, signal?: AbortSignal): Promise<Blob>;
}

export const CODE_TASKS: AITask[] = ['scene', 'animation', 'effect', 'code'];
export const MEDIA_TASKS: AITask[] = ['image', 'video', 'audio'];
export const isMediaTask = (t: AITask): t is MediaKind => t === 'image' || t === 'video' || t === 'audio';

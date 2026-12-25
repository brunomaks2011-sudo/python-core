/** The AI services that the app knows. Another one is added with `registerProvider`, see docs/ARCHITECTURE.md. */
import { Registry, type AITask } from '@nexus/core';
import type { AIProvider, MediaJob, MediaOutput, ModelInfo, ProviderContext } from '../types';
import { AIError } from '../errors';
import { base64ToBlob, sleep } from '../http';
import { anthropicProvider } from './anthropic';
import { compatibleProvider } from './compatible';
import { geminiProvider } from './gemini';
import { openaiProvider } from './openai';
import { replicateProvider } from './replicate';
import { runwayProvider } from './runway';

export const providerRegistry = new Registry<AIProvider & { [k: string]: unknown }>((p) => p.id);

export function registerProvider(p: AIProvider): () => void {
  return providerRegistry.register(p as AIProvider & { [k: string]: unknown });
}

for (const p of [anthropicProvider, openaiProvider, geminiProvider, replicateProvider, runwayProvider, compatibleProvider]) registerProvider(p);

export const getProvider = (id: string): AIProvider | undefined => providerRegistry.get(id);

export function requireProvider(id: string): AIProvider {
  const p = getProvider(id);
  if (!p) throw new AIError('not_found', `Unknown AI service “${id}”. This version of the app does not have it.`);
  return p;
}

export const providersFor = (task: AITask): AIProvider[] => providerRegistry.all().filter((p) => p.tasks.includes(task));

export function defaultModel(p: AIProvider, task: AITask, live: ModelInfo[] = []): string {
  return (p.models.find((m) => m.tasks.includes(task)) ?? live.find((m) => m.tasks.includes(task)))?.id ?? '';
}

/** Wait for a media job, reporting every status change. The job can be resumed later. */
export async function waitForJob(job: MediaJob, ctx: ProviderContext, opts: { signal?: AbortSignal; onUpdate?: (job: MediaJob) => void } = {}): Promise<MediaJob> {
  const p = requireProvider(job.provider);
  let cur = job;
  let failures = 0;
  while (cur.status === 'queued' || cur.status === 'running') {
    if (!p.poll) throw new AIError('unsupported', `${p.label} jobs cannot be tracked.`, { provider: p.id });
    await sleep((p.pollSeconds ?? 3) * 1000, opts.signal);
    try {
      cur = await p.poll(cur, ctx, opts.signal);
      failures = 0;
      opts.onUpdate?.(cur);
    } catch (err) {
      // a dropped connection must not lose a job that is still being paid for
      const kind = err instanceof AIError ? err.kind : 'server';
      if (!['network', 'server', 'overloaded', 'rate_limit'].includes(kind) || ++failures > 5) throw err;
    }
  }
  return cur;
}

export async function downloadOutput(provider: string, output: MediaOutput, ctx: ProviderContext, signal?: AbortSignal): Promise<Blob> {
  const p = requireProvider(provider);
  if (p.fetchOutput) return p.fetchOutput(output, ctx, signal);
  if (output.data) return base64ToBlob(output.data, output.mime);
  if (!output.url) throw new AIError('server', 'The service returned no file.', { provider });
  return ctx.download(output.url, signal);
}

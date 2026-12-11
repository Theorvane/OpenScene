import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import {
  VIDEO_GENERATION_FORMATS, VIDEO_GENERATION_PROVIDERS, VIDEO_GENERATION_PROVIDER_IDS,
  type VideoGenerationConnection, type CloudVideoShot, type VideoGenerationProviderId
} from '../shared/videoGeneration';
import type { ApiResponse } from '../shared/models';
import type { AssetLibraryStore } from './assetLibraryStore';
import type { CredentialStore } from './credentialStore';
import { fail, ok } from './ipcResponses';
import { downloadCloudVideoResult } from './reaGenerationDownload';

const providerSchema = z.enum(VIDEO_GENERATION_PROVIDER_IDS);
const credential = z.object({ id: z.uuid(), label: z.string().min(1).max(80), apiKey: z.string().min(1).max(4096) });
const configureSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('connect'), provider: providerSchema, label: z.string().trim().max(80).optional(),
    apiKey: z.string().trim().min(1).max(4096).regex(/^[\x21-\x7e]+$/u) }),
  z.strictObject({ kind: z.literal('disconnect'), provider: providerSchema })
]);
export const cloudVideoShotSchema = z.strictObject({
  provider: providerSchema, connectionId: z.uuid(), model: z.string().min(1).max(128), format: z.enum(VIDEO_GENERATION_FORMATS),
  durationSeconds: z.number().int().min(2).max(30), referenceAssetId: z.string().regex(/^[\w-]{1,128}$/u).optional(), approved: z.literal(true)
});
export const VIDEO_GENERATION_CREDENTIAL_PREFIX = '@video-generation/';
const START_ENDPOINTS = {
  byteplus: 'https://ark.ap-southeast.bytepluses.com/api/v3/contents/generations/tasks',
  runway: 'https://api.dev.runwayml.com/v1',
  luma: 'https://api.lumalabs.ai/dream-machine/v1/generations'
} as const;
const taskId = z.string().regex(/^[\w-]{1,128}$/u);
const task = z.object({ id: taskId });
const maxImageBytes = 3_750_000;

export class CloudVideoError extends Error {}

export function validateCloudVideoShot(input: CloudVideoShot, prompt: string): void {
  const model = VIDEO_GENERATION_PROVIDERS[input.provider].models.find(item => item.id === input.model);
  if (!model || input.durationSeconds < model.minSeconds || input.durationSeconds > model.maxSeconds ||
    (input.referenceAssetId && !model.firstFrame)) throw new CloudVideoError('Choose settings supported by the selected video model.');
  if (!prompt.trim() || prompt.length > 1000) throw new CloudVideoError('Enter a prompt between 1 and 1000 characters.');
}

function taskUrl(provider: VideoGenerationProviderId, id: string): string {
  return provider === 'runway' ? `${START_ENDPOINTS.runway}/tasks/${id}` : `${START_ENDPOINTS[provider]}/${id}`;
}

function createRequest(input: CloudVideoShot, prompt: string, image?: string): { url: string; body: object } {
  const { provider, format, model, durationSeconds } = input;
  const ratio = format === 'portrait' ? '9:16' : '16:9';
  if (provider === 'byteplus') return { url: START_ENDPOINTS.byteplus, body: {
    model, duration: durationSeconds, resolution: '720p', ratio: image && model.includes('2-5-') ? 'adaptive' : ratio,
    content: [{ type: 'text', text: prompt }, ...(image ? [{ type: 'image_url', image_url: { url: image }, role: 'first_frame' }] : [])]
  } };
  if (provider === 'runway') return { url: `${START_ENDPOINTS.runway}/${image ? 'image_to_video' : 'text_to_video'}`, body: {
    model, duration: durationSeconds, ratio: format === 'portrait' ? '720:1280' : '1280:720', promptText: prompt,
    ...(image ? { promptImage: image } : {})
  } };
  return { url: START_ENDPOINTS.luma + '/video', body: { model, prompt, duration: `${durationSeconds}s`, resolution: '720p', aspect_ratio: ratio } };
}

async function requestJson<T>(url: string, provider: VideoGenerationProviderId, apiKey: string, schema: z.ZodType<T>,
  signal: AbortSignal, body?: object): Promise<T> {
  const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(20_000)]);
  let response: Response;
  try {
    response = await fetch(url, {
      method: body ? 'POST' : 'GET', redirect: 'error', signal: requestSignal,
      headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json',
        ...(provider === 'runway' ? { 'X-Runway-Version': '2024-11-06' } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {})
    });
  } catch {
    signal.throwIfAborted();
    throw new CloudVideoError(body ? 'The provider did not acknowledge the request. Check its dashboard before retrying.' : 'The video provider did not respond.');
  }
  if (!response.ok) {
    await response.body?.cancel();
    if (response.status === 401 || response.status === 403) throw new CloudVideoError('Check the video API key and access to this model.');
    if (response.status === 402) throw new CloudVideoError('The provider reported insufficient credits or a billing issue.');
    if (response.status === 429) throw new CloudVideoError('The video provider is rate limiting requests.');
    if (response.status >= 500 && body) throw new CloudVideoError('The provider did not acknowledge the request. Check its dashboard before retrying.');
    throw new CloudVideoError('The provider rejected the video request. Check model access and input settings.');
  }
  const reader = response.body?.getReader();
  if (!reader) throw new CloudVideoError('The video provider returned an invalid response.');
  try {
    const parts: Uint8Array[] = [];
    let bytes = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 262_144) throw new Error('oversized response');
      parts.push(value);
    }
    return schema.parse(JSON.parse(Buffer.concat(parts).toString('utf8')));
  } catch {
    signal.throwIfAborted();
    throw new CloudVideoError(body ? 'The provider did not acknowledge the request. Check its dashboard before retrying.' : 'The video provider returned an invalid response.');
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

const runwayStatus = z.object({ status: z.enum(['PENDING', 'THROTTLED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'CANCELED', 'CANCELLED']),
  output: z.array(z.string()).optional(), progress: z.number().min(0).max(1).optional() });
const arkStatus = z.object({ status: z.enum(['queued', 'running', 'succeeded', 'failed', 'cancelled', 'expired']),
  content: z.object({ video_url: z.string().optional() }).nullish() });
const lumaStatus = z.object({ state: z.enum(['queued', 'dreaming', 'completed', 'failed']),
  assets: z.object({ video: z.string().nullish() }).nullish() });

async function readStatus(url: string, provider: VideoGenerationProviderId, apiKey: string, signal: AbortSignal) {
  if (provider === 'runway') {
    const result = await requestJson(url, provider, apiKey, runwayStatus, signal);
    return { running: ['PENDING', 'THROTTLED', 'RUNNING'].includes(result.status),
      video: result.status === 'SUCCEEDED' ? result.output?.[0] : undefined,
      progress: result.status === 'RUNNING' && result.progress !== undefined ? Math.min(99, Math.round(result.progress * 100)) : undefined };
  }
  if (provider === 'byteplus') {
    const result = await requestJson(url, provider, apiKey, arkStatus, signal);
    return { running: result.status === 'queued' || result.status === 'running',
      video: result.status === 'succeeded' ? result.content?.video_url : undefined };
  }
  const result = await requestJson(url, provider, apiKey, lumaStatus, signal);
  return { running: result.state === 'queued' || result.state === 'dreaming',
    video: result.state === 'completed' ? result.assets?.video : undefined };
}

export class VideoGenerationService {
  constructor(private readonly store: Pick<CredentialStore, 'getCredentialValue' | 'setCredential'>,
    private readonly assets: Pick<AssetLibraryStore, 'openPlaybackSource'>,
    private readonly download = downloadCloudVideoResult,
    private readonly pollIntervalMs = 5000) {}

  private async credentialFor(provider: VideoGenerationProviderId) {
    const raw = await this.store.getCredentialValue(VIDEO_GENERATION_CREDENTIAL_PREFIX + provider);
    return raw ? credential.parse(JSON.parse(raw)) : null;
  }

  async connections(): Promise<ApiResponse<readonly VideoGenerationConnection[]>> {
    try {
      const connections = await Promise.all(VIDEO_GENERATION_PROVIDER_IDS.map(async provider => {
        const saved = await this.credentialFor(provider);
        return saved ? { provider, id: saved.id, label: saved.label } : null;
      }));
      return ok(connections.filter(item => item !== null));
    } catch {
      return fail('UNKNOWN_ERROR', 'Could not load video generation connections.');
    }
  }

  async configure(payload: unknown): Promise<ApiResponse<readonly VideoGenerationConnection[]>> {
    const parsed = configureSchema.safeParse(payload);
    if (!parsed.success) return fail('INVALID_INPUT', 'Enter a valid video API key.');
    const data = parsed.data;
    try {
      const value = data.kind === 'connect'
        ? JSON.stringify({ id: randomUUID(), label: data.label || VIDEO_GENERATION_PROVIDERS[data.provider].label, apiKey: data.apiKey })
        : '';
      await this.store.setCredential(VIDEO_GENERATION_CREDENTIAL_PREFIX + data.provider, value);
      return await this.connections();
    } catch {
      return fail('UNKNOWN_ERROR', 'Could not save the video generation connection.');
    }
  }

  private async firstFrame(projectId: string, assetId: string, signal: AbortSignal): Promise<string> {
    const asset = await this.assets.openPlaybackSource(projectId, assetId);
    if (!asset) throw new CloudVideoError('Choose a first-frame image from this project.');
    try {
      if (!['image/png', 'image/jpeg'].includes(asset.mimeType) || asset.byteLength <= 0 || asset.byteLength > maxImageBytes) {
        throw new CloudVideoError('Choose a JPEG or PNG first frame up to 3.75 MB.');
      }
      const bytes = await asset.file.readFile({ signal });
      if (bytes.length !== asset.byteLength) throw new CloudVideoError('The first-frame image could not be read.');
      return `data:${asset.mimeType};base64,${bytes.toString('base64')}`;
    } finally {
      await asset.file.close();
    }
  }

  async render(projectId: string, input: CloudVideoShot, prompt: string, output: string, signal: AbortSignal,
    progress: (percent: number) => void, onTaskId: (id: string) => void): Promise<void> {
    validateCloudVideoShot(input, prompt);
    const saved = await this.credentialFor(input.provider);
    if (!saved || saved.id !== input.connectionId) throw new CloudVideoError('Refresh the video generation connection and try again.');
    const image = input.referenceAssetId ? await this.firstFrame(projectId, input.referenceAssetId, signal) : undefined;
    const start = createRequest(input, prompt, image);
    signal.throwIfAborted();
    const { id } = await requestJson(start.url, input.provider, saved.apiKey, task, signal, start.body);
    onTaskId(id);
    const url = taskUrl(input.provider, id);
    for (;;) {
      await delay(this.pollIntervalMs, undefined, { signal });
      const status = await readStatus(url, input.provider, saved.apiKey, signal);
      if (status.progress !== undefined) progress(status.progress);
      if (status.running) continue;
      if (!status.video) throw new CloudVideoError('The provider did not finish the video. Check the task in its dashboard.');
      try {
        await this.download(status.video, output, signal);
      } catch {
        signal.throwIfAborted();
        throw new CloudVideoError('The completed video could not be downloaded. Check the task in the provider dashboard.');
      }
      return;
    }
  }
}

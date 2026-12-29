import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import {
  GOOGLE_FLOW_VIDEO_MODEL_IDS,
  GOOGLE_FLOW_VIDEO_RESOLUTIONS,
  type GoogleFlowStatus,
  type GoogleFlowVideoModelId
} from '../shared/googleFlow';
import {
  VIDEO_GENERATION_API_PROVIDER_IDS,
  VIDEO_GENERATION_FORMATS,
  VIDEO_GENERATION_PROVIDERS,
  VIDEO_GENERATION_PROVIDER_IDS,
  type CloudVideoShot,
  type VideoGenerationApiProviderId,
  type VideoGenerationConnection
} from '../shared/videoGeneration';
import type { ApiResponse } from '../shared/models';
import type { AssetLibraryStore } from './assetLibraryStore';
import type { CredentialStore } from './credentialStore';
import { GoogleFlowError, type GenerationGuard, type GoogleFlowCliService } from './googleFlowCli';
import { fail, ok } from './ipcResponses';
import { downloadCloudVideoResult } from './reaGenerationDownload';

const providerSchema = z.enum(VIDEO_GENERATION_PROVIDER_IDS);
const apiProviderSchema = z.enum(VIDEO_GENERATION_API_PROVIDER_IDS);
const credential = z.object({ id: z.uuid(), label: z.string().min(1).max(80), apiKey: z.string().min(1).max(4096) });
const configureSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('connect'), provider: apiProviderSchema, label: z.string().trim().max(80).optional(),
    apiKey: z.string().trim().min(1).max(4096).regex(/^[\x21-\x7e]+$/u) }),
  z.strictObject({ kind: z.literal('disconnect'), provider: apiProviderSchema })
]);

export const cloudVideoShotSchema = z.strictObject({
  provider: providerSchema,
  connectionId: z.string().min(1).max(128),
  model: z.string().min(1).max(128),
  format: z.enum(VIDEO_GENERATION_FORMATS),
  durationSeconds: z.number().int().min(2).max(30),
  referenceAssetId: z.string().regex(/^[\w-]{1,128}$/u).optional(),
  endReferenceAssetId: z.string().regex(/^[\w-]{1,128}$/u).optional(),
  resolution: z.enum(GOOGLE_FLOW_VIDEO_RESOLUTIONS).optional(),
  maxCredits: z.number().int().min(1).max(10000).optional(),
  approved: z.literal(true)
}).refine(
  data => data.provider === 'google-flow' ? data.connectionId === 'google-flow' : z.uuid().safeParse(data.connectionId).success,
  'Invalid video generation connection.'
);

export const VIDEO_GENERATION_CREDENTIAL_PREFIX = '@video-generation/';
const START_ENDPOINTS: Record<VideoGenerationApiProviderId, string> = {
  byteplus: 'https://ark.ap-southeast.bytepluses.com/api/v3/contents/generations/tasks',
  runway: 'https://api.dev.runwayml.com/v1',
  luma: 'https://api.lumalabs.ai/dream-machine/v1/generations'
};
const taskId = z.string().regex(/^[\w-]{1,128}$/u);
const task = z.object({ id: taskId });
const maxImageBytes = 3_750_000;
const maxFlowImageBytes = 10 * 1024 * 1024;

export class CloudVideoError extends Error {
  readonly charged?: 'yes' | 'no' | 'maybe';
  readonly nextAction?: string;

  constructor(message: string, details?: { readonly charged?: 'yes' | 'no' | 'maybe'; readonly nextAction?: string }) {
    super(message);
    this.name = 'CloudVideoError';
    if (details?.charged !== undefined) this.charged = details.charged;
    if (details?.nextAction !== undefined) this.nextAction = details.nextAction;
  }
}

export type CloudVideoApprovalRequest = {
  readonly projectId: string;
  readonly provider: string;
  readonly model: string;
  readonly input: string;
  readonly transmission: string;
  readonly cost: string;
};

function promptSummary(prompt: string): string {
  return prompt.length > 500 ? `${prompt.slice(0, 500)}…` : prompt;
}

function cloudVideoCostDisclosure(input: CloudVideoShot, settingsMaxCredits?: number): string {
  if (input.provider !== 'google-flow') return 'Unknown — provider API charges may apply to the saved video API connection.';
  const effectiveCap = input.maxCredits ?? settingsMaxCredits;
  const cap = effectiveCap === undefined
    ? ' No credit cap is set.'
    : ` Effective credit cap: ${effectiveCap} Flow credits${input.maxCredits === undefined ? ' (from Flow settings)' : ' (requested)'}.`;
  if (input.model === 'veo-lite-lp') return `0 Flow credits on Ultra; other Google Flow plans may spend Flow credits. Final provider charge is unknown.${cap}`;
  return `May spend Google Flow credits; final provider charge is unknown.${cap}`;
}

function flowSessionKey(status: GoogleFlowStatus): string {
  return JSON.stringify({
    installed: status.installed,
    authenticated: status.authenticated,
    userEmail: status.userEmail ?? null,
    profile: status.settings.profile,
    browserVisibility: status.settings.browserVisibility,
    projectId: status.settings.projectId ?? null,
    maxCredits: status.settings.maxCredits ?? null
  });
}

export function validateCloudVideoShot(input: CloudVideoShot, prompt: string): void {
  const model = VIDEO_GENERATION_PROVIDERS[input.provider].models.find(item => item.id === input.model);
  if (!model) throw new CloudVideoError('Choose settings supported by the selected video model.');
  const validDuration = model.allowedSeconds
    ? model.allowedSeconds.includes(input.durationSeconds)
    : input.durationSeconds >= model.minSeconds && input.durationSeconds <= model.maxSeconds;
  if (!validDuration || (input.referenceAssetId && !model.firstFrame)) {
    throw new CloudVideoError('Choose settings supported by the selected video model.');
  }
  if (input.endReferenceAssetId) {
    if (!model.endFrame || !input.referenceAssetId) {
      throw new CloudVideoError('Choose a first-frame image when selecting an end-frame image.');
    }
    if (model.maxEndFrameSeconds !== undefined && input.durationSeconds > model.maxEndFrameSeconds) {
      throw new CloudVideoError(`End-frame animation supports up to ${model.maxEndFrameSeconds} seconds for ${model.label}.`);
    }
  }
  if (input.resolution !== undefined && (!model.resolutions || !model.resolutions.includes(input.resolution))) {
    throw new CloudVideoError('Choose a resolution supported by the selected video model.');
  }
  if (input.maxCredits !== undefined && !model.supportsMaxCredits) {
    throw new CloudVideoError('Credit caps are supported for Google Flow only.');
  }
  const maxPromptLength = input.provider === 'google-flow' ? 4000 : 1000;
  if (!prompt.trim() || prompt.length > maxPromptLength) {
    throw new CloudVideoError(`Enter a prompt between 1 and ${maxPromptLength} characters.`);
  }
}

function taskUrl(provider: VideoGenerationApiProviderId, id: string): string {
  return provider === 'runway' ? `${START_ENDPOINTS.runway}/tasks/${id}` : `${START_ENDPOINTS[provider]}/${id}`;
}

function createRequest(provider: VideoGenerationApiProviderId, input: CloudVideoShot, prompt: string, image?: string): { url: string; body: object } {
  const { format, model, durationSeconds } = input;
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

async function requestJson<T>(url: string, provider: VideoGenerationApiProviderId, apiKey: string, schema: z.ZodType<T>,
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

async function readStatus(url: string, provider: VideoGenerationApiProviderId, apiKey: string, signal: AbortSignal) {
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
  constructor(
    private readonly store: Pick<CredentialStore, 'getCredentialValue' | 'setCredential'>,
    private readonly assets: Pick<AssetLibraryStore, 'openPlaybackSource'>,
    private readonly download = downloadCloudVideoResult,
    private readonly pollIntervalMs = 5000,
    private readonly googleFlow?: Pick<GoogleFlowCliService, 'getStatus' | 'generateVideo'>,
    private readonly confirmGeneration: (request: CloudVideoApprovalRequest) => Promise<boolean | GenerationGuard> = async () => false
  ) {}

  private async credentialFor(provider: VideoGenerationApiProviderId) {
    const raw = await this.store.getCredentialValue(VIDEO_GENERATION_CREDENTIAL_PREFIX + provider);
    return raw ? credential.parse(JSON.parse(raw)) : null;
  }

  async connections(): Promise<ApiResponse<readonly VideoGenerationConnection[]>> {
    try {
      const apiConnections = await Promise.all(VIDEO_GENERATION_API_PROVIDER_IDS.map(async provider => {
        const saved = await this.credentialFor(provider);
        return saved ? { provider, id: saved.id, label: saved.label } : null;
      }));
      const list: VideoGenerationConnection[] = [];
      if (this.googleFlow) {
        const flowStatus = await this.googleFlow.getStatus({ checkCredits: false }).catch(() => null);
        if (flowStatus?.installed && flowStatus.authenticated) {
          list.push({
            provider: 'google-flow',
            id: 'google-flow',
            label: flowStatus.userEmail || 'Chrome Flow session'
          });
        }
      }
      for (const item of apiConnections) {
        if (item !== null) list.push(item);
      }
      return ok(list);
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

  private async exportFlowFrame(projectId: string, assetId: string, directory: string, stem: string, signal: AbortSignal): Promise<string> {
    const asset = await this.assets.openPlaybackSource(projectId, assetId);
    if (!asset) throw new CloudVideoError('Choose a frame image from this project.');
    try {
      const extensions: Record<string, string> = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp' };
      const extension = extensions[asset.mimeType];
      if (!extension || asset.byteLength <= 0 || asset.byteLength > maxFlowImageBytes) {
        throw new CloudVideoError('Choose a JPEG, PNG, or WebP frame image up to 10 MB.');
      }
      const bytes = await asset.file.readFile({ signal });
      if (bytes.length !== asset.byteLength) throw new CloudVideoError('The frame image could not be read.');
      const target = join(directory, `${stem}${extension}`);
      await writeFile(target, bytes, { signal });
      return target;
    } finally {
      await asset.file.close();
    }
  }

  async render(projectId: string, input: CloudVideoShot, prompt: string, output: string, signal: AbortSignal,
    progress: (percent: number) => void, onTaskId: (id: string) => void): Promise<void> {
    validateCloudVideoShot(input, prompt);
    const providerInfo = VIDEO_GENERATION_PROVIDERS[input.provider];
    const modelLabel = providerInfo.models.find(item => item.id === input.model)?.label ?? input.model;
    const adaptiveFrame = Boolean(input.referenceAssetId) && input.provider === 'byteplus' && input.model.includes('2-5-');
    const formatLabel = adaptiveFrame ? 'adaptive (matches first frame)' : input.format === 'portrait' ? 'portrait (9:16)' : 'landscape (16:9)';
    const resolutionLabel = input.provider === 'google-flow' ? input.resolution ?? 'provider default' : '720p';
    const frameInputs = [
      input.referenceAssetId ? `first-frame asset ${input.referenceAssetId}` : undefined,
      input.endReferenceAssetId ? `end-frame asset ${input.endReferenceAssetId}` : undefined
    ].filter((value): value is string => value !== undefined);
    const requestSummary = `Duration ${input.durationSeconds}s; format ${formatLabel}; resolution ${resolutionLabel}${frameInputs.length ? `; inputs: ${frameInputs.join(', ')}` : ''}.`;
    if (input.provider === 'google-flow') {
      if (!this.googleFlow || input.connectionId !== 'google-flow') {
        throw new CloudVideoError('Sign in to Google Flow in Settings → Video generation APIs and try again.');
      }
      const flowBefore = await this.googleFlow.getStatus({ checkCredits: false }).catch(() => null);
      if (!flowBefore?.installed || !flowBefore.authenticated || !flowBefore.userEmail?.trim()) {
        throw new CloudVideoError('Sign in to Google Flow in Settings → Video generation APIs and try again.');
      }
      const flowKey = flowSessionKey(flowBefore);
      const account = `${flowBefore.userEmail} (profile ${flowBefore.settings.profile})`;
      const destination = flowBefore.settings.projectId ?? 'Google Flow default project';
      const confirmation = await this.confirmGeneration({
        projectId,
        provider: providerInfo.label,
        model: modelLabel,
        input: promptSummary(prompt),
        transmission: `Sends the prompt${frameInputs.length ? ` and ${frameInputs.join(' and ')}` : ''} through your signed-in Google Flow session as ${account}, destination project: ${destination}. ${requestSummary}`,
        cost: cloudVideoCostDisclosure(input, flowBefore.settings.maxCredits)
      });
      const approvalGuard = typeof confirmation === 'function' ? confirmation : null;
      const approved = approvalGuard ? await approvalGuard() : confirmation;
      if (!approved) throw new CloudVideoError('Generation was cancelled or not approved. No provider request was sent.');
      signal.throwIfAborted();
      let frameDir: string | undefined;
      try {
        let initialFramePath: string | undefined;
        let endFramePath: string | undefined;
        if (input.referenceAssetId || input.endReferenceAssetId) {
          frameDir = await mkdtemp(join(tmpdir(), 'openscene-flow-frames-'));
          if (input.referenceAssetId) {
            initialFramePath = await this.exportFlowFrame(projectId, input.referenceAssetId, frameDir, 'first', signal);
          }
          if (input.endReferenceAssetId) {
            endFramePath = await this.exportFlowFrame(projectId, input.endReferenceAssetId, frameDir, 'end', signal);
          }
        }
        const flowAfter = await this.googleFlow.getStatus({ checkCredits: false }).catch(() => null);
        if (!flowAfter || flowSessionKey(flowAfter) !== flowKey) {
          throw new CloudVideoError('The Google Flow connection changed before generation (account, profile, destination project, or credit-cap settings). Review the request again.');
        }
        if (approvalGuard && !await approvalGuard()) {
          throw new CloudVideoError('The workspace is no longer active. No provider request was sent.');
        }
        signal.throwIfAborted();
        const model = GOOGLE_FLOW_VIDEO_MODEL_IDS.includes(input.model as GoogleFlowVideoModelId)
          ? input.model as GoogleFlowVideoModelId
          : 'veo-lite';
        const result = await this.googleFlow.generateVideo({
          prompt,
          model,
          aspectRatio: input.format === 'portrait' ? '9:16' : '16:9',
          durationSeconds: input.durationSeconds,
          ...(input.resolution ? { resolution: input.resolution } : {}),
          ...(initialFramePath ? { initialFramePath } : {}),
          ...(endFramePath ? { endFramePath } : {}),
          ...(input.maxCredits !== undefined ? { maxCredits: input.maxCredits } : {}),
          outputDirectory: dirname(output),
          outputFilePath: output,
          approval: {
            settings: { ...flowBefore.settings },
            userEmail: flowBefore.userEmail,
            ...(approvalGuard?.workspaceIsCurrent ? { workspaceIsCurrent: approvalGuard.workspaceIsCurrent } : {})
          }
        }, signal);
        if (result.mediaId) onTaskId(result.mediaId);
        progress(100);
        return;
      } catch (error) {
        signal.throwIfAborted();
        if (error instanceof CloudVideoError) throw error;
        if (error instanceof GoogleFlowError) {
          throw new CloudVideoError(error.message, {
            ...(error.charged !== undefined ? { charged: error.charged } : {}),
            ...(error.nextAction !== undefined ? { nextAction: error.nextAction } : {})
          });
        }
        throw new CloudVideoError('Google Flow could not finish generating the video.');
      } finally {
        if (frameDir) await rm(frameDir, { recursive: true, force: true }).catch(() => undefined);
      }
    }

    const apiProvider: VideoGenerationApiProviderId = input.provider;
    const saved = await this.credentialFor(apiProvider);
    if (!saved || saved.id !== input.connectionId) throw new CloudVideoError('Refresh the video generation connection and try again.');
    const confirmation = await this.confirmGeneration({
      projectId,
      provider: providerInfo.label,
      model: modelLabel,
      input: promptSummary(prompt),
      transmission: `Sends the prompt${frameInputs.length ? ` and ${frameInputs.join(' and ')}` : ''} to ${providerInfo.label} using the saved video API connection. ${requestSummary}`,
      cost: cloudVideoCostDisclosure(input)
    });
    const approvalGuard = typeof confirmation === 'function' ? confirmation : null;
    const approved = approvalGuard ? await approvalGuard() : confirmation;
    if (!approved) throw new CloudVideoError('Generation was cancelled or not approved. No provider request was sent.');
    signal.throwIfAborted();
    const image = input.referenceAssetId ? await this.firstFrame(projectId, input.referenceAssetId, signal) : undefined;
    if (approvalGuard && !await approvalGuard()) {
      throw new CloudVideoError('The workspace is no longer active. No provider request was sent.');
    }
    const current = await this.credentialFor(apiProvider);
    if (!current || current.id !== saved.id || current.apiKey !== saved.apiKey) {
      throw new CloudVideoError('The video generation connection changed before generation. Review the request again.');
    }
    if (approvalGuard?.workspaceIsCurrent?.() === false) {
      throw new CloudVideoError('The workspace is no longer active. No provider request was sent.');
    }
    const start = createRequest(apiProvider, input, prompt, image);
    signal.throwIfAborted();
    const { id } = await requestJson(start.url, apiProvider, current.apiKey, task, signal, start.body);
    onTaskId(id);
    const url = taskUrl(apiProvider, id);
    for (;;) {
      await delay(this.pollIntervalMs, undefined, { signal });
      const status = await readStatus(url, apiProvider, current.apiKey, signal);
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

import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { GOOGLE_FLOW_IMAGE_ASPECTS, GOOGLE_FLOW_IMAGE_MODEL_IDS, type GoogleFlowStatus } from '../shared/googleFlow';
import { SHOT_REFERENCES } from '../shared/productionAssets';
import type { ApiResponse } from '../shared/models';
import type { MediaAsset, ResultAssetOrigin } from '../shared/timelineTypes';
import type { AssetLibraryStore } from './assetLibraryStore';
import { GoogleFlowError, type GenerationGuard, type GoogleFlowCliService } from './googleFlowCli';
import { fail, ok } from './ipcResponses';
import type { ProjectStore } from './projectStore';

const projectId = z.string().regex(/^[\w-]{1,128}$/u);
const assetId = z.string().regex(/^[\w-]{1,128}$/u);
const model = 'gemini-nano-banana-2.1';
const maxResponseBytes = 16 * 1024 * 1024;
const maxReferenceImageBytes = 10 * 1024 * 1024;
const interaction = z.object({
  steps: z.array(z.object({
    type: z.string(),
    content: z.array(z.object({ type: z.string(), data: z.string().optional(), mime_type: z.string().optional() })).optional()
  }))
});

const generateImageSchema = z.strictObject({
  projectId,
  prompt: z.string().trim().min(1).max(4000),
  provider: z.enum(['gemini', 'google-flow']).default('gemini'),
  model: z.enum(GOOGLE_FLOW_IMAGE_MODEL_IDS).optional(),
  aspectRatio: z.enum(GOOGLE_FLOW_IMAGE_ASPECTS).optional(),
  referenceAssetIds: z.array(assetId).max(4).optional()
});

export type ProductionImageApprovalRequest = {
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

export function detectImageFormat(bytes: Buffer): { readonly mimeType: 'image/png' | 'image/jpeg' | 'image/webp'; readonly extension: '.png' | '.jpg' | '.webp' } | null {
  if (bytes.length >= 8 && bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') {
    return { mimeType: 'image/png', extension: '.png' };
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { mimeType: 'image/jpeg', extension: '.jpg' };
  }
  if (bytes.length >= 12 && bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP') {
    return { mimeType: 'image/webp', extension: '.webp' };
  }
  return null;
}

export function createProductionAssetService(
  projects: ProjectStore,
  assets: AssetLibraryStore,
  referenceDirectory: string,
  getGeminiKey: () => Promise<string | undefined>,
  googleFlow?: Pick<GoogleFlowCliService, 'getStatus' | 'generateImage'>,
  confirmGeneration: (request: ProductionImageApprovalRequest) => Promise<boolean | GenerationGuard> = async () => false
) {
  let generating = false;
  const shutdown = new AbortController();
  return {
    shutdown: () => shutdown.abort(),
    async importReference(payload: unknown): Promise<ApiResponse<MediaAsset>> {
      const parsed = z.strictObject({ projectId, referenceId: z.string() }).safeParse(payload);
      if (!parsed.success) return fail('INVALID_INPUT', 'Choose a project and shot reference.');
      const input = parsed.data;
      const reference = SHOT_REFERENCES.find(entry => entry.id === input.referenceId);
      if (!reference) return fail('INVALID_INPUT', 'Choose a built-in shot reference.');
      const origin: ResultAssetOrigin = { kind: 'shot-reference', resultId: reference.id };
      let directory: string | undefined;
      try {
        const existing = await assets.findByResultOrigin(input.projectId, origin);
        if (existing?.metadata) return ok(existing);
        let asset = existing;
        if (!asset) {
          // Electron can read packaged media, and the normal import transaction copies a real local file.
          directory = await mkdtemp(join(tmpdir(), 'openscene-shot-reference-'));
          const sourcePath = join(directory, reference.id + '.mp4');
          await writeFile(sourcePath, await readFile(join(referenceDirectory, reference.id + '.mp4')));
          try {
            asset = await assets.import({
              projectId: input.projectId, sourcePath, displayName: reference.label + '.mp4',
              kind: 'video', mimeType: 'video/mp4', resultOrigin: origin
            });
          } catch (error) {
            asset = await assets.findByResultOrigin(input.projectId, origin);
            if (!asset) throw error;
          }
        }
        return ok(await assets.updateMetadata({ projectId: input.projectId, assetId: asset.id, durationMs: 3000, width: 640, height: 360 }));
      } catch (error) {
        console.warn('[OpenScene][Reference import]', error);
        return fail('FILE_WRITE_FAILED', 'The reference clip could not be added to the project.');
      } finally {
        if (directory) await rm(directory, { recursive: true, force: true }).catch(() => undefined);
      }
    },
    async generateImage(payload: unknown): Promise<ApiResponse<MediaAsset>> {
      const parsed = generateImageSchema.safeParse(payload);
      if (!parsed.success) return fail('INVALID_INPUT', 'Enter a reference image prompt.');
      if (generating || shutdown.signal.aborted) return fail('INVALID_INPUT', 'Wait for the active image generation to finish.');
      const input = parsed.data;
      generating = true;
      let directory: string | undefined;
      try {
        const project = await projects.open(input.projectId);
        if (!project) return fail('PROJECT_NOT_FOUND', 'Open a project before generating an image.');

        if (input.provider === 'google-flow') {
          if (!googleFlow) return fail('INVALID_INPUT', 'Google Flow image generation is unavailable.');
          const flowBefore = await googleFlow.getStatus({ checkCredits: false }).catch(() => null);
          if (!flowBefore?.installed || !flowBefore.authenticated || !flowBefore.userEmail?.trim()) {
            return fail('INVALID_INPUT', 'Sign in to Google Flow in Settings → Video generation APIs and try again.');
          }
          const flowKey = flowSessionKey(flowBefore);
          const account = `${flowBefore.userEmail} (profile ${flowBefore.settings.profile})`;
          const destination = flowBefore.settings.projectId ?? 'Google Flow default project';
          const referenceAssetIds = input.referenceAssetIds ?? [];
          const referenceLabels = referenceAssetIds.map(refId => project.assets.find(asset => asset.id === refId)?.displayName ?? refId);
          const confirmation = await confirmGeneration({
            projectId: input.projectId,
            provider: 'Google Flow',
            model: input.model ?? 'nano2',
            input: promptSummary(input.prompt),
            transmission: `Sends the prompt${referenceLabels.length ? ` and selected reference image(s): ${referenceLabels.join(', ')}` : ''} through your signed-in Google Flow session as ${account}, destination project: ${destination}.`,
            cost: '0 Flow credits (daily image quota); applicable credit cap: none for image generation. Other provider charges are unknown.'
          });
          const approvalGuard = typeof confirmation === 'function' ? confirmation : null;
          const approved = approvalGuard ? await approvalGuard() : confirmation;
          if (!approved || shutdown.signal.aborted) {
            return fail('PERMISSION_DENIED', 'Image generation was cancelled or not approved. No provider request was sent.');
          }
          if (!await projects.open(input.projectId)) return fail('PROJECT_NOT_FOUND', 'The project is no longer available.');
          const signal = AbortSignal.any([shutdown.signal, AbortSignal.timeout(5 * 60_000)]);
          directory = await mkdtemp(join(tmpdir(), 'openscene-flow-image-'));
          const referenceImagePaths: string[] = [];
          for (const [index, refId] of referenceAssetIds.entries()) {
            const source = await assets.openPlaybackSource(input.projectId, refId);
            if (!source) return fail('INVALID_INPUT', 'Choose reference images from this project.');
            try {
              const extensions: Record<string, string> = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp' };
              const ext = extensions[source.mimeType];
              if (!ext || source.byteLength <= 0 || source.byteLength > maxReferenceImageBytes) {
                return fail('INVALID_INPUT', 'Choose JPEG, PNG, or WebP reference images up to 10 MB.');
              }
              const bytes = await source.file.readFile({ signal });
              const refPath = join(directory, `ref-${index}${ext}`);
              await writeFile(refPath, bytes, { signal });
              referenceImagePaths.push(refPath);
            } finally {
              await source.file.close();
            }
          }
          const flowAfter = await googleFlow.getStatus({ checkCredits: false }).catch(() => null);
          if (!flowAfter || flowSessionKey(flowAfter) !== flowKey) {
            return fail('INVALID_INPUT', 'The Google Flow connection changed before generation (account, profile, destination project, or credit-cap settings). Review the request again.');
          }
          if (signal.aborted) {
            return fail('PERMISSION_DENIED', 'Image generation was cancelled before sending. No provider request was sent.');
          }
          if (approvalGuard && !await approvalGuard()) {
            return fail('PERMISSION_DENIED', 'The workspace is no longer active. No provider request was sent.');
          }
          const generated = await googleFlow.generateImage({
            prompt: input.prompt,
            model: input.model ?? 'nano2',
            aspectRatio: input.aspectRatio ?? '16:9',
            ...(referenceImagePaths.length ? { referenceImagePaths } : {}),
            outputDirectory: directory,
            approval: {
              settings: { ...flowBefore.settings },
              userEmail: flowBefore.userEmail,
              ...(approvalGuard?.workspaceIsCurrent ? { workspaceIsCurrent: approvalGuard.workspaceIsCurrent } : {})
            }
          }, signal);
          const bytes = await readFile(generated.filePath);
          const format = detectImageFormat(bytes);
          if (!format) {
            return fail('UNKNOWN_ERROR', 'Google Flow did not return a supported PNG, JPEG, or WebP image.');
          }
          const asset = await assets.import({
            projectId: input.projectId,
            sourcePath: generated.filePath,
            displayName: `Google Flow reference${format.extension}`,
            kind: 'image',
            mimeType: format.mimeType
          });
          return ok(asset);
        }

        const key = await getGeminiKey();
        if (!key) return fail('INVALID_INPUT', 'Connect Gemini API in AI provider accounts to generate an image.');
        const confirmation = await confirmGeneration({
          projectId: input.projectId,
          provider: 'Gemini API',
          model,
          input: promptSummary(input.prompt),
          transmission: 'Sends the prompt to Gemini using the connected Gemini API key.',
          cost: 'Unknown — provider API charges may apply to the connected Gemini account.'
        });
        const approvalGuard = typeof confirmation === 'function' ? confirmation : null;
        const approved = approvalGuard ? await approvalGuard() : confirmation;
        if (!approved || shutdown.signal.aborted) {
          return fail('PERMISSION_DENIED', 'Image generation was cancelled or not approved. No provider request was sent.');
        }
        if (!await projects.open(input.projectId)) return fail('PROJECT_NOT_FOUND', 'The project is no longer available.');
        if (approvalGuard && !await approvalGuard()) {
          return fail('PERMISSION_DENIED', 'The workspace is no longer active. No provider request was sent.');
        }
        if (await getGeminiKey() !== key) {
          return fail('INVALID_INPUT', 'The Gemini connection changed before generation. Review the request again.');
        }
        if (shutdown.signal.aborted || approvalGuard?.workspaceIsCurrent?.() === false) {
          return fail('PERMISSION_DENIED', 'The workspace is no longer active. No provider request was sent.');
        }
        const signal = AbortSignal.any([shutdown.signal, AbortSignal.timeout(180_000)]);
        const response = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
          method: 'POST', redirect: 'error', signal,
          headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json', 'Api-Revision': '2026-05-20' },
          body: JSON.stringify({ model, input: input.prompt, store: false, response_format: { type: 'image', mime_type: 'image/png' } })
        });
        if (!response.ok || !response.body) {
          await response.body?.cancel();
          return fail('UNKNOWN_ERROR', `Gemini image generation failed (HTTP ${response.status}).`);
        }
        const reader = response.body.getReader();
        const chunks: Uint8Array[] = [];
        let length = 0;
        try {
          for (;;) {
            const chunk = await reader.read();
            if (chunk.done) break;
            length += chunk.value.byteLength;
            if (length > maxResponseBytes) throw new Error('Image response too large');
            chunks.push(chunk.value);
          }
        } finally {
          await reader.cancel().catch(() => undefined);
        }
        const result = interaction.parse(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        const encoded = result.steps.filter(step => step.type === 'model_output').flatMap(step => step.content ?? [])
          .find(part => part.type === 'image' && part.mime_type === 'image/png' && part.data)?.data;
        const bytes = Buffer.from(encoded ?? '', 'base64');
        if (bytes.length < 24 || bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') {
          return fail('UNKNOWN_ERROR', 'Gemini did not return a PNG reference image.');
        }
        signal.throwIfAborted();
        directory = await mkdtemp(join(tmpdir(), 'openscene-reference-image-'));
        const sourcePath = join(directory, 'reference.png');
        await writeFile(sourcePath, bytes);
        const asset = await assets.import({ projectId: input.projectId, sourcePath, displayName: 'Generated reference.png', kind: 'image', mimeType: 'image/png' });
        return ok(asset);
      } catch (error) {
        if (error instanceof GoogleFlowError) {
          return fail('UNKNOWN_ERROR', error.message);
        }
        return fail('UNKNOWN_ERROR', 'The reference image could not be generated or saved.');
      } finally {
        if (directory) await rm(directory, { recursive: true, force: true }).catch(() => undefined);
        generating = false;
      }
    }
  };
}

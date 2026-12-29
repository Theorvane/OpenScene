import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import {
  GOOGLE_FLOW_IMAGE_ASPECTS,
  GOOGLE_FLOW_IMAGE_MODELS,
  GOOGLE_FLOW_IMAGE_MODEL_IDS,
  GOOGLE_FLOW_VIDEO_MODEL_IDS,
  GOOGLE_FLOW_VIDEO_RESOLUTIONS
} from '../shared/googleFlow';
import { VIDEO_GENERATION_PROVIDERS } from '../shared/videoGeneration';
import { clipTimelineEndMs } from '../shared/timelineClipGeometry';
import { placeClip } from '../shared/timelineLogic';
import type { AssetLibraryStore } from './assetLibraryStore';
import { discoverFfmpeg } from './ffmpegDiscovery';
import { measureExportedFile } from './exportMeasurement';
import { extractFlowProjectId } from './googleFlowChrome';
import { GoogleFlowError, type GoogleFlowCliService } from './googleFlowCli';
import { detectImageFormat } from './productionAssets';
import type { ProjectStore } from './projectStore';
import { extractVideoFrames } from './videoFrameAnalysis';
import { GOOGLE_FLOW_IMAGE_TOOL_NAME, GOOGLE_FLOW_VIDEO_TOOL_NAME } from '../shared/productScope';

export const GOOGLE_FLOW_STATUS_TOOL = 'getGoogleFlowStatus';
export const GOOGLE_FLOW_VIDEO_TOOL = GOOGLE_FLOW_VIDEO_TOOL_NAME;
export const GOOGLE_FLOW_IMAGE_TOOL = GOOGLE_FLOW_IMAGE_TOOL_NAME;
export const GOOGLE_FLOW_MODEL = 'veo-lite';
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

export const googleFlowVideoInput = z.object({
  projectId: z.string().min(1).max(128),
  prompt: z.string().trim().min(1).max(4000),
  model: z.enum(GOOGLE_FLOW_VIDEO_MODEL_IDS).default('veo-lite'),
  durationSeconds: z.number().int().min(3).max(15).optional(),
  aspectRatio: z.enum(['16:9', '9:16']).default('16:9'),
  resolution: z.enum(GOOGLE_FLOW_VIDEO_RESOLUTIONS).optional(),
  imageAssetId: z.string().min(1).max(128).optional(),
  endImageAssetId: z.string().min(1).max(128).optional(),
  referenceAssetIds: z.array(z.string().min(1).max(128)).max(7).optional(),
  continueTimeline: z.boolean().default(false),
  flowProjectUrl: z.string().max(512).optional(),
  maxCredits: z.number().int().min(1).max(10000).optional()
}).strict()
  .refine(input => !input.imageAssetId || !input.continueTimeline, 'Choose either an image or the timeline ending.')
  .refine(input => !input.endImageAssetId || Boolean(input.imageAssetId || input.continueTimeline), 'Choose a starting image or continueTimeline when supplying an end frame.')
  .refine(input => !input.referenceAssetIds?.length || (!input.imageAssetId && !input.endImageAssetId && !input.continueTimeline), 'Choose either reference images or frame/timeline continuation, not both.');

export const googleFlowImageInput = z.object({
  projectId: z.string().min(1).max(128),
  prompt: z.string().trim().min(1).max(4000),
  model: z.enum(GOOGLE_FLOW_IMAGE_MODEL_IDS).default('nano2'),
  aspectRatio: z.enum(GOOGLE_FLOW_IMAGE_ASPECTS).default('16:9'),
  referenceAssetIds: z.array(z.string().min(1).max(128)).max(4).optional(),
  flowProjectUrl: z.string().max(512).optional()
}).strict();

type VideoInput = z.input<typeof googleFlowVideoInput>;
type ImageInput = z.input<typeof googleFlowImageInput>;

async function exportProjectImage(
  assets: AssetLibraryStore,
  projectId: string,
  assetId: string,
  directory: string,
  stem: string,
  signal: AbortSignal
): Promise<string> {
  const source = await assets.openPlaybackSource(projectId, assetId);
  if (!source) throw new Error('Could not open the selected reference image.');
  try {
    const extensions: Record<string, string> = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };
    const ext = extensions[source.mimeType];
    if (!ext) throw new Error('Choose an imported JPEG, PNG, or WebP image.');
    if (source.byteLength <= 0 || source.byteLength > MAX_IMAGE_BYTES) throw new Error('Use a reference image up to 10 MB.');
    const bytes = await source.file.readFile({ signal });
    if (bytes.length !== source.byteLength) throw new Error('Could not read the reference image.');
    const path = join(directory, `${stem}${ext}`);
    await writeFile(path, bytes, { signal });
    return path;
  } finally {
    await source.file.close();
  }
}

export class GoogleFlowVideo {
  constructor(
    private readonly projects: ProjectStore,
    private readonly assets: AssetLibraryStore,
    private readonly notify: (projectId: string) => void,
    private readonly cli: Pick<GoogleFlowCliService, 'getStatus' | 'generateVideo' | 'generateImage'>
  ) {}

  async getStatus(turnSignal?: AbortSignal) {
    try {
      const status = await this.cli.getStatus({ checkCredits: true, ...(turnSignal ? { signal: turnSignal } : {}) });
      return {
        success: true,
        ...status,
        videoModels: VIDEO_GENERATION_PROVIDERS['google-flow'].models,
        imageModels: GOOGLE_FLOW_IMAGE_MODELS
      };
    } catch (error) {
      turnSignal?.throwIfAborted();
      return { success: false, error: error instanceof Error ? error.message : 'Could not inspect Google Flow status.' };
    }
  }

  async generate(payload: VideoInput, turnSignal?: AbortSignal) {
    const parsed = googleFlowVideoInput.safeParse(payload);
    if (!parsed.success) return { success: false, error: parsed.error.issues[0]?.message ?? 'The Google Flow video request was invalid.' };
    const input = parsed.data;
    const modelInfo = VIDEO_GENERATION_PROVIDERS['google-flow'].models.find(item => item.id === input.model);
    if (!modelInfo) return { success: false, error: 'Choose a supported Google Flow video model.' };

    if (input.durationSeconds !== undefined) {
      const validDuration = modelInfo.allowedSeconds
        ? modelInfo.allowedSeconds.includes(input.durationSeconds)
        : input.durationSeconds >= modelInfo.minSeconds && input.durationSeconds <= modelInfo.maxSeconds;
      if (!validDuration) {
        return { success: false, error: `Choose a supported duration for ${modelInfo.label}.` };
      }
      if (input.endImageAssetId && modelInfo.maxEndFrameSeconds !== undefined && input.durationSeconds > modelInfo.maxEndFrameSeconds) {
        return { success: false, error: `End-frame animation supports up to ${modelInfo.maxEndFrameSeconds} seconds for ${modelInfo.label}.` };
      }
    }
    if (input.resolution !== undefined && (!modelInfo.resolutions || !modelInfo.resolutions.includes(input.resolution))) {
      return { success: false, error: 'Resolution selection is only supported for Omni 1.2 Flash.' };
    }
    const flowProjectId = input.flowProjectUrl ? extractFlowProjectId(input.flowProjectUrl) : undefined;
    if (input.flowProjectUrl && !flowProjectId) {
      return { success: false, error: 'Provide a valid Google Flow project URL or UUID, or omit it to use your saved Flow project.' };
    }

    const signal = AbortSignal.any([AbortSignal.timeout(15 * 60_000), ...(turnSignal ? [turnSignal] : [])]);
    let temporary: string | undefined;
    try {
      const project = await this.projects.open(input.projectId);
      if (!project) return { success: false, error: 'Project not found.' };
      const ffmpeg = await discoverFfmpeg();
      if (ffmpeg.kind === 'unavailable') return { success: false, error: ffmpeg.reason };

      const tail = project.timeline.tracks.flatMap(track => track.kind === 'video'
        ? track.clips.map(clip => ({ trackId: track.id, clip })) : [])
        .reduce<{ trackId: string; clip: typeof project.timeline.tracks[number]['clips'][number] } | undefined>(
          (latest, item) => !latest || clipTimelineEndMs(item.clip) > clipTimelineEndMs(latest.clip) ? item : latest, undefined);

      temporary = await mkdtemp(join(tmpdir(), 'openscene-google-flow-video-'));
      let initialFramePath: string | undefined;
      let endFramePath: string | undefined;
      let referenceImagePaths: string[] | undefined;

      if (input.continueTimeline) {
        if (!tail || project.assets.find(asset => asset.id === tail.clip.assetId)?.kind !== 'video') {
          return { success: false, error: 'Place a video clip at the end of the timeline to continue it.' };
        }
        const source = await this.assets.openPlaybackSource(project.id, tail.clip.assetId);
        if (!source) return { success: false, error: 'Could not open the final video clip.' };
        try {
          const end = tail.clip.sourceEndMs;
          const [last] = await extractVideoFrames({
            ffmpegPath: ffmpeg.executablePath,
            filePath: source.filePath,
            timestampsMs: [...new Set([1, 42, 84].map(offset => Math.max(tail.clip.sourceStartMs, end - offset)))]
          });
          if (!last) return { success: false, error: 'Could not extract the final frame.' };
          initialFramePath = join(temporary, 'continue-start.jpg');
          await writeFile(initialFramePath, Buffer.from(last.jpegBase64, 'base64'), { signal });
        } finally {
          await source.file.close();
        }
      } else if (input.imageAssetId) {
        initialFramePath = await exportProjectImage(this.assets, project.id, input.imageAssetId, temporary, 'start-frame', signal);
      }

      if (input.endImageAssetId) {
        endFramePath = await exportProjectImage(this.assets, project.id, input.endImageAssetId, temporary, 'end-frame', signal);
      }

      if (input.referenceAssetIds?.length) {
        referenceImagePaths = [];
        for (const [index, refId] of input.referenceAssetIds.entries()) {
          referenceImagePaths.push(await exportProjectImage(this.assets, project.id, refId, temporary, `ref-${index}`, signal));
        }
      }

      signal.throwIfAborted();
      const prompt = input.continueTimeline
        ? 'Use the supplied start frame and continue the scene seamlessly: ' + input.prompt
        : input.prompt;
      const rendered = await this.cli.generateVideo({
        prompt,
        model: input.model,
        aspectRatio: input.aspectRatio,
        ...(input.durationSeconds !== undefined ? { durationSeconds: input.durationSeconds } : {}),
        ...(input.resolution ? { resolution: input.resolution } : {}),
        ...(initialFramePath ? { initialFramePath } : {}),
        ...(endFramePath ? { endFramePath } : {}),
        ...(referenceImagePaths?.length ? { referenceImagePaths } : {}),
        ...(flowProjectId ? { projectId: flowProjectId } : {}),
        ...(input.maxCredits !== undefined ? { maxCredits: input.maxCredits } : {}),
        outputDirectory: temporary
      }, signal);

      const measured = await measureExportedFile({ ffmpegPath: ffmpeg.executablePath, filePath: rendered.filePath });
      if (!measured || measured.durationMs <= 0) throw new Error('The generated video could not be verified.');
      signal.throwIfAborted();

      const generated = await this.assets.import({
        projectId: project.id,
        sourcePath: rendered.filePath,
        displayName: input.continueTimeline ? 'Google Flow continuation.mp4' : 'Google Flow clip.mp4',
        kind: 'video',
        mimeType: 'video/mp4'
      });
      const asset = await this.assets.updateMetadata({
        projectId: project.id,
        assetId: generated.id,
        durationMs: measured.durationMs,
        width: measured.widthPx,
        height: measured.heightPx
      });
      this.notify(project.id);

      if (input.continueTimeline && tail) {
        try {
          const child = await this.projects.createEditVersion(project.id, async (projectId, assetId) =>
            (await this.assets.openPlaybackSource(projectId, assetId))?.file ?? null, new Date(), current => {
            if (JSON.stringify(current.timeline) !== JSON.stringify(project.timeline)) throw new Error('The timeline changed during generation.');
            const timeline = placeClip(current.timeline, {
              trackId: tail.trackId,
              clip: {
                id: randomUUID(),
                assetId: asset.id,
                sourceStartMs: 0,
                sourceEndMs: measured.durationMs,
                sourceDurationMs: measured.durationMs,
                timelineStartMs: clipTimelineEndMs(tail.clip)
              }
            });
            if (!timeline) throw new Error('Could not place the continuation.');
            return timeline;
          }, { signal });
          this.notify(child.id);
          return {
            success: true,
            assetId: asset.id,
            childProjectId: child.id,
            durationMs: measured.durationMs,
            model: input.model,
            ...(rendered.mediaId ? { mediaId: rendered.mediaId } : {})
          };
        } catch {
          turnSignal?.throwIfAborted();
          return {
            success: true,
            assetId: asset.id,
            durationMs: measured.durationMs,
            model: input.model,
            ...(rendered.mediaId ? { mediaId: rendered.mediaId } : {}),
            warning: 'The video is in the media library. It could not be appended to a child edit.'
          };
        }
      }
      return {
        success: true,
        assetId: asset.id,
        durationMs: measured.durationMs,
        model: input.model,
        ...(rendered.mediaId ? { mediaId: rendered.mediaId } : {})
      };
    } catch (error) {
      turnSignal?.throwIfAborted();
      if (error instanceof GoogleFlowError) {
        return {
          success: false,
          error: error.message,
          ...(error.charged ? { charged: error.charged } : {}),
          ...(error.nextAction ? { nextAction: error.nextAction } : {})
        };
      }
      return {
        success: false,
        error: signal.aborted ? 'Google Flow video generation timed out.' :
          error instanceof Error && !('code' in error) ? error.message : 'The Google Flow video could not be imported.'
      };
    } finally {
      if (temporary) await rm(temporary, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
    }
  }

  async generateImage(payload: ImageInput, turnSignal?: AbortSignal) {
    const parsed = googleFlowImageInput.safeParse(payload);
    if (!parsed.success) return { success: false, error: parsed.error.issues[0]?.message ?? 'The Google Flow image request was invalid.' };
    const input = parsed.data;
    const flowProjectId = input.flowProjectUrl ? extractFlowProjectId(input.flowProjectUrl) : undefined;
    if (input.flowProjectUrl && !flowProjectId) {
      return { success: false, error: 'Provide a valid Google Flow project URL or UUID, or omit it to use your saved Flow project.' };
    }

    const signal = AbortSignal.any([AbortSignal.timeout(5 * 60_000), ...(turnSignal ? [turnSignal] : [])]);
    let temporary: string | undefined;
    try {
      const project = await this.projects.open(input.projectId);
      if (!project) return { success: false, error: 'Project not found.' };
      temporary = await mkdtemp(join(tmpdir(), 'openscene-google-flow-image-'));
      let referenceImagePaths: string[] | undefined;
      if (input.referenceAssetIds?.length) {
        referenceImagePaths = [];
        for (const [index, refId] of input.referenceAssetIds.entries()) {
          referenceImagePaths.push(await exportProjectImage(this.assets, project.id, refId, temporary, `ref-${index}`, signal));
        }
      }
      signal.throwIfAborted();
      const rendered = await this.cli.generateImage({
        prompt: input.prompt,
        model: input.model,
        aspectRatio: input.aspectRatio,
        ...(referenceImagePaths?.length ? { referenceImagePaths } : {}),
        ...(flowProjectId ? { projectId: flowProjectId } : {}),
        outputDirectory: temporary
      }, signal);
      const bytes = await readFile(rendered.filePath);
      const format = detectImageFormat(bytes);
      if (!format) {
        return { success: false, error: 'Google Flow did not return a supported PNG, JPEG, or WebP image.' };
      }
      const asset = await this.assets.import({
        projectId: project.id,
        sourcePath: rendered.filePath,
        displayName: `Google Flow image${format.extension}`,
        kind: 'image',
        mimeType: format.mimeType
      });
      this.notify(project.id);
      return {
        success: true,
        assetId: asset.id,
        displayName: asset.displayName,
        mimeType: asset.mimeType,
        model: input.model,
        creditsUsed: 0,
        ...(rendered.mediaId ? { mediaId: rendered.mediaId } : {})
      };
    } catch (error) {
      turnSignal?.throwIfAborted();
      if (error instanceof GoogleFlowError) {
        return {
          success: false,
          error: error.message,
          ...(error.charged ? { charged: error.charged } : {}),
          ...(error.nextAction ? { nextAction: error.nextAction } : {})
        };
      }
      return {
        success: false,
        error: signal.aborted ? 'Google Flow image generation timed out.' :
          error instanceof Error && !('code' in error) ? error.message : 'The Google Flow image could not be imported.'
      };
    } finally {
      if (temporary) await rm(temporary, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
    }
  }
}

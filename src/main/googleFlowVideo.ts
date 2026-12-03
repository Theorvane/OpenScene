import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import { clipTimelineEndMs } from '../shared/timelineClipGeometry';
import { placeClip } from '../shared/timelineLogic';
import type { AssetLibraryStore } from './assetLibraryStore';
import type { ProjectStore } from './projectStore';
import { discoverFfmpeg } from './ffmpegDiscovery';
import { measureExportedFile } from './exportMeasurement';
import { extractVideoFrames } from './videoFrameAnalysis';
import { flowChromeProjectUrl, type GoogleFlowChrome } from './googleFlowChrome';

export const GOOGLE_FLOW_VIDEO_TOOL = 'generateGoogleFlowVideo';
export const GOOGLE_FLOW_MODEL = 'gemini-omni-1.2-flash';
const API = 'https://generativelanguage.googleapis.com/v1beta/interactions';
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_VIDEO_RESPONSE = 160 * 1024 * 1024;

export const googleFlowVideoInput = z.object({
  projectId: z.string().min(1).max(128),
  prompt: z.string().trim().min(1).max(4000),
  durationSeconds: z.number().int().min(3).max(15).optional(),
  aspectRatio: z.enum(['16:9', '9:16']).optional(),
  imageAssetId: z.string().min(1).max(128).optional(),
  continueTimeline: z.boolean().default(false),
  backend: z.enum(['api', 'chrome']).default('api'),
  flowProjectUrl: z.string().max(512).optional()
}).strict().refine(input => !input.imageAssetId || !input.continueTimeline, 'Choose either an image or the timeline ending.');

type Input = z.input<typeof googleFlowVideoInput>;
type Frame = { type: 'image'; data: string; mime_type: 'image/jpeg' | 'image/png' | 'image/webp' };
const block = z.object({ type: z.string(), mime_type: z.string().optional(), data: z.string().optional() });
const interaction = z.object({
  id: z.string().optional(), status: z.string().optional(),
  steps: z.array(z.object({ type: z.string(), content: z.array(block).optional() })).optional()
});

async function readInteraction(response: Response) {
  if (!response.ok) {
    await response.body?.cancel();
    const detail = response.status === 401 || response.status === 403 ? ' Check the Google Gemini API key and video access.'
      : response.status === 429 ? ' Check Google API billing, quota, and rate limits.' : '';
    throw new Error(`Google video generation returned HTTP ${response.status}.${detail}`);
  }
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Google returned an empty response.');
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > MAX_VIDEO_RESPONSE) throw new Error('Google returned a video larger than supported.');
      chunks.push(chunk.value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  let parsed: unknown;
  try { parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new Error('Google returned an invalid video response.'); }
  const validated = interaction.safeParse(parsed);
  if (!validated.success) throw new Error('Google returned an invalid video response.');
  return validated.data;
}

export async function requestGoogleVideo(
  apiKey: string, input: z.output<typeof googleFlowVideoInput>, frame: Frame | undefined, signal: AbortSignal,
  request: typeof fetch = fetch
): Promise<Buffer> {
  const headers = { 'x-goog-api-key': apiKey, 'Content-Type': 'application/json' };
  const prompt = input.continueTimeline ? 'Use the supplied frame as the opening picture. Continue its scene seamlessly: ' + input.prompt : input.prompt;
  let job = await readInteraction(await request(API, {
    method: 'POST', headers, signal, redirect: 'error',
    body: JSON.stringify({
      model: GOOGLE_FLOW_MODEL,
      input: frame ? [frame, { type: 'text', text: prompt }] : prompt,
      response_format: { type: 'video', duration: `${input.durationSeconds ?? 5}s`, ...(input.aspectRatio ? { aspect_ratio: input.aspectRatio } : {}) },
      ...(frame ? { generation_config: { video_config: { task: 'image_to_video' } } } : {})
    })
  }));
  while (job.status === 'in_progress' || job.status === 'queued' || job.status === 'pending') {
    if (!job.id || !/^[A-Za-z0-9_-]{1,200}$/u.test(job.id)) throw new Error('Google returned an invalid generation job.');
    await delay(2500, undefined, { signal });
    job = await readInteraction(await request(`${API}/${job.id}`, { headers, signal, redirect: 'error' }));
  }
  const video = (job.steps ?? []).filter(step => step.type === 'model_output')
    .flatMap(step => step.content ?? []).reverse().find(item => item.type === 'video');
  if (job.status !== 'completed' || !video?.data || video.mime_type !== 'video/mp4') {
    throw new Error('Google did not return an MP4. Check the prompt and Google video generation access.');
  }
  return Buffer.from(video.data, 'base64');
}

export class GoogleFlowVideo {
  constructor(
    private readonly projects: ProjectStore,
    private readonly assets: AssetLibraryStore,
    private readonly apiKey: () => Promise<string | undefined>,
    private readonly notify: (projectId: string) => void,
    private readonly chrome?: Pick<GoogleFlowChrome, 'generate'>
  ) {}

  async generate(payload: Input, turnSignal?: AbortSignal) {
    const parsed = googleFlowVideoInput.safeParse(payload);
    if (!parsed.success) return { success: false, error: 'The Google video request was invalid.' };
    const input = parsed.data;
    const signal = AbortSignal.any([AbortSignal.timeout(8 * 60_000), ...(turnSignal ? [turnSignal] : [])]);
    let temporary: string | undefined;
    try {
      const project = await this.projects.open(input.projectId);
      if (!project) return { success: false, error: 'Project not found.' };
      const viaChrome = input.backend === 'chrome';
      const flowUrl = input.flowProjectUrl ? flowChromeProjectUrl(input.flowProjectUrl) : undefined;
      if (viaChrome && !flowUrl) return { success: false, error: 'Open or create a project in the Flow Chrome window, then paste its project link into chat.' };
      if (viaChrome && !this.chrome) return { success: false, error: 'Google Flow Chrome mode is unavailable.' };
      const chromeDuration = input.durationSeconds ?? 6;
      if (viaChrome && ![4, 6, 8, 10].includes(chromeDuration)) return { success: false, error: 'Choose 4, 6, 8, or 10 seconds for Flow Chrome mode.' };
      const apiKey = viaChrome ? undefined : (await this.apiKey())?.trim();
      if (!viaChrome && !apiKey) return { success: false, error: 'Connect a Google Gemini API key in Settings → AI provider accounts.' };
      const ffmpeg = await discoverFfmpeg();
      if (ffmpeg.kind === 'unavailable') return { success: false, error: ffmpeg.reason };
      const tail = project.timeline.tracks.flatMap(track => track.kind === 'video'
        ? track.clips.map(clip => ({ trackId: track.id, clip })) : [])
        .reduce<{ trackId: string; clip: typeof project.timeline.tracks[number]['clips'][number] } | undefined>(
          (latest, item) => !latest || clipTimelineEndMs(item.clip) > clipTimelineEndMs(latest.clip) ? item : latest, undefined);
      let frame: Frame | undefined;
      if (input.continueTimeline) {
        if (!tail || project.assets.find(asset => asset.id === tail.clip.assetId)?.kind !== 'video') {
          return { success: false, error: 'Place a video clip at the end of the timeline to continue it.' };
        }
        const source = await this.assets.openPlaybackSource(project.id, tail.clip.assetId);
        if (!source) return { success: false, error: 'Could not open the final video clip.' };
        try {
          const end = tail.clip.sourceEndMs;
          const [last] = await extractVideoFrames({ ffmpegPath: ffmpeg.executablePath, filePath: source.filePath,
            timestampsMs: [...new Set([1, 42, 84].map(offset => Math.max(tail.clip.sourceStartMs, end - offset)))] });
          if (!last) return { success: false, error: 'Could not extract the final frame.' };
          frame = { type: 'image', data: last.jpegBase64, mime_type: 'image/jpeg' };
        } finally { await source.file.close(); }
      } else if (input.imageAssetId) {
        const asset = project.assets.find(item => item.id === input.imageAssetId && item.kind === 'image');
        const mime = asset?.mimeType;
        if (mime !== 'image/jpeg' && mime !== 'image/png' && mime !== 'image/webp') {
          return { success: false, error: 'Choose an imported JPEG, PNG, or WebP image.' };
        }
        const source = await this.assets.openPlaybackSource(project.id, input.imageAssetId);
        if (!source) return { success: false, error: 'Could not open the reference image.' };
        try {
          if (source.byteLength > MAX_IMAGE_BYTES) return { success: false, error: 'Use a reference image up to 10 MB.' };
          const bytes = Buffer.alloc(source.byteLength);
          const { bytesRead } = await source.file.read(bytes, 0, bytes.length, 0);
          if (bytesRead !== bytes.length) throw new Error('Could not read the reference image.');
          frame = { type: 'image', data: bytes.toString('base64'), mime_type: mime };
        } finally { await source.file.close(); }
      }
      signal.throwIfAborted();
      temporary = await mkdtemp(join(tmpdir(), 'openscene-google-video-'));
      let filePath: string;
      if (viaChrome && flowUrl && this.chrome) {
        let referencePath: string | undefined;
        if (frame) {
          const extensions = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' } as const;
          referencePath = join(temporary, 'reference.' + extensions[frame.mime_type]);
          await writeFile(referencePath, Buffer.from(frame.data, 'base64'), { signal });
        }
        filePath = await this.chrome.generate({ projectUrl: flowUrl,
          prompt: input.continueTimeline ? 'Use this reference as the first frame and continue the scene: ' + input.prompt : input.prompt,
          duration: chromeDuration, ratio: input.aspectRatio ?? '16:9', directory: temporary,
          ...(referencePath ? { referencePath } : {}) }, signal);
      } else {
        const video = await requestGoogleVideo(apiKey!, input, frame, signal);
        filePath = join(temporary, 'generated.mp4');
        await writeFile(filePath, video, { signal });
      }
      const measured = await measureExportedFile({ ffmpegPath: ffmpeg.executablePath, filePath });
      if (!measured || measured.durationMs <= 0) throw new Error('The generated video could not be verified.');
      signal.throwIfAborted();
      const generated = await this.assets.import({ projectId: project.id, sourcePath: filePath,
        displayName: input.continueTimeline ? 'Google Flow continuation.mp4' : 'Google Flow clip.mp4',
        kind: 'video', mimeType: 'video/mp4' });
      const asset = await this.assets.updateMetadata({ projectId: project.id, assetId: generated.id,
        durationMs: measured.durationMs, width: measured.widthPx, height: measured.heightPx });
      this.notify(project.id);
      if (input.continueTimeline && tail) {
        try {
          const child = await this.projects.createEditVersion(project.id, async (projectId, assetId) =>
            (await this.assets.openPlaybackSource(projectId, assetId))?.file ?? null, new Date(), current => {
            if (JSON.stringify(current.timeline) !== JSON.stringify(project.timeline)) throw new Error('The timeline changed during generation.');
            const timeline = placeClip(current.timeline, { trackId: tail.trackId,
              clip: { id: randomUUID(), assetId: asset.id, sourceStartMs: 0, sourceEndMs: measured.durationMs,
                sourceDurationMs: measured.durationMs, timelineStartMs: clipTimelineEndMs(tail.clip) } });
            if (!timeline) throw new Error('Could not place the continuation.');
            return timeline;
          }, { signal });
          this.notify(child.id);
          return { success: true, assetId: asset.id, childProjectId: child.id, durationMs: measured.durationMs };
        } catch {
          turnSignal?.throwIfAborted();
          return { success: true, assetId: asset.id, durationMs: measured.durationMs,
            warning: 'The video is in the media library. It could not be appended to a child edit.' };
        }
      }
      return { success: true, assetId: asset.id, durationMs: measured.durationMs };
    } catch (error) {
      turnSignal?.throwIfAborted();
      return { success: false, error: signal.aborted ? 'Google video generation timed out.' :
        error instanceof Error && !('code' in error) ? error.message : 'The Google video could not be imported.' };
    } finally {
      if (temporary) await rm(temporary, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
    }
  }
}

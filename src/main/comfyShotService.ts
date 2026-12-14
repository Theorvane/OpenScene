import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, open, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';

import { parseShotNotes, type ShotNotes } from '../shared/productionAssets';
import { HYPERFRAMES_FORMATS, PRODUCTION_SEQUENCE_LIMIT, type ComfyShotJob, type ProductionSequence } from '../shared/comfyShot';
import type { ApiResponse } from '../shared/models';
import { createInitialTimeline, INITIAL_AUDIO_TRACK_ID, INITIAL_VIDEO_TRACK_ID, placeClip } from '../shared/timelineLogic';
import { DEFAULT_CLIP_EFFECTS } from '../shared/timelineTypes';
import type { AssetLibraryStore } from './assetLibraryStore';
import { supportedAssetFormatForExtension } from './assetLibrarySupport';
import { displayedVideoDimensions, ffprobePathFor } from './exportMeasurement';
import { hyperframesTitleSchema, renderHyperframesTitle } from './hyperframesTool';
import { fail, ok } from './ipcResponses';
import type { ProjectStore } from './projectStore';
import { runReaProcess } from './reaVideoAnalysisProcess';
import { formatGoogleFlowErrorMessage } from './googleFlowCli';
import { cloudVideoShotSchema, CloudVideoError, validateCloudVideoShot, type VideoGenerationService } from './videoGenerationService';
import { readWebsiteForVideo } from './websiteProductionSource';

const COMFY_URL = 'http://127.0.0.1:8188';
const MAX_REFERENCE_BYTES = 200_000_000;
const MAX_OUTPUT_BYTES = 512_000_000;
const MAX_JSON_BYTES = 2_000_000;
const MAX_JOB_MS = 30 * 60_000;
const projectId = z.string().regex(/^[\w-]{1,128}$/u);
const jobRequest = z.strictObject({ projectId, jobId: z.string().uuid() });
const sequenceSchema = z.strictObject({
  format: z.enum(HYPERFRAMES_FORMATS),
  scenes: z.array(z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('media'), assetId: projectId, sourceProjectId: projectId.optional() }),
    z.strictObject({ kind: z.literal('title'), title: z.string().trim().min(1).max(100),
      subtitle: z.string().trim().max(140).optional(), durationSeconds: z.number().int().min(2).max(15) }),
    z.strictObject({ kind: z.literal('website'), url: z.url({ protocol: /^https$/u }).max(2048),
      durationSeconds: z.number().int().min(2).max(15) })
  ])).min(1).max(PRODUCTION_SEQUENCE_LIMIT)
});
const startRequest = z.strictObject({
  projectId,
  workflowJson: z.string().min(2).max(500_000).optional(),
  hyperframesTitle: hyperframesTitleSchema.optional(),
  sequence: sequenceSchema.optional(),
  cloudVideo: cloudVideoShotSchema.optional(),
  imageAssetIds: z.array(projectId).max(4).optional(),
  narrationAssetId: projectId.optional(),
  shotNotes: z.custom<ShotNotes>(value => parseShotNotes(value) !== null).optional(),
  shotName: z.string().trim().min(1).max(100),
  prompt: z.string().trim().max(16_000),
  narration: z.string().trim().max(16_000),
  imageAssetId: projectId.optional(),
  structureAssetId: projectId.optional()
});
const workflowSchema = z.record(
  z.string().regex(/^[\w.-]{1,100}$/u),
  z.object({ class_type: z.string().min(1).max(200), inputs: z.record(z.string(), z.unknown()) })
);
const outputSchema = z.object({
  filename: z.string().min(1).max(240).regex(/^[^/\\:\x00-\x1f]+$/u),
  subfolder: z.string().max(400).default('').refine(value => value.split(/[\/\\]/u).every(part => part !== '..' && !part.includes(':'))),
  type: z.literal('output')
});
const dimensions = z.number().int().positive().max(8192);
const probeSchema = z.object({
  format: z.object({ duration: z.coerce.number().positive().max(3600) }),
  streams: z.array(z.object({
    codec_type: z.string(), width: dimensions.optional(), height: dimensions.optional(),
    side_data_list: z.array(z.object({ rotation: z.number().optional() })).optional(),
    tags: z.object({ rotate: z.string().optional() }).optional()
  })).max(32)
});

type Output = z.output<typeof outputSchema>;
type Workflow = z.output<typeof workflowSchema>;
class ShotError extends Error {
  constructor(message: string, readonly sceneNumber?: number) { super(message); }
}

type RunningShot = { controller: AbortController; done: Promise<void> };

function parseWorkflow(raw: string, replacements: Readonly<Record<string, string>> = {}): Workflow {
  try {
    const workflow = workflowSchema.parse(JSON.parse(raw, (_key, value: unknown) => typeof value === 'string'
      ? value.replace(/\{\{(image|structure|prompt|narration)\}\}/gu, (match, name: string) => replacements[name] ?? match)
      : value));
    if (Object.keys(workflow).length > 0 && Object.keys(workflow).length <= 400) return workflow;
  } catch {
    // The editor's workflow JSON and API-format JSON use different shapes.
  }
  throw new ShotError('Use a ComfyUI workflow exported in API format with 1–400 nodes.');
}

async function comfyFetch(path: string, signal: AbortSignal, options?: RequestInit, timeoutMs = 15_000): Promise<Response> {
  try {
    return await fetch(new URL(path, COMFY_URL), {
      ...options, redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
    });
  } catch {
    signal.throwIfAborted();
    throw new ShotError('ComfyUI did not respond at 127.0.0.1:8188.');
  }
}

async function readJson(response: Response): Promise<unknown> {
  if (!response.body) throw new ShotError('ComfyUI returned an empty response.');
  let bytes = 0;
  const buffers: Uint8Array[] = [];
  const reader = response.body.getReader();
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > MAX_JSON_BYTES) throw new ShotError('The ComfyUI response is too large.');
      buffers.push(chunk.value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return JSON.parse(Buffer.concat(buffers).toString('utf8'));
}

function jsonBody(body: object): RequestInit {
  return { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

async function cancelRemote(promptId: string): Promise<void> {
  const signal = AbortSignal.timeout(3000);
  const response = await comfyFetch('/api/jobs/' + encodeURIComponent(promptId) + '/cancel', signal, { method: 'POST' });
  await response.body?.cancel();
  if (response.ok) return;
  // Older servers support deleting a pending prompt. Avoid global /interrupt.
  const queued = await comfyFetch('/queue', signal, jsonBody({ delete: [promptId] }));
  await queued.body?.cancel();
}

function getOutputs(outputs: unknown): Output[] {
  const nodes = z.record(z.string(), z.record(z.string(), z.unknown())).parse(outputs);
  const result = new Map<string, Output>();
  for (const node of Object.values(nodes)) {
    for (const files of Object.values(node)) {
      if (!Array.isArray(files)) continue;
      for (const file of files) {
        const parsed = outputSchema.safeParse(file);
        if (!parsed.success) continue;
        const extension = extname(parsed.data.filename).toLowerCase();
        if (!['.mp4', '.mov', '.webm', '.wav', '.mp3', '.m4a', '.opus', '.flac'].includes(extension)) continue;
        result.set(parsed.data.subfolder + '/' + parsed.data.filename, parsed.data);
      }
    }
  }
  if (result.size === 0 || result.size > 12) throw new ShotError('Save one to twelve video or audio files from the ComfyUI workflow.');
  return [...result.values()];
}

async function downloadOutput(file: Output, path: string, remaining: number, signal: AbortSignal): Promise<number> {
  const query = new URLSearchParams(file);
  const response = await comfyFetch('/view?' + query, signal, undefined, 120_000);
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > remaining) {
    await response.body?.cancel();
    throw new ShotError('A ComfyUI output could not be downloaded within the project media limit.');
  }
  const destination = await open(path, 'wx');
  const reader = response.body.getReader();
  let bytes = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > remaining) throw new ShotError('The ComfyUI outputs exceed the project media limit.');
      await destination.writeFile(chunk.value);
    }
    return bytes;
  } finally {
    await Promise.all([destination.close(), reader.cancel().catch(() => {})]);
  }
}

export class ComfyShotService {
  private readonly jobs = new Map<string, ComfyShotJob>();
  private readonly running = new Map<string, RunningShot>();
  private stopping = false;

  constructor(private readonly projects: ProjectStore, private readonly assets: AssetLibraryStore,
    private readonly ffmpeg: () => Promise<string>, private readonly onChildSaved: (projectId: string) => void,
    private readonly renderTitle = renderHyperframesTitle, private readonly readWebsite = readWebsiteForVideo,
    private readonly videoGeneration?: Pick<VideoGenerationService, 'render'>) {}

  start(payload: unknown): ApiResponse<{ jobId: string }> {
    const input = startRequest.safeParse(payload);
    if (!input.success) return fail('INVALID_INPUT', 'Check the shot name and generation settings.');
    if (this.stopping || this.running.size >= 2) return fail('INVALID_INPUT', 'Wait for an active generation to finish.');
    try {
      const { sequence, hyperframesTitle, cloudVideo, workflowJson, structureAssetId, imageAssetId, imageAssetIds, narrationAssetId } = input.data;
      const otherWorkflows = [sequence, hyperframesTitle, cloudVideo].filter(Boolean);
      if (otherWorkflows.length > 1 || (otherWorkflows.length === 1 &&
        (workflowJson !== undefined || structureAssetId || imageAssetId || imageAssetIds?.length || narrationAssetId))) {
        throw new ShotError('Choose a single generation workflow.');
      }
      if (cloudVideo) {
        if (!this.videoGeneration) throw new ShotError('Video generation connections are unavailable.');
        validateCloudVideoShot(cloudVideo, input.data.prompt);
      }
      if (otherWorkflows.length === 0 && workflowJson === undefined && !structureAssetId) {
        throw new ShotError('Connect a scene video to generate a shot.');
      }
      const workflow = input.data.workflowJson === undefined ? {} : parseWorkflow(input.data.workflowJson);
      const serialized = JSON.stringify(workflow);
      if (serialized.includes('{{image}}') && !input.data.imageAssetId) throw new ShotError('Select a project image for {{image}}.');
      if (serialized.includes('{{structure}}') && !input.data.structureAssetId) throw new ShotError('Select a project reference for {{structure}}.');
    } catch (error) {
      return fail('INVALID_INPUT', error instanceof Error ? error.message : 'The workflow is invalid.');
    }
    if (this.jobs.size >= 80) {
      const retired = [...this.jobs.keys()].find(id => !this.running.has(id));
      if (retired) this.jobs.delete(retired);
    }
    const jobId = randomUUID();
    this.jobs.set(jobId, { projectId: input.data.projectId, jobId, status: 'queued', stage: 'queued',
      ...(input.data.sequence ? { productionKind: 'sequence' } : input.data.cloudVideo ? { productionKind: 'cloud' } : {}) });
    const controller = new AbortController();
    const done = this.run(jobId, input.data, controller.signal).finally(() => this.running.delete(jobId));
    this.running.set(jobId, { controller, done });
    return ok({ jobId });
  }

  get(payload: unknown): ApiResponse<ComfyShotJob> {
    const request = jobRequest.safeParse(payload);
    const job = request.success ? this.jobs.get(request.data.jobId) : undefined;
    return request.success && job?.projectId === request.data.projectId
      ? ok(job) : fail('INVALID_INPUT', 'The generation job could not be found.');
  }

  list(payload: unknown): ApiResponse<readonly ComfyShotJob[]> {
    const request = z.strictObject({ projectId }).safeParse(payload);
    if (!request.success) return fail('INVALID_INPUT', 'The project could not be found.');
    return ok([...this.jobs.values()].filter(job => job.projectId === request.data.projectId).reverse());
  }

  cancel(payload: unknown): ApiResponse<{ accepted: boolean }> {
    const result = this.get(payload);
    if (!result.ok) return result;
    const shot = this.running.get(result.value.jobId);
    if (result.value.status === 'queued' || result.value.status === 'running') shot?.controller.abort();
    return ok({ accepted: Boolean(shot) && (result.value.status === 'queued' || result.value.status === 'running') });
  }

  async shutdown(): Promise<void> {
    this.stopping = true;
    for (const shot of this.running.values()) shot.controller.abort();
    await Promise.allSettled([...this.running.values()].map(shot => shot.done));
  }

  private patch(id: string, update: Partial<ComfyShotJob>): void {
    const current = this.jobs.get(id);
    if (current) this.jobs.set(id, { ...current, ...update });
  }

  private async upload(projectId: string, assetId: string, kinds: readonly string[], signal: AbortSignal): Promise<string> {
    const asset = await this.projects.getAsset(projectId, assetId);
    if (!asset || !kinds.includes(asset.kind)) throw new ShotError('The selected project reference is unavailable.');
    const source = await this.assets.openPlaybackSource(projectId, assetId);
    if (!source) throw new ShotError('The selected project reference could not be opened.');
    try {
      if (source.byteLength > MAX_REFERENCE_BYTES) throw new ShotError('A project reference exceeds the 200 MB upload limit.');
      const bytes = new Uint8Array(source.byteLength);
      let offset = 0;
      while (offset < bytes.length) {
        signal.throwIfAborted();
        const { bytesRead } = await source.file.read(bytes, offset, Math.min(1_048_576, bytes.length - offset), offset);
        if (bytesRead === 0) throw new ShotError('The project reference changed during upload.');
        offset += bytesRead;
      }
      const form = new FormData();
      form.append('image', new Blob([bytes], { type: source.mimeType }), randomUUID() + extname(asset.projectRelativePath));
      const response = await comfyFetch('/upload/image', signal, { method: 'POST', body: form }, 90_000);
      if (!response.ok) {
        await response.body?.cancel();
        throw new ShotError('ComfyUI could not accept the project reference.');
      }
      const uploaded = z.object({ name: z.string().regex(/^[\w.-]{1,240}$/u), subfolder: z.literal('').optional() }).parse(await readJson(response));
      return uploaded.name;
    } finally {
      await source.file.close();
    }
  }

  private async renderScene(ffmpeg: string, input: z.output<typeof startRequest>, output: string, signal: AbortSignal): Promise<void> {
    const project = await this.projects.open(input.projectId);
    if (!project) throw new ShotError('Open a project before generating a shot.');
    const resolveMedia = async (id: string, kind: 'video' | 'image' | 'audio'): Promise<string> => {
      if (!project.assets.some(asset => asset.id === id && asset.kind === kind)) {
        throw new ShotError('A connected project file is unavailable or is the wrong media type.');
      }
      const source = await this.assets.getPlaybackSource(input.projectId, id);
      if (!source) throw new ShotError('A connected project file could not be read.');
      return source.filePath;
    };
    const scene = await resolveMedia(input.structureAssetId!, 'video');
    const references = await Promise.all((input.imageAssetIds ?? []).map(id => resolveMedia(id, 'image')));
    const narration = input.narrationAssetId ? await resolveMedia(input.narrationAssetId, 'audio') : null;
    const args = ['-nostdin', '-v', 'error', '-protocol_whitelist', 'file', '-i', scene];
    for (const reference of references) args.push('-protocol_whitelist', 'file', '-i', reference);
    if (narration) args.push('-protocol_whitelist', 'file', '-i', narration);
    const filters = ['[0:v]scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2,setsar=1[v0]'];
    for (const [index] of references.entries()) {
      const n = index + 1;
      filters.push(`[${n}:v]scale=220:126:force_original_aspect_ratio=decrease[r${n}]`);
      filters.push(`[v${index}][r${n}]overlay=W-w-24:H-h-${24 + index * 140}:eof_action=repeat[v${n}]`);
    }
    args.push('-filter_complex', filters.join(';'), '-map', `[v${references.length}]`);
    if (narration) args.push('-map', `${references.length + 1}:a:0`, '-af', 'apad', '-shortest');
    else args.push('-map', '0:a:0?');
    args.push('-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart', output);
    try {
      await runReaProcess(ffmpeg, args, signal, MAX_JOB_MS);
    } catch {
      signal.throwIfAborted();
      throw new ShotError('The scene and reference media could not be rendered.');
    }
  }

  private async renderSequence(projectId: string, sequence: ProductionSequence, directory: string, ffmpeg: string,
    signal: AbortSignal, onProgress: (percent: number) => void): Promise<string[]> {
    const paths: string[] = [];
    const project = await this.projects.open(projectId);
    const rootId = project?.editVersion?.rootProjectId ?? projectId;
    const related = new Set([projectId, rootId, ...(await this.projects.list())
      .filter(item => item.editVersion?.rootProjectId === rootId).map(item => item.id)]);
    const needsRendering = sequence.scenes.some(scene => scene.kind !== 'media');
    for (const [index, scene] of sequence.scenes.entries()) {
      signal.throwIfAborted();
      const report = (percent: number): void => onProgress(Math.min(99, Math.round((index + percent / 100) / sequence.scenes.length * 100)));
      try {
        if (scene.kind === 'media') {
          const sourceId = scene.sourceProjectId ?? projectId;
          if (!related.has(sourceId)) throw new ShotError('Choose media from this project or one of its edits.');
          const asset = await this.projects.getAsset(sourceId, scene.assetId);
          const source = asset?.kind === 'video' ? await this.assets.getPlaybackSource(sourceId, asset.id) : null;
          if (!source) throw new ShotError('A sequence clip is no longer available in this project.');
          paths.push(source.filePath);
        } else {
          const slot = join(directory, String(index));
          await mkdir(slot);
          const frame = { format: sequence.format, theme: 'indigo' as const, durationSeconds: scene.durationSeconds };
          if (scene.kind === 'title') {
            paths.push(await this.renderTitle(slot, { ...frame, title: scene.title, subtitle: scene.subtitle }, ffmpeg, signal, report));
          } else {
            const site = await this.readWebsite(scene.url, signal);
            const coverFile = site.cover?.type === 'image/png' ? 'cover.png' : site.cover?.type === 'image/jpeg' ? 'cover.jpg'
              : site.cover ? 'cover.webp' : undefined;
            if (coverFile && site.cover) await writeFile(join(slot, coverFile), site.cover.body);
            paths.push(await this.renderTitle(slot, { ...frame, title: site.title, subtitle: site.description }, ffmpeg, signal, report,
              { hostname: site.hostname, ...(coverFile ? { coverFile } : {}) }));
          }
        }
        if (needsRendering) report(100);
      } catch (error) {
        signal.throwIfAborted();
        throw new ShotError(error instanceof Error ? error.message : 'The scene could not be prepared.', index + 1);
      }
    }
    return paths;
  }

  private async run(jobId: string, input: z.output<typeof startRequest>, signal: AbortSignal): Promise<void> {
    let directory: string | undefined;
    let childId: string | undefined;
    let remoteId: string | undefined;
    let outputReady = false;
    let failure: string | undefined;
    let failedScene: number | undefined;
    const jobSignal = AbortSignal.any([signal, AbortSignal.timeout(MAX_JOB_MS)]);
    try {
      if (!await this.projects.open(input.projectId)) throw new ShotError('Open a project before generating a shot.');
      const ffmpeg = await this.ffmpeg().catch(() => {
        throw new ShotError('Install FFmpeg and FFprobe in Settings to import a generated shot.');
      });
      this.patch(jobId, { status: 'running', stage: 'references' });
      let outputs: Output[] = [];
      let localOutputs: readonly string[] | undefined;
      if (input.workflowJson === undefined) {
        this.patch(jobId, { stage: 'workflow' });
        directory = await mkdtemp(join(tmpdir(), 'openscene-shot-'));
        if (input.cloudVideo && this.videoGeneration) {
          const path = join(directory, 'generated.mp4');
          await this.videoGeneration.render(input.projectId, input.cloudVideo, input.prompt, path, jobSignal,
            percent => this.patch(jobId, { progressPercent: percent }),
            id => this.patch(jobId, { providerTaskId: id }));
          localOutputs = [path];
        } else if (input.sequence) {
          localOutputs = await this.renderSequence(input.projectId, input.sequence, directory, ffmpeg, jobSignal,
            percent => this.patch(jobId, { progressPercent: percent }));
        } else if (input.hyperframesTitle) {
          try {
            localOutputs = [await this.renderTitle(directory, input.hyperframesTitle, ffmpeg, jobSignal, percent =>
              this.patch(jobId, { progressPercent: percent }))];
          } catch (error) {
            throw new ShotError(error instanceof Error ? error.message : 'HyperFrames could not render the clip.');
          }
        } else {
          const path = join(directory, 'shot.mp4');
          await this.renderScene(ffmpeg, input, path, jobSignal);
          localOutputs = [path];
        }
      } else {
        const original = JSON.stringify(parseWorkflow(input.workflowJson));
        const cast = parseShotNotes(input.shotNotes)?.characters;
        const promptText = cast?.length ? [input.prompt, 'Cast:', ...cast.map(character =>
          character.description ? `- ${character.name}: ${character.description}` : `- ${character.name}`)].join('\n') : input.prompt;
        const replacements: Record<string, string> = { prompt: promptText, narration: input.narration };
        if (input.imageAssetId && original.includes('{{image}}')) {
          replacements.image = await this.upload(input.projectId, input.imageAssetId, ['image'], jobSignal);
        }
        if (input.structureAssetId && original.includes('{{structure}}')) {
          replacements.structure = await this.upload(input.projectId, input.structureAssetId, ['video', 'image'], jobSignal);
        }
        this.patch(jobId, { stage: 'workflow' });
        const prompt = parseWorkflow(input.workflowJson, replacements);
        // Current ComfyUI accepts a client-generated id, so a lost acknowledgement still has a cancellation target.
        remoteId = jobId;
        const queued = await comfyFetch('/prompt', jobSignal, jsonBody({ prompt, prompt_id: jobId }));
        const ack = z.object({ prompt_id: z.string().uuid() }).safeParse(await readJson(queued));
        if (!queued.ok || !ack.success) {
          if (!queued.ok && queued.status < 500) remoteId = undefined;
          throw new ShotError('ComfyUI rejected the workflow. Check installed nodes, models and inputs in ComfyUI.');
        }
        remoteId = ack.data.prompt_id;
        for (;;) {
          const response = await comfyFetch('/history/' + encodeURIComponent(remoteId), jobSignal);
          if (!response.ok) {
            await response.body?.cancel();
            throw new ShotError('ComfyUI could not return the workflow history.');
          }
          const history = z.record(z.string(), z.object({
            outputs: z.unknown(), status: z.object({ status_str: z.string() })
          })).parse(await readJson(response));
          const item = history[remoteId];
          if (item) {
            if (item.status.status_str !== 'success') throw new ShotError('The ComfyUI workflow failed. Check the failed node in ComfyUI.');
            outputs = getOutputs(item.outputs);
            outputReady = true;
            break;
          }
          await delay(1000, undefined, { signal: jobSignal });
        }
      }
      this.patch(jobId, { stage: 'importing' });
      directory ??= await mkdtemp(join(tmpdir(), 'openscene-comfy-'));
      let remaining = MAX_OUTPUT_BYTES;
      const media = [];
      const workDirectory = directory;
      const files = localOutputs ?? outputs.map((output, index) => join(workDirectory, 'output-' + index + extname(output.filename).toLowerCase()));
      for (const [index, file] of files.entries()) {
        const extension = extname(file).toLowerCase();
        let path = file;
        const remote = outputs[index];
        if (remote) remaining -= await downloadOutput(remote, path, remaining, jobSignal);
        const probe = await runReaProcess(ffprobePathFor(ffmpeg), ['-v', 'error', '-protocol_whitelist', 'file', '-format_whitelist',
          'mov,matroska,webm,wav,mp3,ogg,flac', '-show_entries',
          'format=duration:stream=codec_type,width,height:stream_side_data=rotation:stream_tags=rotate', '-of', 'json', path], jobSignal, 20_000);
        const measured = probeSchema.parse(JSON.parse(probe.stdout));
        const picture = measured.streams.find(stream => stream.codec_type === 'video');
        const displayed = picture ? displayedVideoDimensions(picture) : null;
        const kind = picture ? 'video' : 'audio';
        let format = supportedAssetFormatForExtension(extension, kind);
        if (extension === '.flac' && kind === 'audio') {
          const wave = join(directory, 'converted-' + index + '.wav');
          await runReaProcess(ffmpeg, ['-nostdin', '-v', 'error', '-protocol_whitelist', 'file', '-f', 'flac', '-i', path, '-c:a', 'pcm_s16le', wave], jobSignal, 60_000);
          path = wave;
          format = supportedAssetFormatForExtension('.wav', kind);
        }
        if (!format || measured.format.duration < 0.001 || !measured.streams.some(stream => stream.codec_type === kind) ||
            (picture && (!displayed?.widthPx || !displayed.heightPx))) {
          throw new ShotError('A generated file has an unsupported media format.');
        }
        media.push({ path, format, durationMs: Math.round(measured.format.duration * 1000), width: displayed?.widthPx, height: displayed?.heightPx });
      }
      jobSignal.throwIfAborted();
      if (!media.some(item => item.format.kind === 'video')) throw new ShotError('The result needs at least one video clip.');
      const child = await this.projects.create({ name: input.shotName });
      childId = child.id;
      let timeline = createInitialTimeline();
      let videoStart = 0;
      let audioStart = 0;
      for (const [index, item] of media.entries()) {
        jobSignal.throwIfAborted();
        const imported = await this.assets.import({
          projectId: child.id, sourcePath: item.path, kind: item.format.kind, mimeType: item.format.mimeType,
          displayName: input.shotName + ' ' + (index + 1) + item.format.extension
        });
        const asset = await this.assets.updateMetadata({
          projectId: child.id, assetId: imported.id, durationMs: item.durationMs,
          ...(item.width && item.height ? { width: item.width, height: item.height } : {})
        });
        const video = asset.kind === 'video';
        const next = placeClip(timeline, {
          trackId: video ? INITIAL_VIDEO_TRACK_ID : INITIAL_AUDIO_TRACK_ID,
          clip: {
            id: randomUUID(), assetId: asset.id, timelineStartMs: video ? videoStart : audioStart,
            sourceStartMs: 0, sourceEndMs: item.durationMs, sourceDurationMs: item.durationMs, effects: DEFAULT_CLIP_EFFECTS
          }
        });
        if (!next) throw new ShotError('The generated media could not fit the editable timeline.');
        timeline = next;
        if (video) videoStart += item.durationMs;
        else audioStart += item.durationMs;
      }
      const notes = parseShotNotes(input.shotNotes);
      await this.projects.saveGeneratedShotEdit(child.id, input.projectId, timeline, jobSignal, notes ? {
        description: notes.description, characters: notes.characters.map(({ name, description }) => ({ name, description }))
      } : undefined);
      childId = undefined;
      this.patch(jobId, { status: 'completed', stage: 'finished', resultProjectId: child.id });
      this.onChildSaved(child.id);
    } catch (error) {
      if (error instanceof ShotError) {
        failure = error.message;
        failedScene = error.sceneNumber;
      } else if (error instanceof CloudVideoError) {
        failure = formatGoogleFlowErrorMessage(error.message, error.charged, error.nextAction);
      }
      if (jobSignal.aborted && !signal.aborted) failure = input.cloudVideo
        ? 'Stopped waiting for the provider. Check its dashboard before retrying.' : 'The shot generation timed out.';
    } finally {
      if (remoteId && !outputReady) await cancelRemote(remoteId).catch(() => {});
      if (childId) await this.projects.delete(childId).catch(() => {});
      if (directory) await rm(directory, { recursive: true, force: true }).catch(() => {});
      if (this.jobs.get(jobId)?.status !== 'completed') {
        this.patch(jobId, signal.aborted ? { status: 'canceled', stage: 'finished' } : {
          status: 'failed', stage: 'finished', ...(failedScene === undefined ? {} : { sceneNumber: failedScene }), error: failure ?? (input.cloudVideo ? 'The generated video could not be saved.' : input.sequence ? 'The sequence could not be saved.' : input.hyperframesTitle ? 'The HyperFrames shot could not be generated or imported.' : 'The ComfyUI shot could not be generated or imported.')
        });
      }
    }
  }
}

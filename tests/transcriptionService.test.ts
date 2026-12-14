import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, realpath, open, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AIMessage } from '@langchain/core/messages';

import { TranscriptionService } from '../src/main/transcriptionService';
import { discoverFfmpeg } from '../src/main/ffmpegDiscovery';
import { createSubtitleExportTool } from '../src/main/subtitleExportTool';
import { registerProjectSubtitleFiles } from '../src/main/projectSubtitleFiles';
import { IPC_CHANNELS } from '../src/shared/ipc';
import type { IpcMain } from 'electron';
import type { MediaAsset } from '../src/shared/timelineTypes';

const directories: string[] = [];
afterEach(async () => { await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true }))); });

async function sourceFixture() {
  const directory = await mkdtemp(join(await realpath(tmpdir()), 'openscene-transcription-service-'));
  directories.push(directory);
  const filePath = join(directory, 'voice.wav');
  await writeFile(filePath, Buffer.from([1, 2, 3]));
  return { directory, filePath };
}

const asset: MediaAsset = {
  id: 'audio-1', displayName: 'voice.wav', projectRelativePath: 'assets/voice.wav', kind: 'audio', mimeType: 'audio/wav', byteLength: 3,
  metadata: { durationMs: 2_000 }, createdAt: '2026-09-06T00:00:00.000Z', updatedAt: '2026-09-06T00:00:00.000Z'
};
const runtime = { executablePath: 'whisper-cli', modelPath: 'model.bin', executableName: 'whisper-cli', modelName: 'model.bin', version: 'test', checksumVerified: true };

describe('TranscriptionService', () => {
  it('transcribes a selected source window from a separate Opus asset', async () => {
    const { filePath } = await sourceFixture();
    const opus: MediaAsset = { ...asset, displayName: 'speech.opus', mimeType: 'audio/ogg', metadata: { durationMs: 600_000 } };
    const transcribe = vi.fn(async () => [{ id: 'cue', text: 'Verified.', startMs: 300, endMs: 900 }]);
    const service = new TranscriptionService({
      getAsset: async () => opus,
      openAsset: async () => ({ file: await open(filePath, 'r'), filePath, mimeType: opus.mimeType, byteLength: 3 }),
      discoverFfmpeg: async () => ({ kind: 'system', executablePath: 'ffmpeg' }),
      resolveRuntime: async () => ({ status: { ready: true, checksumVerified: true }, runtime }),
      transcribe
    });
    expect(await service.inspectVideoSpeech({ projectId: 'project-1', assetId: opus.id, startMs: 591_000, endMs: 593_000 }))
      .toMatchObject({ success: true, cues: [{ text: 'Verified.', startMs: 591_300, endMs: 591_900 }] });
    expect(transcribe).toHaveBeenCalledWith(expect.objectContaining({
      range: { startMs: 591_000, endMs: 593_000 }, sourceFileName: 'speech.opus'
    }));
  });

  it.each([true, false])('writes SRT with unchanged timing when AI review succeeds=%s', async reviewed => {
    const { directory, filePath } = await sourceFixture();
    const projectFolder = join(directory, 'project');
    await mkdir(projectFolder);
    const service = new TranscriptionService({
      getAsset: async () => asset,
      openAsset: async () => ({ file: await open(filePath, 'r'), filePath, mimeType: asset.mimeType, byteLength: 3 }),
      discoverFfmpeg: async () => ({ kind: 'system', executablePath: 'ffmpeg' }),
      resolveRuntime: async () => ({ status: { ready: true, checksumVerified: true }, runtime }),
      transcribe: async () => [{ id: 'cue-1', text: 'Caption', startMs: 100, endMs: 1250 }]
    });
    const handlers = new Map<string, (...args: unknown[]) => unknown>();
    const ipc = { handle: (channel: string, handler: (...args: unknown[]) => unknown) => handlers.set(channel, handler) } as unknown as IpcMain;
    const notify = vi.fn();
    let destination: string | undefined;
    const selectFile = vi.fn(async () => destination);
    const registerFile = registerProjectSubtitleFiles(ipc, join(directory, 'subtitle-library'), async () => projectFolder, async () => true, vi.fn(), notify, selectFile);
    const reviewedText = reviewed ? 'Caption.' : 'Caption';
    const model = { invoke: vi.fn(async () => new AIMessage(reviewed
      ? '{"corrections":[{"index":0,"text":"Caption."}]}'
      : '{"corrections":[{"index":9,"text":"Outside this batch."}]}')) };
    const save = createSubtitleExportTool(service, registerFile, () => model);
    const progress = vi.fn();
    const result = await save.invoke({ projectId: 'project-1', assetId: asset.id, language: 'auto' }, {
      configurable: {
        editProjectContext: JSON.stringify({ projectId: 'project-1', name: 'Test', assetCount: 1, trackCount: 1 }),
        modelId: 'fixture',
        reportAgentToolProgress: progress
      }
    });
    expect(result).toMatchObject({ success: true, addedToProject: true, cueCount: 1,
      reviewStatus: reviewed ? 'completed' : 'unavailable', correctedCueCount: reviewed ? 1 : 0 });
    expect(model.invoke).toHaveBeenCalledOnce();
    expect(selectFile).not.toHaveBeenCalled();
    expect(progress).toHaveBeenCalledWith({ stage: 'queued' });
    expect(progress).toHaveBeenLastCalledWith({ stage: 'saving' });
    expect(notify).toHaveBeenCalledWith('project-1');
    const frame = {};
    const event = { senderFrame: frame, sender: { mainFrame: frame } };
    const list = async () => await handlers.get(IPC_CHANNELS.projectSubtitlesList)!(event, 'project-1') as
      { ok: true; value: { id: string; name: string }[] };
    const extracted = await list();
    expect(extracted).toMatchObject({ ok: true, value: [{ name: 'subtitles.srt' }] });
    expect(await handlers.get(IPC_CHANNELS.projectSubtitleRead)!(event, 'project-1', extracted.value[0]?.id))
      .toMatchObject({ ok: true, value: [{ text: reviewedText, startMs: 100, endMs: 1250 }] });
    destination = join(projectFolder, 'subtitles', extracted.value[0]!.id);
    expect(result).toMatchObject({ fileName: extracted.value[0]!.id });
    expect(await readFile(destination, 'utf8')).toBe(`1\r\n00:00:00,100 --> 00:00:01,250\r\n${reviewedText}\r\n`);
    expect(await handlers.get(IPC_CHANNELS.projectSubtitleImport)!(event, 'project-1')).toEqual({ ok: true, value: true });
    const imported = (await list()).value.find(file => file.id !== extracted.value[0]?.id);
    expect(imported?.name).toBe(extracted.value[0]!.id);
    expect(await handlers.get(IPC_CHANNELS.projectSubtitleRemove)!(event, 'project-1', imported?.id)).toEqual({ ok: true, value: true });
    expect(await list()).toEqual(extracted);
    expect(await readFile(destination, 'utf8')).toContain('Caption');
  });

  it('identifies a video-only file before invoking Whisper', async ({ skip }) => {
    const ffmpeg = await discoverFfmpeg();
    if (ffmpeg.kind === 'unavailable') return skip();
    const { directory } = await sourceFixture();
    const filePath = join(directory, 'silent.mp4');
    await promisify(execFile)(ffmpeg.executablePath, [
      '-v', 'error', '-f', 'lavfi', '-i', 'color=black:size=64x64', '-t', '1', '-c:v', 'mpeg4', filePath
    ]);
    const byteLength = (await stat(filePath)).size;
    const video: MediaAsset = { ...asset, kind: 'video', displayName: 'silent.mp4', mimeType: 'video/mp4', byteLength };
    const service = new TranscriptionService({
      getAsset: async () => video,
      openAsset: async () => ({ file: await open(filePath, 'r'), filePath, mimeType: video.mimeType, byteLength }),
      discoverFfmpeg: async () => ffmpeg,
      resolveRuntime: async () => ({ status: { ready: true, checksumVerified: true }, runtime })
    });
    expect(await service.inspectVideoSpeech({ projectId: 'project-1', assetId: video.id, startMs: 0, endMs: 500 }))
      .toEqual({ success: false, error: 'This source file has no audio track to transcribe.' });
    const started = await service.start({ projectId: 'project-1', assetId: video.id, language: 'auto' });
    if (!started.ok) throw new Error(started.error.message);
    await vi.waitFor(() => expect(service.isSettled(started.value.id)).toBe(true));
    expect(service.get(started.value.id)).toMatchObject({ status: 'failed', errorCode: 'no_audio_track' });
  });

  it('reaches completed with a path-free review draft', async () => {
    const fixture = await sourceFixture();
    const service = new TranscriptionService({
      getAsset: async () => asset,
      openAsset: async () => ({ file: await open(fixture.filePath, 'r'), filePath: fixture.filePath, mimeType: asset.mimeType, byteLength: 3 }),
      discoverFfmpeg: async () => ({ kind: 'system', executablePath: 'ffmpeg' }),
      resolveRuntime: async () => ({ status: { ready: true, checksumVerified: true }, runtime }),
      transcribe: async ({ onStage, onProgress }) => {
        onStage('normalizing'); onProgress(20); onStage('transcribing'); onProgress(90);
        return [{ id: 'transcript-cue-1', text: 'Ready.', startMs: 0, endMs: 1_000 }];
      }
    });
    const started = await service.start({ projectId: 'project-1', assetId: 'audio-1', language: 'en' });
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    await vi.waitFor(() => expect(service.get(started.value.id)?.status).toBe('completed'));
    const completed = service.get(started.value.id)!;
    expect(completed.draft?.cues[0]?.text).toBe('Ready.');
    expect(JSON.stringify(completed)).not.toContain(fixture.directory);
  });

  it('cancels an active process into a terminal state', async () => {
    const fixture = await sourceFixture();
    const service = new TranscriptionService({
      getAsset: async () => asset,
      openAsset: async () => ({ file: await open(fixture.filePath, 'r'), filePath: fixture.filePath, mimeType: asset.mimeType, byteLength: 3 }),
      discoverFfmpeg: async () => ({ kind: 'system', executablePath: 'ffmpeg' }),
      resolveRuntime: async () => ({ status: { ready: true, checksumVerified: true }, runtime }),
      transcribe: async ({ signal, onStage }) => {
        onStage('transcribing');
        await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }));
        throw new Error('cancelled');
      }
    });
    const started = await service.start({ projectId: 'project-1', assetId: 'audio-1', language: 'auto' });
    if (!started.ok) throw new Error('start failed');
    await vi.waitFor(() => expect(service.get(started.value.id)?.status).toBe('transcribing'));
    expect(service.cancel(started.value.id)).toEqual({ ok: true, value: { cancelled: true } });
    await vi.waitFor(() => expect(service.get(started.value.id)?.status).toBe('cancelled'));
  });

  it('reports missing runtime as a failed terminal job', async () => {
    const service = new TranscriptionService({
      getAsset: async () => asset,
      openAsset: async () => null,
      discoverFfmpeg: async () => ({ kind: 'system', executablePath: 'ffmpeg' }),
      resolveRuntime: async () => ({ status: { ready: false, checksumVerified: false, reason: 'Configure Whisper.' } })
    });
    const started = await service.start({ projectId: 'project-1', assetId: 'audio-1', language: 'vi' });
    if (!started.ok) throw new Error('start failed');
    await vi.waitFor(() => expect(service.get(started.value.id)?.status).toBe('failed'));
    expect(service.get(started.value.id)?.error).toBe('Configure Whisper.');
  });
});

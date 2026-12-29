import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, mkdtemp, open, realpath, rm, writeFile, type FileHandle } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { OPENAI_SPEECH_VOICES, SPEECH_PROVIDERS, speechConfigureSchema, speechJobRequest, speechStartSchema, speechVoiceRequest, type SpeechConnection, type SpeechJob, type SpeechProvider, type SpeechStart, type SpeechVoice } from '../shared/speechGeneration';
import { speechPreviewUrl } from '../shared/mediaPlaybackUrls';
import type { ApiResponse } from '../shared/models';
import type { MediaAsset } from '../shared/timelineTypes';
import type { ProjectStore } from './projectStore';
import type { AssetLibraryStore, OpenedAssetPlaybackSource } from './assetLibraryStore';
import type { CredentialStore } from './credentialStore';
import { savedProjectRoot } from './projectEditFamily';
import { ok, fail } from './ipcResponses';
import { synthesizeSpeech, readSpeechBytes } from './speechGenerationProviders';
const savedConnection = z.object({ id: z.string().uuid(), label: z.string().max(80), apiKey: z.string().min(1).max(4096) });
const slot = (provider: SpeechProvider) => `speech-generation:${provider}`;
export type SpeechGenerationApprovalRequest = {
  readonly projectId: string;
  readonly provider: string;
  readonly model: string;
  readonly input: string;
  readonly transmission: string;
  readonly cost: string;
};
function scriptSummary(script: string): string {
  return script.length > 500 ? `${script.slice(0, 500)}…` : script;
}
type Entry = { job: SpeechJob; input: SpeechStart; epoch: number; controller: AbortController; done: Promise<void>; settled: boolean; directory?: string | undefined; path?: string | undefined; byteLength?: number; handles: Set<FileHandle>; cleanupPromise?: Promise<void> | undefined; importPromise?: Promise<ApiResponse<{ projectId: string; asset: MediaAsset }>>; importedAssetId?: string; approvalGuard?: (() => boolean | Promise<boolean>) | undefined };
export class SpeechGenerationService {
  private entries = new Map<string, Entry>();
  private epochs: Record<SpeechProvider, number> = { openai_tts: 0, elevenlabs: 0 };
  private configuring: Record<SpeechProvider, number> = { openai_tts: 0, elevenlabs: 0 };
  private pending = 0;
  private stopped = false;
  private canonicalRoot: string | undefined;
  constructor(private readonly directory: string, private readonly projects: Pick<ProjectStore, 'open'>,
    private readonly assets: Pick<AssetLibraryStore, 'import' | 'updateMetadata'>,
    private readonly credentials: Pick<CredentialStore, 'getCredentialValue' | 'setCredential'>,
    private readonly notify: (projectId: string, asset: MediaAsset) => void,
    private readonly dependencies: { synthesize?: typeof synthesizeSpeech; fetcher?: typeof fetch; confirmGeneration?: (request: SpeechGenerationApprovalRequest) => Promise<boolean | (() => boolean | Promise<boolean>)> } = {}) {}
  private async credential(provider: SpeechProvider) {
    const raw = await this.credentials.getCredentialValue(slot(provider)); return raw ? savedConnection.parse(JSON.parse(raw)) : null;
  }
  async connections(): Promise<ApiResponse<readonly SpeechConnection[]>> {
    try { const values = await Promise.all((Object.keys(SPEECH_PROVIDERS) as SpeechProvider[]).map(async provider => {
      const value = await this.credential(provider); return value ? { provider, id: value.id, label: value.label } : null;
    })); return ok(values.filter(value => value !== null)); } catch { return fail('UNKNOWN_ERROR', 'Could not load speech API connections.'); }
  }
  async configure(payload: unknown): Promise<ApiResponse<readonly SpeechConnection[]>> {
    const parsed = speechConfigureSchema.safeParse(payload); if (!parsed.success) return fail('INVALID_INPUT', 'Enter a valid speech API connection.');
    const input = parsed.data; this.epochs[input.provider]++; this.configuring[input.provider]++;
    try {
      await Promise.all([...this.entries.values()].filter(entry => entry.input.provider === input.provider && !entry.importPromise).map(entry => this.cancel({ projectId: entry.job.projectId, jobId: entry.job.jobId })));
      await this.credentials.setCredential(slot(input.provider), input.kind === 'connect' ? JSON.stringify({ id: randomUUID(), label: input.label || SPEECH_PROVIDERS[input.provider].label, apiKey: input.apiKey }) : '');
      return this.connections();
    } catch { return fail('UNKNOWN_ERROR', 'Could not save the speech API connection.'); } finally { this.configuring[input.provider]--; }
  }
  async voices(payload: unknown): Promise<ApiResponse<readonly SpeechVoice[]>> {
    const parsed = speechVoiceRequest.safeParse(payload); if (!parsed.success) return fail('INVALID_INPUT', 'Choose a speech API connection.');
    try {
      const input = parsed.data, saved = await this.credential(input.provider);
      if (this.configuring[input.provider] || !saved || saved.id !== input.connectionId) return fail('INVALID_INPUT', 'Refresh the speech API connection.');
      if (input.provider === 'openai_tts') return ok(OPENAI_SPEECH_VOICES.map(id => ({ id, name: id })));
      const response = await (this.dependencies.fetcher ?? fetch)('https://api.elevenlabs.io/v2/voices?page_size=100', { redirect: 'error', signal: AbortSignal.timeout(15000), headers: { 'xi-api-key': saved.apiKey } });
      const bytes = await readSpeechBytes(response, 1_000_000);
      const data = z.object({ voices: z.array(z.object({ voice_id: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/u), name: z.string().min(1).max(200) })).max(100) }).parse(JSON.parse(bytes.toString('utf8')));
      return ok(data.voices.map(voice => ({ id: voice.voice_id, name: voice.name })));
    } catch { return fail('UNKNOWN_ERROR', 'Could not load voices. Check the speech API key and connection.'); }
  }
  async start(payload: unknown, cancellation?: AbortSignal, approvalContext?: 'agent-graph'): Promise<ApiResponse<SpeechJob>> {
    const parsed = speechStartSchema.safeParse(payload); if (!parsed.success) return fail('INVALID_INPUT', 'Review the script, voice and paid API consent before generating.');
    if (cancellation?.aborted || this.stopped || this.pending + [...this.entries.values()].filter(entry => entry.job.status === 'generating').length >= 2) return fail('INVALID_INPUT', 'Wait for an active voice generation to finish.');
    const input = parsed.data, epoch = this.epochs[input.provider];
    if (this.configuring[input.provider]) return fail('INVALID_INPUT', 'Wait for the speech API connection update to finish.');
    this.pending++;
    try {
      for (const [id, entry] of this.entries) if (['failed', 'cancelled', 'imported'].includes(entry.job.status) && entry.settled && !entry.importPromise) { await this.cleanup(entry); this.entries.delete(id); }
      if (this.entries.size >= 24) return fail('INVALID_INPUT', 'Save or discard existing voice previews first.');
      if (!await savedProjectRoot(this.projects, input.projectId)) return fail('INVALID_INPUT', 'Choose a saved project for voice generation.');
      const saved = await this.credential(input.provider);
      if (this.configuring[input.provider] || !saved || saved.id !== input.connectionId || epoch !== this.epochs[input.provider] || cancellation?.aborted || this.stopped) return fail('INVALID_INPUT', 'Refresh the speech API connection.');
      if (input.provider === 'openai_tts' && !(OPENAI_SPEECH_VOICES as readonly string[]).includes(input.voiceId)) return fail('INVALID_INPUT', 'Choose an available OpenAI voice.');
      let approvalGuard: (() => boolean | Promise<boolean>) | undefined;
      if (approvalContext !== 'agent-graph') {
        const confirmation = await (this.dependencies.confirmGeneration ?? (async () => false))({
          projectId: input.projectId,
          provider: SPEECH_PROVIDERS[input.provider].label,
          model: SPEECH_PROVIDERS[input.provider].model,
          input: scriptSummary(input.script),
          transmission: `Sends the script and voice settings (${input.voiceId}, ${input.delivery}, ${input.speed}x) to the ${SPEECH_PROVIDERS[input.provider].label} speech API using the saved connection.`,
          cost: 'Unknown — paid provider API charges may apply even if generation is cancelled.'
        });
        approvalGuard = typeof confirmation === 'function' ? confirmation : undefined;
        const approved = approvalGuard ? await approvalGuard() : confirmation;
        if (!approved) return fail('PERMISSION_DENIED', 'Voice generation was cancelled or not approved. No provider request was sent.');
        if (cancellation?.aborted || this.stopped) return fail('INVALID_INPUT', 'Voice generation was cancelled before sending.');
        if (this.configuring[input.provider] || epoch !== this.epochs[input.provider]) return fail('INVALID_INPUT', 'The speech connection changed before generation. Review the request again.');
        const current = await this.credential(input.provider);
        if (!current || current.id !== saved.id || current.apiKey !== saved.apiKey) return fail('INVALID_INPUT', 'The speech connection changed before generation. Review the request again.');
        if (!await savedProjectRoot(this.projects, input.projectId)) return fail('INVALID_INPUT', 'The voice target project is unavailable.');
        if (approvalGuard && !await approvalGuard()) return fail('PERMISSION_DENIED', 'The workspace is no longer active. No provider request was sent.');
      }
      const job: SpeechJob = { jobId: randomUUID(), projectId: input.projectId, provider: input.provider, status: 'generating' };
      const entry: Entry = { job, input, epoch, controller: new AbortController(), done: Promise.resolve(), settled: false, handles: new Set(), ...(approvalGuard ? { approvalGuard } : {}) };
      const abort = () => entry.controller.abort();
      cancellation?.addEventListener('abort', abort, { once: true });
      if (cancellation?.aborted) entry.controller.abort();
      this.entries.set(job.jobId, entry); entry.done = this.run(entry).finally(() => { entry.settled = true; cancellation?.removeEventListener('abort', abort); }); return ok({ ...job });
    } catch { return fail('UNKNOWN_ERROR', 'Could not start voice generation.'); } finally { this.pending--; }
  }
  private async run(entry: Entry): Promise<void> {
    const signal = entry.controller.signal;
    try {
      const saved = await this.credential(entry.input.provider);
      signal.throwIfAborted();
      if (this.configuring[entry.input.provider] || !saved || saved.id !== entry.input.connectionId || this.epochs[entry.input.provider] !== entry.epoch || this.stopped) throw new Error('Connection changed');
      if (entry.approvalGuard && !await entry.approvalGuard()) throw new Error('Workspace inactive');
      const audio = await (this.dependencies.synthesize ?? synthesizeSpeech)(entry.input, saved.apiKey, signal);
      signal.throwIfAborted();
      if (this.epochs[entry.input.provider] !== entry.epoch || this.stopped || [...this.entries.values()].reduce((sum, value) => sum + (value.byteLength ?? 0), 0) + audio.bytes.length > 128_000_000) throw new Error('Preview limit');
      await mkdir(this.directory, { recursive: true, mode: 0o700 }); this.canonicalRoot ??= await realpath(this.directory);
      if (await realpath(this.directory) !== this.canonicalRoot) throw new Error('Storage changed');
      entry.directory = await mkdtemp(join(this.canonicalRoot, 'speech-')); entry.path = join(entry.directory, 'voice.wav');
      await writeFile(entry.path, audio.bytes, { flag: 'wx', mode: 0o600, signal }); signal.throwIfAborted();
      entry.byteLength = audio.bytes.length;
      entry.job = { ...entry.job, status: 'ready', durationMs: audio.durationMs, previewUrl: speechPreviewUrl(entry.job.jobId), ...(audio.transcript ? { transcript: audio.transcript } : {}) };
    } catch {
      entry.job = { ...entry.job, status: signal.aborted ? 'cancelled' : 'failed', error: signal.aborted ? 'Voice generation stopped locally. The provider may still charge for the request.' : 'Voice generation failed. Check the connection, voice and account balance.' };
      await this.cleanup(entry);
    }
  }
  get(payload: unknown): ApiResponse<SpeechJob> {
    const entry = this.entry(payload); return entry ? ok({ ...entry.job }) : fail('INVALID_INPUT', 'Voice job not found in this project.');
  }
  private entry(payload: unknown): Entry | undefined {
    const parsed = speechJobRequest.safeParse(payload); if (!parsed.success) return;
    const entry = this.entries.get(parsed.data.jobId); return entry?.job.projectId === parsed.data.projectId ? entry : undefined;
  }
  private cleanup(entry: Entry): Promise<void> {
    const previous = entry.cleanupPromise ?? Promise.resolve();
    const run = previous.then(async () => {
      if (entry.handles.size > 0) {
        await Promise.allSettled([...entry.handles].map(file => file.close()));
        entry.handles.clear();
      }
      const dir = entry.directory;
      entry.directory = undefined;
      entry.path = undefined;
      entry.byteLength = 0;
      if (dir) await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    });
    entry.cleanupPromise = run;
    return run;
  }
  async cancel(payload: unknown): Promise<ApiResponse<SpeechJob>> {
    const entry = this.entry(payload); if (!entry) return fail('INVALID_INPUT', 'Voice job not found in this project.');
    // Let an already committing import settle, then release its temporary preview.
    if (entry.importPromise) await entry.importPromise;
    entry.controller.abort();
    if (entry.job.status !== 'imported') entry.job = { jobId: entry.job.jobId, projectId: entry.job.projectId, provider: entry.job.provider, status: 'cancelled' };
    await this.cleanup(entry); return ok({ ...entry.job });
  }
  async openPreview(jobId: string): Promise<OpenedAssetPlaybackSource | null> {
    const entry = this.entries.get(jobId); if (!entry || !['ready', 'imported'].includes(entry.job.status) || !entry.path || !entry.directory) return null;
    let file: FileHandle | undefined;
    try {
      if (await realpath(entry.directory) !== entry.directory || await realpath(this.directory) !== this.canonicalRoot) return null;
      const before = await lstat(entry.path); if (!before.isFile() || before.isSymbolicLink()) return null;
      file = await open(entry.path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
      const after = await file.stat(); if (after.ino !== before.ino || after.dev !== before.dev || after.size !== entry.byteLength || entry.controller.signal.aborted) { await file.close(); return null; }
      for (const handle of entry.handles) if (handle.fd < 0) entry.handles.delete(handle);
      if (entry.handles.size >= 32) { await file.close(); return null; }
      entry.handles.add(file);
      return { file, filePath: entry.path, byteLength: after.size, mimeType: 'audio/wav' };
    } catch { await file?.close().catch(() => {}); return null; }
  }
  async import(payload: unknown): Promise<ApiResponse<{ projectId: string; asset: MediaAsset }>> {
    const entry = this.entry(payload); if (!entry || !['ready', 'imported'].includes(entry.job.status) || entry.controller.signal.aborted || this.stopped) return fail('INVALID_INPUT', 'Generate a voice preview before saving it.');
    if (entry.job.asset) return ok({ projectId: entry.job.projectId, asset: entry.job.asset });
    if (entry.importPromise) return entry.importPromise;
    entry.importPromise = this.save(entry);
    try { return await entry.importPromise; } finally { delete entry.importPromise; }
  }
  private async save(entry: Entry): Promise<ApiResponse<{ projectId: string; asset: MediaAsset }>> {
    try {
      if (!await savedProjectRoot(this.projects, entry.job.projectId) || !entry.path || entry.controller.signal.aborted) return fail('INVALID_INPUT', 'The voice target project is unavailable.');
      if (!entry.importedAssetId) {
        const asset = await this.assets.import({ projectId: entry.job.projectId, sourcePath: entry.path, displayName: `Voice ${SPEECH_PROVIDERS[entry.input.provider].label} ${entry.job.jobId.slice(0, 6)}.wav`, kind: 'audio', mimeType: 'audio/wav' });
        entry.importedAssetId = asset.id;
      }
      const asset = await this.assets.updateMetadata({ projectId: entry.job.projectId, assetId: entry.importedAssetId, durationMs: entry.job.durationMs! });
      entry.job = { ...entry.job, status: 'imported', asset }; this.notify(entry.job.projectId, asset);
      return ok({ projectId: entry.job.projectId, asset });
    } catch { return fail('UNKNOWN_ERROR', 'Could not save the generated voice. Retry saving without generating again.'); }
  }
  async shutdown(): Promise<void> {
    this.stopped = true;
    for (const entry of this.entries.values()) entry.controller.abort();
    await Promise.allSettled([...this.entries.values()].flatMap(entry => [entry.done, ...(entry.importPromise ? [entry.importPromise] : [])]));
    for (const entry of this.entries.values()) await this.cleanup(entry);
  }
}

import type { ApiResponse } from '../shared/models';
import type { ShortsJob } from '../shared/shortsTypes';
import type { ReportToolProgress } from './agentToolProgress';
import { TRANSCRIPTION_AUDIO_READY_PERCENT } from './whisperCppAdapter';

type JobTools = {
  getShortsJob(input: { jobId: string }): Promise<ApiResponse<ShortsJob>>;
  cancelShortsJob(input: { jobId: string }): Promise<ApiResponse<{ accepted: boolean }>>;
};

export async function runShortsJobTool(tools: JobTools, start: () => Promise<ApiResponse<ShortsJob>>, signal?: AbortSignal, report?: ReportToolProgress): Promise<ApiResponse<ShortsJob>> {
  if (signal?.aborted) return { ok: false, error: { code: 'INVALID_INPUT', message: 'The conversation was cancelled before starting this job.' } };
  return settleShortsJob(tools, await start(), signal, 250, report);
}

/** Wait inside the approved tool, avoiding repeated model turns for status polling. */
export async function settleShortsJob(tools: JobTools, initial: ApiResponse<ShortsJob>, signal?: AbortSignal, pollMs = 250, report?: ReportToolProgress): Promise<ApiResponse<ShortsJob>> {
  let result = initial;
  const startedAt = Date.now();
  while (result.ok && !result.value.cleanupComplete && result.value.errorCode !== 'interrupted') {
    const jobId = result.value.id;
    if (signal?.aborted) {
      await tools.cancelShortsJob({ jobId });
      return tools.getShortsJob({ jobId });
    }
    const { renderProgressPercent, transcription, stage } = result.value;
    if (renderProgressPercent !== undefined) report?.({ stage: 'rendering', percent: renderProgressPercent });
    else if (stage === 'transcribing' && transcription?.status === 'transcribing' && transcription.progressPercent > TRANSCRIPTION_AUDIO_READY_PERCENT) {
      report?.({ stage: 'transcribing', percent: transcription.progressPercent });
    } else report?.({});
    // Very long runs retain a durable UI status; never restart or misreport them.
    if (Date.now() - startedAt >= 15 * 60 * 1000) return result;
    await new Promise<void>(resolve => {
      const done = () => { clearTimeout(timer); signal?.removeEventListener('abort', done); resolve(); };
      const timer = setTimeout(done, pollMs);
      signal?.addEventListener('abort', done, { once: true });
    });
    if (signal?.aborted) continue;
    result = await tools.getShortsJob({ jobId });
  }
  return result;
}

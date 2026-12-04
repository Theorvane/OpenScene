import { setTimeout as delay } from 'node:timers/promises';
import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import type { SubtitleCue } from '../shared/narrationPlan';
import { toolProgressReporter } from './agentToolProgress';
import { parseEditAgentProjectContext } from '../shared/editAgentContext';
import type { TranscriptionService } from './transcriptionService';
import { TRANSCRIPTION_AUDIO_READY_PERCENT } from './whisperCppAdapter';
import { proofreadSubtitleCues } from './subtitleProofreader';
import type { AgentChatModelFactory } from './agentChatGraph';

function srtTimestamp(ms: number): string {
  const hours = Math.floor(ms / 3_600_000);
  const minutes = Math.floor(ms / 60_000) % 60;
  const seconds = Math.floor(ms / 1_000) % 60;
  return [hours, minutes, seconds].map(value => String(value).padStart(2, '0')).join(':') +
    ',' + String(ms % 1_000).padStart(3, '0');
}

export function serializeSubRip(cues: readonly SubtitleCue[]): string {
  return cues.map(({ startMs, endMs, text }, index) =>
    `${index + 1}\r\n${srtTimestamp(startMs)} --> ${srtTimestamp(endMs)}\r\n${text.split(/\r?\n/).filter(line => line.trim()).join('\r\n')}\r\n`
  ).join('\r\n');
}

export function createSubtitleExportTool(
  transcription: TranscriptionService,
  registerProjectFile: (projectId: string, name: string, content: string) => Promise<string>,
  createReviewModel?: AgentChatModelFactory
) {
  return tool(async (input, config) => {
    const projectContext = config?.configurable?.editProjectContext;
    const project = typeof projectContext === 'string' ? parseEditAgentProjectContext(JSON.parse(projectContext)) : null;
    if (project?.projectId !== input.projectId) return { success: false, error: 'Select a file from the current project.' };
    const signal = config?.signal;
    const report = toolProgressReporter(config);
    signal?.throwIfAborted();
    const started = await transcription.start(input);
    if (!started.ok) return { success: false, error: started.error.message };
    const jobId = started.value.id;
    try {
      let previousStatus = '';
      let previousPercent = -1;
      while (!transcription.isSettled(jobId)) {
        const job = transcription.get(jobId);
        if (job && (job.status === 'queued' || job.status === 'normalizing' || job.status === 'transcribing') &&
          (job.status !== previousStatus || job.progressPercent !== previousPercent)) {
          previousStatus = job.status;
          previousPercent = job.progressPercent;
          report?.({
            stage: job.status,
            ...(job.status === 'transcribing' && job.progressPercent > TRANSCRIPTION_AUDIO_READY_PERCENT ? { percent: job.progressPercent } : {})
          });
        }
        await delay(350, undefined, { signal });
      }
      const job = transcription.get(jobId);
      if (job?.status !== 'completed' || !job.draft) {
        return { success: false, error: job?.error ?? 'Subtitle transcription did not complete.' };
      }
      signal?.throwIfAborted();
      let review: Awaited<ReturnType<typeof proofreadSubtitleCues>> | undefined;
      const selected = config?.configurable as Partial<Parameters<AgentChatModelFactory>[0]> | undefined;
      if (createReviewModel && selected?.modelId) {
        report?.({ stage: 'reviewing-subtitles' });
        try {
          review = await proofreadSubtitleCues(job.draft.cues, createReviewModel({
            modelId: selected.modelId, openAiAuthMode: selected.openAiAuthMode,
            ollamaBaseUrl: selected.ollamaBaseUrl, reasoningEffort: selected.reasoningEffort
          }), signal, report);
        } catch {
          signal?.throwIfAborted();
        }
      }
      signal?.throwIfAborted();
      report?.({ stage: 'saving' });
      try {
        const fileName = await registerProjectFile(input.projectId, 'subtitles.srt', serializeSubRip(review?.cues ?? job.draft.cues));
        return { success: true, addedToProject: true, fileName, cueCount: job.draft.cues.length,
          reviewStatus: review?.status ?? 'unavailable', correctedCueCount: review?.corrected ?? 0 };
      } catch {
        return { success: false, error: 'Could not add subtitles to the project.' };
      }
    } finally {
      if (!transcription.isSettled(jobId)) {
        transcription.cancel(jobId);
        while (!transcription.isSettled(jobId)) await delay(50);
      }
    }
  }, {
    name: 'exportSpeechSubtitles',
    description: 'Transcribe a project audio or video file with local Whisper.cpp, proofread the SRT text with the selected model, and save it in the project folder with the original timecodes. Requires approval for sending transcript text to the selected model. Use auto language detection unless specified.',
    schema: z.object({ projectId: z.string().min(1), assetId: z.string().min(1), language: z.string().default('auto') }).strict()
  });
}

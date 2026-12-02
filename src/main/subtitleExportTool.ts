import { setTimeout as delay } from 'node:timers/promises';
import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import type { SubtitleCue } from '../shared/narrationPlan';
import { toolProgressReporter } from './agentToolProgress';
import { parseEditAgentProjectContext } from '../shared/editAgentContext';
import type { TranscriptionService } from './transcriptionService';
import { TRANSCRIPTION_AUDIO_READY_PERCENT } from './whisperCppAdapter';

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
  registerProjectFile: (projectId: string, name: string, content: string) => Promise<string>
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
      report?.({ stage: 'saving' });
      try {
        const fileName = await registerProjectFile(input.projectId, 'subtitles.srt', serializeSubRip(job.draft.cues));
        return { success: true, addedToProject: true, fileName, cueCount: job.draft.cues.length };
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
    description: 'Use local Whisper.cpp to transcribe an imported audio or video file and save its timed captions as an SRT file in the current project folder. Use the current project and a real asset ID. Use auto language detection unless the user specifies the spoken language. Requires approval.',
    schema: z.object({ projectId: z.string().min(1), assetId: z.string().min(1), language: z.string().default('auto') }).strict()
  });
}

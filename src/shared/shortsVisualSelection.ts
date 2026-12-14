import type { ShortsCandidate, ShortsSelectionResult } from './shortsCandidateSelection';
import type { ShortsStartInput } from './shortsTypes';

export function selectVisualShorts(
  durationMs: number,
  sceneCuts: readonly number[],
  bounds: Pick<ShortsStartInput, 'requestedCount' | 'minDurationMs' | 'maxDurationMs'>
): ShortsSelectionResult {
  const count = bounds.requestedCount ?? 4;
  const minMs = bounds.minDurationMs ?? Math.min(durationMs, 15_000);
  const maxMs = bounds.maxDurationMs ?? 60_000;
  const candidates: ShortsCandidate[] = [];
  let startMs = 0;
  while (candidates.length < count && durationMs - startMs >= minMs) {
    const remainingMs = durationMs - startMs;
    const remainingCount = Math.min(count - candidates.length, Math.floor(remainingMs / minMs));
    const latestEndMs = Math.min(startMs + maxMs, durationMs - (remainingCount - 1) * minMs);
    const preferredEndMs = Math.min(latestEndMs, startMs + Math.ceil(remainingMs / remainingCount));
    let sceneEndMs: number | undefined;
    for (const cut of sceneCuts) {
      if (!Number.isSafeInteger(cut) || cut < startMs + minMs || cut > latestEndMs || cut >= durationMs) continue;
      if (sceneEndMs === undefined || Math.abs(cut - preferredEndMs) < Math.abs(sceneEndMs - preferredEndMs)) {
        sceneEndMs = cut;
      }
    }
    const endMs = sceneEndMs ?? preferredEndMs;
    const evidenceId = `visual-range:${startMs}:${endMs}`;
    candidates.push({
      id: `shorts:visual:${candidates.length + 1}`,
      startMs,
      endMs,
      reason: sceneEndMs === undefined ? 'A time-based segment from the video.' : 'Ends at a detected visual scene change.',
      evidenceIds: [evidenceId],
      context: { completeThought: true, notes: 'No spoken transcript was used for this segment.' }
    });
    startMs = endMs;
  }
  return {
    status: candidates.length < count ? 'insufficient-evidence' : 'completed',
    candidates,
    warnings: ['No spoken transcript was available. Candidates use scene changes or measured video duration.']
  };
}

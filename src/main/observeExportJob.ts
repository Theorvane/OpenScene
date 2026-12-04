import { setTimeout as delay } from 'node:timers/promises';
import type { ExportIpcService } from './exportIpcService';
import { measuredToolPercent } from './agentToolProgress';

export async function observeExportJob(
  service: Pick<ExportIpcService, 'getExportJob' | 'cancelExportJob' | 'isSettled'>,
  jobId: string, signal?: AbortSignal, onProgress?: (percent: number) => void, pollMs = 250
) {
  try {
    for (;;) {
      signal?.throwIfAborted();
      const result = await service.getExportJob({ jobId });
      if (!result.ok || service.isSettled(jobId)) return result;
      const state = result.value.state;
      if (state.kind === 'running') {
        const percent = measuredToolPercent(state.progress.processedMs, state.progress.durationMs);
        if (state.progress.processedMs > 0 && percent !== undefined) onProgress?.(percent);
      }
      await delay(pollMs, undefined, { signal });
    }
  } finally {
    if (signal?.aborted && !service.isSettled(jobId)) {
      await service.cancelExportJob({ jobId });
      while (!service.isSettled(jobId)) await delay(pollMs);
    }
  }
}

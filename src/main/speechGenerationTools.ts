import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import { setTimeout as delay } from 'node:timers/promises';
import { speechInputSchema, speechJobRequest, SPEECH_PROVIDERS } from '../shared/speechGeneration';
import { parseEditAgentProjectContext } from '../shared/editAgentContext';
import type { SpeechGenerationService } from './speechGenerationService';
import type { ProjectStore } from './projectStore';
import { areSavedProjectVersionsRelated } from './projectEditFamily';
import { toolProgressReporter } from './agentToolProgress';
import { GENERATE_PROJECT_SPEECH_TOOL_NAME } from '../shared/productScope';
async function verifiedSpeechTarget(projects: Pick<ProjectStore, 'open'>, target: string, raw: unknown): Promise<boolean> {
  try {
    const active = typeof raw === 'string' ? parseEditAgentProjectContext(JSON.parse(raw))?.projectId : undefined;
    return active !== undefined && await areSavedProjectVersionsRelated(projects, active, target);
  } catch { return false; }
}
export function createSpeechGenerationTools(service: Pick<SpeechGenerationService, 'connections' | 'voices' | 'start' | 'get' | 'cancel' | 'import'>, projects: Pick<ProjectStore, 'open'>) {
  return [tool(async () => {
    const connections = await service.connections(); if (!connections.ok) return { success: false, error: connections.error.message };
    const options = await Promise.all(connections.value.map(async connection => {
      const voices = await service.voices({ provider: connection.provider, connectionId: connection.id });
      return { ...connection, model: SPEECH_PROVIDERS[connection.provider].model, ...(voices.ok ? { voices: voices.value } : { error: voices.error.message }) };
    }));
    return { success: true, connections: options, maximumScriptCharacters: 4000, delivery: ['neutral', 'calm', 'energetic'], speed: { min: .8, max: 1.2 }, guidance: 'Choose an explicit connected provider and voice. Generation sends script text to its paid API. Never use ChatGPT login credentials or invent voice IDs.' };
  }, { name: 'getSpeechGenerationOptions', description: 'List connected voice generation APIs, models and available voices. Read-only metadata; never generates or charges for audio.', schema: z.strictObject({}) }),
  tool(async (input, config) => {
    if (!await verifiedSpeechTarget(projects, input.projectId, config?.configurable?.editProjectContext)) return { success: false, error: 'Choose a verified saved edit in this project for narration.' };
    config?.signal?.throwIfAborted();
    const started = await service.start({ ...input, approved: true }, config?.signal, 'agent-graph');
    if (!started.ok) return { success: false, error: started.error.message };
    const request = { projectId: input.projectId, jobId: started.value.jobId };
    const signal = AbortSignal.any([AbortSignal.timeout(4 * 60_000), ...(config?.signal ? [config.signal] : [])]);
    try {
      toolProgressReporter(config)?.({ stage: 'rendering' });
      for (;;) {
        signal.throwIfAborted(); const result = service.get(request);
        if (!result.ok) return { success: false, error: result.error.message };
        if (result.value.status === 'ready' || result.value.status === 'imported') {
          signal.throwIfAborted(); const saved = await service.import(request);
          if (!saved.ok) return { success: false, error: saved.error.message, jobId: request.jobId, guidance: 'Do not regenerate automatically. Retry saveGeneratedProjectSpeech with this projectId and jobId.' };
          return { success: true, projectId: saved.value.projectId, assetId: saved.value.asset.id, displayName: saved.value.asset.displayName, durationMs: saved.value.asset.metadata?.durationMs, aiGenerated: true, ...(result.value.transcript ? { generatedTranscript: result.value.transcript } : {}) };
        }
        if (result.value.status !== 'generating') return { success: false, error: result.value.error ?? 'Voice generation stopped.' };
        await delay(250, undefined, { signal });
      }
    } catch { return { success: false, error: 'Voice generation stopped or timed out. The provider may still charge. Do not automatically regenerate.' }; }
    finally { if (signal.aborted) await service.cancel(request); }
  }, { name: GENERATE_PROJECT_SPEECH_TOOL_NAME, description: 'Generate paid AI narration from the exact script and save it as an audio asset in the explicitly selected verified project-family edit. Discover providers/voices first with getSpeechGenerationOptions. Requires separate approval for every request, even after always. Returns saved asset ID/duration; timeline placement requires a separate approved createProjectEdit batch. Listen before claiming exact speech accuracy.', schema: speechInputSchema }),
  tool(async (input, config) => {
    if (!await verifiedSpeechTarget(projects, input.projectId, config?.configurable?.editProjectContext)) return { success: false, error: 'Choose a verified saved edit in this project for narration.' };
    config?.signal?.throwIfAborted();
    const result = await service.import(input);
    return result.ok ? { success: true, projectId: result.value.projectId, assetId: result.value.asset.id, durationMs: result.value.asset.metadata?.durationMs } : { success: false, error: result.error.message };
  }, { name: 'saveGeneratedProjectSpeech', description: 'Retry saving an existing generated speech job after a save failure, in the same verified project-family edit. Never generates again or calls a paid provider. Requires project-edit approval. Returns the same asset when already saved.', schema: speechJobRequest })];
}

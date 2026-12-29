import type { DynamicStructuredTool } from '@langchain/core/tools';
import type { InstanceResolver } from '@theorvane/type-mcp';
import { createLangChainTools } from '@theorvane/type-mcp/langchain';
import { OpenVideoMcpServer, projectEditInput } from './openVideoMcpServer';
import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import { parseEditAgentProjectContext } from '../shared/editAgentContext';
import type { ShortsStartInput } from '../shared/shortsTypes';
import { runShortsJobTool } from './shortsAgentTools';
import { toolProgressReporter } from './agentToolProgress';
import {
  GOOGLE_FLOW_IMAGE_TOOL,
  GOOGLE_FLOW_STATUS_TOOL,
  GOOGLE_FLOW_VIDEO_TOOL,
  googleFlowImageInput,
  googleFlowVideoInput
} from './googleFlowVideo';
import { METADATA_PRIVACY_MODES } from '../shared/metadataPrivacy';
import { PROJECT_BRAND_STYLE_MAX_LENGTH } from '../shared/projectTypes';
import { GENERATION_PER_CALL_APPROVAL_TOOL_NAMES } from '../shared/productScope';

/**
 * The tools that read and change nothing.
 *
 * Written as the read-only list rather than as the mutating one, because the
 * graph asks the question in a way that fails open:
 *
 *     const decision = mutatingToolNames.has(call.name) ? toolDecisions[call.id] : 'approve';
 *
 * A name that is missing from a *mutating* list is auto-approved, so forgetting
 * to add a tool means it writes to someone's project without asking — and that
 * is not hypothetical: `splitTimelineClip`, `addTimelineTitle`,
 * `removeTimelineTitle` and `setTimelineTransition` all shipped that way, while
 * the README promised "anything that writes to your project or starts a job
 * pauses for approval first".
 *
 * Inverted, the cost of forgetting is one unnecessary prompt. Six names change
 * rarely; the tools that touch a project change often.
 *
 * (See docs/hybrid-ai-editor-direction.md §2.2/§4.3.)
 */
export const AGENT_CHAT_READ_ONLY_TOOL_NAMES: ReadonlySet<string> = new Set([
  'getProjectTimeline',
  'getProjectEditTree',
  'watchProjectVideo',
  'getEditingCapabilities',
  'listAgentExtensions',
  'readEditingSkill',
  'planAutoClipEdit',
  'getShortsJob',
  'listShortsJobs',
  'getCanvasWorkflow',
  GOOGLE_FLOW_STATUS_TOOL,
  'getSpeechGenerationOptions'
]);

/**
 * Everything the agent can call that is not on that list.
 *
 * Derived from the tools themselves rather than kept as a second list, so the
 * two cannot drift — which is the failure this replaces.
 */
export function agentChatMutatingToolNames(tools: readonly { readonly name: string }[]): ReadonlySet<string> {
  return new Set(tools.map((tool) => tool.name).filter((name) => !AGENT_CHAT_READ_ONLY_TOOL_NAMES.has(name)));
}

export async function createAgentChatTools(instance: OpenVideoMcpServer): Promise<readonly DynamicStructuredTool[]> {
  const resolver: InstanceResolver<OpenVideoMcpServer> = { resolve: () => instance };
  const tools = await createLangChainTools(OpenVideoMcpServer, { resolver });
  // Provider selection comes from the authorized conversation, never invented tool arguments.
  const selectionTool = (name: string, description: string, outputMode?: ShortsStartInput['outputMode']) => tool(async (args, config) => {
    const selected = config?.configurable as Partial<Pick<ShortsStartInput, 'modelId' | 'openAiAuthMode' | 'ollamaBaseUrl' | 'reasoningEffort'>> | undefined;
    if (!selected?.modelId) return JSON.stringify({ ok: false, error: { code: 'INVALID_INPUT', message: 'Select a model before requesting shorts.' } });
    if (outputMode === 'edit-tabs') {
      const context = config?.configurable?.editProjectContext;
      let currentProjectId: string | undefined;
      try {
        if (typeof context === 'string') currentProjectId = parseEditAgentProjectContext(JSON.parse(context))?.projectId;
      } catch { /* Invalid context cannot authorize an edit. */ }
      if (currentProjectId !== args.projectId) {
        return JSON.stringify({ ok: false, error: { code: 'INVALID_INPUT', message: 'Open the edit to use for AutoClip.' } });
      }
    }
    const response = await runShortsJobTool(instance, () => instance.startShortsSelection({ projectId: args.projectId, assetId: args.assetId ?? 'timeline', modelId: selected.modelId!,
      ...(outputMode === undefined ? {} : { outputMode }),
      ...(outputMode === 'edit-tabs' ? { sourceMode: 'timeline' as const } : {}),
      ...(args.requestedCount === undefined ? {} : { requestedCount: args.requestedCount }),
      ...(args.minDurationMs === undefined ? {} : { minDurationMs: args.minDurationMs }),
      ...(args.maxDurationMs === undefined ? {} : { maxDurationMs: args.maxDurationMs }),
      ...(selected.openAiAuthMode === undefined ? {} : { openAiAuthMode: selected.openAiAuthMode }),
      ...(selected.ollamaBaseUrl === undefined ? {} : { ollamaBaseUrl: selected.ollamaBaseUrl }),
      ...(selected.reasoningEffort === undefined ? {} : { reasoningEffort: selected.reasoningEffort }) }), config?.signal, toolProgressReporter(config));
    return JSON.stringify(response);
  }, { name, description,
    schema: z.object({ projectId: z.string().min(1), assetId: outputMode === 'edit-tabs' ? z.string().min(1).optional() : z.string().min(1), requestedCount: z.number().int().min(1).max(5).optional(), minDurationMs: z.number().int().positive().optional(), maxDurationMs: z.number().int().positive().optional() }).strict() });
  const selection = selectionTool('startShortsSelection', 'Select candidates for explicit review only. Requires approval for provider use. Read the durable job before deciding whether to create editable projects.');
  const autoClip = selectionTool('createAutoClipShorts', 'Create shorts from the current edit timeline, including separate audio tracks. One approval covers transcription, selection, editable child tabs, and rendering MP4s to the project folder.', 'edit-tabs');
  const materialize = tool(async (args, config) => JSON.stringify(await runShortsJobTool(instance, () => instance.createShortsProjects(args), config?.signal)), {
    name: 'createShortsProjects', description: 'After reviewing evidence and obtaining approval, create separate editable shorts projects with reviewed captions. Waits for completion and returns actual result project IDs. This is not MP4 rendering. Original media is preserved.',
    schema: z.object({ jobId: z.string().min(1), candidateIds: z.array(z.string().min(1)).min(1).max(5) }).strict() });
  const render = tool(async (args, config) => JSON.stringify(await runShortsJobTool(instance, () => instance.exportShortsVideos(args), config?.signal, toolProgressReporter(config))), {
    name: 'exportShortsVideos', description: 'Separately approved FFmpeg rendering of created result projects to actual local MP4 videos. Waits for completion; report completed/failed/cancelled items accurately. Results are in the video list. Do not claim all outputs completed on a partial run.',
    schema: z.object({ jobId: z.string().min(1), resultProjectIds: z.array(z.string().min(1)).min(1).max(5) }).strict() });
  const exportVideo = tool(async (args, config) => {
    const report = toolProgressReporter(config);
    const { projectId, metadataPrivacyMode } = args;
    return JSON.stringify(await instance.exportProjectVideoForChat({
      projectId, ...(metadataPrivacyMode === undefined ? {} : { metadataPrivacyMode })
    }, config?.signal, percent => report?.({ stage: 'rendering', percent })));
  }, {
    name: 'exportProjectVideo',
    description: 'Render the current saved project timeline to a local MP4 and wait for the real export result. Requires approval.',
    schema: z.object({ projectId: z.string().min(1), metadataPrivacyMode: z.enum(METADATA_PRIVACY_MODES).optional() }).strict()
  });
  const createEdit = tool(async (args, config) => {
    const report = toolProgressReporter(config);
    return JSON.stringify(await instance.createProjectEdit(args, config?.signal, percent => report?.({ stage: 'copying-media', percent })));
  }, { name: 'createProjectEdit',
    description: 'Create an editable child from the active project or an explicitly requested saved related version verified by main. Supply an atomic operations batch or ordered retained timeline ranges. Video, separate audio and captions are cut together. Optional imports=[{sourceProjectId,assetId,as}] copies media from related saved versions; clip.add assetId uses the alias. timeline.insertGap inserts synchronized pauses before placing rendered intros/chapter cards. Returns saved child, duration and imported alias IDs. Requires approval.',
    schema: projectEditInput });
  const saveBrandStyle = tool(async (args) => JSON.stringify(await instance.saveProjectBrandStyle(args)), {
    name: 'saveProjectBrandStyle',
    description: 'Save complete brand style guidelines as the active project default. Call only if the user explicitly requests saving or updating the default. Requires approval.',
    schema: z.object({ projectId: z.string().min(1), guidelines: z.string().trim().min(1).max(PROJECT_BRAND_STYLE_MAX_LENGTH) }).strict()
  });
  const flowStatus = tool(async (_args, config) => JSON.stringify(await instance.getGoogleFlowStatus({}, config?.signal)), {
    name: GOOGLE_FLOW_STATUS_TOOL,
    description: 'Check Google Flow CLI installation, Chrome login status, remaining Flow credits, and active video/image models. Read-only and spends 0 credits.',
    schema: z.object({}).strict()
  });
  const flowVideo = tool(async (args, config) => JSON.stringify(await instance.generateGoogleFlowVideo(args, config?.signal)), {
    name: GOOGLE_FLOW_VIDEO_TOOL,
    description: 'Generate a video using Google Flow credits via gflow-cli (veo-lite, veo-lite-lp 0-credit Ultra tier, or omni-1.2) and import it into the active project. Supports text-to-video, start/end frames, reference images, or continueTimeline. Requires approval.',
    schema: googleFlowVideoInput
  });
  const flowImage = tool(async (args, config) => JSON.stringify(await instance.generateGoogleFlowImage(args, config?.signal)), {
    name: GOOGLE_FLOW_IMAGE_TOOL,
    description: 'Generate a reference image in Google Flow using 0 Flow credits (Nano Banana 2.1 / 2 Lite / Pro / 3 daily quota) and import it into the active project. Requires approval.',
    schema: googleFlowImageInput
  });
  const replacedTools = new Set([
    GOOGLE_FLOW_STATUS_TOOL, GOOGLE_FLOW_VIDEO_TOOL, GOOGLE_FLOW_IMAGE_TOOL,
    'startShortsSelection', 'createShortsProjects', 'exportShortsVideos', 'exportProjectVideo',
    'createProjectEdit', 'editProject', 'addClipToTimeline', 'connectTimelineClips', 'trimTimelineClip', 'removeTimelineClip',
    'splitTimelineClip', 'updateClipEffects', 'addTimelineTitle', 'removeTimelineTitle', 'setTimelineTransition'
  ]);
  return [...tools.filter(item => !replacedTools.has(item.name)), autoClip, selection, materialize, render, exportVideo, createEdit, saveBrandStyle, flowStatus, flowVideo, flowImage];
}

const point = z.object({ x: z.number().finite().nonnegative(), y: z.number().finite().nonnegative() }).strict();

/** Provider-billed calls require approval for each invocation. */
export const AGENT_CHAT_SPEND_TOOL_NAMES: ReadonlySet<string> = new Set([
  'startShortsSelection',
  'createAutoClipShorts',
  ...GENERATION_PER_CALL_APPROVAL_TOOL_NAMES
]);

/** Explicit local capabilities that can share consent within a conversation. */
export type AgentApprovalGroup = 'transcription' | 'timeline-edit';
export const TIMELINE_APPROVAL_TOOL_NAMES: ReadonlySet<string> = new Set([
  'addClipToTimeline', 'connectTimelineClips', 'trimTimelineClip', 'removeTimelineClip',
  'splitTimelineClip', 'updateClipEffects', 'addTimelineTitle', 'removeTimelineTitle',
  'setTimelineTransition', 'editProject', 'createProjectEdit'
]);
export function agentApprovalGroup(toolName: string): AgentApprovalGroup | undefined {
  if (toolName === 'transcribeProjectVideoRange') return 'transcription';
  return TIMELINE_APPROVAL_TOOL_NAMES.has(toolName) ? 'timeline-edit' : undefined;
}

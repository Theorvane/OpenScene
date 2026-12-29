/**
 * Single source for active OpenScene desktop surfaces and provider-spend rules.
 * A capability flag or configured credential never records approval for a spend.
 */
/** Frozen provider-specific prohibition; provider credentials confer no spending permission. */
export const MINIMAX_REA_PAID_EXECUTION_ALLOWED = false as const;

export const GOOGLE_FLOW_VIDEO_TOOL_NAME = 'generateGoogleFlowVideo';
export const GOOGLE_FLOW_IMAGE_TOOL_NAME = 'generateGoogleFlowImage';
export const GENERATE_PROJECT_SPEECH_TOOL_NAME = 'generateProjectSpeech';

/** Provider-billed agent tools; each invocation requires fresh approval. */
export const GENERATION_PER_CALL_APPROVAL_TOOL_NAMES = Object.freeze([
  GOOGLE_FLOW_VIDEO_TOOL_NAME,
  GOOGLE_FLOW_IMAGE_TOOL_NAME,
  GENERATE_PROJECT_SPEECH_TOOL_NAME
] as const);

/** Generation tools that generic `mcpExecuteTool` must reject before dispatch. */
export const GENERIC_MCP_BLOCKED_GENERATION_TOOL_NAMES = Object.freeze([
  GOOGLE_FLOW_VIDEO_TOOL_NAME,
  GOOGLE_FLOW_IMAGE_TOOL_NAME
] as const);

export const PRODUCT_SCOPE = Object.freeze({
  localEditing: 'active',
  localFfmpegExport: 'active',
  localHyperframesRendering: 'active',
  googleFlowStatus: 'read-only',
  googleFlowImage: GENERATION_PER_CALL_APPROVAL_TOOL_NAMES.includes(GOOGLE_FLOW_IMAGE_TOOL_NAME)
    && GENERIC_MCP_BLOCKED_GENERATION_TOOL_NAMES.includes(GOOGLE_FLOW_IMAGE_TOOL_NAME) ? 'active-per-call-approval' : 'inactive',
  googleFlowVideo: GENERATION_PER_CALL_APPROVAL_TOOL_NAMES.includes(GOOGLE_FLOW_VIDEO_TOOL_NAME)
    && GENERIC_MCP_BLOCKED_GENERATION_TOOL_NAMES.includes(GOOGLE_FLOW_VIDEO_TOOL_NAME) ? 'active-per-call-approval' : 'inactive',
  geminiReferenceImage: 'active-per-call-approval',
  paidSpeech: GENERATION_PER_CALL_APPROVAL_TOOL_NAMES.includes(GENERATE_PROJECT_SPEECH_TOOL_NAME) ? 'active-per-call-approval' : 'inactive',
  cloudVideo: 'active-per-call-approval',
  generatedSpeechSave: 'separate-no-double-billing',
  minimaxReaPaidExecution: MINIMAX_REA_PAID_EXECUTION_ALLOWED ? 'active' : 'disabled',
  externalPublicMediaHosting: 'disabled-by-default'
} as const);

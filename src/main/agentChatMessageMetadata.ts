import { isAIMessage, isHumanMessage, type BaseMessage } from '@langchain/core/messages';
import { isAgentChatMessagePhase, type AgentChatMessagePhase } from '../shared/agentChat';

export const VISUAL_EVIDENCE_METADATA_KEY = 'openSceneVisualEvidence';

export function isInternalVisualEvidence(message: BaseMessage): boolean {
  return isHumanMessage(message) && message.additional_kwargs[VISUAL_EVIDENCE_METADATA_KEY] === true;
}

/** Read provider metadata, never infer lifecycle from the response's wording. */
export function agentAssistantPhase(message: BaseMessage): AgentChatMessagePhase | undefined {
  if (!isAIMessage(message)) return undefined;
  // Responses streaming metadata contains the authoritative final output items;
  // prefer the last assistant message over concatenated partial content blocks.
  const output = message.response_metadata.output;
  if (Array.isArray(output)) {
    for (const item of [...output].reverse()) {
      if (item && typeof item === 'object' && item.type === 'message') {
        return isAgentChatMessagePhase(item.phase) ? item.phase : undefined;
      }
    }
  }
  if (Array.isArray(message.content)) {
    for (const part of [...message.content].reverse()) {
      if (!part || typeof part !== 'object' || part.type !== 'text') continue;
      if (isAgentChatMessagePhase(part.phase)) return part.phase;
      const extras = part.extras;
      if (extras && typeof extras === 'object' && 'phase' in extras && isAgentChatMessagePhase(extras.phase)) return extras.phase;
    }
  }
  return isAgentChatMessagePhase(message.additional_kwargs.phase) ? message.additional_kwargs.phase : undefined;
}

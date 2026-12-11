import { AIMessage, AIMessageChunk, HumanMessage } from '@langchain/core/messages';
import { expect, it } from 'vitest';
import { agentAssistantPhase, isInternalVisualEvidence, VISUAL_EVIDENCE_METADATA_KEY } from '../src/main/agentChatMessageMetadata';

it('recognizes native Responses and normalized text-block phases without parsing response wording', () => {
  expect(agentAssistantPhase(new AIMessage('I will do that next.'))).toBeUndefined();
  expect(agentAssistantPhase(new AIMessage({ content: [{ type: 'text', text: 'Next.', phase: 'commentary' }] }))).toBe('commentary');
  expect(agentAssistantPhase(new AIMessage({ content: [{ type: 'text', text: 'Done.', extras: { phase: 'final_answer' } }] }))).toBe('final_answer');
  const streamed = new AIMessageChunk({ content: [{ type: 'text', text: '', phase: 'commentary', index: 0 }] })
    .concat(new AIMessageChunk({ content: [{ type: 'text', text: 'Working.', index: 0 }] }));
  expect(agentAssistantPhase(streamed)).toBe('commentary');
  expect(agentAssistantPhase(new AIMessage({ content: [{ type: 'text', text: 'Done.', phase: 'commentary' }], response_metadata: {
    output: [{ type: 'message', phase: 'commentary' }, { type: 'message', phase: 'final_answer' }]
  } }))).toBe('final_answer');
  expect(agentAssistantPhase(new AIMessage({ content: [{ type: 'text', text: 'Done.', phase: 'commentary' }], response_metadata: {
    output: [{ type: 'message', phase: 'commentary' }, { type: 'message', phase: null }]
  } }))).toBeUndefined();
  expect(agentAssistantPhase(new AIMessage({ content: 'Unknown.', additional_kwargs: { phase: 'invalid' } }))).toBeUndefined();
  expect(agentAssistantPhase(new HumanMessage({ content: 'User.', additional_kwargs: { phase: 'commentary' } }))).toBeUndefined();
});

it('hides only main-marked visual evidence, never user text that resembles the internal prefix', () => {
  expect(isInternalVisualEvidence(new HumanMessage('[OpenScene] Visual evidence from watchProjectVideo.'))).toBe(false);
  expect(isInternalVisualEvidence(new HumanMessage({ content: 'Frames.', additional_kwargs: { [VISUAL_EVIDENCE_METADATA_KEY]: true } }))).toBe(true);
});

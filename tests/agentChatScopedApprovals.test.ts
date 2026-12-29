import { AIMessage } from '@langchain/core/messages';
import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import { expect, it, vi } from 'vitest';
import { buildAgentChatGraph } from '../src/main/agentChatGraph';
import { AgentChatSessionManager } from '../src/main/agentChatSession';
const project = { projectId: 'current', name: 'Current', assetCount: 1, trackCount: 1 };
const call = (id: string, name = 'transcribeProjectVideoRange', projectId = 'current') => ({ id, name, args: { projectId } });
function fixture(responses: AIMessage[], perCall: string[] = [], spends: string[] = []) {
  const runs = vi.fn(async () => 'Completed');
  const names = ['transcribeProjectVideoRange', 'trimTimelineClip', 'splitTimelineClip', 'exportProjectVideo', 'createAutoClipShorts', 'externalTool'];
  let index = 0;
  return { runs, session: new AgentChatSessionManager(buildAgentChatGraph({
    tools: names.map(name => tool(runs, { name, description: name, schema: z.object({ projectId: z.string() }) })),
    mutatingToolNames: new Set(names), perCallApprovalToolNames: new Set(perCall), spendToolNames: new Set(spends),
    createModel: () => ({ invoke: async () => responses[index++] ?? new AIMessage('Done') })
  })) };
}
const send = (session: AgentChatSessionManager, conversationId = 'c', modelId = 'qwen2.5-coder', activeProject = project) => session.sendMessage({ conversationId, text: 'Continue', modelId, activeProject });
it('one scoped approval covers five parallel transcription ranges and later ranges', async () => {
  const { session, runs } = fixture([new AIMessage({ content: '', tool_calls: Array.from({ length: 5 }, (_, i) => call(`range-${i}`)) }), new AIMessage({ content: '', tool_calls: [call('later')] }), new AIMessage('Done')]);
  const first = await send(session);
  expect(first.pendingApproval?.toolCallId).toBe('range-0');
  const result = await session.respondToApproval({ conversationId: 'c', proposalId: first.pendingApproval!.proposalId, toolCallId: 'range-0', decision: 'always' });
  expect(result.status).toBe('idle');
  expect(runs).toHaveBeenCalledTimes(6);
});
it('groups timeline editing but keeps transcription and export separate', async () => {
  const { session, runs } = fixture([new AIMessage({ content: '', tool_calls: [call('trim', 'trimTimelineClip'), call('split', 'splitTimelineClip'), call('speech'), call('export', 'exportProjectVideo')] }), new AIMessage('Done')]);
  const first = await send(session);
  const next = await session.respondToApproval({ conversationId: 'c', proposalId: first.pendingApproval!.proposalId, toolCallId: 'trim', decision: 'always' });
  expect(next.pendingApproval?.toolCallId).toBe('speech');
  const exportPrompt = await session.respondToApproval({ conversationId: 'c', proposalId: next.pendingApproval!.proposalId, toolCallId: 'speech', decision: 'always' });
  expect(exportPrompt.pendingApproval?.toolCallId).toBe('export');
  expect(runs).not.toHaveBeenCalled(); // All calls execute only after approvals settle.
});
it.each(['approve', 'deny'] as const)('does not reuse a one-call or denied decision: %s', async decision => {
  const { session } = fixture([new AIMessage({ content: '', tool_calls: [call('one'), call('two')] })]);
  const first = await send(session);
  const result = await session.respondToApproval({ conversationId: 'c', proposalId: first.pendingApproval!.proposalId, toolCallId: 'one', decision });
  expect(result.pendingApproval?.toolCallId).toBe('two');
});
it('scopes reuse to the active project, selected model and conversation', async () => {
  const { session } = fixture([new AIMessage({ content: '', tool_calls: [call('one')] }), new AIMessage('Done'), new AIMessage({ content: '', tool_calls: [call('other-project', undefined, 'other')] }), new AIMessage('Done'), new AIMessage({ content: '', tool_calls: [call('other-model')] }), new AIMessage('Done'), new AIMessage({ content: '', tool_calls: [call('other-conversation')] })]);
  const first = await send(session);
  await session.respondToApproval({ conversationId: 'c', proposalId: first.pendingApproval!.proposalId, toolCallId: 'one', decision: 'always' });
  const otherProject = await send(session, 'c', 'qwen2.5-coder', { ...project, projectId: 'other' });
  expect(otherProject.pendingApproval?.toolCallId).toBe('other-project');
  await session.respondToApproval({ conversationId: 'c', proposalId: otherProject.pendingApproval!.proposalId, toolCallId: 'other-project', decision: 'deny' });
  const otherModel = await send(session, 'c', 'qwen2.5');
  expect(otherModel.pendingApproval?.toolCallId).toBe('other-model');
  await session.respondToApproval({ conversationId: 'c', proposalId: otherModel.pendingApproval!.proposalId, toolCallId: 'other-model', decision: 'deny' });
  expect((await send(session, 'new')).pendingApproval?.toolCallId).toBe('other-conversation');
});
it('per-call and paid tools always ask again despite scoped approval', async () => {
  for (const name of ['transcribeProjectVideoRange', 'createAutoClipShorts']) {
    const { session } = fixture([new AIMessage({ content: '', tool_calls: [call('one', name), call('two', name)] })], name === 'transcribeProjectVideoRange' ? [name] : [], name === 'createAutoClipShorts' ? [name] : []);
    const first = await send(session);
    expect((await session.respondToApproval({ conversationId: 'c', proposalId: first.pendingApproval!.proposalId, toolCallId: 'one', decision: 'always' })).pendingApproval?.toolCallId).toBe('two');
  }
});
it('reuses approval on later user turns but clears it on reset', async () => {
  const { session, runs } = fixture([new AIMessage({ content: '', tool_calls: [call('one')] }), new AIMessage('Done'), new AIMessage({ content: '', tool_calls: [call('two')] }), new AIMessage('Done'), new AIMessage({ content: '', tool_calls: [call('after-reset')] })]);
  const first = await send(session);
  expect(first.pendingApproval?.approvalGroup).toBe('transcription');
  await session.respondToApproval({ conversationId: 'c', proposalId: first.pendingApproval!.proposalId, toolCallId: 'one', decision: 'always' });
  expect((await send(session)).status).toBe('idle');
  expect(runs).toHaveBeenCalledTimes(2);
  await session.resetConversation({ conversationId: 'c' });
  expect((await send(session)).pendingApproval?.toolCallId).toBe('after-reset');
});
it.each(['auth', 'endpoint'])('does not reuse consent after the provider %s changes', async boundary => {
  const { session } = fixture([new AIMessage({ content: '', tool_calls: [call('one')] }), new AIMessage('Done'), new AIMessage({ content: '', tool_calls: [call('two')] })]);
  const first = await send(session);
  await session.respondToApproval({ conversationId: 'c', proposalId: first.pendingApproval!.proposalId, toolCallId: 'one', decision: 'always' });
  const next = await session.sendMessage({ conversationId: 'c', text: 'Continue', modelId: 'qwen2.5-coder', activeProject: project,
    ...(boundary === 'auth' ? { openAiAuthMode: 'api-key' as const } : { ollamaBaseUrl: 'http://localhost:11435' }) });
  expect(next.pendingApproval?.toolCallId).toBe('two');
});
it('does not advertise or grant grouped consent for unknown or out-of-project calls', async () => {
  const { session } = fixture([new AIMessage({ content: '', tool_calls: [call('outside', undefined, 'outside'), call('inside')] }), new AIMessage('Done')]);
  const first = await send(session);
  expect(first.pendingApproval?.approvalGroup).toBeUndefined();
  const next = await session.respondToApproval({ conversationId: 'c', proposalId: first.pendingApproval!.proposalId, toolCallId: 'outside', decision: 'always' });
  expect(next.pendingApproval?.toolCallId).toBe('inside');
  const unknown = fixture([new AIMessage({ content: '', tool_calls: [call('unknown', 'externalTool')] })]);
  expect((await send(unknown.session)).pendingApproval?.approvalGroup).toBeUndefined();
});
it('retains scoped grants when compacting the same conversation without persisting transcript permissions', async () => {
  const replies = [new AIMessage({ content: '', tool_calls: [call('first')] }), new AIMessage('Done'), ...Array.from({ length: 8 }, () => new AIMessage('Noted')), new AIMessage('Summary'), new AIMessage({ content: '', tool_calls: [call('after-compact')] }), new AIMessage('Done')];
  const { session, runs } = fixture(replies);
  const first = await send(session);
  await session.respondToApproval({ conversationId: 'c', proposalId: first.pendingApproval!.proposalId, toolCallId: 'first', decision: 'always' });
  for (let i = 0; i < 8; i++) await send(session);
  expect((await session.compactConversation({ conversationId: 'c' })).status).toBe('idle');
  expect((await send(session)).status).toBe('idle');
  expect(runs).toHaveBeenCalledTimes(2);
});

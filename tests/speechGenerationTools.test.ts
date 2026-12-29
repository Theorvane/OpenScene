import { expect, it, vi } from 'vitest';
import { AIMessage } from '@langchain/core/messages';
import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import { createSpeechGenerationTools } from '../src/main/speechGenerationTools';
import { AgentChatSessionManager } from '../src/main/agentChatSession';
import { buildAgentChatGraph } from '../src/main/agentChatGraph';
import { areSavedProjectVersionsRelated } from '../src/main/projectEditFamily';
import { GENERATE_PROJECT_SPEECH_TOOL_NAME } from '../src/shared/productScope';
const args = { projectId: 'child', provider: 'openai_tts', connectionId: 'connection', voiceId: 'marin', script: 'Hello', delivery: 'neutral', speed: 1 } as const;
const context = { projectId: 'root', name: 'Talk', assetCount: 1, trackCount: 2 };
function fixture() {
  const projects = { open: vi.fn(async (id: string) => id === 'root' ? { id } : id === 'child' ? { id, editVersion: { rootProjectId: 'root', parentProjectId: 'root', number: 2 } } : null) };
  const service = { connections: vi.fn(async () => ({ ok: true, value: [] })), voices: vi.fn(),
    start: vi.fn(async () => ({ ok: true, value: { jobId: 'job', projectId: 'child', status: 'ready' } })),
    get: vi.fn(() => ({ ok: true, value: { jobId: 'job', projectId: 'child', status: 'ready' } })), cancel: vi.fn(async () => ({})),
    import: vi.fn(async () => ({ ok: true, value: { projectId: 'child', asset: { id: 'audio', displayName: 'Voice.wav', metadata: { durationMs: 1000 } } } })) };
  const tools = createSpeechGenerationTools(service as never, projects as never);
  return { projects, service, tools, generate: tools.find(item => item.name === GENERATE_PROJECT_SPEECH_TOOL_NAME)! };
}
it('requires fresh same-family metadata before synthesis and returns opaque saved audio references', async () => {
  const { generate, service } = fixture();
  expect(await generate.invoke(args, { configurable: { editProjectContext: JSON.stringify(context) } })).toMatchObject({ success: true, projectId: 'child', assetId: 'audio', durationMs: 1000 });
  expect(service.start).toHaveBeenCalledWith({ ...args, approved: true }, undefined, 'agent-graph');
  expect(await generate.invoke({ ...args, projectId: 'foreign' }, { configurable: { editProjectContext: JSON.stringify(context) } })).toMatchObject({ success: false });
  expect(service.start).toHaveBeenCalledOnce();
});
it('does not reuse an always approval for another paid voice request', async () => {
  const { tools, projects, service } = fixture(); let step = 0;
  const session = new AgentChatSessionManager(buildAgentChatGraph({ tools, mutatingToolNames: new Set(), perCallApprovalToolNames: new Set([GENERATE_PROJECT_SPEECH_TOOL_NAME]),
    canEditRelatedProject: (active, target) => areSavedProjectVersionsRelated(projects as never, active, target),
    createModel: () => ({ invoke: async () => step < 2 ? new AIMessage({ content: '', tool_calls: [{ id: `speech-${step++}`, name: GENERATE_PROJECT_SPEECH_TOOL_NAME, args }] }) : new AIMessage('Finished') }) }));
  const first = await session.sendMessage({ conversationId: 'voice', text: 'Generate narration', modelId: 'qwen2.5-coder', activeProject: context });
  expect(first.pendingApproval?.toolCallId).toBe('speech-0'); expect(service.start).not.toHaveBeenCalled();
  const second = await session.respondToApproval({ conversationId: 'voice', proposalId: first.pendingApproval!.proposalId, toolCallId: 'speech-0', decision: 'always' });
  expect(service.start).toHaveBeenCalledOnce(); expect(second.pendingApproval?.toolCallId).toBe('speech-1');
  await session.respondToApproval({ conversationId: 'voice', proposalId: second.pendingApproval!.proposalId, toolCallId: 'speech-1', decision: 'deny' }); expect(service.start).toHaveBeenCalledOnce();
});
it('does not let an ordinary edit approval authorize speech generation', async () => {
  const { tools, projects, service } = fixture();
  const edit = vi.fn(async () => JSON.stringify({ success: true }));
  const editTool = tool(edit, { name: 'trimTimelineClip', description: 'Trim a clip', schema: z.object({ projectId: z.string().min(1) }) });
  let step = 0;
  const session = new AgentChatSessionManager(buildAgentChatGraph({
    tools: [...tools, editTool],
    mutatingToolNames: new Set(['trimTimelineClip']),
    perCallApprovalToolNames: new Set([GENERATE_PROJECT_SPEECH_TOOL_NAME]),
    spendToolNames: new Set([GENERATE_PROJECT_SPEECH_TOOL_NAME]),
    canEditRelatedProject: (active, target) => areSavedProjectVersionsRelated(projects as never, active, target),
    createModel: () => ({
      invoke: async () => {
        step += 1;
        if (step === 1) return new AIMessage({ content: '', tool_calls: [{ id: 'reused-call', name: 'trimTimelineClip', args: { projectId: 'root' } }] });
        if (step === 2) return new AIMessage({ content: '', tool_calls: [{ id: 'reused-call', name: GENERATE_PROJECT_SPEECH_TOOL_NAME, args }] });
        return new AIMessage('Finished');
      }
    })
  }));
  const first = await session.sendMessage({ conversationId: 'voice-edit', text: 'Trim then narrate', modelId: 'qwen2.5-coder', activeProject: context });
  expect(first.pendingApproval).toMatchObject({ toolName: 'trimTimelineClip', toolCallId: 'reused-call' });
  const editProposalId = first.pendingApproval!.proposalId;
  const second = await session.respondToApproval({ conversationId: 'voice-edit', proposalId: editProposalId, toolCallId: 'reused-call', decision: 'always' });
  expect(edit).toHaveBeenCalledOnce();
  expect(second.pendingApproval).toMatchObject({ toolName: GENERATE_PROJECT_SPEECH_TOOL_NAME, toolCallId: 'reused-call' });
  const speechProposal = second.pendingApproval!;
  expect(speechProposal.proposalId).not.toBe(editProposalId);
  expect(service.start).not.toHaveBeenCalled();

  const stale = await session.respondToApproval({ conversationId: 'voice-edit', proposalId: editProposalId, toolCallId: 'reused-call', decision: 'approve' });
  expect(stale).toMatchObject({ status: 'awaiting-approval', pendingApproval: { proposalId: speechProposal.proposalId, toolName: GENERATE_PROJECT_SPEECH_TOOL_NAME, toolCallId: 'reused-call' } });
  expect(stale.error).toBeDefined();
  expect(service.start).not.toHaveBeenCalled();

  const missing = await session.respondToApproval({ conversationId: 'voice-edit', toolCallId: 'reused-call', decision: 'approve' } as never);
  expect(missing).toMatchObject({ status: 'awaiting-approval', pendingApproval: { proposalId: speechProposal.proposalId, toolName: GENERATE_PROJECT_SPEECH_TOOL_NAME, toolCallId: 'reused-call' } });
  expect(missing.error).toBeDefined();
  expect(service.start).not.toHaveBeenCalled();

  const approved = await session.respondToApproval({ conversationId: 'voice-edit', proposalId: speechProposal.proposalId, toolCallId: 'reused-call', decision: 'approve' });
  expect(service.start).toHaveBeenCalledOnce();
  expect(approved.status).toBe('idle');
});
it('saves already-generated speech without starting another generation', async () => {
  const { tools, service } = fixture();
  const save = tools.find(item => item.name === 'saveGeneratedProjectSpeech')!;
  expect(await save.invoke({ projectId: 'child', jobId: '11111111-1111-4111-8111-111111111111' },
    { configurable: { editProjectContext: JSON.stringify(context) } }))
    .toMatchObject({ success: true, projectId: 'child', assetId: 'audio' });
  expect(service.start).not.toHaveBeenCalled();
  expect(service.import).toHaveBeenCalledOnce();
});
it('maps a saved connection ID to the strict voice-list request during agent discovery', async()=>{
  const {speechVoiceRequest}=await import('../src/shared/speechGeneration');
  const {service,tools}=fixture();
  service.connections.mockResolvedValue({ok:true,value:[{provider:'openai_tts',id:'connection',label:'OpenAI'}]} as never);
  service.voices.mockImplementation(async(input:unknown)=>{
    const request=speechVoiceRequest.safeParse(input);
    return request.success?{ok:true,value:[{id:'marin',name:'Marin'}]}:{ok:false,error:{message:'Invalid voice request'}};
  });
  const options=tools.find(item=>item.name==='getSpeechGenerationOptions')!;
  expect(await options.invoke({})).toMatchObject({success:true,connections:[{id:'connection',voices:[{id:'marin'}]}]});
});

import { expect, it, vi } from 'vitest';
import { AIMessage } from '@langchain/core/messages';
import { createSpeechGenerationTools } from '../src/main/speechGenerationTools';
import { AgentChatSessionManager } from '../src/main/agentChatSession';
import { buildAgentChatGraph } from '../src/main/agentChatGraph';
import { areSavedProjectVersionsRelated } from '../src/main/projectEditFamily';
const args = { projectId: 'child', provider: 'openai_tts', connectionId: 'connection', voiceId: 'marin', script: 'Hello', delivery: 'neutral', speed: 1 } as const;
const context = { projectId: 'root', name: 'Talk', assetCount: 1, trackCount: 2 };
function fixture() {
  const projects = { open: vi.fn(async (id: string) => id === 'root' ? { id } : id === 'child' ? { id, editVersion: { rootProjectId: 'root', parentProjectId: 'root', number: 2 } } : null) };
  const service = { connections: vi.fn(async () => ({ ok: true, value: [] })), voices: vi.fn(),
    start: vi.fn(async () => ({ ok: true, value: { jobId: 'job', projectId: 'child', status: 'ready' } })),
    get: vi.fn(() => ({ ok: true, value: { jobId: 'job', projectId: 'child', status: 'ready' } })), cancel: vi.fn(async () => ({})),
    import: vi.fn(async () => ({ ok: true, value: { projectId: 'child', asset: { id: 'audio', displayName: 'Voice.wav', metadata: { durationMs: 1000 } } } })) };
  const tools = createSpeechGenerationTools(service as never, projects as never);
  return { projects, service, tools, generate: tools.find(item => item.name === 'generateProjectSpeech')! };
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
  const session = new AgentChatSessionManager(buildAgentChatGraph({ tools, mutatingToolNames: new Set(), perCallApprovalToolNames: new Set(['generateProjectSpeech']),
    canEditRelatedProject: (active, target) => areSavedProjectVersionsRelated(projects as never, active, target),
    createModel: () => ({ invoke: async () => step < 2 ? new AIMessage({ content: '', tool_calls: [{ id: `speech-${step++}`, name: 'generateProjectSpeech', args }] }) : new AIMessage('Finished') }) }));
  const first = await session.sendMessage({ conversationId: 'voice', text: 'Generate narration', modelId: 'qwen2.5-coder', activeProject: context });
  expect(first.pendingApproval?.toolCallId).toBe('speech-0'); expect(service.start).not.toHaveBeenCalled();
  const second = await session.respondToApproval({ conversationId: 'voice', toolCallId: 'speech-0', decision: 'always' });
  expect(service.start).toHaveBeenCalledOnce(); expect(second.pendingApproval?.toolCallId).toBe('speech-1');
  await session.respondToApproval({ conversationId: 'voice', toolCallId: 'speech-1', decision: 'deny' }); expect(service.start).toHaveBeenCalledOnce();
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

import { describe, expect, it, vi } from 'vitest';
import { AIMessage, type BaseMessage } from '@langchain/core/messages';
import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import { buildAgentChatGraph } from '../src/main/agentChatGraph';
import { AgentChatSessionManager } from '../src/main/agentChatSession';

const commentary = (text: string) => new AIMessage({ content: [{ type: 'text', text, phase: 'commentary' }] });
const final = (text: string) => new AIMessage({ content: [{ type: 'text', text, phase: 'final_answer' }] });

function session(responses: AIMessage[], transcribe = vi.fn(async () => '{"success":true}')) {
  const seen: (readonly BaseMessage[])[] = [];
  let cursor = 0;
  const manager = new AgentChatSessionManager(buildAgentChatGraph({
    tools: [tool(transcribe, { name: 'transcribeProjectVideoRange', description: 'Transcribe the range.', schema: z.object({ projectId: z.string() }) })],
    mutatingToolNames: new Set(['transcribeProjectVideoRange']),
    createModel: () => ({ invoke: async messages => { seen.push(messages); return responses[Math.min(cursor++, responses.length - 1)]!; } })
  }));
  return { manager, seen, transcribe };
}

describe('explicit agent commentary lifecycle', () => {
  it('continues frame inspection through separate transcription and child-edit approvals for the requested cut', async () => {
    const transcribe = vi.fn(async () => '{"success":true,"cues":[{"text":"A complete sentence."}]}');
    const edit = vi.fn(async () => '{"success":true,"projectId":"child","parentProjectId":"project"}');
    const responses = [
      new AIMessage({ content: '', tool_calls: [{ id: 'watch', name: 'watchProjectVideo', args: {} }] }),
      commentary('候補区間を確認します。'),
      new AIMessage({ content: '', tool_calls: [{ id: 'speech', name: 'transcribeProjectVideoRange', args: {} }] }),
      commentary('I will create the requested five-minute editable child.'),
      new AIMessage({ content: '', tool_calls: [{ id: 'edit', name: 'createProjectEdit', args: { projectId: 'project' } }] }),
      final('Created the editable child.')
    ];
    let step = 0;
    const manager = new AgentChatSessionManager(buildAgentChatGraph({
      tools: [
        tool(async () => JSON.stringify({ success: true, summary: 'Frames sampled.', frames: [{ timeMs: 1000, jpegBase64: 'ZmFrZQ==' }] }), {
          name: 'watchProjectVideo', description: 'Inspect frames.', schema: z.object({})
        }),
        tool(transcribe, { name: 'transcribeProjectVideoRange', description: 'Transcribe.', schema: z.object({}) }),
        tool(edit, { name: 'createProjectEdit', description: 'Save child.', schema: z.object({ projectId: z.string() }) })
      ],
      mutatingToolNames: new Set(['transcribeProjectVideoRange', 'createProjectEdit']),
      createModel: () => ({ invoke: async () => responses[step++]! })
    }));
    const pendingSpeech = await manager.sendMessage({ conversationId: 'full-cut', text: 'Make a five-minute Style Cut.', modelId: 'openai/gpt-4o-mini',
      activeProject: { projectId: 'project', name: 'Presentation', assetCount: 1, trackCount: 1 } });
    expect(pendingSpeech.pendingApproval?.toolCallId).toBe('speech');
    expect(pendingSpeech.messages.filter(message => message.role === 'user')).toHaveLength(1);
    expect(transcribe).not.toHaveBeenCalled(); expect(edit).not.toHaveBeenCalled();
    const pendingEdit = await manager.respondToApproval({ conversationId: 'full-cut', proposalId: pendingSpeech.pendingApproval!.proposalId, toolCallId: 'speech', decision: 'approve' });
    expect(transcribe).toHaveBeenCalledOnce(); expect(edit).not.toHaveBeenCalled();
    expect(pendingEdit.pendingApproval?.toolCallId).toBe('edit');
    const completed = await manager.respondToApproval({ conversationId: 'full-cut', proposalId: pendingEdit.pendingApproval!.proposalId, toolCallId: 'edit', decision: 'approve' });
    expect(edit).toHaveBeenCalledOnce(); expect(completed.status).toBe('idle');
    expect(completed.messages.at(-1)).toMatchObject({ text: 'Created the editable child.', phase: 'final_answer' });
  });

  it('continues an intermediate promise to the actual transcription approval without executing it', async () => {
    const fixture = session([
      commentary('후보 구간의 시작과 끝을 전사하겠습니다. 전사에는 승인 단계가 있습니다.'),
      new AIMessage({ content: '', tool_calls: [{ id: 'transcribe', name: 'transcribeProjectVideoRange', args: { projectId: 'project' } }] }),
      final('The user declined transcription.')
    ]);
    const result = await fixture.manager.sendMessage({ conversationId: 'editing', text: 'Style Cut으로 약 5분짜리 하이라이트를 만들어 주세요.', modelId: 'openai/gpt-6.2-sol' });
    expect(result.status).toBe('awaiting-approval');
    expect(result.pendingApproval?.toolCallId).toBe('transcribe');
    expect(fixture.transcribe).not.toHaveBeenCalled();
    expect(result.messages.filter(message => message.role === 'user')).toHaveLength(1);
    expect(result.messages.find(message => message.role === 'assistant')).toMatchObject({ phase: 'commentary' });
    expect(fixture.seen).toHaveLength(2);
    const denied = await fixture.manager.respondToApproval({ conversationId: 'editing', proposalId: result.pendingApproval!.proposalId, toolCallId: 'transcribe', decision: 'deny' });
    expect(denied.status).toBe('idle');
    expect(fixture.transcribe).not.toHaveBeenCalled();
  });

  it('ends genuine final questions and unmarked provider answers without automatic extra requests', async () => {
    for (const response of [final('What target length would you like?'), new AIMessage('The video is 17 minutes long.')]) {
      const fixture = session([response]);
      const result = await fixture.manager.sendMessage({ conversationId: 'final', text: 'Summarize the current project.', modelId: 'qwen2.5-coder' });
      expect(result.status).toBe('idle'); expect(fixture.seen).toHaveLength(1);
    }
  });

  it('bounds repeated commentary and reports error instead of idling or looping indefinitely', async () => {
    const fixture = session([commentary('I will do the next step.')]);
    const result = await fixture.manager.sendMessage({ conversationId: 'loop', text: 'Make the edit.', modelId: 'qwen2.5-coder' });
    expect(result.status).toBe('error');
    expect(result.error).toMatch(/commentary|progress/i);
    expect(fixture.seen.length).toBeLessThanOrEqual(3);
    expect(fixture.transcribe).not.toHaveBeenCalled();
  });

  it('restores assistant phase as provider message metadata only for Responses models, not non-Responses providers', async () => {
    const responsesFixture = session([final('Ready.')]);
    await responsesFixture.manager.sendMessage({ conversationId: 'restore-responses', text: 'Continue.', modelId: 'openai/gpt-5.3-codex', openAiAuthMode: 'api-key', restoredMessages: [
      { id: 'u', role: 'user', text: 'Edit the clip.' },
      { id: 'a', role: 'assistant', text: 'Inspecting the clip.', phase: 'commentary' }
    ] });
    const restoredResponses = responsesFixture.seen[0]!.find(message => message.getType() === 'ai');
    expect(restoredResponses?.content).toEqual([{ type: 'text', text: 'Inspecting the clip.', phase: 'commentary' }]);

    const nonResponsesFixture = session([final('Ready.')]);
    await nonResponsesFixture.manager.sendMessage({ conversationId: 'restore-chat', text: 'Continue.', modelId: 'qwen2.5-coder', restoredMessages: [
      { id: 'u', role: 'user', text: 'Edit the clip.' },
      { id: 'a', role: 'assistant', text: 'Inspecting the clip.', phase: 'commentary' }
    ] });
    const restoredChat = nonResponsesFixture.seen[0]!.find(message => message.getType() === 'ai');
    expect(restoredChat?.content).toBe('Inspecting the clip.');
  });

  it('does not continue a failed-tool summary even if its provider marks it commentary', async () => {
    const transcribe = vi.fn(async () => '{"success":false,"error":"Missing audio"}');
    const fixture = session([
      new AIMessage({ content: '', tool_calls: [{ id: 'failed', name: 'transcribeProjectVideoRange', args: { projectId: 'p' } }] }),
      commentary('Audio inspection failed. No edit was created.')
    ], transcribe);
    const pending = await fixture.manager.sendMessage({ conversationId: 'failure', text: 'Make a cut.', modelId: 'qwen2.5-coder' });
    expect(pending.status).toBe('awaiting-approval');
    const result = await fixture.manager.respondToApproval({ conversationId: 'failure', proposalId: pending.pendingApproval!.proposalId, toolCallId: 'failed', decision: 'approve' });
    expect(result.status).toBe('idle');
    expect(fixture.seen).toHaveLength(2);
    expect(transcribe).toHaveBeenCalledOnce();
  });

  it('cancels between commentary and its next model request without invoking an edit', async () => {
    let started!: () => void;
    const pending = new Promise<void>(resolve => { started = resolve; });
    const mutate = vi.fn(async () => '{"success":true}');
    let calls = 0;
    const manager = new AgentChatSessionManager(buildAgentChatGraph({
      tools: [tool(mutate, { name: 'createProjectEdit', description: 'Create edit.', schema: z.object({}) })],
      mutatingToolNames: new Set(['createProjectEdit']),
      createModel: () => ({ invoke: async (_messages, options) => {
        if (++calls === 1) return commentary('Inspecting before the edit.');
        started();
        return new Promise<AIMessage>((_resolve, reject) => options?.signal?.addEventListener('abort', () => reject(new Error('Cancelled')), { once: true }));
      } })
    }));
    const turn = manager.sendMessage({ conversationId: 'cancel-progress', text: 'Edit the video.', modelId: 'qwen2.5-coder' });
    await pending;
    await manager.cancelConversation({ conversationId: 'cancel-progress' });
    await turn;
    expect(mutate).not.toHaveBeenCalled();
  });
});

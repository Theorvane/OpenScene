import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { tool } from '@langchain/core/tools';
import { AIMessage } from '@langchain/core/messages';
import {
  buildAgentChatGraph,
  EXISTING_FOOTAGE_EDIT_POLICY,
  type AgentChatModelFactory
} from '../src/main/agentChatGraph';
import { AgentChatSessionManager } from '../src/main/agentChatSession';
import { agentChatMutatingToolNames, createAgentChatTools } from '../src/main/agentChatTools';
import { OpenVideoMcpServer } from '../src/main/openVideoMcpServer';
import { AGENT_REPLY_CHOICES_POLICY, parseAgentChatChoices } from '../src/shared/agentChatChoices';

const READ_ONLY_TOOL_NAME = 'getJobStatus';
const MUTATING_TOOL_NAME = 'exportProjectVideo';

const fakeTools = [
  tool(async ({ jobId }: { jobId: string }) => JSON.stringify({ success: true, jobId, status: 'completed' }), {
    name: READ_ONLY_TOOL_NAME,
    description: 'Check job status',
    schema: z.object({ jobId: z.string() })
  }),
  tool(async ({ projectId }: { projectId: string }) => JSON.stringify({ success: true, projectId, exportJobId: 'export-1' }), {
    name: MUTATING_TOOL_NAME,
    description: 'Export the project',
    schema: z.object({ projectId: z.string() })
  })
];

const MUTATING_TOOL_NAMES = new Set([MUTATING_TOOL_NAME]);

function scriptedModel(responses: readonly AIMessage[]): AgentChatModelFactory {
  let call = 0;
  return () => ({
    invoke: async () => {
      const response = responses[Math.min(call, responses.length - 1)]!;
      call += 1;
      return response;
    }
  });
}

function buildSession(responses: readonly AIMessage[]): AgentChatSessionManager {
  const bundle = buildAgentChatGraph({
    tools: fakeTools,
    mutatingToolNames: MUTATING_TOOL_NAMES,
    createModel: scriptedModel(responses)
  });
  return new AgentChatSessionManager(bundle);
}

/** A session whose model answers once and then fails, like a provider outage. */
function buildFailingSession(firstReply: AIMessage, failure: Error): AgentChatSessionManager {
  let call = 0;
  const bundle = buildAgentChatGraph({
    tools: fakeTools,
    mutatingToolNames: MUTATING_TOOL_NAMES,
    createModel: () => ({
      invoke: async () => {
        call += 1;
        if (call > 1) throw failure;
        return firstReply;
      }
    })
  });
  return new AgentChatSessionManager(bundle);
}

describe('agent chat graph', () => {
  it('supplies structured clarification instructions and preserves the model choices through the real session without invoking tools', async () => {
    let prompt = '';
    const reply = 'Choose the cut length.\n\n```openscene-choices\n' + JSON.stringify({ choices: [
      { label: 'Full length', message: 'Keep full length.' }, { label: 'Highlights', message: 'Help me choose a shorter duration.' }
    ] }) + '\n```';
    const session = new AgentChatSessionManager(buildAgentChatGraph({
      tools: fakeTools, mutatingToolNames: MUTATING_TOOL_NAMES,
      createModel: () => ({ invoke: async messages => { prompt = String(messages[0]!.content); return new AIMessage(reply); } })
    }));
    const result = await session.sendMessage({ conversationId: 'choice-question', text: 'Use Style Cut', modelId: 'qwen2.5-coder' });
    expect(prompt).toContain(AGENT_REPLY_CHOICES_POLICY);
    expect(result.status).toBe('idle');
    expect(result.pendingApproval).toBeNull();
    expect(result.messages.at(-1)?.text).toBe(reply);
    expect(result.messages.some(message => message.role === 'tool')).toBe(false);
    expect(parseAgentChatChoices(result.messages.at(-1)!.text).choices).toHaveLength(2);
  });
  it('requires a fresh approval for each brand-style save and refuses a different project', async () => {
    const name = 'saveProjectBrandStyle';
    const server = new OpenVideoMcpServer();
    const save = vi.spyOn(server, 'saveProjectBrandStyle').mockResolvedValue({ success: true, projectId: 'current', brandStyle: 'White captions' });
    const tools = await createAgentChatTools(server);
    const call = (id: string, projectId: string) => new AIMessage({
      content: '', tool_calls: [{ id, name, args: { projectId, guidelines: 'White captions' } }]
    });
    const session = new AgentChatSessionManager(buildAgentChatGraph({
      tools, mutatingToolNames: agentChatMutatingToolNames(tools), perCallApprovalToolNames: new Set([name]),
      createModel: scriptedModel([call('save-brand-1', 'current'), call('save-brand-2', 'current'), call('save-brand-3', 'other'), new AIMessage('Done.')])
    }));
    const conversationId = 'brand-style';
    const activeProject = { projectId: 'current', name: 'Current', assetCount: 1, trackCount: 1 };
    const first = await session.sendMessage({ conversationId, text: 'Save the brand default', modelId: 'qwen2.5-coder', approvalMode: 'auto-edit', activeProject });
    expect(first).toMatchObject({ status: 'awaiting-approval', pendingApproval: { toolName: name, toolCallId: 'save-brand-1' } });
    expect(save).not.toHaveBeenCalled();
    const second = await session.respondToApproval({ conversationId, proposalId: first.pendingApproval!.proposalId, toolCallId: 'save-brand-1', decision: 'always' });
    expect(second).toMatchObject({ status: 'awaiting-approval', pendingApproval: { toolCallId: 'save-brand-2' } });
    expect(save).toHaveBeenCalledExactlyOnceWith({ projectId: 'current', guidelines: 'White captions' });
    const third = await session.respondToApproval({ conversationId, proposalId: second.pendingApproval!.proposalId, toolCallId: 'save-brand-2', decision: 'deny' });
    expect(third).toMatchObject({ status: 'awaiting-approval', pendingApproval: { toolCallId: 'save-brand-3' } });
    const finished = await session.respondToApproval({ conversationId, proposalId: third.pendingApproval!.proposalId, toolCallId: 'save-brand-3', decision: 'approve' });
    expect(finished.status).toBe('idle');
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('passes a failed tool result to the model and ends the turn even if the model requests another tool', async () => {
    const name = 'runFixtureSkill';
    let runs = 0;
    const broken = tool(async () => {
      runs++;
      return JSON.stringify({ ok: false, error: { message: 'The timeline has no audible tracks.' } });
    }, { name, description: 'Run a fixture skill', schema: z.object({}) });
    const toolCall = { id: 'first', name, args: {} };
    let calls = 0;
    const session = new AgentChatSessionManager(buildAgentChatGraph({
      tools: [broken],
      mutatingToolNames: new Set(),
      createModel: () => ({
        invoke: async messages => {
          if (++calls === 1) return new AIMessage({ content: '', tool_calls: [toolCall] });
          expect(messages.some(message => String(message.content).includes('no audible tracks'))).toBe(true);
          return new AIMessage({ content: '타임라인에서 재생 가능한 음성을 찾지 못했습니다.', tool_calls: [{ ...toolCall, id: 'retry' }] });
        }
      })
    }));
    const result = await session.sendMessage({ conversationId: 'failed-skill', text: '쇼츠 만들어줘', modelId: 'qwen2.5-coder' });
    expect(result).toMatchObject({ status: 'idle', messages: expect.arrayContaining([
      expect.objectContaining({ text: '타임라인에서 재생 가능한 음성을 찾지 못했습니다.' })
    ]) });
    expect(runs).toBe(1);
  });

  it('auto-approves local edits only for the active project and keeps export gated', async () => {
    const editName = 'trimTimelineClip';
    const edit = tool(async () => 'Edited', {
      name: editName, description: 'Trim the timeline', schema: z.object({ projectId: z.string() })
    });
    const activeProject = { projectId: 'current', name: 'Current', assetCount: 1, trackCount: 1 };
    const run = (conversationId: string, name: string, projectId: string) => new AgentChatSessionManager(buildAgentChatGraph({
      tools: [...fakeTools, edit],
      mutatingToolNames: new Set([editName, MUTATING_TOOL_NAME]),
      createModel: scriptedModel([
        new AIMessage({ content: '', tool_calls: [{ id: 'call', name, args: { projectId } }] }),
        new AIMessage('Finished.')
      ])
    })).sendMessage({ conversationId, text: 'Do the requested action', modelId: 'qwen2.5-coder', approvalMode: 'auto-edit', activeProject });
    expect(await run('local-edit', editName, 'current')).toMatchObject({ status: 'idle',
      messages: expect.arrayContaining([expect.objectContaining({ toolName: editName, text: 'Edited' })])
    });
    expect(await run('other-project', editName, 'other')).toMatchObject({ status: 'awaiting-approval' });
    expect(await run('export', MUTATING_TOOL_NAME, 'current')).toMatchObject({ status: 'awaiting-approval' });
  });

  it('delivers partial text and tool results while the same turn is still running', async () => {
    let release!: () => void;
    let reportToolResult!: () => void;
    const finish = new Promise<void>(resolve => { release = resolve; });
    const sawToolResult = new Promise<void>(resolve => { reportToolResult = resolve; });
    let call = 0;
    const session = new AgentChatSessionManager(buildAgentChatGraph({
      tools: fakeTools,
      mutatingToolNames: MUTATING_TOOL_NAMES,
      createModel: () => ({
        invoke: async (_messages, options) => {
          if (++call === 1) {
            options?.onText?.('Checking');
            return new AIMessage({
              content: 'Checking the project.',
              tool_calls: [{ id: 'read-1', name: READ_ONLY_TOOL_NAME, args: { jobId: 'job-1' } }]
            });
          }
          options?.onText?.('The result');
          await finish;
          return new AIMessage('The result is ready.');
        }
      })
    }));
    const chunks: string[][] = [];
    const runningTools: string[] = [];
    const turn = session.sendMessage({ conversationId: 'stream-1', text: 'Check status', modelId: 'qwen2.5-coder' }, progress => {
      chunks.push(progress.messages.map(message => message.toolName ?? message.text));
      if (progress.activity) runningTools.push(progress.activity.toolName);
      if (progress.messages.at(-1)?.text === 'The result') reportToolResult();
    });
    try {
      await Promise.race([sawToolResult, turn]);
      expect(chunks).toContainEqual(['Check status', 'Checking']);
      expect(runningTools).toEqual([READ_ONLY_TOOL_NAME]);
      expect(chunks).toContainEqual(['Check status', 'Checking the project.', READ_ONLY_TOOL_NAME]);
      expect(chunks.at(-1)).toEqual(['Check status', 'Checking the project.', READ_ONLY_TOOL_NAME, 'The result']);
    } finally {
      release();
    }
    const finished = await turn;
    expect(finished.messages.at(-1)?.text).toBe('The result is ready.');
    expect(finished.messages.find(message => message.toolName === READ_ONLY_TOOL_NAME)?.durationMs).toEqual(expect.any(Number));
  });


  it('keeps the conversation visible when a turn fails instead of blanking it', async () => {
    const session = buildFailingSession(new AIMessage('Sure thing.'), new Error('400 status code (no body)'));
    await session.sendMessage({ conversationId: 'c-fail', text: 'hi', modelId: 'qwen2.5-coder' });

    const failed = await session.sendMessage({ conversationId: 'c-fail', text: 'and now?', modelId: 'qwen2.5-coder' });

    expect(failed.status).toBe('error');
    expect(failed.error).toContain('400 status code');
    // The earlier exchange survives the failure — an empty transcript here read
    // as "the whole conversation was lost" — and so does the turn that failed.
    expect(failed.messages.map((message) => message.role)).toEqual(['user', 'assistant', 'user']);
    expect(failed.messages[0]!.text).toBe('hi');
    expect(failed.messages[2]!.text).toBe('and now?');
  });

  it('stops asking once the user allows a scoped tool always, while keeping non-grouped exports per-call', async () => {
    const editTool = tool(async ({ projectId }: { projectId: string }) => JSON.stringify({ success: true, projectId }), {
      name: 'editProject',
      description: 'Edit project timeline',
      schema: z.object({ projectId: z.string() })
    });
    const scopedBundle = buildAgentChatGraph({
      tools: [...fakeTools, editTool],
      mutatingToolNames: new Set([MUTATING_TOOL_NAME, 'editProject']),
      createModel: scriptedModel([
        new AIMessage({ content: '', tool_calls: [{ id: 'edit-1', name: 'editProject', args: { projectId: 'p1' } }] }),
        new AIMessage({ content: '', tool_calls: [{ id: 'edit-2', name: 'editProject', args: { projectId: 'p1' } }] }),
        new AIMessage('Edited.')
      ])
    });
    const scopedSession = new AgentChatSessionManager(scopedBundle);
    const activeProject = { projectId: 'p1', name: 'P1', assetCount: 1, trackCount: 1 };
    const first = await scopedSession.sendMessage({ conversationId: 'c-perm', text: 'edit it', modelId: 'qwen2.5-coder', activeProject });
    expect(first.status).toBe('awaiting-approval');
    expect(first.pendingApproval?.approvalGroup).toBe('timeline-edit');
    const afterAlways = await scopedSession.respondToApproval({
      conversationId: 'c-perm',
      proposalId: first.pendingApproval!.proposalId,
      toolCallId: first.pendingApproval!.toolCallId,
      decision: 'always'
    });
    expect(afterAlways.status).not.toBe('awaiting-approval');
    expect(afterAlways.messages.some((message) => message.role === 'tool' && message.toolName === 'editProject')).toBe(true);

    // Non-grouped export tools fail closed: "always" only approves the current call.
    const exportSession = buildSession([
      new AIMessage({ content: '', tool_calls: [{ id: 'exp-1', name: MUTATING_TOOL_NAME, args: { projectId: 'p1' } }] }),
      new AIMessage({ content: '', tool_calls: [{ id: 'exp-2', name: MUTATING_TOOL_NAME, args: { projectId: 'p1' } }] }),
      new AIMessage('Done.')
    ]);
    const expFirst = await exportSession.sendMessage({ conversationId: 'c-exp', text: 'export it', modelId: 'qwen2.5-coder', activeProject });
    expect(expFirst.status).toBe('awaiting-approval');
    expect(expFirst.pendingApproval?.approvalGroup).toBeUndefined();
    const expSecond = await exportSession.respondToApproval({
      conversationId: 'c-exp',
      proposalId: expFirst.pendingApproval!.proposalId,
      toolCallId: expFirst.pendingApproval!.toolCallId,
      decision: 'always'
    });
    expect(expSecond.status).toBe('awaiting-approval');
    expect(expSecond.pendingApproval?.toolCallId).toBe('exp-2');
  });

  it('passes the denial reason back as a correction rather than a bare refusal', async () => {
    const session = buildSession([
      new AIMessage({ content: '', tool_calls: [{ id: 'call-x', name: MUTATING_TOOL_NAME, args: { projectId: 'p1' } }] }),
      new AIMessage('Understood.')
    ]);

    const asked = await session.sendMessage({ conversationId: 'c-deny', text: 'export it', modelId: 'qwen2.5-coder' });
    const denied = await session.respondToApproval({
      conversationId: 'c-deny',
      proposalId: asked.pendingApproval!.proposalId,
      toolCallId: asked.pendingApproval!.toolCallId,
      decision: 'deny',
      feedback: 'Trim the intro first'
    });

    const toolMessage = denied.messages.find((message) => message.role === 'tool');
    expect(toolMessage?.text).toContain('Trim the intro first');
  });

  it('compacts a long conversation into a summary plus the recent tail', async () => {
    const replies = Array.from({ length: 9 }, (_, index) => new AIMessage(`reply ${index + 1}`));
    const session = buildSession([...replies, new AIMessage('## Objective\n- Trim the intro')]);

    for (let turn = 0; turn < 9; turn += 1) {
      await session.sendMessage({ conversationId: 'c-compact', text: `message ${turn + 1}`, modelId: 'qwen2.5-coder' });
    }
    const before = await session.sendMessage({ conversationId: 'c-compact', text: 'one more', modelId: 'qwen2.5-coder' });
    expect(before.messages.length).toBeGreaterThan(6);

    const compacted = await session.compactConversation({ conversationId: 'c-compact' });

    expect(compacted.status).toBe('idle');
    // The summary replaces the older turns, and the tail survives verbatim.
    expect(compacted.messages[0]?.text).toContain('[Compacted conversation summary]');
    expect(compacted.messages.length).toBeLessThan(before.messages.length);
    // The newest turns are kept verbatim rather than folded into the summary.
    expect(compacted.messages.some((message) => message.role === 'user' && message.text === 'one more')).toBe(true);
  });

  it('refuses to compact a conversation that has nothing to fold away', async () => {
    const session = buildSession([new AIMessage('Hi.')]);
    await session.sendMessage({ conversationId: 'c-short', text: 'hello', modelId: 'qwen2.5-coder' });

    const result = await session.compactConversation({ conversationId: 'c-short' });

    expect(result.status).toBe('error');
    expect(result.error).toContain('too short to compact');
  });

  it('answers directly when the model makes no tool calls', async () => {
    const session = buildSession([new AIMessage('Hello! How can I help?')]);

    const result = await session.sendMessage({ conversationId: 'c1', text: 'hi', modelId: 'qwen2.5-coder' });

    expect(result.status).toBe('idle');
    expect(result.pendingApproval).toBeNull();
    expect(result.messages.map((m) => m.role)).toEqual(['user', 'assistant']);
    expect(result.messages[1]!.text).toBe('Hello! How can I help?');
  });

  it('executes a read-only tool call without requiring approval', async () => {
    const session = buildSession([
      new AIMessage({
        content: '',
        tool_calls: [{ id: 'call-1', name: READ_ONLY_TOOL_NAME, args: { jobId: 'job-1' } }]
      }),
      new AIMessage('Job job-1 is completed.')
    ]);

    const result = await session.sendMessage({ conversationId: 'c2', text: 'check job-1', modelId: 'qwen2.5-coder' });

    expect(result.status).toBe('idle');
    expect(result.pendingApproval).toBeNull();
    const toolMessage = result.messages.find((m) => m.role === 'tool');
    expect(toolMessage?.toolName).toBe(READ_ONLY_TOOL_NAME);
    expect(toolMessage?.text).toContain('completed');
    expect(result.messages.at(-1)?.text).toBe('Job job-1 is completed.');
  });

  it('pauses a mutating tool call for approval, then executes it once approved', async () => {
    const session = buildSession([
      new AIMessage({
        content: '',
        tool_calls: [{ id: 'call-2', name: MUTATING_TOOL_NAME, args: { projectId: 'proj-1' } }]
      }),
      new AIMessage('Export started.')
    ]);

    const paused = await session.sendMessage({ conversationId: 'c3', text: 'export it', modelId: 'qwen2.5-coder' });
    expect(paused.status).toBe('awaiting-approval');
    expect(paused.pendingApproval).toEqual({ proposalId: expect.any(String), toolCallId: 'call-2', toolName: MUTATING_TOOL_NAME, args: { projectId: 'proj-1' } });
    // The tool must not have run yet.
    expect(paused.messages.some((m) => m.role === 'tool')).toBe(false);

    const resumed = await session.respondToApproval({ conversationId: 'c3', proposalId: paused.pendingApproval!.proposalId, toolCallId: 'call-2', decision: 'approve' });
    expect(resumed.status).toBe('idle');
    expect(resumed.pendingApproval).toBeNull();
    const toolMessage = resumed.messages.find((m) => m.role === 'tool');
    expect(toolMessage?.toolName).toBe(MUTATING_TOOL_NAME);
    expect(toolMessage?.text).toContain('export-1');
    expect(resumed.messages.at(-1)?.text).toBe('Export started.');
  });

  it('ignores an approval response whose toolCallId does not match the pending proposal', async () => {
    const session = buildSession([
      new AIMessage({
        content: '',
        tool_calls: [{ id: 'call-stale', name: MUTATING_TOOL_NAME, args: { projectId: 'proj-1' } }]
      }),
      new AIMessage('Export started.')
    ]);

    const paused = await session.sendMessage({ conversationId: 'c6', text: 'export it', modelId: 'qwen2.5-coder' });
    expect(paused.pendingApproval?.toolCallId).toBe('call-stale');

    // Simulates a stale UI response — e.g. from a previous, already-resolved or unrelated proposal.
    const mismatched = await session.respondToApproval({ conversationId: 'c6', proposalId: paused.pendingApproval!.proposalId, toolCallId: 'call-from-a-different-turn', decision: 'approve' });
    expect(mismatched.error).toBeDefined();
    // The action must still be pending, and the tool must not have run.
    expect(mismatched.status).toBe('awaiting-approval');
    expect(mismatched.pendingApproval).toEqual({ proposalId: expect.any(String), toolCallId: 'call-stale', toolName: MUTATING_TOOL_NAME, args: { projectId: 'proj-1' } });
    expect(mismatched.messages.some((m) => m.role === 'tool')).toBe(false);

    const staleProposal = await session.respondToApproval({ conversationId: 'c6', proposalId: 'stale-proposal-id', toolCallId: 'call-stale', decision: 'approve' });
    expect(staleProposal.error).toBeDefined();
    expect(staleProposal.status).toBe('awaiting-approval');
    expect(staleProposal.messages.some((m) => m.role === 'tool')).toBe(false);
    const missingProposal = await session.respondToApproval({ conversationId: 'c6', toolCallId: 'call-stale', decision: 'approve' } as never);
    expect(missingProposal.error).toBeDefined();
    expect(missingProposal.status).toBe('awaiting-approval');
    expect(missingProposal.messages.some((m) => m.role === 'tool')).toBe(false);

    // The real pending proposal can still be resolved afterward.
    const resumed = await session.respondToApproval({ conversationId: 'c6', proposalId: paused.pendingApproval!.proposalId, toolCallId: 'call-stale', decision: 'approve' });
    expect(resumed.status).toBe('idle');
    expect(resumed.messages.some((m) => m.role === 'tool')).toBe(true);
  });

  it('records a denial instead of executing the mutating tool', async () => {
    const session = buildSession([
      new AIMessage({
        content: '',
        tool_calls: [{ id: 'call-3', name: MUTATING_TOOL_NAME, args: { projectId: 'proj-1' } }]
      }),
      new AIMessage('Okay, I will not export.')
    ]);

    const pending = await session.sendMessage({ conversationId: 'c4', text: 'export it', modelId: 'qwen2.5-coder' });
    const resumed = await session.respondToApproval({ conversationId: 'c4', proposalId: pending.pendingApproval!.proposalId, toolCallId: 'call-3', decision: 'deny' });

    expect(resumed.status).toBe('idle');
    const toolMessage = resumed.messages.find((m) => m.role === 'tool');
    expect(toolMessage?.text).toContain('denied');
    expect(resumed.messages.at(-1)?.text).toBe('Okay, I will not export.');
  });

  it('reset clears prior conversation history for that thread', async () => {
    const session = buildSession([new AIMessage('First answer.'), new AIMessage('Second answer.')]);

    await session.sendMessage({ conversationId: 'c5', text: 'first', modelId: 'qwen2.5-coder' });
    const resetResult = await session.resetConversation({ conversationId: 'c5' });
    expect(resetResult.messages).toEqual([]);

    const afterReset = await session.sendMessage({ conversationId: 'c5', text: 'second', modelId: 'qwen2.5-coder' });
    // Only the new turn's messages should be present, not the pre-reset history.
    expect(afterReset.messages.map((m) => m.role)).toEqual(['user', 'assistant']);
    expect(afterReset.messages[0]!.text).toBe('second');
  });

  it('injects the active project scope into the system prompt when the send carries one', async () => {
    const seenSystemPrompts: string[] = [];
    const capturingModel: AgentChatModelFactory = () => ({
      invoke: async (messages) => {
        const first = messages[0]!;
        seenSystemPrompts.push(typeof first.content === 'string' ? first.content : '');
        return new AIMessage('Working on your project.');
      }
    });
    const bundle = buildAgentChatGraph({
      tools: fakeTools,
      mutatingToolNames: MUTATING_TOOL_NAMES,
      createModel: capturingModel
    });
    const session = new AgentChatSessionManager(bundle);

    await session.sendMessage({
      conversationId: 'c6',
      text: 'trim the intro',
      modelId: 'qwen2.5-coder',
      activeProject: { projectId: 'proj-1', name: 'Demo Reel', assetCount: 4, trackCount: 2 }
    });

    expect(seenSystemPrompts[0]).toContain('projectId=proj-1');
    expect(seenSystemPrompts[0]).toContain('name=Demo Reel');
    expect(seenSystemPrompts[0]).toContain('4 imported assets');
    expect(seenSystemPrompts[0]).toContain('2 timeline tracks');
    expect(seenSystemPrompts[0]).toContain('Operate on this project by default');
  });

  it('keeps the base system prompt when no project scope is provided', async () => {
    const seenSystemPrompts: string[] = [];
    const capturingModel: AgentChatModelFactory = () => ({
      invoke: async (messages) => {
        const first = messages[0]!;
        seenSystemPrompts.push(typeof first.content === 'string' ? first.content : '');
        return new AIMessage('Hello.');
      }
    });
    const bundle = buildAgentChatGraph({
      tools: fakeTools,
      mutatingToolNames: MUTATING_TOOL_NAMES,
      createModel: capturingModel
    });
    const session = new AgentChatSessionManager(bundle);

    await session.sendMessage({ conversationId: 'c7', text: 'hi', modelId: 'qwen2.5-coder' });

    expect(seenSystemPrompts[0]).not.toContain('active project scope');
  });

  it('delivers timestamped video frames to the model even when speech inspection returns no cues', async () => {
    const jpegBase64 = 'ZmFrZS1qcGVnLWJ5dGVz';
    const watchTool = tool(
      async () =>
        JSON.stringify({
          success: true,
          frameCount: 2,
          summary: 'Sampled 2 frames from "take.mp4" at 0:02, 0:07. The frames are attached to the conversation as images in chronological order.',
          frames: [
            { timeMs: 2_000, timestamp: '0:02', jpegBase64 },
            { timeMs: 7_000, timestamp: '0:07', jpegBase64 }
          ]
        }),
      {
        name: 'watchProjectVideo',
        description: 'Watch a project video asset',
        schema: z.object({ projectId: z.string(), assetId: z.string() })
      }
    );

    const seenMessageContents: unknown[][] = [];
    const bundle = buildAgentChatGraph({
      tools: [watchTool, tool(async () => JSON.stringify({ success: true, cues: [] }), {
        name: 'transcribeProjectVideoRange',
        description: 'Inspect speech in a source range.',
        schema: z.object({})
      })],
      mutatingToolNames: new Set(),
      createModel: (() => {
        let call = 0;
        return () => ({
          invoke: async (messages) => {
            seenMessageContents.push(messages.map((message) => message.content as unknown));
            call += 1;
            return call === 1
              ? new AIMessage({ content: '', tool_calls: [
                { id: 'call-w', name: 'watchProjectVideo', args: { projectId: 'p', assetId: 'a' } },
                { id: 'call-speech', name: 'transcribeProjectVideoRange', args: {} }
              ] })
              : new AIMessage('The clip opens on a city skyline.');
          }
        });
      })() as AgentChatModelFactory
    });
    const session = new AgentChatSessionManager(bundle);

    const result = await session.sendMessage({ conversationId: 'cw', text: 'what is in take.mp4?', modelId: 'openai/gpt-4o-mini' });

    // The transcript shown to the user never contains raw base64 frames.
    expect(JSON.stringify(result.messages)).not.toContain(jpegBase64);
    expect(result.messages.filter(message => message.role === 'user')).toHaveLength(1);
    expect(result.messages.some(message => message.text.includes('[OpenScene] Visual evidence'))).toBe(false);
    const toolMessage = result.messages.find((m) => m.role === 'tool');
    expect(toolMessage?.text).toContain('Sampled 2 frames');
    expect(result.messages.at(-1)?.text).toBe('The clip opens on a city skyline.');

    // The model's second invocation sees the frames as image_url content blocks.
    const secondInvocation = seenMessageContents[1]!;
    const speechIndex = secondInvocation.findIndex((content) => typeof content === 'string' && content.includes('"cues":[]'));
    const multimodal = secondInvocation.find(
      (content) => Array.isArray(content) && content.some((part) => (part as { type?: string }).type === 'image_url')
    ) as readonly { type: string; image_url?: { url: string } }[] | undefined;
    expect(multimodal).toBeDefined();
    expect(speechIndex).toBeGreaterThan(-1);
    expect(secondInvocation.indexOf(multimodal)).toBeGreaterThan(speechIndex);
    const imageParts = multimodal!.filter((part) => part.type === 'image_url');
    expect(imageParts).toHaveLength(2);
    expect(imageParts[0]!.image_url?.url).toBe(`data:image/jpeg;base64,${jpegBase64}`);
  });
});

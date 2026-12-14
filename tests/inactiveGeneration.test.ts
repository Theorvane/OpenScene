import { expect, it, vi } from 'vitest';
import type { IpcMain, IpcMainInvokeEvent } from 'electron';
import { AIMessage } from '@langchain/core/messages';
import {
  AGENT_CHAT_READ_ONLY_TOOL_NAMES,
  AGENT_CHAT_SPEND_TOOL_NAMES,
  agentChatMutatingToolNames,
  createAgentChatTools
} from '../src/main/agentChatTools';
import { buildAgentChatGraph } from '../src/main/agentChatGraph';
import { AgentChatSessionManager } from '../src/main/agentChatSession';
import { registerAgentExtensions } from '../src/main/agentExtensions';
import { registerInactiveGeneration } from '../src/main/inactiveGeneration';
import { executeRegisteredEditorTool } from '../src/main/mcpToolDispatch';
import { OpenVideoMcpServer, getOpenVideoMcpDefinition } from '../src/main/openVideoMcpServer';
import { IPC_CHANNELS } from '../src/shared/ipc';

vi.mock('electron', () => ({ dialog: {} }));

it('registers Google Flow status as read-only and gates video/image generation behind per-call approval', async () => {
  const server = new OpenVideoMcpServer();
  const tools = await createAgentChatTools(server);
  const names = tools.map(tool => tool.name);
  expect(getOpenVideoMcpDefinition()?.tools.map(tool => tool.name)).toEqual(
    expect.arrayContaining(['getGoogleFlowStatus', 'generateGoogleFlowVideo', 'generateGoogleFlowImage'])
  );
  expect(names).toEqual(expect.arrayContaining(['getGoogleFlowStatus', 'generateGoogleFlowVideo', 'generateGoogleFlowImage']));
  expect(AGENT_CHAT_READ_ONLY_TOOL_NAMES.has('getGoogleFlowStatus')).toBe(true);
  expect(AGENT_CHAT_READ_ONLY_TOOL_NAMES.has('generateGoogleFlowVideo')).toBe(false);
  expect(AGENT_CHAT_READ_ONLY_TOOL_NAMES.has('generateGoogleFlowImage')).toBe(false);
  expect(AGENT_CHAT_SPEND_TOOL_NAMES.has('generateGoogleFlowVideo')).toBe(true);

  const mutating = agentChatMutatingToolNames(tools);
  expect(mutating.has('getGoogleFlowStatus')).toBe(false);
  expect(mutating.has('generateGoogleFlowVideo')).toBe(true);
  expect(mutating.has('generateGoogleFlowImage')).toBe(true);

  // Direct unapproved mcpExecuteTool dispatch must fail closed for paid/approval-gated Flow tools.
  expect(await executeRegisteredEditorTool(server, 'generateGoogleFlowVideo', { projectId: 'p', prompt: 'Generate' }))
    .toMatchObject({ ok: false, error: { code: 'PERMISSION_DENIED', message: expect.stringMatching(/approval/i) } });
  expect(await executeRegisteredEditorTool(server, 'generateGoogleFlowImage', { projectId: 'p', prompt: 'Generate image' }))
    .toMatchObject({ ok: false, error: { code: 'PERMISSION_DENIED', message: expect.stringMatching(/approval/i) } });
});

it('discovers and reads the built-in google-flow skill', async () => {
  const tools = registerAgentExtensions({ handle: vi.fn() } as unknown as IpcMain, '/tmp/openscene-flow-skill-nonexistent.json');
  expect(String(await tools.find(tool => tool.name === 'listAgentExtensions')!.invoke({}))).toContain('google-flow');
  const instructions = String(await tools.find(tool => tool.name === 'readEditingSkill')!.invoke({ skillId: 'google-flow' }));
  expect(instructions).toContain('getGoogleFlowStatus');
  expect(instructions).toContain('veo-lite-lp');
});

it('includes Google Flow skill guidance in the agent prompt while keeping edits local by default', async () => {
  let prompt = '';
  const manager = new AgentChatSessionManager(buildAgentChatGraph({
    tools: [],
    mutatingToolNames: new Set(),
    createModel: () => ({
      invoke: async messages => {
        prompt = messages.map(message => String(message.content)).join('\n');
        return new AIMessage('Edit imported footage.');
      }
    })
  }));
  await manager.sendMessage({ conversationId: 'scope-prompt', modelId: 'fixture', text: 'Edit my imported video' });
  expect(prompt).toContain('google-flow');
  expect(prompt).toContain('getGoogleFlowStatus');
  expect(prompt).toContain('Existing-footage montages are local timeline edits.');
});

it('keeps the legacy inactive generation IPC helper fail-closed when explicitly registered', async () => {
  const handlers = new Map<string, (event: IpcMainInvokeEvent) => Promise<unknown>>();
  registerInactiveGeneration({
    handle: (name: string, callback: (event: IpcMainInvokeEvent) => Promise<unknown>) => handlers.set(name, callback)
  } as unknown as IpcMain);
  const frame = {};
  expect(await handlers.get(IPC_CHANNELS.openGoogleFlowChrome)!({ senderFrame: frame, sender: { mainFrame: frame } } as IpcMainInvokeEvent))
    .toMatchObject({ ok: false, error: { message: expect.stringMatching(/inactive/i) } });
});

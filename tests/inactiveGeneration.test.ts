import { existsSync, readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import type { IpcMain } from 'electron';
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
import { GOOGLE_FLOW_IMAGE_TOOL, GOOGLE_FLOW_VIDEO_TOOL } from '../src/main/googleFlowVideo';
import { executeRegisteredEditorTool } from '../src/main/mcpToolDispatch';
import { OpenVideoMcpServer, getOpenVideoMcpDefinition } from '../src/main/openVideoMcpServer';
import {
  GENERATE_PROJECT_SPEECH_TOOL_NAME,
  GENERATION_PER_CALL_APPROVAL_TOOL_NAMES,
  GENERIC_MCP_BLOCKED_GENERATION_TOOL_NAMES,
  GOOGLE_FLOW_IMAGE_TOOL_NAME,
  GOOGLE_FLOW_VIDEO_TOOL_NAME,
  MINIMAX_REA_PAID_EXECUTION_ALLOWED,
  PRODUCT_SCOPE
} from '../src/shared/productScope';
import { REA_GENERATION_POLICY } from '../src/shared/reaGeneration';

vi.mock('electron', () => ({ dialog: {} }));

it('registers Google Flow status as read-only and gates video/image generation behind per-call approval', async () => {
  const server = new OpenVideoMcpServer();
  const tools = await createAgentChatTools(server);
  const names = tools.map(tool => tool.name);
  expect(getOpenVideoMcpDefinition()?.tools.map(tool => tool.name)).toEqual(
    expect.arrayContaining(['getGoogleFlowStatus', GOOGLE_FLOW_VIDEO_TOOL_NAME, GOOGLE_FLOW_IMAGE_TOOL_NAME])
  );
  expect(names).toEqual(expect.arrayContaining(['getGoogleFlowStatus', GOOGLE_FLOW_VIDEO_TOOL_NAME, GOOGLE_FLOW_IMAGE_TOOL_NAME]));
  expect(AGENT_CHAT_READ_ONLY_TOOL_NAMES.has('getGoogleFlowStatus')).toBe(true);
  expect(AGENT_CHAT_READ_ONLY_TOOL_NAMES.has(GOOGLE_FLOW_VIDEO_TOOL_NAME)).toBe(false);
  expect(AGENT_CHAT_READ_ONLY_TOOL_NAMES.has(GOOGLE_FLOW_IMAGE_TOOL_NAME)).toBe(false);
  for (const name of GENERATION_PER_CALL_APPROVAL_TOOL_NAMES) expect(AGENT_CHAT_SPEND_TOOL_NAMES.has(name)).toBe(true);

  const mutating = agentChatMutatingToolNames(tools);
  expect(mutating.has('getGoogleFlowStatus')).toBe(false);
  expect(mutating.has(GOOGLE_FLOW_VIDEO_TOOL_NAME)).toBe(true);
  expect(mutating.has(GOOGLE_FLOW_IMAGE_TOOL_NAME)).toBe(true);

  // Direct unapproved mcpExecuteTool dispatch must fail closed for paid/approval-gated Flow tools.
  for (const name of GENERIC_MCP_BLOCKED_GENERATION_TOOL_NAMES) {
    expect(await executeRegisteredEditorTool(server, name, { projectId: 'p', prompt: 'Generate' }))
      .toMatchObject({ ok: false, error: { code: 'PERMISSION_DENIED', message: expect.stringMatching(/approval/i) } });
  }
});

it('declares the desktop product scope and generation approval policy from one shared source', () => {
  expect(PRODUCT_SCOPE).toEqual({
    localEditing: 'active',
    localFfmpegExport: 'active',
    localHyperframesRendering: 'active',
    googleFlowStatus: 'read-only',
    googleFlowImage: 'active-per-call-approval',
    googleFlowVideo: 'active-per-call-approval',
    geminiReferenceImage: 'active-per-call-approval',
    paidSpeech: 'active-per-call-approval',
    cloudVideo: 'active-per-call-approval',
    generatedSpeechSave: 'separate-no-double-billing',
    minimaxReaPaidExecution: 'disabled',
    externalPublicMediaHosting: 'disabled-by-default'
  });
  expect(MINIMAX_REA_PAID_EXECUTION_ALLOWED).toBe(false);
  expect(REA_GENERATION_POLICY.paidExecutionAllowed).toBe(false);
  expect(GENERATION_PER_CALL_APPROVAL_TOOL_NAMES).toEqual([
    GOOGLE_FLOW_VIDEO_TOOL_NAME,
    GOOGLE_FLOW_IMAGE_TOOL_NAME,
    GENERATE_PROJECT_SPEECH_TOOL_NAME
  ]);
  expect(GENERIC_MCP_BLOCKED_GENERATION_TOOL_NAMES).toEqual([GOOGLE_FLOW_VIDEO_TOOL_NAME, GOOGLE_FLOW_IMAGE_TOOL_NAME]);
  expect(GOOGLE_FLOW_VIDEO_TOOL).toBe(GOOGLE_FLOW_VIDEO_TOOL_NAME);
  expect(GOOGLE_FLOW_IMAGE_TOOL).toBe(GOOGLE_FLOW_IMAGE_TOOL_NAME);
  expect(existsSync('src/main/inactiveGeneration.ts')).toBe(false);
});

it('wires production main to the shared policy and keeps both Flow login channels distinct', () => {
  const source = readFileSync('src/main/index.ts', 'utf8');
  expect(source).toContain("from '../shared/productScope'");
  expect(source).toContain('...GENERATION_PER_CALL_APPROVAL_TOOL_NAMES');
  expect(source).not.toContain('registerInactiveGeneration');
  expect(source).toContain('ipcMain.handle(GOOGLE_FLOW_CHANNELS.login');
  expect(source).toContain('ipcMain.handle(IPC_CHANNELS.openGoogleFlowChrome');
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

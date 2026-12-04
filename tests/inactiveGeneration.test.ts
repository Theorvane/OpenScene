import { expect, it, vi } from 'vitest';
import type { IpcMain, IpcMainInvokeEvent } from 'electron';
import { OpenVideoMcpServer, getOpenVideoMcpDefinition } from '../src/main/openVideoMcpServer';
import { createAgentChatTools } from '../src/main/agentChatTools';
import { executeRegisteredEditorTool } from '../src/main/mcpToolDispatch';
import { GoogleFlowVideo, googleFlowVideoInput, requestGoogleVideo } from '../src/main/googleFlowVideo';
import type { ProjectStore } from '../src/main/projectStore';
import type { AssetLibraryStore } from '../src/main/assetLibraryStore';
import { registerAgentExtensions } from '../src/main/agentExtensions';
import { registerInactiveGeneration } from '../src/main/inactiveGeneration';
import { IPC_CHANNELS } from '../src/shared/ipc';
import { GoogleFlowChrome } from '../src/main/googleFlowChrome';
import { AIMessage } from '@langchain/core/messages';
import { buildAgentChatGraph } from '../src/main/agentChatGraph';
import { AgentChatSessionManager } from '../src/main/agentChatSession';
vi.mock('electron', () => ({ dialog: {} }));

it('composes an editing-only model prompt without retired Flow or Settings directions', async () => {
  let prompt = '';
  const manager = new AgentChatSessionManager(buildAgentChatGraph({ tools: [], mutatingToolNames: new Set(),
    createModel: () => ({ invoke: async messages => { prompt = messages.map(message => String(message.content)).join('\n'); return new AIMessage('Edit imported footage.'); } }) }));
  await manager.sendMessage({ conversationId: 'scope-prompt', modelId: 'fixture', text: 'Edit my imported video' });
  expect(prompt).not.toMatch(/Flow credits|Chrome login|Flow window|generateGoogleFlowVideo/);
  expect(prompt).toContain('Source-video generation');
});

it('omits generation from both registered catalogs and rejects a persisted tool call', async () => {
  const server = new OpenVideoMcpServer();
  const generate = vi.fn();
  server.setGoogleFlowVideo({ generate } as unknown as GoogleFlowVideo);
  expect(getOpenVideoMcpDefinition()?.tools.map(tool => tool.name)).not.toContain('generateGoogleFlowVideo');
  expect((await createAgentChatTools(server)).map(tool => tool.name)).not.toContain('generateGoogleFlowVideo');
  expect(await executeRegisteredEditorTool(server, 'generateGoogleFlowVideo', { projectId: 'p', prompt: 'Generate' })).toMatchObject({ ok: false });
  expect(await server.generateGoogleFlowVideo({ projectId: 'p', prompt: 'Generate' })).toMatchObject({ success: false, error: expect.stringMatching(/inactive/i) });
  expect(generate).not.toHaveBeenCalled();
});

it('does not discover or return instructions for the retired built-in skill', async () => {
  const tools = registerAgentExtensions({ handle: vi.fn() } as unknown as IpcMain, '/tmp/openscene-inactive-generation-nonexistent.json');
  expect(String(await tools.find(tool => tool.name === 'listAgentExtensions')!.invoke({}))).not.toContain('google-flow');
  await expect(tools.find(tool => tool.name === 'readEditingSkill')!.invoke({ skillId: 'google-flow' })).rejects.toThrow();
});

it.each(['api', 'chrome'] as const)('rejects direct %s service use before project, credential or transport access', async backend => {
  const open = vi.fn(async () => undefined);
  const key = vi.fn(); const generate = vi.fn();
  const service = new GoogleFlowVideo({ open } as unknown as ProjectStore, {} as AssetLibraryStore, key, vi.fn(), { generate });
  expect(await service.generate({ projectId: 'p', prompt: 'Generate', backend })).toMatchObject({ success: false, error: expect.stringMatching(/inactive/i) });
  expect(open).not.toHaveBeenCalled(); expect(key).not.toHaveBeenCalled(); expect(generate).not.toHaveBeenCalled();
});

it('rejects direct API transport use without submitting media or credentials', async () => {
  const request = vi.fn(async () => Response.json({ status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'video', mime_type: 'video/mp4', data: 'YWJj' }] }] }));
  await expect(requestGoogleVideo('synthetic', googleFlowVideoInput.parse({ projectId: 'p', prompt: 'Generate' }), undefined, new AbortController().signal, request as typeof fetch)).rejects.toThrow(/inactive/i);
  expect(request).not.toHaveBeenCalled();
});

it('keeps persisted Chrome IPC and direct browser entry points fail-closed', async () => {
  const handlers = new Map<string, (event: IpcMainInvokeEvent) => Promise<unknown>>();
  registerInactiveGeneration({ handle: (name: string, callback: (event: IpcMainInvokeEvent) => Promise<unknown>) => handlers.set(name, callback) } as unknown as IpcMain);
  const frame = {};
  expect(await handlers.get(IPC_CHANNELS.openGoogleFlowChrome)!({ senderFrame: frame, sender: { mainFrame: frame } } as IpcMainInvokeEvent)).toMatchObject({ ok: false, error: { message: expect.stringMatching(/inactive/i) } });
  const chrome = new GoogleFlowChrome('/unused', '/unused');
  await expect(chrome.open()).rejects.toThrow(/inactive/i);
  await expect(chrome.generate({ projectUrl: '', prompt: '', duration: 5, ratio: '16:9', directory: '/unused' }, new AbortController().signal)).rejects.toThrow(/inactive/i);
});

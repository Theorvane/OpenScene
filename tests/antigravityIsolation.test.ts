import { HumanMessage } from '@langchain/core/messages';
import type { IpcMain, IpcMainInvokeEvent } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import { invokeLocalChat } from '../src/main/localCliChat';
import { createAgentChatModel } from '../src/main/agentChatModel';
import { readLocalChatRuntimeStatus, registerLocalChatRuntimeSetup } from '../src/main/localChatRuntimeSetup';
import { IPC_CHANNELS } from '../src/shared/ipc';

const processes = vi.hoisted(() => ({ spawn: vi.fn(() => { throw new Error('Unexpected subprocess launch'); }), execFile: vi.fn(() => { throw new Error('Unexpected executable invocation'); }) }));
vi.mock('node:child_process', () => processes);

describe('Antigravity ambient hook isolation', () => {
  it('rejects direct invocation before launching a CLI or transferring context', async () => {
    await expect(invokeLocalChat('agy', [new HumanMessage('private project context')])).rejects.toThrow(/global and plugin hooks/i);
    expect(processes.spawn).not.toHaveBeenCalled();
  });

  it.each(['local-cli:agy', 'local-cli:agy/gemini-3.6-pro'])('rejects persisted runtime selection %s', async modelId => {
    await expect(async () => {
      const model = createAgentChatModel([])({ modelId, openAiAuthMode: undefined, reasoningEffort: undefined, ollamaBaseUrl: undefined });
      await model.invoke([new HumanMessage('private context')]);
    }).rejects.toThrow(/global and plugin hooks/i);
    expect(processes.spawn).not.toHaveBeenCalled();
  });

  it('rejects status and all discovery/setup IPC paths before executable or installer calls', async () => {
    const handlers = new Map<string, (event: IpcMainInvokeEvent, ...args: unknown[]) => Promise<unknown>>();
    registerLocalChatRuntimeSetup({ handle: (channel: string, handler: (event: IpcMainInvokeEvent, ...args: unknown[]) => Promise<unknown>) => handlers.set(channel, handler) } as unknown as IpcMain, () => true);
    for (const action of ['status', 'install', 'connect']) {
      await expect(handlers.get(IPC_CHANNELS.localChatRuntime)!({} as IpcMainInvokeEvent, 'agy', action)).resolves.toMatchObject({ ok: false, error: { message: expect.stringMatching(/global and plugin hooks/i) } });
    }
    await expect(handlers.get(IPC_CHANNELS.localChatModels)!({} as IpcMainInvokeEvent, 'agy')).resolves.toMatchObject({ ok: false, error: { message: expect.stringMatching(/global and plugin hooks/i) } });
    await expect(readLocalChatRuntimeStatus('agy')).rejects.toThrow(/global and plugin hooks/i);
    expect(processes.execFile).not.toHaveBeenCalled();
    expect(processes.spawn).not.toHaveBeenCalled();
  });
});

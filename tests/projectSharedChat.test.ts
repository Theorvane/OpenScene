import { mkdtemp, writeFile, rm, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it } from 'vitest';
import { ProjectStore } from '../src/main/projectStore';
import { AgentChatHistoryStore } from '../src/main/agentChatHistoryStore';
const messages = [{ id: 'u', role: 'user' as const, text: 'Edit this project' }];
it('persists shared turns at root, exposes legacy edit histories once and deletes all copies without mixing projects', async () => {
 const directory = await mkdtemp(join(tmpdir(), 'openscene-shared-chat-'));
 try {
  const projects = new ProjectStore(directory);
  const root = await projects.create({ name: 'Shared' });
  const child = await projects.createEditVersion(root.id, async () => null);
  const other = await projects.create({ name: 'Other' });
  const legacy = { id: 'legacy-child', title: 'Older child discussion', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', messages, chatTab: 'original' };
  await writeFile(join(directory, child.id, 'chats.json'), JSON.stringify({ schemaVersion: 1, conversations: [legacy] }));
  const history = new AgentChatHistoryStore(projects);
  await history.record({ projectId: child.id, conversationId: 'shared-current', chatTab: 'edit', messages });
  expect(await history.get(root.id, 'shared-current')).not.toBeNull();
  expect(await history.get(child.id, 'legacy-child')).not.toBeNull();
  expect(await history.get(root.id, 'legacy-child')).not.toBeNull();
  expect((await history.listAllProjects()).filter(entry => entry.projectId === root.id)).toHaveLength(2);
  expect((await history.listAllProjects()).some(entry => entry.projectId === child.id)).toBe(false);
  expect(await history.get(other.id, 'legacy-child')).toBeNull();
  expect(await readFile(join(directory, child.id, 'chats.json'), 'utf8')).toContain('legacy-child');
  await history.record({ projectId: root.id, conversationId: 'legacy-child', messages: [...messages, { id: 'a', role: 'assistant', text: 'Continued' }] });
  expect((await history.list(root.id)).filter(entry => entry.id === 'legacy-child')).toHaveLength(1);
  expect(await history.delete(child.id, 'legacy-child')).toBe(true);
  expect(await history.get(root.id, 'legacy-child')).toBeNull();
 } finally { await rm(directory, { recursive: true, force: true }); }
});

it('supplies a verified version tree and approves explicit parent/sibling editing from a child chat', async () => {
 const { getSavedProjectFamily, areSavedProjectVersionsRelated } = await import('../src/main/projectEditFamily');
 const { buildAgentChatGraph } = await import('../src/main/agentChatGraph');
 const { AgentChatSessionManager } = await import('../src/main/agentChatSession');
 const { AIMessage } = await import('@langchain/core/messages');
 const { tool } = await import('@langchain/core/tools');
 const { z } = await import('zod');
 const directory = await mkdtemp(join(tmpdir(), 'openscene-family-targets-'));
 try {
  const projects = new ProjectStore(directory);
  const root = await projects.create({ name: 'Talk' });
  const child = await projects.createEditVersion(root.id, async () => null);
  const sibling = await projects.createEditVersion(root.id, async () => null);
  const unrelated = await projects.create({ name: 'Other' });
  expect(await areSavedProjectVersionsRelated(projects, child.id, root.id)).toBe(true);
  expect(await areSavedProjectVersionsRelated(projects, child.id, sibling.id)).toBe(true);
  expect(await areSavedProjectVersionsRelated(projects, child.id, unrelated.id)).toBe(false);
  const family = await getSavedProjectFamily(projects, child.id);
  expect(family?.edits.map(edit => edit.projectId)).toEqual([root.id, child.id, sibling.id]);
  let step = 0, prompt = '', runs = 0;
  const edit = tool(async ({ projectId }: { projectId: string }) => { runs++; return JSON.stringify({ success: true, projectId }); }, { name: 'createProjectEdit', description: 'Edit', schema: z.object({ projectId: z.string() }) });
  const session = new AgentChatSessionManager(buildAgentChatGraph({
   tools: [edit], mutatingToolNames: new Set(['createProjectEdit']),
   canEditRelatedProject: (active, target) => areSavedProjectVersionsRelated(projects, active, target),
   resolveProjectFamily: active => getSavedProjectFamily(projects, active),
   createModel: () => ({ invoke: async messages => {
    prompt = String(messages[0]!.content);
    return step++ === 0 ? new AIMessage({ content: '', tool_calls: [{ id: 'parent-edit', name: 'createProjectEdit', args: { projectId: root.id } }] }) : new AIMessage('Saved');
   } })
  }));
  const question = await session.sendMessage({ conversationId: 'family', text: '원본에 제목 추가해줘', modelId: 'qwen2.5-coder', activeProject: { projectId: child.id, rootProjectId: unrelated.id, name: child.name, assetCount: 0, trackCount: 2 } });
  expect(prompt).toContain(sibling.id);
  expect(prompt).toContain('ambiguous');
  expect(prompt).toContain('rootProjectId=' + root.id);
  expect(prompt).not.toContain(unrelated.id);
  expect(question.pendingApproval?.toolCallId).toBe('parent-edit');
  expect(runs).toBe(0);
  await session.respondToApproval({ conversationId: 'family', proposalId: question.pendingApproval!.proposalId, toolCallId: 'parent-edit', decision: 'approve' });
  expect(runs).toBe(1);
 } finally { await rm(directory, { recursive: true, force: true }); }
});

it('serializes mixed parent/child history writes as one family without losing the latest turn', async () => {
 const directory = await mkdtemp(join(tmpdir(), 'openscene-family-order-'));
 try {
  const projects = new ProjectStore(directory);
  const root = await projects.create({ name: 'Shared ordering' });
  const child = await projects.createEditVersion(root.id, async () => null);
  const history = new AgentChatHistoryStore(projects);
  await Promise.all(Array.from({ length: 8 }, (_, index) => history.record({ projectId: index % 2 ? root.id : child.id,
   conversationId: 'one', messages: [{ id: 'u', role: 'user', text: `turn-${index}` }] }, new Date(Date.UTC(2026, 11, 9, 0, index)))));
  expect(await history.get(child.id, 'one')).toMatchObject({ createdAt: '2026-12-09T00:00:00.000Z', messages: [{ text: 'turn-7' }] });
 } finally { await rm(directory, { recursive: true, force: true }); }
});

it('binds a shared main-process conversation to its verified root and rejects a different project before exposing old state', async () => {
 const { AIMessage } = await import('@langchain/core/messages');
 const { buildAgentChatGraph } = await import('../src/main/agentChatGraph');
 const { AgentChatSessionManager } = await import('../src/main/agentChatSession');
 let calls = 0;
 const session = new AgentChatSessionManager(buildAgentChatGraph({ tools: [], mutatingToolNames: new Set(),
  resolveProjectFamily: async id => ({ rootProjectId: id === 'child' ? 'root' : id, edits: [{ projectId: id, name: id, number: 1 }] }),
  createModel: () => ({ invoke: async () => { calls++; return new AIMessage('Private project discussion'); } })
 }));
 const input = (projectId: string) => ({ conversationId: 'one', text: 'Continue', modelId: 'qwen2.5-coder', activeProject: { projectId, rootProjectId: 'spoofed', name: projectId, assetCount: 0, trackCount: 2 } });
 expect((await session.sendMessage(input('root'))).status).toBe('idle');
 expect((await session.sendMessage(input('child'))).status).toBe('idle');
 const rejected = await session.sendMessage(input('unrelated'));
 expect(rejected.status).toBe('error');
 expect(rejected.messages).toEqual([]);
 expect((await session.sendMessage({ ...input('unrelated'), interactionMode: 'invalid' as never })).messages).toEqual([]);
 expect(calls).toBe(2);
 expect(session.getActiveProject('one')?.projectId).toBe('child');
});

it('never returns another root transcript while running, cancelling or shutting down', async () => {
 const { AIMessage } = await import('@langchain/core/messages');
 const { buildAgentChatGraph } = await import('../src/main/agentChatGraph');
 const { AgentChatSessionManager } = await import('../src/main/agentChatSession');
 let step = 0, release!: () => void, started!: () => void;
 const running = new Promise<void>(resolve => { started = resolve; });
 const held = new Promise<void>(resolve => { release = resolve; });
 const session = new AgentChatSessionManager(buildAgentChatGraph({ tools: [], mutatingToolNames: new Set(),
  resolveProjectFamily: async id => ({ rootProjectId: id, edits: [{ projectId: id, name: id, number: 1 }] }),
  createModel: () => ({ invoke: async () => { if (step++ > 0) { started(); await held; } return new AIMessage('Private A'); } })
 }));
 const input = (projectId: string) => ({ conversationId: 'running-root', text: 'Continue', modelId: 'qwen2.5-coder', activeProject: { projectId, name: projectId, assetCount: 0, trackCount: 2 } });
 await session.sendMessage(input('A'));
 const turn = session.sendMessage(input('A'));
 await running;
 try {
  expect((await session.sendMessage(input('B'))).messages).toEqual([]);
  const cancelled = session.cancelConversation({ conversationId: 'running-root' });
  expect((await session.sendMessage(input('B'))).messages).toEqual([]);
  release(); await turn; await cancelled;
 } finally { release(); await turn; }
 await session.shutdown();
 expect((await session.sendMessage(input('B'))).messages).toEqual([]);
});

it('restores verified saved-result references for follow-up targeting without replaying raw tool content', async () => {
 const { AIMessage } = await import('@langchain/core/messages');
 const { buildAgentChatGraph } = await import('../src/main/agentChatGraph');
 const { AgentChatSessionManager } = await import('../src/main/agentChatSession');
 const family = { rootProjectId: 'root', edits: [{ projectId: 'root', name: 'Talk', number: 1 },
  { projectId: 'chosen', name: '편집 2', parentProjectId: 'root', number: 2 }, { projectId: 'other', name: '편집 3', parentProjectId: 'root', number: 3 }] };
 let received = '';
 const make = () => new AgentChatSessionManager(buildAgentChatGraph({ tools: [], mutatingToolNames: new Set(), resolveProjectFamily: async () => family,
  createModel: () => ({ invoke: async messages => { received = messages.map(message => String(message.content)).join('\n'); return new AIMessage('Ready'); } }) }));
 const restored = [{ id: 'u', role: 'user' as const, text: 'Create a cut' },
  { id: 't', role: 'tool' as const, toolName: 'createProjectEdit', text: JSON.stringify({ success: true, projectId: 'chosen', parentProjectId: 'root', name: '편집 2', privateField: 'NEVER_REPLAY_RAW_TOOL_CONTENT' }) },
  { id: 'a', role: 'assistant' as const, text: 'Saved.' }];
 const input = { conversationId: 'restore', text: '방금 만든 영상에 제목 추가해줘', modelId: 'qwen2.5-coder', activeProject: { projectId: 'other', name: '편집 3', assetCount: 0, trackCount: 2 } };
 const result = await make().sendMessage({ ...input, restoredMessages: restored });
 expect(received).toContain('Historical saved edit result');
 expect(received).toContain('"projectId":"chosen"');
 expect(received).not.toContain('NEVER_REPLAY_RAW_TOOL_CONTENT');
 expect(result.messages.some(message => message.role === 'tool' && message.toolName === 'createProjectEdit')).toBe(true);
 await make().sendMessage({ ...input, restoredMessages: result.messages });
 expect(received).toContain('Historical saved edit result');
 expect(received).toContain('"projectId":"chosen"');
});

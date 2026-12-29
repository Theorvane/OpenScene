import { expect, it, vi } from 'vitest';
import { createHyperframesTool, motionTitleComposition } from '../src/main/hyperframesTool';
import { ok } from '../src/main/ipcResponses';
import { createInitialTimeline } from '../src/shared/timelineLogic';

it('writes user copy as text in a bounded HyperFrames composition', () => {
  const html = motionTitleComposition({
    projectId: 'project', title: '<script>alert(1)</script>', subtitle: 'A & B',
    format: 'portrait', theme: 'indigo', durationSeconds: 4
  });
  expect(html).toContain('data-duration="4" data-width="1080" data-height="1920"');
  expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  expect(html).toContain('A &amp; B');
  expect(html).not.toContain('<script>alert(1)</script>');
});

it('refuses to render to a project outside the active chat', async () => {
  const shots = { start: vi.fn(), get: vi.fn(), cancel: vi.fn() };
  const render = createHyperframesTool(shots, { open: vi.fn() });
  const response = await render.invoke({ projectId: 'other', title: 'Motion title' }, {
    configurable: { editProjectContext: JSON.stringify({ projectId: 'active', name: 'Active', assetCount: 0, trackCount: 2 }) }
  });
  expect(response).toMatchObject({ success: false });
  expect(shots.start).not.toHaveBeenCalled();
});

it('uses a local cover and escapes website copy in the composition', () => {
  const html = motionTitleComposition({
    title: '<script>unsafe()</script>', subtitle: 'Features & pricing', durationSeconds: 5, format: 'square', theme: 'indigo'
  }, { hostname: 'example.com', coverFile: 'cover.png' });
  expect(html).toContain('src="cover.png"');
  expect(html).toContain('&lt;script&gt;unsafe()&lt;/script&gt;');
  expect(html).toContain('<small>example.com</small>');
});

it('returns the saved child edit to the chat instead of a loose asset', async () => {
  const shots = {
    start: vi.fn(() => ok({ jobId: 'render-id' })),
    get: vi.fn(() => ok({ status: 'completed' as const, stage: 'finished' as const, projectId: 'active',
      jobId: 'render-id', resultProjectId: 'child' })),
    cancel: vi.fn()
  };
  const open = vi.fn(async (id: string) => id === 'active' ? { id: 'active', name: 'Talk', timeline: createInitialTimeline() } : id === 'child' ? { id: 'child', name: 'Opening', timeline: createInitialTimeline() } : null);
  const render = createHyperframesTool(shots, { open } as Parameters<typeof createHyperframesTool>[1]);
  expect(await render.invoke({ projectId: 'active', title: 'Opening' }, {
    configurable: { editProjectContext: JSON.stringify({ projectId: 'active', name: 'Active', assetCount: 0, trackCount: 2 }) }
  })).toMatchObject({ success: true, projectId: 'child', parentProjectId: 'active', name: 'Opening' });
  expect(shots.start).toHaveBeenCalledWith(expect.objectContaining({
    projectId: 'active', hyperframesTitle: expect.objectContaining({ title: 'Opening' })
  }));
  expect(open).toHaveBeenCalledWith('child');
});

const familyProjects = () => new Map<string, unknown>([
  ['root', { id: 'root' }],
  ['left', { id: 'left', editVersion: { rootProjectId: 'root', parentProjectId: 'root', number: 2 } }],
  ['right', { id: 'right', editVersion: { rootProjectId: 'root', parentProjectId: 'root', number: 3 } }],
  ['nested', { id: 'nested', editVersion: { rootProjectId: 'root', parentProjectId: 'left', number: 4 } }],
  ['foreign', { id: 'foreign' }],
  ['forged', { id: 'forged', editVersion: { rootProjectId: 'root', parentProjectId: 'missing', number: 5 } }],
  ['cyclic', { id: 'cyclic', editVersion: { rootProjectId: 'root', parentProjectId: 'cyclic', number: 6 } }]
]);

it.each([['root', 'nested'], ['left', 'right'], ['nested', 'root']])('renders from %s chat into verified related %s without switching tabs', async (active, target) => {
  const items = familyProjects();
  const shots = { start: vi.fn(() => ok({ jobId: 'motion' })), get: vi.fn(() => ok({ status: 'completed' as const, stage: 'finished' as const, projectId: target, jobId: 'motion', resultProjectId: 'rendered' })), cancel: vi.fn() };
  const open = vi.fn(async (id: string) => id === 'rendered' ? { id, name: 'Chapter', timeline: createInitialTimeline() } : items.get(id) ?? null);
  const render = createHyperframesTool(shots, { open } as Parameters<typeof createHyperframesTool>[1]);
  const result = await render.invoke({ projectId: target, title: 'Code is memory', subtitle: 'CHAPTER 01', durationSeconds: 2, theme: 'mono' }, {
    configurable: { editProjectContext: JSON.stringify({ projectId: active, name: 'Talk', assetCount: 1, trackCount: 2 }) }
  });
  expect(result).toMatchObject({ success: true, projectId: 'rendered', parentProjectId: target });
  expect(shots.start).toHaveBeenCalledWith(expect.objectContaining({ projectId: target, hyperframesTitle: expect.objectContaining({ durationSeconds: 2 }) }));
  expect(items.get(active)).toEqual(familyProjects().get(active));
});

it.each(['foreign', 'missing', 'forged', 'cyclic'])('rejects %s render targets before job creation', async target => {
  const items = familyProjects(); const shots = { start: vi.fn(), get: vi.fn(), cancel: vi.fn() };
  const render = createHyperframesTool(shots, { open: vi.fn(async (id: string) => items.get(id) ?? null) } as Parameters<typeof createHyperframesTool>[1]);
  expect(await render.invoke({ projectId: target, title: 'Chapter' }, { configurable: { editProjectContext: JSON.stringify({ projectId: 'root', name: 'Talk', assetCount: 1, trackCount: 2 }) } })).toMatchObject({ success: false });
  expect(shots.start).not.toHaveBeenCalled();
});

it.each(['{', '{}'])('fails closed for malformed render context %s', async context => {
  const shots = { start: vi.fn(), get: vi.fn(), cancel: vi.fn() };
  const render = createHyperframesTool(shots, { open: vi.fn() });
  expect(await render.invoke({ projectId: 'root', title: 'Chapter' }, { configurable: { editProjectContext: context } })).toMatchObject({ success: false });
  expect(shots.start).not.toHaveBeenCalled();
});

it.each([false, true])('revalidates shared-chat render targets after approval (removed=%s) and retains per-render approval', async removed => {
  const { AIMessage } = await import('@langchain/core/messages');
  const { buildAgentChatGraph } = await import('../src/main/agentChatGraph');
  const { AgentChatSessionManager } = await import('../src/main/agentChatSession');
  const { areSavedProjectVersionsRelated } = await import('../src/main/projectEditFamily');
  const items = familyProjects(); let target = '', step = 0;
  const open = vi.fn(async (id: string) => id === 'rendered' ? { id, name: 'Chapter', timeline: createInitialTimeline() } : items.get(id) ?? null);
  const projects = { open } as Parameters<typeof createHyperframesTool>[1];
  const shots = {
    start: vi.fn((input: { projectId: string }) => { target = input.projectId; return ok({ jobId: 'motion' }); }),
    get: vi.fn(() => ok({ status: 'completed' as const, stage: 'finished' as const, projectId: target, jobId: 'motion', resultProjectId: 'rendered' })), cancel: vi.fn()
  };
  const render = createHyperframesTool(shots, projects);
  const session = new AgentChatSessionManager(buildAgentChatGraph({
    tools: [render], mutatingToolNames: new Set(), perCallApprovalToolNames: new Set([render.name]),
    canEditRelatedProject: (active, next) => areSavedProjectVersionsRelated(projects, active, next),
    createModel: () => ({ invoke: async () => {
      const current = step++;
      if (current === 0 || (!removed && current === 1)) return new AIMessage({ content: '', tool_calls: [{ id: `render-${current}`, name: render.name, args: { projectId: current === 0 ? 'nested' : 'right', title: 'Chapter', durationSeconds: 2 } }] });
      return new AIMessage('Finished');
    } })
  }));
  const first = await session.sendMessage({ conversationId: 'shared-render', text: 'Redesign the chapter cards in Edit 9', modelId: 'qwen2.5-coder', activeProject: { projectId: 'root', name: 'Talk', assetCount: 1, trackCount: 2 } });
  expect(first.pendingApproval).toMatchObject({ toolCallId: 'render-0', args: { projectId: 'nested' } });
  expect(shots.start).not.toHaveBeenCalled();
  if (removed) items.delete('nested');
  const next = await session.respondToApproval({ conversationId: 'shared-render', proposalId: first.pendingApproval!.proposalId, toolCallId: 'render-0', decision: 'always' });
  if (removed) {
    expect(shots.start).not.toHaveBeenCalled();
    expect(next.messages.find(message => message.role === 'tool')?.text).toContain('Open the project');
  } else {
    expect(shots.start).toHaveBeenCalledOnce(); expect(target).toBe('nested');
    expect(next.pendingApproval).toMatchObject({ toolCallId: 'render-1', args: { projectId: 'right' } });
    await session.respondToApproval({ conversationId: 'shared-render', proposalId: next.pendingApproval!.proposalId, toolCallId: 'render-1', decision: 'deny' });
    expect(shots.start).toHaveBeenCalledOnce();
    expect(next.messages.find(message => message.role === 'tool')?.text).toContain('"parentProjectId":"nested"');
  }
});


it.each(['deleted', 'corrupted'])('does not create a render job when the active saved target is %s during approval', async change => {
  const { AIMessage } = await import('@langchain/core/messages');
  const { buildAgentChatGraph } = await import('../src/main/agentChatGraph');
  const { AgentChatSessionManager } = await import('../src/main/agentChatSession');
  const items = familyProjects(); let step = 0;
  const shots = { start: vi.fn(() => ok({ jobId: 'motion' })), get: vi.fn(() => ok({ status: 'failed' as const, stage: 'finished' as const, projectId: 'root', jobId: 'motion' })), cancel: vi.fn() };
  const render = createHyperframesTool(shots, { open: async (id: string) => items.get(id) ?? null } as Parameters<typeof createHyperframesTool>[1]);
  const session = new AgentChatSessionManager(buildAgentChatGraph({
    tools: [render], mutatingToolNames: new Set(), perCallApprovalToolNames: new Set([render.name]),
    createModel: () => ({ invoke: async () => step++ === 0 ? new AIMessage({ content: '', tool_calls: [{ id: 'render-active', name: render.name, args: { projectId: 'root', title: 'Chapter' } }] }) : new AIMessage('Finished') })
  }));
  const first = await session.sendMessage({ conversationId: 'active-render', text: 'Make a chapter', modelId: 'qwen2.5-coder', activeProject: { projectId: 'root', name: 'Talk', assetCount: 1, trackCount: 2 } });
  expect(first.pendingApproval?.toolCallId).toBe('render-active');
  if (change === 'deleted') items.delete('root');
  else items.set('root', { id: 'root', editVersion: { rootProjectId: 'root', parentProjectId: 'root', number: 2 } });
  await session.respondToApproval({ conversationId: 'active-render', proposalId: first.pendingApproval!.proposalId, toolCallId: 'render-active', decision: 'approve' });
  expect(shots.start).not.toHaveBeenCalled();
});

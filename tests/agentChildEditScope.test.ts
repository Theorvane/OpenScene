import { AIMessage } from '@langchain/core/messages';
import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import { expect, it, vi } from 'vitest';
import { buildAgentChatGraph } from '../src/main/agentChatGraph';
import { AgentChatSessionManager } from '../src/main/agentChatSession';
import { isSavedChildEdit } from '../src/main/projectEditScope';
const original = { id: 'original' };
const child = { id: 'child', editVersion: { rootProjectId: 'original', parentProjectId: 'original', number: 2 } };
const grandchild = { id: 'grandchild', editVersion: { rootProjectId: 'original', parentProjectId: 'child', number: 3 } };
const open = (items = [original, child, grandchild]) => vi.fn(async (id: string) => items.find(item => item.id === id) ?? null);
it('verifies saved direct and nested descendants instead of trusting names or root IDs alone', async () => {
  expect(await isSavedChildEdit(open(), 'original', 'child')).toBe(true);
  expect(await isSavedChildEdit(open(), 'original', 'grandchild')).toBe(true);
  expect(await isSavedChildEdit(open(), 'child', 'original')).toBe(false);
  expect(await isSavedChildEdit(open(), 'child', 'child')).toBe(false);
  for (const items of [
    [original, { ...child, editVersion: { ...child.editVersion, parentProjectId: 'missing' } }],
    [original, { ...child, editVersion: { ...child.editVersion, parentProjectId: 'child' } }],
    [original, { ...child, editVersion: { ...child.editVersion, rootProjectId: 'unrelated' } }],
    [child], [original]
  ]) expect(await isSavedChildEdit(open(items), 'original', 'child')).toBe(false);
  expect(await isSavedChildEdit(async () => { throw new Error('unavailable'); }, 'original', 'child')).toBe(false);
});
it('allows an explicitly approved follow-up on a verified child while leaving other targets and defaults protected', async () => {
  const run = vi.fn(async ({ projectId }: { projectId: string }) => JSON.stringify({ success: true, projectId: `${projectId}-next`, parentProjectId: projectId }));
  const tools = ['createProjectEdit', 'saveProjectBrandStyle'].map(name => tool(run, { name, description: name, schema: z.object({ projectId: z.string() }) }));
  const calls = [
    ['child-1', 'createProjectEdit', 'child'], ['foreign', 'createProjectEdit', 'unrelated'], ['brand', 'saveProjectBrandStyle', 'child']
  ];
  for (const [id, name, target] of calls) {
    let index = 0;
    const session = new AgentChatSessionManager(buildAgentChatGraph({
      tools, mutatingToolNames: new Set(tools.map(t => t.name)),
      canEditRelatedProject: (active, candidate) => isSavedChildEdit(open(), active, candidate),
      createModel: () => ({ invoke: async () => index++ === 0 ? new AIMessage({ content: '', tool_calls: [{ id: id!, name: name!, args: { projectId: target } }] }) : new AIMessage('Finished') })
    }));
    const first = await session.sendMessage({ conversationId: id!, text: 'Add titles', modelId: 'qwen2.5-coder', activeProject: { projectId: 'original', name: 'Original', assetCount: 1, trackCount: 1 } });
    expect(first.status).toBe('awaiting-approval');
    expect(run).not.toHaveBeenCalled();
    const result = await session.respondToApproval({ conversationId: id!, proposalId: first.pendingApproval!.proposalId, toolCallId: id!, decision: 'approve' });
    if (target === 'child' && name === 'createProjectEdit') {
      expect(run).toHaveBeenCalledOnce();
      expect(result.messages.find(m => m.role === 'tool')?.text).toContain('child-next');
    } else expect(run).not.toHaveBeenCalled();
    run.mockClear();
  }
});

it('continues a 5m12 highlight with five titles through real saved projects without shortening the cut', async () => {
  const { mkdtemp, writeFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { ProjectStore } = await import('../src/main/projectStore');
  const { AssetLibraryStore } = await import('../src/main/assetLibraryStore');
  const { OpenVideoMcpServer } = await import('../src/main/openVideoMcpServer');
  const { createAgentChatTools, agentChatMutatingToolNames } = await import('../src/main/agentChatTools');
  const { INITIAL_VIDEO_TRACK_ID, placeClip, timelineDurationMs } = await import('../src/shared/timelineLogic');
  const directory = await mkdtemp(join(tmpdir(), 'openscene-child-followup-'));
  try {
    const projects = new ProjectStore(directory);
    const assets = new AssetLibraryStore(directory, projects);
    const originalProject = await projects.create({ name: 'Talk' });
    const mediaPath = join(directory, 'inert-video.mp4');
    await writeFile(mediaPath, 'inert fixture bytes, never decoded');
    const asset = await assets.import({ projectId: originalProject.id, sourcePath: mediaPath, displayName: 'Talk', kind: 'video', mimeType: 'video/mp4' });
    await assets.updateMetadata({ projectId: originalProject.id, assetId: asset.id, durationMs: 1_051_000 });
    const timeline = placeClip(originalProject.timeline, { trackId: INITIAL_VIDEO_TRACK_ID, clip: { id: 'talk', assetId: asset.id, timelineStartMs: 0, sourceStartMs: 0, sourceEndMs: 1_051_000, sourceDurationMs: 1_051_000 } })!;
    const savedOriginal = await projects.saveTimeline(originalProject.id, timeline);
    const server = new OpenVideoMcpServer(); server.setServices(projects);
    server.setEditAssetOpener(async (projectId, assetId) => (await assets.openPlaybackSource(projectId, assetId))?.file ?? null);
    const tools = await createAgentChatTools(server);
    let step = 0, highlightId = '', titledId = '';
    const session = new AgentChatSessionManager(buildAgentChatGraph({
      tools, mutatingToolNames: agentChatMutatingToolNames(tools),
      canEditRelatedProject: (active, target) => isSavedChildEdit(id => projects.open(id), active, target),
      createModel: () => ({ invoke: async messages => {
        if (step++ === 0) return new AIMessage({ content: '', tool_calls: [{ id: 'cut', name: 'createProjectEdit', args: { projectId: originalProject.id, ranges: [{ startMs: 0, endMs: 312_000 }] } }] });
        if (step === 2) { highlightId = JSON.parse(String(messages.at(-1)!.content)).projectId; return new AIMessage('Highlight saved'); }
        if (step === 3) return new AIMessage({ content: '', tool_calls: [{ id: 'titles', name: 'createProjectEdit', args: { projectId: highlightId, operations: [0, 45_000, 100_000, 160_000, 250_000].map((atMs, index) => ({ action: 'title.add', id: `title-${index}`, atMs, text: index === 0 ? 'Presentation title' : `Chapter ${index}`, changes: { positionY: 0.9 } })) } }] });
        const titledResult = JSON.parse(String(messages.at(-1)!.content));
        expect(titledResult.success).toBe(true); titledId = titledResult.projectId;
        return new AIMessage('Titles saved');
      } })
    }));
    const input = { conversationId: 'followup', modelId: 'qwen2.5-coder', activeProject: { projectId: originalProject.id, name: 'Talk', assetCount: 1, trackCount: 2 } };
    const cut = await session.sendMessage({ ...input, text: 'Make a five minute highlight' });
    await session.respondToApproval({ conversationId: 'followup', proposalId: cut.pendingApproval!.proposalId, toolCallId: 'cut', decision: 'always' });
    expect(highlightId).not.toBe('');
    const question = await session.sendMessage({ ...input, text: 'Add an intro and four chapter titles to the highlight' });
    expect(question.pendingApproval).toMatchObject({ toolCallId: 'titles', args: { projectId: highlightId } });
    const result = await session.respondToApproval({ conversationId: 'followup', proposalId: question.pendingApproval!.proposalId, toolCallId: 'titles', decision: 'approve' });
    expect(result.status).toBe('idle');
    const titled = await projects.open(titledId);
    expect(titled?.timeline.titles).toHaveLength(5);
    expect(titled?.editVersion?.parentProjectId).toBe(highlightId);
    expect(timelineDurationMs(titled!.timeline)).toBe(312_000);
    expect((await projects.open(highlightId))?.timeline.titles ?? []).toHaveLength(0);
    expect(await projects.open(originalProject.id)).toEqual(savedOriginal);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

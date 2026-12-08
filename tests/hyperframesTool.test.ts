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
  const open = vi.fn().mockResolvedValue({ id: 'child', name: 'Opening', timeline: createInitialTimeline() });
  const render = createHyperframesTool(shots, { open });
  expect(await render.invoke({ projectId: 'active', title: 'Opening' }, {
    configurable: { editProjectContext: JSON.stringify({ projectId: 'active', name: 'Active', assetCount: 0, trackCount: 2 }) }
  })).toMatchObject({ success: true, projectId: 'child', parentProjectId: 'active', name: 'Opening' });
  expect(shots.start).toHaveBeenCalledWith(expect.objectContaining({
    projectId: 'active', hyperframesTitle: expect.objectContaining({ title: 'Opening' })
  }));
  expect(open).toHaveBeenCalledWith('child');
});

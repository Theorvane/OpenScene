import { expect, it, vi } from 'vitest';
import { createHyperframesTool, motionTitleComposition } from '../src/main/hyperframesTool';
import type { AssetLibraryStore } from '../src/main/assetLibraryStore';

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
  const assets = { import: vi.fn() } as unknown as AssetLibraryStore;
  const render = createHyperframesTool(assets, vi.fn());
  const response = await render.invoke({ projectId: 'other', title: 'Motion title' }, {
    configurable: { editProjectContext: JSON.stringify({ projectId: 'active', name: 'Active', assetCount: 0, trackCount: 2 }) }
  });
  expect(response).toMatchObject({ success: false });
  expect(assets.import).not.toHaveBeenCalled();
});

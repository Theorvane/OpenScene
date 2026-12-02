// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { createInitialTimeline } from '../src/shared/timelineLogic';
import { DEFAULT_CLIP_EFFECTS, type TimelineDocument } from '../src/shared/timelineTypes';

const canvasPath = '../src/renderer/src/editor/VideoConnectionCanvas';
const { VideoConnectionCanvas } = await import(canvasPath);

it('shows the applied timeline by default and after returning from the editor, while retaining workflow inputs', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const originalVideo = { id: 'video', name: 'Original input', kind: 'video' as const, clips: [{
    id: 'clip', assetId: 'asset', timelineStartMs: 0, sourceStartMs: 0, sourceEndMs: 8000,
    sourceDurationMs: 8000, effects: DEFAULT_CLIP_EFFECTS, keyframes: []
  }] };
  const sourceTimeline = { ...createInitialTimeline(), tracks: [originalVideo] };
  const appliedTrack = (endMs: number) => ({
    ...originalVideo, name: 'Applied cut', clips: [{ ...originalVideo.clips[0]!, sourceEndMs: endMs }]
  });
  const canvas = { blocks: [], connections: [], sourceTimeline };
  const canvasView = (timeline: TimelineDocument, active = true) => createElement(VideoConnectionCanvas, {
    editor: { project: { id: 'project', assets: [], timeline } },
    locked: false, onPreview: vi.fn(), active
  });
  const render = async (endMs: number, active = true) => act(async () =>
    root.render(canvasView({ ...sourceTimeline, tracks: [appliedTrack(endMs)], canvas }, active)));
  const clip = () => container.querySelector('.video-node');
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('videoTool', {});
  try {
    await render(3000);
    expect(clip()?.textContent).toContain('Applied cut');
    expect(clip()?.textContent).not.toContain('Original input');
    const toggle = [...container.querySelectorAll('button')].find(button => button.textContent === '워크플로 입력' || button.textContent === 'Workflow inputs');
    expect(toggle).toBeDefined();
    await act(async () => toggle!.click());
    expect(clip()?.textContent).toContain('Original input');
    await render(2000, false);
    await render(2000);
    expect(clip()?.textContent).toContain('Applied cut');
    expect(clip()?.textContent).toContain('0:02');
  } finally {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});

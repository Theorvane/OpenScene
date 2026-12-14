// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it } from 'vitest';
import { createEmptyAiProjectDocument } from '../src/shared/aiProjectDomain';
import { createInitialTimeline } from '../src/shared/timelineLogic';
import { PROJECT_SCHEMA_VERSION, type LocalProjectSnapshot, type MediaAsset } from '../src/shared/timelineTypes';

type EditorProbe = {
  readonly project: LocalProjectSnapshot | null;
  readonly hasUnsavedTimeline: boolean;
  openProject(id: string): Promise<boolean>;
  importAssets(kinds?: readonly ['video'], options?: { readonly placeFirstVideo: boolean }): Promise<void>;
  updateAssetMetadata(id: string, metadata: { readonly durationMs: number }): Promise<boolean>;
  undoTimeline(): void;
};

let cleanup: (() => void) | undefined;
afterEach(() => {
  act(() => cleanup?.());
  localStorage.clear();
});

it.each([true, false])('places only the first eligible video after metadata (editing import: %s)', async (placeFirstVideo) => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const hookPath = '../src/renderer/src/editor/useTimelineEditor';
  const { useTimelineEditor } = await import(hookPath) as { useTimelineEditor: () => EditorProbe };
  const timestamp = '2026-12-08T00:00:00.000Z';
  const project: LocalProjectSnapshot = {
    schemaVersion: PROJECT_SCHEMA_VERSION, id: 'first-video-project', name: 'First Video',
    createdAt: timestamp, updatedAt: timestamp, assets: [],
    timeline: createInitialTimeline(), ai: createEmptyAiProjectDocument()
  };
  const video: MediaAsset = {
    id: 'video-1', displayName: 'First Video', projectRelativePath: 'assets/video-1/original.mp4',
    kind: 'video', mimeType: 'video/mp4', byteLength: 100,
    createdAt: timestamp, updatedAt: timestamp, metadata: null
  };
  let nextAsset = video;
  Object.assign(window, { videoTool: {
    listProjects: async () => ({ ok: true, value: [] }),
    openProject: async () => ({ ok: true, value: project }),
    importProjectAssets: async () => ({ ok: true, value: { assets: [nextAsset] } }),
    updateAssetMetadata: async ({ durationMs }: { durationMs: number }) =>
      ({ ok: true, value: { ...nextAsset, metadata: { durationMs } } }),
    onProjectTimelineChanged: () => () => {}
  } });

  let editor!: EditorProbe;
  function Probe() {
    editor = useTimelineEditor();
    return null;
  }
  const root = createRoot(document.createElement('div'));
  cleanup = () => root.unmount();
  await act(async () => root.render(createElement(Probe)));
  await act(async () => { await editor.openProject(project.id); });
  const clips = () => editor.project?.timeline.tracks.flatMap((track) => track.clips);

  await act(async () => { await editor.importAssets(['video'], { placeFirstVideo }); });
  expect(clips()).toEqual([]);
  await act(async () => { await editor.updateAssetMetadata(video.id, { durationMs: 3200 }); });
  expect(clips()).toEqual(placeFirstVideo
    ? [expect.objectContaining({ assetId: video.id, timelineStartMs: 0, sourceEndMs: 3200 })]
    : []);
  expect(editor.hasUnsavedTimeline).toBe(placeFirstVideo);

  if (placeFirstVideo) act(() => editor.undoTimeline());
  expect(clips()).toEqual([]);
  nextAsset = { ...video, id: 'video-2', projectRelativePath: 'assets/video-2/original.mp4' };
  await act(async () => { await editor.importAssets(['video'], { placeFirstVideo: true }); });
  await act(async () => { await editor.updateAssetMetadata(nextAsset.id, { durationMs: 4200 }); });
  expect(clips()).toEqual([]);
  expect(editor.project?.assets.map(({ id }) => id)).toEqual([video.id, nextAsset.id]);
});

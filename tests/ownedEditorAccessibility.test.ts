// @vitest-environment jsdom
import { act, createElement, useEffect, useState, type ComponentType, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { createEmptyAiProjectDocument } from '../src/shared/aiProjectDomain';
import {
  DEFAULT_AUDIO_TRACK_MIX,
  DEFAULT_CLIP_EFFECTS,
  PROJECT_SCHEMA_VERSION,
  TIMELINE_SCHEMA_VERSION,
  type LocalProjectSnapshot,
  type TimelineDocument,
  type TimelineClip
} from '../src/shared/timelineTypes';
import { clipTimelineEndMs } from '../src/shared/timelineClipGeometry';

vi.mock('../src/renderer/src/AgentChatContext', () => ({
  useAgentChat: () => ({ isBusy: false, pendingApproval: null, input: '', setInput: vi.fn() })
}));
vi.mock('../src/renderer/src/ThemeProvider', () => ({
  useTheme: () => ({ mode: 'dark', preset: 'neutral', setPreset: vi.fn(), toggleTheme: vi.fn() })
}));
vi.mock('../src/renderer/src/editor/useEditorNativeMenuCommands', () => ({
  useEditorNativeMenuCommands: vi.fn()
}));
vi.mock('../src/renderer/src/editor/AssetMetadataProbeHost', () => ({
  AssetMetadataProbeHost: () => null
}));
vi.mock('../src/renderer/src/editor/VideoResultsList', () => ({
  VideoResultsList: () => null
}));
vi.mock('../src/renderer/src/editor/ExportPanel', () => ({
  ExportPanel: () => null
}));
vi.mock('../src/renderer/src/editor/ReaEditorAnalysisHost', () => ({
  ReaEditorAnalysisHost: () => null
}));
vi.mock('../src/renderer/src/editor/clipThumbnails', () => ({
  useClipThumbnails: () => []
}));
vi.mock('../src/renderer/src/editor/clipWaveform', () => ({
  useClipWaveform: () => []
}));

type EditorViewMode = 'timeline' | 'canvas' | 'shorts';

type EditorControllerLike = {
  readonly project: LocalProjectSnapshot | null;
  readonly selectedClip: { readonly clip: TimelineClip } | null;
  readonly playheadMs: number;
  readonly isBusy: boolean;
  readonly hasUnsavedTimeline: boolean;
  readonly contentRevision: number;
  readonly contentFingerprint: string;
  readonly openProject: (projectId: string) => Promise<boolean>;
  readonly setSelectedClipId: (clipId: string) => void;
  readonly setPlayheadMs: (ms: number) => void;
  readonly undoTimeline: () => void;
  readonly redoTimeline: () => void;
  readonly saveTimeline: () => Promise<boolean>;
};

type TimingCommitFieldPropsLike = {
  readonly label: string;
  readonly valueMs: number;
  readonly minMs?: number;
  readonly maxMs?: number;
  readonly disabled?: boolean;
  readonly resetKey?: string | number;
  readonly onCommit: (ms: number) => void;
};

type PlayheadScrubberPropsLike = {
  readonly playheadMs: number;
  readonly durationMs: number;
  readonly disabled?: boolean;
  readonly formatTime: (ms: number) => string;
  readonly onSeek: (ms: number) => void;
};

type RendererModules = {
  readonly useTimelineEditor: () => EditorControllerLike;
  readonly TimelineEditor: ComponentType<Record<string, unknown>>;
  readonly TimingCommitField: ComponentType<TimingCommitFieldPropsLike>;
  readonly PlayheadScrubber: ComponentType<PlayheadScrubberPropsLike>;
};

let rendererModulesPromise: Promise<RendererModules> | null = null;

function loadRendererModules(): Promise<RendererModules> {
  if (rendererModulesPromise === null) {
    const useTimelineEditorPath = '../src/renderer/src/editor/useTimelineEditor.ts';
    const timelineEditorPath = '../src/renderer/src/editor/TimelineEditor.tsx';
    const timingCommitFieldPath = '../src/renderer/src/editor/workbench/TimingCommitField.tsx';
    const playheadScrubberPath = '../src/renderer/src/editor/workbench/PlayheadScrubber.tsx';
    rendererModulesPromise = Promise.all([
      import(useTimelineEditorPath),
      import(timelineEditorPath),
      import(timingCommitFieldPath),
      import(playheadScrubberPath)
    ]).then(([editorHookMod, timelineEditorMod, timingFieldMod, scrubberMod]) => ({
      useTimelineEditor: (editorHookMod as { useTimelineEditor: () => EditorControllerLike }).useTimelineEditor,
      TimelineEditor: (timelineEditorMod as { TimelineEditor: ComponentType<Record<string, unknown>> }).TimelineEditor,
      TimingCommitField: (timingFieldMod as { TimingCommitField: ComponentType<TimingCommitFieldPropsLike> }).TimingCommitField,
      PlayheadScrubber: (scrubberMod as { PlayheadScrubber: ComponentType<PlayheadScrubberPropsLike> }).PlayheadScrubber
    }));
  }
  return rendererModulesPromise;
}

type MountedHarness = {
  readonly container: HTMLDivElement;
  readonly getEditor: () => EditorControllerLike;
  readonly setView: (view: EditorViewMode) => void;
  readonly setSourcePreview: (source: boolean | undefined) => void;
  readonly unmount: () => void;
};

function makeProjectSnapshot(overrides?: {
  readonly timeline?: TimelineDocument;
  readonly assets?: LocalProjectSnapshot['assets'];
}): LocalProjectSnapshot {
  const assets: LocalProjectSnapshot['assets'] = overrides?.assets ?? [
    {
      id: 'asset-video-1',
      kind: 'video',
      displayName: 'Main take.mp4',
      projectRelativePath: 'assets/main-take.mp4',
      mimeType: 'video/mp4',
      byteLength: 2_048_000,
      createdAt: '2026-11-30T00:00:00.000Z',
      updatedAt: '2026-11-30T00:00:00.000Z',
      metadata: { durationMs: 10_000, width: 1920, height: 1080 }
    }
  ];
  const timeline: TimelineDocument = overrides?.timeline ?? {
    schemaVersion: TIMELINE_SCHEMA_VERSION,
    tracks: [
      {
        id: 'track-video-1',
        name: 'Video 1',
        kind: 'video',
        clips: [
          {
            id: 'clip-1',
            assetId: 'asset-video-1',
            timelineStartMs: 0,
            sourceStartMs: 0,
            sourceEndMs: 6_000,
            sourceDurationMs: 10_000,
            effects: { ...DEFAULT_CLIP_EFFECTS },
            keyframes: []
          }
        ]
      },
      {
        id: 'track-audio-1',
        name: 'Audio 1',
        kind: 'audio',
        mix: { ...DEFAULT_AUDIO_TRACK_MIX },
        clips: []
      }
    ],
    titles: [],
    transitions: []
  };

  return {
    schemaVersion: PROJECT_SCHEMA_VERSION,
    id: 'project-owned-editor',
    name: 'Owned Editor QA',
    createdAt: '2026-11-30T00:00:00.000Z',
    updatedAt: '2026-11-30T00:00:00.000Z',
    assets,
    timeline,
    ai: createEmptyAiProjectDocument()
  };
}

function installVideoToolMock(initialProject: LocalProjectSnapshot) {
  let storedProject = structuredClone(initialProject);
  const saveTimeline = vi.fn(async (input: { readonly projectId: string; readonly timeline: TimelineDocument }) => {
    storedProject = {
      ...storedProject,
      updatedAt: '2026-11-30T00:01:00.000Z',
      timeline: structuredClone(input.timeline)
    };
    return { ok: true as const, value: structuredClone(storedProject) };
  });

  const openProject = vi.fn(async () => ({
    ok: true as const,
    value: structuredClone(storedProject)
  }));

  const videoTool = {
    listProjects: vi.fn(async () => ({
      ok: true as const,
      value: [{
        id: storedProject.id,
        name: storedProject.name,
        createdAt: storedProject.createdAt,
        updatedAt: storedProject.updatedAt
      }]
    })),
    openProject,
    saveTimeline,
    getAssetPlaybackUrl: vi.fn(async ({ assetId }: { readonly assetId: string }) => ({
      ok: true as const,
      value: { url: `video-tool-asset://${assetId}` }
    })),
    onProjectTimelineChanged: vi.fn(() => () => {})
  };

  Object.assign(window, { videoTool });
  return {
    videoTool,
    openProject,
    saveTimeline,
    getStoredProject: () => storedProject
  };
}

function setInputValue(input: HTMLInputElement, value: string): void {
  const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  descriptor?.set?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

async function mountEditor(initialProject: LocalProjectSnapshot, initialView: EditorViewMode = 'timeline'): Promise<MountedHarness> {
  const { useTimelineEditor, TimelineEditor } = await loadRendererModules();
  let latestEditor: EditorControllerLike | null = null;
  let updateView: ((view: EditorViewMode) => void) | null = null;
  let updateSourcePreview: ((source: boolean | undefined) => void) | null = null;

  function Host(): ReactElement {
    const editor = useTimelineEditor();
    const [view, setView] = useState<EditorViewMode>(initialView);
    const [sourcePreview, setSourcePreview] = useState<boolean | undefined>(undefined);
    latestEditor = editor;
    updateView = setView;
    updateSourcePreview = setSourcePreview;

    useEffect(() => {
      void editor.openProject(initialProject.id);
    }, []);

    return createElement(TimelineEditor, {
      editor,
      editorView: view,
      onEditorViewChange: setView,
      ...(sourcePreview === undefined ? {} : { sourcePreview }),
      onSourcePreviewChange: setSourcePreview
    });
  }

  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);

  await act(async () => {
    root.render(createElement(Host));
  });
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });

  return {
    container,
    getEditor: () => {
      if (latestEditor === null) throw new Error('Editor controller not mounted');
      return latestEditor;
    },
    setView: (nextView: EditorViewMode) => {
      act(() => {
        updateView?.(nextView);
      });
    },
    setSourcePreview: (nextSource: boolean | undefined) => {
      act(() => {
        updateSourcePreview?.(nextSource);
      });
    },
    unmount: () => {
      act(() => {
        root.unmount();
      });
      container.remove();
    }
  };
}

let activeCleanup: (() => void) | null = null;

beforeAll(() => {
  Object.defineProperty(HTMLMediaElement.prototype, 'pause', { configurable: true, value: () => {} });
  Object.defineProperty(HTMLMediaElement.prototype, 'load', { configurable: true, value: () => {} });
  const storage = new Map<string, string>();
  const mockLocalStorage = {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => { storage.set(key, value); },
    removeItem: (key: string) => { storage.delete(key); },
    clear: () => { storage.clear(); }
  };
  vi.stubGlobal('localStorage', mockLocalStorage);
  Object.defineProperty(window, 'localStorage', { configurable: true, value: mockLocalStorage });
  Object.assign(globalThis, {
    IS_REACT_ACT_ENVIRONMENT: true,
    ResizeObserver: class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
  });
});

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  activeCleanup?.();
  activeCleanup = null;
  vi.clearAllMocks();
});

describe('OpenScene-owned accessible editor presentation', () => {
  it('commits Clip End (s) via Apply without blur or Enter, bumps revision once, supports Undo/Redo, and persists on explicit Save', async () => {
    const project = makeProjectSnapshot();
    const { saveTimeline, getStoredProject } = installVideoToolMock(project);
    const harness = await mountEditor(project, 'timeline');
    activeCleanup = harness.unmount;

    act(() => {
      harness.getEditor().setSelectedClipId('clip-1');
    });

    const initialRevision = harness.getEditor().contentRevision;
    const initialFingerprint = harness.getEditor().contentFingerprint;

    const endInput = harness.container.querySelector<HTMLInputElement>('input[aria-label="Clip timeline end in seconds"]')!;
    const applyButton = harness.container.querySelector<HTMLButtonElement>('button[aria-label="Apply Clip timeline end in seconds"]')!;
    const output = harness.container.querySelector<HTMLOutputElement>('output[aria-label="Clip timeline end in seconds committed value"]')!;

    expect(endInput).not.toBeNull();
    expect(applyButton.disabled).toBe(true);
    expect(output.dataset.committedMs).toBe('6000');
    expect(output.textContent).toBe('6.000s');

    act(() => {
      setInputValue(endInput, '4.250');
    });
    expect(applyButton.disabled).toBe(false);
    expect(harness.getEditor().hasUnsavedTimeline).toBe(false);

    // Click Apply directly without dispatching blur or Enter.
    act(() => {
      applyButton.click();
    });

    expect(harness.getEditor().selectedClip?.clip.sourceEndMs).toBe(4_250);
    expect(clipTimelineEndMs(harness.getEditor().selectedClip!.clip)).toBe(4_250);
    expect(harness.getEditor().hasUnsavedTimeline).toBe(true);
    expect(harness.getEditor().contentRevision).toBe(initialRevision + 1);
    expect(harness.getEditor().contentFingerprint).not.toBe(initialFingerprint);
    expect(output.dataset.committedMs).toBe('4250');
    expect(output.textContent).toBe('4.250s');
    expect(applyButton.disabled).toBe(true);

    // Single Undo restores original clip end.
    act(() => {
      harness.getEditor().undoTimeline();
    });
    expect(harness.getEditor().selectedClip?.clip.sourceEndMs).toBe(6_000);
    expect(output.dataset.committedMs).toBe('6000');

    // Redo re-applies 4.250s.
    act(() => {
      harness.getEditor().redoTimeline();
    });
    expect(harness.getEditor().selectedClip?.clip.sourceEndMs).toBe(4_250);

    // Explicit save persists and clears dirty flag.
    expect(saveTimeline).not.toHaveBeenCalled();
    await act(async () => {
      const saved = await harness.getEditor().saveTimeline();
      expect(saved).toBe(true);
    });
    expect(saveTimeline).toHaveBeenCalledTimes(1);
    expect(harness.getEditor().hasUnsavedTimeline).toBe(false);
    expect(getStoredProject().timeline.tracks[0]?.clips[0]?.sourceEndMs).toBe(4_250);
  });

  it('deduplicates blur+Apply and Enter+blur into one Undo entry, stays retryable on host rejection, enforces clamping/invalid states, and resets draft when switching clips with equal startMs', async () => {
    const { TimingCommitField } = await loadRendererModules();
    const project = makeProjectSnapshot({
      timeline: {
        schemaVersion: TIMELINE_SCHEMA_VERSION,
        tracks: [
          {
            id: 'track-video-1',
            name: 'Video 1',
            kind: 'video',
            clips: [
              {
                id: 'clip-1',
                assetId: 'asset-video-1',
                timelineStartMs: 1_000,
                sourceStartMs: 0,
                sourceEndMs: 2_000,
                sourceDurationMs: 10_000,
                effects: { ...DEFAULT_CLIP_EFFECTS },
                keyframes: []
              },
              {
                id: 'clip-2',
                assetId: 'asset-video-1',
                timelineStartMs: 3_000,
                sourceStartMs: 3_000,
                sourceEndMs: 6_000,
                sourceDurationMs: 10_000,
                effects: { ...DEFAULT_CLIP_EFFECTS },
                keyframes: []
              }
            ]
          },
          {
            id: 'track-video-2',
            name: 'Video 2',
            kind: 'video',
            clips: [
              {
                id: 'clip-3',
                assetId: 'asset-video-1',
                timelineStartMs: 1_000,
                sourceStartMs: 0,
                sourceEndMs: 2_500,
                sourceDurationMs: 10_000,
                effects: { ...DEFAULT_CLIP_EFFECTS },
                keyframes: []
              }
            ]
          },
          { id: 'track-audio-1', name: 'Audio 1', kind: 'audio', mix: { ...DEFAULT_AUDIO_TRACK_MIX }, clips: [] }
        ],
        titles: [],
        transitions: []
      }
    });
    installVideoToolMock(project);
    const harness = await mountEditor(project, 'timeline');
    activeCleanup = harness.unmount;

    act(() => {
      harness.getEditor().setSelectedClipId('clip-1');
    });

    const endInput = harness.container.querySelector<HTMLInputElement>('input[aria-label="Clip timeline end in seconds"]')!;
    const applyEndButton = harness.container.querySelector<HTMLButtonElement>('button[aria-label="Apply Clip timeline end in seconds"]')!;
    const revisionBefore = harness.getEditor().contentRevision;

    // 1. blur immediately followed by Apply click commits once -> single Undo entry.
    act(() => {
      endInput.focus();
      setInputValue(endInput, '2.500');
    });
    act(() => {
      endInput.blur();
      applyEndButton.click();
    });
    expect(clipTimelineEndMs(harness.getEditor().selectedClip!.clip)).toBe(2_500);
    expect(harness.getEditor().contentRevision).toBe(revisionBefore + 1);

    // One Undo returns directly to 3_000ms (proving only one history entry was pushed).
    act(() => {
      harness.getEditor().undoTimeline();
    });
    expect(clipTimelineEndMs(harness.getEditor().selectedClip!.clip)).toBe(3_000);

    // 2. Enter immediately followed by blur commits once -> single Undo entry.
    act(() => {
      endInput.focus();
      setInputValue(endInput, '2.200');
    });
    act(() => {
      endInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      endInput.blur();
    });
    expect(clipTimelineEndMs(harness.getEditor().selectedClip!.clip)).toBe(2_200);
    act(() => {
      harness.getEditor().undoTimeline();
    });
    expect(clipTimelineEndMs(harness.getEditor().selectedClip!.clip)).toBe(3_000);

    // 3. Real host collision rejection: extending clip-1 end to 5.000s overlaps clip-2 at 3.000s.
    // useTimelineEditor rejects the trim, leaving clip-1 end at 3.000s while Apply remains enabled.
    act(() => {
      endInput.focus();
      setInputValue(endInput, '5.000');
    });
    act(() => {
      endInput.blur();
      applyEndButton.click();
    });
    expect(clipTimelineEndMs(harness.getEditor().selectedClip!.clip)).toBe(3_000);
    expect(applyEndButton.disabled).toBe(false);

    // 4. Selected-entity reset safety: clip-1 and clip-3 both have timelineStartMs === 1000ms.
    // Uncommitted draft on clip-1 must reset cleanly when switching selection to clip-3.
    const startInput = harness.container.querySelector<HTMLInputElement>('input[aria-label="Clip timeline start in seconds"]')!;
    expect(startInput.value).toBe('1.000');
    act(() => {
      setInputValue(startInput, '0.400');
    });
    expect(startInput.value).toBe('0.400');
    act(() => {
      harness.getEditor().setSelectedClipId('clip-3');
    });
    const nextStartInput = harness.container.querySelector<HTMLInputElement>('input[aria-label="Clip timeline start in seconds"]')!;
    expect(nextStartInput.value).toBe('1.000');

    // 5. Focused TimingCommitField invariants: rejected-host retry invocation count, finite [minMs, maxMs]
    // clamping, empty invalid state, Escape revert, and disabled blocking.
    const onCommit = vi.fn();
    const fieldHost = document.createElement('div');
    document.body.appendChild(fieldHost);
    const fieldRoot = createRoot(fieldHost);
    try {
      const renderField = (props: Partial<TimingCommitFieldPropsLike> = {}) => {
        act(() => {
          fieldRoot.render(createElement(
            'div',
            null,
            createElement(TimingCommitField, {
              label: 'Test timing',
              valueMs: 1_000,
              minMs: 500,
              maxMs: 4_000,
              onCommit,
              ...props
            }),
            createElement('button', { type: 'button', 'data-testid': 'unrelated-button' }, 'Other action')
          ));
        });
      };

      renderField();
      const input = fieldHost.querySelector<HTMLInputElement>('input[aria-label="Test timing"]')!;
      const apply = fieldHost.querySelector<HTMLButtonElement>('button[aria-label="Apply Test timing"]')!;
      const otherButton = fieldHost.querySelector<HTMLButtonElement>('[data-testid="unrelated-button"]')!;

      // A. Paired pointer click on Apply (pointerdown/mousedown -> blur(relatedTarget=apply) -> click)
      // commits once; subsequent explicit Apply click after host rejection retries (count = 2).
      act(() => {
        input.focus();
        setInputValue(input, '3.000');
      });
      act(() => {
        apply.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
        input.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: apply }));
        apply.click();
      });
      expect(onCommit).toHaveBeenCalledTimes(1);
      expect(onCommit).toHaveBeenLastCalledWith(3_000);
      expect(apply.disabled).toBe(false);
      act(() => {
        apply.click();
      });
      expect(onCommit).toHaveBeenCalledTimes(2);
      expect(onCommit).toHaveBeenLastCalledWith(3_000);

      // B. Synthetic blur(relatedTarget=null) immediately followed by Apply click commits once;
      // subsequent explicit Apply click after host rejection retries (count = 2).
      onCommit.mockClear();
      act(() => {
        input.focus();
        setInputValue(input, '2.800');
      });
      act(() => {
        input.blur();
        apply.click();
      });
      expect(onCommit).toHaveBeenCalledTimes(1);
      expect(onCommit).toHaveBeenLastCalledWith(2_800);
      expect(apply.disabled).toBe(false);
      act(() => {
        apply.click();
      });
      expect(onCommit).toHaveBeenCalledTimes(2);
      expect(onCommit).toHaveBeenLastCalledWith(2_800);

      // C. Reviewer repro 1: blur to an unrelated button (explicit relatedTarget) after host
      // rejection must NOT swallow the next Apply click (count immediately becomes 2).
      onCommit.mockClear();
      act(() => {
        input.focus();
        setInputValue(input, '2.000');
      });
      act(() => {
        otherButton.focus();
      });
      expect(onCommit).toHaveBeenCalledTimes(1);
      expect(onCommit).toHaveBeenLastCalledWith(2_000);
      act(() => {
        apply.click();
      });
      expect(onCommit).toHaveBeenCalledTimes(2);
      expect(onCommit).toHaveBeenLastCalledWith(2_000);

      // D. Reviewer repro 2: synthetic blur (relatedTarget=null) -> interact with unrelated button
      // -> click Apply must NOT swallow the independent Apply retry (count immediately becomes 2).
      onCommit.mockClear();
      act(() => {
        input.focus();
        setInputValue(input, '2.400');
      });
      act(() => {
        input.blur();
      });
      expect(onCommit).toHaveBeenCalledTimes(1);
      expect(onCommit).toHaveBeenLastCalledWith(2_400);
      act(() => {
        otherButton.click();
      });
      act(() => {
        apply.click();
      });
      expect(onCommit).toHaveBeenCalledTimes(2);
      expect(onCommit).toHaveBeenLastCalledWith(2_400);

      // E. Keyboard Tab from input to Apply button (no pointerdown on Apply) after host rejection:
      // explicit Apply activation retries immediately (count = 2) in both real relatedTarget and
      // synthetic blur+focus sequences.
      onCommit.mockClear();
      act(() => {
        input.focus();
        setInputValue(input, '2.600');
      });
      act(() => {
        apply.focus();
      });
      expect(onCommit).toHaveBeenCalledTimes(1);
      act(() => {
        apply.click();
      });
      expect(onCommit).toHaveBeenCalledTimes(2);

      onCommit.mockClear();
      act(() => {
        input.focus();
        setInputValue(input, '2.700');
      });
      act(() => {
        input.blur();
        apply.focus();
      });
      expect(onCommit).toHaveBeenCalledTimes(1);
      act(() => {
        apply.click();
      });
      expect(onCommit).toHaveBeenCalledTimes(2);

      // F. Enter immediately followed by blur commits at most once.
      onCommit.mockClear();
      act(() => {
        input.focus();
        setInputValue(input, '2.900');
      });
      act(() => {
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        input.blur();
      });
      expect(onCommit).toHaveBeenCalledTimes(1);
      expect(onCommit).toHaveBeenLastCalledWith(2_900);

      // Finite clamping to maxMs (4000ms).
      onCommit.mockClear();
      act(() => {
        input.focus();
        setInputValue(input, '99.5');
      });
      act(() => {
        apply.click();
      });
      expect(onCommit).toHaveBeenCalledTimes(1);
      expect(onCommit).toHaveBeenLastCalledWith(4_000);

      // Finite draft clamping to already-committed boundary keeps Apply disabled & snaps cleanly on blur.
      onCommit.mockClear();
      renderField({ valueMs: 500, minMs: 500, maxMs: 4_000 });
      act(() => {
        input.focus();
        setInputValue(input, '-2.5');
      });
      expect(apply.disabled).toBe(true);
      act(() => {
        input.blur();
      });
      expect(onCommit).not.toHaveBeenCalled();
      expect(input.value).toBe('0.500');

      // Empty input sets aria-invalid="true", disables Apply, and commits nothing.
      act(() => {
        input.focus();
        setInputValue(input, '');
      });
      expect(input.getAttribute('aria-invalid')).toBe('true');
      expect(apply.disabled).toBe(true);
      act(() => {
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        input.blur();
        apply.click();
      });
      expect(onCommit).not.toHaveBeenCalled();

      // Escape reverts draft cleanly and calls preventDefault + stopPropagation.
      act(() => {
        input.focus();
        setInputValue(input, '2.500');
      });
      const escapeEvent = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
      const stopSpy = vi.spyOn(escapeEvent, 'stopPropagation');
      act(() => {
        input.dispatchEvent(escapeEvent);
      });
      expect(escapeEvent.defaultPrevented).toBe(true);
      expect(stopSpy).toHaveBeenCalledTimes(1);
      expect(input.value).toBe('0.500');

      // disabled={true} disables both input and Apply and blocks all commit paths.
      renderField({ valueMs: 1_000, minMs: 0, maxMs: 4_000, disabled: true });
      expect(input.disabled).toBe(true);
      expect(apply.disabled).toBe(true);
      act(() => {
        setInputValue(input, '2.000');
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        input.blur();
        apply.click();
      });
      expect(onCommit).not.toHaveBeenCalled();
    } finally {
      act(() => { fieldRoot.unmount(); });
      fieldHost.remove();
    }
  });

  it('edits Title text and timing via Apply without blur/Enter, supports Undo/Redo, and persists on explicit Save', async () => {
    const project = makeProjectSnapshot();
    const { saveTimeline, getStoredProject } = installVideoToolMock(project);
    const harness = await mountEditor(project, 'timeline');
    activeCleanup = harness.unmount;

    // Move playhead inside the clip so the added title spans across it as Start/End change.
    act(() => {
      harness.getEditor().setPlayheadMs(1_000);
    });

    // Switch Inspector category to Text.
    const textTabButton = [...harness.container.querySelectorAll<HTMLButtonElement>('.inspector-categories button')]
      .find((button) => button.textContent === 'Text')!;
    act(() => {
      textTabButton.click();
    });

    // Add a title at the playhead.
    const addTitleButton = [...harness.container.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent === 'Add title')!;
    act(() => {
      addTitleButton.click();
    });
    expect(harness.getEditor().project?.timeline.titles).toHaveLength(1);

    // Edit title text.
    const titleTextInput = harness.container.querySelector<HTMLInputElement>('input[aria-label="Title text"]')!;
    act(() => {
      setInputValue(titleTextInput, 'Opening hook');
    });
    expect(harness.getEditor().project?.timeline.titles?.[0]?.text).toBe('Opening hook');

    // Expand "Layout & timing" group.
    const layoutTimingToggle = [...harness.container.querySelectorAll<HTMLButtonElement>('.property-group__header')]
      .find((button) => button.textContent?.includes('Layout & timing'))!;
    act(() => {
      layoutTimingToggle.click();
    });

    const titleStartInput = harness.container.querySelector<HTMLInputElement>('input[aria-label="Title start in seconds"]')!;
    const applyTitleStart = harness.container.querySelector<HTMLButtonElement>('button[aria-label="Apply Title start in seconds"]')!;
    const titleEndInput = harness.container.querySelector<HTMLInputElement>('input[aria-label="Title end in seconds"]')!;
    const applyTitleEnd = harness.container.querySelector<HTMLButtonElement>('button[aria-label="Apply Title end in seconds"]')!;

    // Edit Title Start (s) via Apply (no blur/Enter).
    act(() => {
      setInputValue(titleStartInput, '0.500');
    });
    act(() => {
      applyTitleStart.click();
    });
    expect(harness.getEditor().project?.timeline.titles?.[0]?.timelineStartMs).toBe(500);

    // Edit Title End (s) via Apply (no blur/Enter).
    act(() => {
      setInputValue(titleEndInput, '3.750');
    });
    act(() => {
      applyTitleEnd.click();
    });
    expect(harness.getEditor().project?.timeline.titles?.[0]?.timelineEndMs).toBe(3_750);
    expect(harness.getEditor().hasUnsavedTimeline).toBe(true);

    // Undo and Redo the title end edit.
    const endBeforeUndo = harness.getEditor().project?.timeline.titles?.[0]?.timelineEndMs;
    act(() => {
      harness.getEditor().undoTimeline();
    });
    expect(harness.getEditor().project?.timeline.titles?.[0]?.timelineEndMs).not.toBe(endBeforeUndo);
    act(() => {
      harness.getEditor().redoTimeline();
    });
    expect(harness.getEditor().project?.timeline.titles?.[0]?.timelineEndMs).toBe(3_750);

    // Explicit Save persists and clears dirty state.
    await act(async () => {
      const saved = await harness.getEditor().saveTimeline();
      expect(saved).toBe(true);
    });
    expect(saveTimeline).toHaveBeenCalledTimes(1);
    expect(harness.getEditor().hasUnsavedTimeline).toBe(false);
    expect(getStoredProject().timeline.titles?.[0]?.text).toBe('Opening hook');
    expect(getStoredProject().timeline.titles?.[0]?.timelineStartMs).toBe(500);
    expect(getStoredProject().timeline.titles?.[0]?.timelineEndMs).toBe(3_750);
  });

  it('seeks playhead semantically via native range slider and Playhead (s) + Apply, then executes Trim start here and Split at playhead with Undo/Redo and Save', async () => {
    const project = makeProjectSnapshot();
    const { saveTimeline, getStoredProject } = installVideoToolMock(project);
    const harness = await mountEditor(project, 'timeline');
    activeCleanup = harness.unmount;

    act(() => {
      harness.getEditor().setSelectedClipId('clip-1');
    });

    // 1. Native range slider direct change + keyboard navigation.
    const rangeInput = harness.container.querySelector<HTMLInputElement>('input[type="range"][aria-label="Timeline playhead position"]')!;
    const readout = harness.container.querySelector<HTMLOutputElement>('output[aria-label="Timeline playhead readout"]')!;
    expect(rangeInput).not.toBeNull();
    expect(readout).not.toBeNull();
    expect(rangeInput.min).toBe('0');
    expect(rangeInput.max).toBe('6000');

    act(() => {
      setInputValue(rangeInput, '1200');
    });
    expect(harness.getEditor().playheadMs).toBe(1_200);
    expect(readout.dataset.playheadMs).toBe('1200');

    act(() => {
      rangeInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
    });
    expect(harness.getEditor().playheadMs).toBe(1_300);

    act(() => {
      rangeInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageUp', bubbles: true, cancelable: true }));
    });
    expect(harness.getEditor().playheadMs).toBe(2_300);

    act(() => {
      rangeInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true }));
    });
    expect(harness.getEditor().playheadMs).toBe(6_000);

    act(() => {
      rangeInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true }));
    });
    expect(harness.getEditor().playheadMs).toBe(0);

    // 2. Semantic numeric jump via Playhead (s) + Apply -> Trim start here (left source-in trim).
    const playheadInput = harness.container.querySelector<HTMLInputElement>('input[aria-label="Playhead position in seconds"]')!;
    const applyPlayheadButton = harness.container.querySelector<HTMLButtonElement>('button[aria-label="Apply Playhead position in seconds"]')!;

    act(() => {
      setInputValue(playheadInput, '1.500');
    });
    act(() => {
      applyPlayheadButton.click();
    });
    expect(harness.getEditor().playheadMs).toBe(1_500);
    expect(readout.dataset.playheadMs).toBe('1500');

    const trimStartButton = [...harness.container.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent === 'Trim start here')!;
    expect(trimStartButton.disabled).toBe(false);
    act(() => {
      trimStartButton.click();
    });
    expect(harness.getEditor().selectedClip?.clip.timelineStartMs).toBe(1_500);
    expect(harness.getEditor().selectedClip?.clip.sourceStartMs).toBe(1_500);
    expect(harness.getEditor().hasUnsavedTimeline).toBe(true);

    // 3. Semantic numeric jump to 3.500s -> Split at playhead.
    act(() => {
      setInputValue(playheadInput, '3.500');
    });
    act(() => {
      applyPlayheadButton.click();
    });
    expect(harness.getEditor().playheadMs).toBe(3_500);

    const splitButton = [...harness.container.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent === 'Split at playhead')!;
    expect(splitButton.disabled).toBe(false);
    act(() => {
      splitButton.click();
    });
    const videoClipsAfterSplit = harness.getEditor().project?.timeline.tracks[0]?.clips ?? [];
    expect(videoClipsAfterSplit).toHaveLength(2);
    expect(videoClipsAfterSplit[0]?.timelineStartMs).toBe(1_500);
    expect(clipTimelineEndMs(videoClipsAfterSplit[0]!)).toBe(3_500);
    expect(videoClipsAfterSplit[1]?.timelineStartMs).toBe(3_500);
    expect(clipTimelineEndMs(videoClipsAfterSplit[1]!)).toBe(6_000);

    // Undo / Redo split.
    act(() => {
      harness.getEditor().undoTimeline();
    });
    expect(harness.getEditor().project?.timeline.tracks[0]?.clips).toHaveLength(1);
    act(() => {
      harness.getEditor().redoTimeline();
    });
    expect(harness.getEditor().project?.timeline.tracks[0]?.clips).toHaveLength(2);

    // Explicit Save persists and clears dirty state.
    await act(async () => {
      const saved = await harness.getEditor().saveTimeline();
      expect(saved).toBe(true);
    });
    expect(saveTimeline).toHaveBeenCalledTimes(1);
    expect(harness.getEditor().hasUnsavedTimeline).toBe(false);
    expect(getStoredProject().timeline.tracks[0]?.clips).toHaveLength(2);
  });

  it('enforces single keyboard-focusable playhead slider, isolates sourcePreview clock, and disables seek/commit while busy', async () => {
    const { PlayheadScrubber } = await loadRendererModules();
    const project = makeProjectSnapshot();
    const { openProject } = installVideoToolMock(project);
    const harness = await mountEditor(project, 'timeline');
    activeCleanup = harness.unmount;

    // Exactly one "Timeline playhead position" slider/range control, zero duplicate role="slider".
    const playheadControls = harness.container.querySelectorAll('[aria-label="Timeline playhead position"]');
    expect(playheadControls).toHaveLength(1);
    expect(harness.container.querySelectorAll('[role="slider"]')).toHaveLength(0);

    const rangeSlider = playheadControls[0] as HTMLInputElement;
    expect(rangeSlider.tagName).toBe('INPUT');
    expect(rangeSlider.type).toBe('range');
    expect(rangeSlider.tabIndex).not.toBe(-1);

    // Move edited playhead to 2000ms, then switch to sourcePreview.
    act(() => {
      setInputValue(rangeSlider, '2000');
    });
    expect(harness.getEditor().playheadMs).toBe(2_000);

    const sourceButton = harness.container.querySelector<HTMLButtonElement>('[data-testid="preview-source"]')!;
    await act(async () => {
      sourceButton.click();
      await Promise.resolve();
    });

    // Precision editing stays available alongside the independent source clock.
    expect(harness.container.querySelectorAll('[aria-label="Timeline playhead position"]')).toHaveLength(1);
    expect(harness.container.querySelector('#editor-timeline-panel')).not.toBeNull();
    expect(harness.container.querySelector('[data-source-track]')).toBeNull();
    const sourceTransport = harness.container.querySelector('.source-media-preview .playback-transport')!;
    expect(sourceTransport).not.toBeNull();
    const sourceSeek = sourceTransport.querySelector<HTMLButtonElement>('[aria-label="5초 앞으로"]')!;
    expect(sourceSeek).not.toBeNull();
    expect(sourceSeek.disabled).toBe(false);

    // Scrubbing source preview must NOT change the edited timeline playhead.
    await act(async () => sourceSeek.click());
    expect(harness.container.querySelector<HTMLVideoElement>('.source-media-preview video')!.currentTime).toBe(5);
    expect(harness.getEditor().playheadMs).toBe(2_000);

    harness.setView('shorts');
    expect(harness.container.querySelector('#editor-timeline-panel')).toBeNull();
    const reviewSourceSlider = harness.container.querySelector<HTMLInputElement>('.source-media-preview input[type="range"]')!;
    expect(reviewSourceSlider).not.toBeNull();
    act(() => setInputValue(reviewSourceSlider, '4500'));
    expect(harness.container.querySelector<HTMLVideoElement>('.source-media-preview video')!.currentTime).toBe(4.5);
    expect(harness.getEditor().playheadMs).toBe(2_000);

    const reviewEditButton = harness.container.querySelector<HTMLButtonElement>('[data-testid="preview-edit"]')!;
    await act(async () => reviewEditButton.click());
    expect(harness.container.querySelector('.program-monitor[data-review-mode="true"] input[type="range"]')).not.toBeNull();
    expect(harness.container.querySelector('#editor-timeline-panel')).toBeNull();
    harness.setView('timeline');

    // Return to edited preview, select clip, and verify real editor.isBusy disables both
    // PlayheadScrubber and TimingCommitField inputs/Apply buttons.
    const editButton = harness.container.querySelector<HTMLButtonElement>('[data-testid="preview-edit"]')!;
    await act(async () => {
      editButton.click();
      await Promise.resolve();
    });
    act(() => {
      harness.getEditor().setSelectedClipId('clip-1');
    });

    let resolveOpen!: (value: { readonly ok: true; readonly value: LocalProjectSnapshot }) => void;
    openProject.mockImplementationOnce(
      () => new Promise((resolve) => { resolveOpen = resolve; })
    );

    let openPromise!: Promise<boolean>;
    await act(async () => {
      openPromise = harness.getEditor().openProject(project.id);
      await Promise.resolve();
    });
    expect(harness.getEditor().isBusy).toBe(true);
    const liveRange = harness.container.querySelector<HTMLInputElement>('input[type="range"][aria-label="Timeline playhead position"]')!;
    const livePlayheadInput = harness.container.querySelector<HTMLInputElement>('input[aria-label="Playhead position in seconds"]')!;
    const livePlayheadApply = harness.container.querySelector<HTMLButtonElement>('button[aria-label="Apply Playhead position in seconds"]')!;
    expect(liveRange.disabled).toBe(true);
    expect(livePlayheadInput.disabled).toBe(true);
    expect(livePlayheadApply.disabled).toBe(true);

    await act(async () => {
      resolveOpen({ ok: true, value: structuredClone(project) });
      await openPromise;
    });
    expect(harness.getEditor().isBusy).toBe(false);
    expect(liveRange.disabled).toBe(false);

    // PlayheadScrubber with disabled={true} disables range and blocks seek.
    const onSeek = vi.fn();
    const scrubberHost = document.createElement('div');
    document.body.appendChild(scrubberHost);
    const scrubberRoot = createRoot(scrubberHost);
    try {
      act(() => {
        scrubberRoot.render(createElement(PlayheadScrubber, {
          playheadMs: 1_000,
          durationMs: 6_000,
          disabled: true,
          formatTime: (ms: number) => `${(ms / 1000).toFixed(1)}s`,
          onSeek
        }));
      });
      const busySlider = scrubberHost.querySelector<HTMLInputElement>('input[type="range"][aria-label="Timeline playhead position"]')!;
      expect(busySlider.disabled).toBe(true);
      act(() => {
        busySlider.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
        setInputValue(busySlider, '3000');
      });
      expect(onSeek).not.toHaveBeenCalled();
    } finally {
      act(() => { scrubberRoot.unmount(); });
      scrubberHost.remove();
    }
  });
});

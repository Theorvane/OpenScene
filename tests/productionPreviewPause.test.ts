// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/renderer/src/AgentChatContext', () => ({
  useAgentChat: () => ({
    isBusy: false,
    pendingApproval: null,
    selectedModel: { id: 'fixture-model' },
    modelReady: true,
    localChatRuntime: null,
    localChatModel: null,
    reasoningEffort: undefined
  })
}));
vi.mock('../src/renderer/src/LlmProviderContext', () => ({
  useLlmModel: () => ({ providerConfig: {} })
}));
vi.mock('../src/renderer/src/ProductionReferences', () => ({
  ShortsReferencePicker: () => null
}));

const productionPath = '../src/renderer/src/ProductionStudio';
const { ProductionStudio } = await import(productionPath);

let root: Root;
let host: HTMLDivElement;
let originalPause: typeof HTMLMediaElement.prototype.pause;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  originalPause = HTMLMediaElement.prototype.pause;
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  Object.defineProperty(HTMLMediaElement.prototype, 'pause', { configurable: true, writable: true, value: originalPause });
  vi.restoreAllMocks();
});

async function flush(): Promise<void> {
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
}

describe('ProductionStudio preview video pause', () => {
  it('pauses Shorts source and reference preview videos when Edit becomes hidden while keeping the draft', async () => {
    const assets = [
      {
        id: 'source-video', kind: 'video', displayName: 'Source.mp4', mimeType: 'video/mp4',
        projectRelativePath: 'assets/source.mp4', byteLength: 1, createdAt: '2026-12-30T00:00:00.000Z', updatedAt: '2026-12-30T00:00:00.000Z', metadata: null
      },
      {
        id: 'reference-video', kind: 'video', displayName: 'Reference.mp4', mimeType: 'video/mp4',
        projectRelativePath: 'assets/reference.mp4', byteLength: 1, createdAt: '2026-12-30T00:00:00.000Z', updatedAt: '2026-12-30T00:00:00.000Z', metadata: null
      }
    ];
    const editor = {
      project: { id: 'project', name: 'Project', assets, ai: {}, timeline: { tracks: [] } },
      projects: [],
      hasUnsavedTimeline: false,
      isBusy: false,
      saveTimeline: vi.fn(async () => true),
      importAssets: vi.fn(async () => [])
    };
    Object.defineProperty(window, 'videoTool', {
      configurable: true,
      value: {
        shortsList: vi.fn(async () => ({ ok: true, value: [] })),
        getAssetPlaybackUrl: vi.fn(async ({ assetId }: { readonly assetId: string }) => ({
          ok: true,
          value: { url: `asset://${assetId}` }
        }))
      }
    });
    const paused: HTMLVideoElement[] = [];
    const pause = vi.fn(function (this: HTMLVideoElement) { paused.push(this); });
    Object.defineProperty(HTMLMediaElement.prototype, 'pause', { configurable: true, writable: true, value: pause });

    const props = {
      editor,
      mode: 'shortStudio' as const,
      active: true,
      onOpenResult: vi.fn(),
      onOpenGenerationSettings: vi.fn()
    };
    await act(async () => root.render(createElement(ProductionStudio, props)));
    await flush();
    const sourceVideo = host.querySelector<HTMLVideoElement>('.production-studio__source video');
    expect(sourceVideo).not.toBeNull();

    const selects = host.querySelectorAll<HTMLSelectElement>('select');
    await act(async () => {
      selects[1]!.value = 'reference-video';
      selects[1]!.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await flush();
    const referenceVideo = host.querySelector<HTMLVideoElement>('video.production-studio__reference');
    expect(referenceVideo).not.toBeNull();

    const draft = host.querySelector<HTMLTextAreaElement>('textarea')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(draft, 'Keep this hook draft');
      draft.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(pause).not.toHaveBeenCalled();

    await act(async () => root.render(createElement(ProductionStudio, { ...props, active: false })));
    expect(paused).toContain(sourceVideo);
    expect(paused).toContain(referenceVideo);
    expect(host.querySelector<HTMLTextAreaElement>('textarea')?.value).toBe('Keep this hook draft');
  });
});

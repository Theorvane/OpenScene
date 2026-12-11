// @vitest-environment jsdom
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

type CompactInspectorHostState = {
  readonly inspectorInRightSidebar: boolean;
  readonly toggleCompactInspector: () => void;
};

vi.mock('../src/renderer/src/AgentChatContext', () => ({
  AgentChatProvider: ({ children }: { children: ReactNode }) => children,
  useAgentChat: () => ({ isBusy: false, pendingApproval: null, input: '', setInput: vi.fn() })
}));
vi.mock('../src/renderer/src/AgentChatPanel', () => ({
  AgentChatPanel: () => createElement('div', null, 'Chat')
}));
vi.mock('../src/renderer/src/LlmProviderContext', () => ({
  useLlmModel: () => ({ credentialStatus: {}, accountRevision: 0 })
}));
vi.mock('../src/renderer/src/ChatGptAuthContext', () => ({
  useChatGptAuth: () => ({ isConnected: false })
}));
vi.mock('../src/renderer/src/editor/AssetBin', () => ({
  AssetBin: () => createElement('div', { 'data-testid': 'asset-bin' }, 'Assets')
}));
vi.mock('../src/renderer/src/editor/TitleToolPanel', () => ({
  TitleToolPanel: () => createElement('div', { 'data-testid': 'title-tool' }, 'Subtitles')
}));
vi.mock('../src/renderer/src/editor/EffectsToolPanel', () => ({
  EffectsToolPanel: () => createElement('div', { 'data-testid': 'effects-tool' }, 'Effects')
}));
vi.mock('../src/renderer/src/editor/ExportPanel', () => ({
  ExportPanel: () => null
}));

const hostPath = '../src/renderer/src/editor/compactInspectorHost';
const { isCompactInspectorLayout, useCompactInspectorHost } = await import(hostPath);
const shellPath = '../src/renderer/src/AppShell';
const { AppShell } = await import(shellPath);

const originalResizeObserver = globalThis.ResizeObserver;
const originalInnerWidth = window.innerWidth;

function installResizeObserverHarness(): {
  emitWidth: (width: number) => void;
} {
  let callback: ResizeObserverCallback | null = null;
  let observedElement: Element | null = null;

  class MockResizeObserver implements ResizeObserver {
    constructor(cb: ResizeObserverCallback) {
      callback = cb;
    }
    observe(target: Element): void {
      observedElement = target;
    }
    unobserve(): void {}
    disconnect(): void {}
  }

  Object.assign(globalThis, { ResizeObserver: MockResizeObserver });

  return {
    emitWidth(width: number): void {
      if (!callback || !observedElement) return;
      callback(
        [{ target: observedElement, contentRect: { width } as DOMRectReadOnly } as ResizeObserverEntry],
        {} as ResizeObserver
      );
    }
  };
}

function setWindowWidth(width: number): void {
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: width });
}

afterEach(() => {
  Object.assign(globalThis, { ResizeObserver: originalResizeObserver });
  setWindowWidth(originalInnerWidth);
  window.localStorage.clear();
});

describe('compact inspector in right resource sidebar', () => {
  it('classifies compact inspector layout from workspace and window widths', () => {
    expect(isCompactInspectorLayout(0, 1024)).toBe(false);
    expect(isCompactInspectorLayout(900, 1600)).toBe(true);
    expect(isCompactInspectorLayout(1100, 1600)).toBe(true);
    expect(isCompactInspectorLayout(1110, 1120)).toBe(true);
    expect(isCompactInspectorLayout(1200, 1600)).toBe(false);
  });

  it('moves Properties into the right sidebar tab when compact and returns to wide layout cleanly', async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    setWindowWidth(1600);
    const harness = installResizeObserverHarness();

    const latestHost: { current: CompactInspectorHostState | null } = { current: null };
    function HostProbe() {
      latestHost.current = useCompactInspectorHost();
      return createElement('div', { 'data-testid': 'probe' }, String(latestHost.current?.inspectorInRightSidebar));
    }

    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const editor = {
      project: null,
      projects: [],
      selectedAsset: null,
      selectedClip: null,
      activePlaybackClip: null,
      cutAtPlayhead: null,
      transitionAtPlayhead: null,
      playheadMs: 0,
      isBusy: false,
      hasUnsavedTimeline: false,
      saveTimeline: vi.fn(async () => true)
    } as any;
    const baseProps = {
      activePage: { id: 'edit', chromeLabel: 'Editor' } as any,
      hasActiveProject: true,
      onPageChange: vi.fn(),
      activeProjectContext: null,
      exportEditor: editor
    };

    try {
      await act(async () => root.render(createElement(AppShell, baseProps, createElement(HostProbe))));

      await act(async () => harness.emitWidth(1280));
      expect(host.querySelector('.desktop-shell')?.getAttribute('data-compact-inspector')).toBe('false');
      expect(host.querySelectorAll('.desktop-shell__chrome-trailing [role="tab"]')).toHaveLength(4);
      expect(host.querySelector('#editor-tool-tab-properties')).toBeNull();
      expect(latestHost.current?.inspectorInRightSidebar).toBe(false);

      await act(async () => harness.emitWidth(880));
      expect(host.querySelector('.desktop-shell')?.getAttribute('data-compact-inspector')).toBe('true');
      expect(host.querySelectorAll('.desktop-shell__chrome-trailing [role="tab"]')).toHaveLength(5);
      const propertiesTab = host.querySelector<HTMLButtonElement>('#editor-tool-tab-properties');
      expect(propertiesTab).not.toBeNull();
      expect(latestHost.current?.inspectorInRightSidebar).toBe(true);

      await act(async () => propertiesTab!.click());
      expect(propertiesTab!.getAttribute('aria-selected')).toBe('true');
      expect(host.querySelector('#desktop-resource-sidebar .inspector-panel')).not.toBeNull();
      expect(host.querySelector('#desktop-resource-sidebar #inspector-title')?.textContent).toBe('Properties');

      // Toggle from TimelineEditor closes the sidebar when already on Properties, then re-opens to Properties.
      await act(async () => latestHost.current!.toggleCompactInspector());
      expect(host.querySelector('#desktop-resource-sidebar')?.hasAttribute('hidden')).toBe(true);
      await act(async () => latestHost.current!.toggleCompactInspector());
      expect(host.querySelector('#desktop-resource-sidebar')?.hasAttribute('hidden')).toBe(false);
      expect(host.querySelector('#desktop-resource-sidebar .inspector-panel')).not.toBeNull();

      // Leaving precision mode or widening restores a resource tab and removes the compact Properties tab.
      await act(async () => root.render(createElement(AppShell, { ...baseProps, nodeEditor: true }, createElement(HostProbe))));
      expect(host.querySelector('#editor-tool-tab-properties')).toBeNull();
      expect(host.querySelector('#desktop-resource-sidebar [data-testid="asset-bin"]')).not.toBeNull();

      await act(async () => root.render(createElement(AppShell, baseProps, createElement(HostProbe))));
      await act(async () => harness.emitWidth(1320));
      expect(host.querySelector('.desktop-shell')?.getAttribute('data-compact-inspector')).toBe('false');
      expect(host.querySelector('#editor-tool-tab-properties')).toBeNull();
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });
});

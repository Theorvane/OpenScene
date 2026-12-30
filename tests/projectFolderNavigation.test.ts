// @vitest-environment jsdom
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
const fixture = vi.hoisted(() => {
  const open = vi.fn();
  return {
    open,
    editor: {
      project: null,
      projects: [],
      hasUnsavedTimeline: false,
      isBusy: false,
      statusMessage: { tone: 'neutral' as const, text: '' },
      openProjectFolder: open
    }
  };
});
vi.mock('../src/renderer/src/editor/useTimelineEditor', () => ({ useTimelineEditor: () => fixture.editor }));
vi.mock('../src/renderer/src/AppShell', () => ({
  AppShell: ({ children, onPageChange }: { readonly children: ReactNode; readonly onPageChange: (page: string) => void }) =>
    createElement('div', {},
      createElement('button', { onClick: () => onPageChange('projects') }, 'Open home'),
      createElement('button', { onClick: () => onPageChange('settings') }, 'Open settings'),
      children)
}));
vi.mock('../src/renderer/src/editor/TimelineEditor', () => ({ TimelineEditor: () => null }));
vi.mock('../src/renderer/src/SettingsWorkspace', () => ({ SettingsWorkspace: () => null }));
vi.mock('../src/renderer/src/FirstRunOnboarding', () => ({ FirstRunOnboarding: () => null }));
vi.mock('../src/renderer/src/ProjectSettingsDialog', () => ({ ProjectSettingsDialog: () => null }));

const appPath = '../src/renderer/src/App';
const { App } = await import(appPath);

it('opens the project picker only from the explicit action and ignores a second click while it is pending', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  let finish!: (value: boolean) => void;
  fixture.open.mockReturnValue(new Promise(resolve => { finish = resolve; }));
  const host = document.createElement('div'); const root = createRoot(host);
  try {
    await act(async () => root.render(createElement(App)));
    await act(async () => host.querySelectorAll('button')[0]!.click());
    await act(async () => host.querySelectorAll('button')[1]!.click());
    expect(fixture.open).not.toHaveBeenCalled();

    const openFolder = host.querySelector<HTMLButtonElement>('[data-testid="open-project-folder"]')!;
    act(() => { openFolder.click(); openFolder.click(); });
    expect(fixture.open).toHaveBeenCalledOnce();
  } finally { await act(async () => { finish(false); }); act(() => root.unmount()); host.remove(); }
});

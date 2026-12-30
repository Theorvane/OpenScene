// @vitest-environment jsdom
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { APP_PAGE_STORAGE_KEY } from '../src/renderer/src/appPages';
const fixture = vi.hoisted(() => {
  const openProjectFolder = vi.fn(async () => false);
  return {
    openProjectFolder,
    editor: {
      project: null,
      projects: [],
      hasUnsavedTimeline: false,
      isBusy: false,
      statusMessage: { tone: 'neutral' as const, text: '' },
      openProjectFolder
    }
  };
});
vi.mock('../src/renderer/src/editor/useTimelineEditor', () => ({ useTimelineEditor: () => fixture.editor }));
vi.mock('../src/renderer/src/AppShell', () => ({
  AppShell: ({ activePage, onPageChange, children }: { readonly activePage: { readonly id: string }; readonly onPageChange: (page: string) => void; readonly children: ReactNode }) =>
    createElement('div', {},
      createElement('span', { 'data-testid': 'active-page' }, activePage.id),
      createElement('button', { onClick: () => onPageChange('edit') }, 'Go edit'),
      createElement('button', { onClick: () => onPageChange('publish') }, 'Go publish'),
      children)
}));
vi.mock('../src/renderer/src/editor/TimelineEditor', () => ({ TimelineEditor: () => createElement('div', { 'data-testid': 'natural-intake' }) }));
vi.mock('../src/renderer/src/SettingsWorkspace', () => ({ SettingsWorkspace: () => null }));
vi.mock('../src/renderer/src/FirstRunOnboarding', () => ({ FirstRunOnboarding: () => null }));
vi.mock('../src/renderer/src/ProjectSettingsDialog', () => ({ ProjectSettingsDialog: () => null }));

const appPath = '../src/renderer/src/App';
const { App } = await import(appPath);

let cleanup: (() => void) | null = null;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  window.localStorage.clear();
  fixture.openProjectFolder.mockClear();
});

afterEach(() => {
  cleanup?.();
  cleanup = null;
});

it('opens on Home / Projects without a project and never launches the folder picker implicitly', async () => {
  const container = document.createElement('div'); const root = createRoot(container);
  cleanup = () => { act(() => root.unmount()); container.remove(); };
  await act(async () => root.render(createElement(App)));

  expect(container.querySelector('[data-testid="active-page"]')?.textContent).toBe('projects');
  expect(container.querySelector('#app-page-panel-projects')?.hasAttribute('hidden')).toBe(false);
  expect(container.querySelector('#app-page-panel-projects')?.textContent).toContain('Home / Projects');
  expect(container.querySelector('#app-page-panel-projects')?.textContent).toContain('Open project folder');
  expect(container.querySelector('[data-testid="natural-intake"]')?.closest('[hidden]')).not.toBeNull();
  expect(fixture.openProjectFolder).not.toHaveBeenCalled();

  await act(async () => container.querySelectorAll('button')[0]!.click());
  expect(container.querySelector('[data-testid="active-page"]')?.textContent).toBe('edit');
  expect(container.querySelector('[data-testid="natural-intake"]')?.closest('[hidden]')).toBeNull();
  expect(fixture.openProjectFolder).not.toHaveBeenCalled();
});

it('restores the last active rail and shows an honest empty state for unbuilt rails', async () => {
  window.localStorage.setItem(APP_PAGE_STORAGE_KEY, 'publish');
  const container = document.createElement('div'); const root = createRoot(container);
  cleanup = () => { act(() => root.unmount()); container.remove(); };
  await act(async () => root.render(createElement(App)));

  expect(container.querySelector('[data-testid="active-page"]')?.textContent).toBe('publish');
  const publish = container.querySelector('#app-page-panel-publish');
  expect(publish?.hasAttribute('hidden')).toBe(false);
  expect(publish?.textContent).toContain('Coming soon');
  expect(publish?.textContent).toContain('Queue/Calendar, Composer, and History/Drafts');
  expect(publish?.querySelector('button')).toBeNull();
});

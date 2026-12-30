// @vitest-environment jsdom
import { act, createElement, type ComponentType, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const fixture = vi.hoisted(() => ({
  editor: {
    project: null,
    projects: [],
    hasUnsavedTimeline: false,
    isBusy: false,
    isSavingTimeline: false,
    statusMessage: { tone: 'neutral' as const, text: '' },
    contentRevision: 0,
    contentFingerprint: null as string | null,
    openProject: vi.fn(async () => true),
    openProjectFolder: vi.fn(async () => true),
    saveTimeline: vi.fn(async () => true),
    createEditVersion: vi.fn(async () => null),
    deleteCurrentProject: vi.fn(async () => true),
    refreshProjects: vi.fn(async () => {}),
    renameProject: vi.fn(async () => true),
    createProject: vi.fn(async () => true),
    closeProject: vi.fn(),
    prepareProjectNavigation: vi.fn()
  }
}));

vi.mock('../src/renderer/src/editor/useTimelineEditor', () => ({ useTimelineEditor: () => fixture.editor }));
vi.mock('../src/renderer/src/AppShell', () => ({
  AppShell: ({ activePage, onPageChange, sidebar, children }: {
    readonly activePage: { readonly id: string };
    readonly onPageChange: (pageId: string) => void;
    readonly sidebar?: ReactNode;
    readonly children: ReactNode;
  }) => createElement('div', {},
    createElement('span', { 'data-testid': 'active-page' }, activePage.id),
    createElement('button', { 'data-testid': 'go-projects', onClick: () => onPageChange('projects') }, 'Home'),
    createElement('button', { 'data-testid': 'go-edit', onClick: () => onPageChange('edit') }, 'Edit'),
    sidebar,
    children)
}));
vi.mock('../src/renderer/src/ProductionStudio', () => ({
  ProductionStudio: ({ mode, active = true }: { readonly mode: string; readonly active?: boolean }) =>
    createElement('textarea', { 'data-testid': 'production-draft', 'data-mode': mode, 'data-active': String(active), defaultValue: '' })
}));
vi.mock('../src/renderer/src/ProjectSidebar', () => ({ ProjectSidebar: () => null }));
vi.mock('../src/renderer/src/ProjectCover', () => ({ ProjectCover: () => null }));
vi.mock('../src/renderer/src/editor/TimelineEditor', () => ({ TimelineEditor: () => null }));
vi.mock('../src/renderer/src/SettingsWorkspace', () => ({ SettingsWorkspace: () => null }));
vi.mock('../src/renderer/src/FirstRunOnboarding', () => ({ FirstRunOnboarding: () => null }));

const appPath = '../src/renderer/src/App';
const { App } = await import(appPath) as { readonly App: ComponentType };

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  window.localStorage.clear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

it('keeps typed Shorts draft text when leaving Edit for Home and returning', async () => {
  await act(async () => root.render(createElement(App)));
  const shortsMode = host.querySelector<HTMLButtonElement>('.desktop-workspace-menu__group:nth-child(2) > button');
  expect(shortsMode).not.toBeNull();
  await act(async () => shortsMode!.click());
  expect(host.querySelector('[data-testid="active-page"]')?.textContent).toBe('edit');

  const draft = host.querySelector<HTMLTextAreaElement>('[data-testid="production-draft"]');
  expect(draft).not.toBeNull();
  expect(draft!.getAttribute('data-mode')).toBe('shortStudio');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(draft, 'My typed Shorts script');
    draft!.dispatchEvent(new Event('input', { bubbles: true }));
    draft!.dispatchEvent(new Event('change', { bubbles: true }));
  });

  await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="go-projects"]')!.click());
  expect(host.querySelector('[data-testid="active-page"]')?.textContent).toBe('projects');
  const hiddenDraft = host.querySelector<HTMLTextAreaElement>('[data-testid="production-draft"]');
  expect(hiddenDraft).toBe(draft);
  expect(hiddenDraft?.closest('[hidden]')).not.toBeNull();
  expect(hiddenDraft?.getAttribute('data-active')).toBe('false');

  await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="go-edit"]')!.click());
  expect(host.querySelector('[data-testid="active-page"]')?.textContent).toBe('edit');
  const visibleDraft = host.querySelector<HTMLTextAreaElement>('[data-testid="production-draft"]');
  expect(visibleDraft).toBe(draft);
  expect(visibleDraft?.value).toBe('My typed Shorts script');
  expect(visibleDraft?.getAttribute('data-active')).toBe('true');
});

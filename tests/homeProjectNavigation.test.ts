// @vitest-environment jsdom
import { act, createElement, type ComponentType, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fixture = vi.hoisted(() => {
  const calls: string[] = [];
  const projectA = { id: 'project-a', name: 'Project A', assets: [], timeline: { tracks: [] } };
  const projectB = { id: 'project-b', name: 'Project B', assets: [], timeline: { tracks: [] } };
  const editor = {
    project: null as typeof projectA | typeof projectB | null,
    projects: [] as Array<{ readonly id: string; readonly name: string; readonly updatedAt: string }>,
    hasUnsavedTimeline: false,
    isBusy: false,
    isSavingTimeline: false,
    statusMessage: { tone: 'neutral' as 'neutral' | 'success' | 'warning' | 'danger', text: '' },
    contentRevision: 0,
    contentFingerprint: null as string | null,
    saveTimeline: vi.fn(async () => true),
    openProject: vi.fn(async (id: string) => { editor.project = id === projectB.id ? projectB : projectA; return true; }),
    openProjectFolder: vi.fn(async () => { editor.project = projectA; return true; }),
    deleteCurrentProject: vi.fn(async () => true),
    refreshProjects: vi.fn(async () => {}),
    renameProject: vi.fn(async () => true),
    createProject: vi.fn(async () => true),
    closeProject: vi.fn(),
    createEditVersion: vi.fn(async () => null),
    prepareProjectNavigation: vi.fn()
  };
  return { calls, editor, projectA, projectB };
});

vi.mock('../src/renderer/src/editor/useTimelineEditor', () => ({ useTimelineEditor: () => fixture.editor }));
vi.mock('../src/renderer/src/AppShell', () => ({
  AppShell: ({ activePage, onPageChange, children }: {
    readonly activePage: { readonly id: string };
    readonly onPageChange: (pageId: string) => void;
    readonly children: ReactNode;
  }) => createElement('div', {},
    createElement('span', { 'data-testid': 'active-page' }, activePage.id),
    createElement('button', { 'data-testid': 'go-projects', onClick: () => onPageChange('projects') }, 'Home'),
    createElement('button', { 'data-testid': 'go-edit', onClick: () => onPageChange('edit') }, 'Edit'),
    children)
}));
vi.mock('../src/renderer/src/ProjectCover', () => ({ ProjectCover: () => null }));
vi.mock('../src/renderer/src/editor/TimelineEditor', () => ({ TimelineEditor: () => null }));
vi.mock('../src/renderer/src/SettingsWorkspace', () => ({ SettingsWorkspace: () => null }));
vi.mock('../src/renderer/src/FirstRunOnboarding', () => ({ FirstRunOnboarding: () => null }));
vi.mock('../src/renderer/src/ProjectSettingsDialog', () => ({ ProjectSettingsDialog: () => null }));

const appPath = '../src/renderer/src/App';
const { App: AppComponent } = await import(appPath) as { readonly App: ComponentType };

let root: Root;
let host: HTMLDivElement;

async function mountApp(): Promise<HTMLDivElement> {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(createElement(AppComponent)));
  return host;
}

function projectButton(name: string): HTMLButtonElement {
  const button = [...host.querySelectorAll<HTMLButtonElement>('.projects-home__project')]
    .find(item => item.textContent?.includes(name));
  expect(button, `Missing project ${name}`).toBeDefined();
  return button!;
}

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  window.localStorage.clear();
  fixture.calls.length = 0;
  fixture.editor.project = null;
  fixture.editor.projects = [
    { id: fixture.projectA.id, name: fixture.projectA.name, updatedAt: '2026-12-30T00:00:00.000Z' },
    { id: fixture.projectB.id, name: fixture.projectB.name, updatedAt: '2026-12-30T00:00:00.000Z' }
  ];
  fixture.editor.hasUnsavedTimeline = false;
  fixture.editor.statusMessage = { tone: 'neutral', text: '' };
  fixture.editor.saveTimeline.mockReset().mockImplementation(async () => true);
  fixture.editor.openProject.mockReset().mockImplementation(async (id: string) => {
    fixture.editor.project = id === fixture.projectB.id ? fixture.projectB : fixture.projectA;
    return true;
  });
  fixture.editor.openProjectFolder.mockReset().mockImplementation(async () => {
    fixture.editor.project = fixture.projectA;
    return true;
  });
  Object.defineProperty(window, 'videoTool', {
    configurable: true,
    value: { agentChatHistoryList: vi.fn(async () => ({ ok: true, value: [] })) }
  });
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

async function flush(): Promise<void> {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}

describe('Home / Projects wiring and unsaved switch guards', () => {
  it('mounts Home / Projects without a project and never opens the folder picker on navigation', async () => {
    await mountApp();
    await flush();
    expect(host.querySelector('[data-testid="active-page"]')?.textContent).toBe('projects');
    expect(host.querySelector('#app-page-panel-projects')?.hasAttribute('hidden')).toBe(false);
    expect(host.querySelector('[data-testid="open-project-folder"]')?.textContent).toContain('Open project folder');
    expect(host.querySelectorAll('.projects-home__project')).toHaveLength(2);
    expect(fixture.editor.openProjectFolder).not.toHaveBeenCalled();

    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="go-edit"]')!.click());
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="go-projects"]')!.click());
    expect(fixture.editor.openProjectFolder).not.toHaveBeenCalled();
    expect(host.querySelector('[data-testid="active-page"]')?.textContent).toBe('projects');
  });

  it('aborts switching projects when saving unsaved edits fails and preserves the current project', async () => {
    fixture.editor.project = fixture.projectA;
    fixture.editor.hasUnsavedTimeline = true;
    fixture.editor.saveTimeline.mockImplementationOnce(async () => {
      fixture.calls.push('save-failed');
      return false;
    });
    await mountApp();
    await act(async () => projectButton('Project B').click());
    await flush();

    expect(fixture.calls).toEqual(['save-failed']);
    expect(fixture.editor.openProject).not.toHaveBeenCalled();
    expect(fixture.editor.project).toBe(fixture.projectA);
    expect(fixture.editor.hasUnsavedTimeline).toBe(true);
    expect(host.querySelector('[data-testid="active-page"]')?.textContent).toBe('projects');
  });

  it('saves before opening another project and enters Edit after a successful switch', async () => {
    fixture.editor.project = fixture.projectA;
    fixture.editor.hasUnsavedTimeline = true;
    fixture.editor.saveTimeline.mockImplementationOnce(async () => {
      fixture.calls.push('save');
      return true;
    });
    fixture.editor.openProject.mockImplementationOnce(async (id: string) => {
      fixture.calls.push(`open:${id}`);
      fixture.editor.project = fixture.projectB;
      return true;
    });
    await mountApp();
    await act(async () => projectButton('Project B').click());
    await flush();

    expect(fixture.calls).toEqual(['save', `open:${fixture.projectB.id}`]);
    expect(fixture.editor.project).toBe(fixture.projectB);
    expect(host.querySelector('[data-testid="active-page"]')?.textContent).toBe('edit');
  });

  it('keeps unsaved edits when the already-open project is selected from Home', async () => {
    fixture.editor.project = fixture.projectA;
    fixture.editor.hasUnsavedTimeline = true;
    await mountApp();
    await act(async () => projectButton('Project A').click());
    await flush();

    expect(fixture.editor.saveTimeline).not.toHaveBeenCalled();
    expect(fixture.editor.openProject).not.toHaveBeenCalled();
    expect(fixture.editor.hasUnsavedTimeline).toBe(true);
    expect(host.querySelector('[data-testid="active-page"]')?.textContent).toBe('edit');
  });

  it('aborts opening saved chat history when saving unsaved edits fails', async () => {
    fixture.editor.project = fixture.projectA;
    fixture.editor.hasUnsavedTimeline = true;
    fixture.editor.saveTimeline.mockImplementationOnce(async () => false);
    const getConversation = vi.fn(async () => ({ ok: true, value: null }));
    Object.defineProperty(window, 'videoTool', {
      configurable: true,
      value: {
        agentChatHistoryList: vi.fn(async () => ({
          ok: true,
          value: [{
            projectId: fixture.projectB.id,
            projectName: 'Project B',
            conversationId: 'saved-chat',
            title: 'Saved chat',
            updatedAt: '2026-12-30T01:00:00.000Z',
            messageCount: 1
          }]
        })),
        agentChatHistoryGet: getConversation
      }
    });
    await mountApp();
    await flush();
    await act(async () => host.querySelector<HTMLButtonElement>('.projects-home__chat')!.click());
    await flush();

    expect(fixture.editor.saveTimeline).toHaveBeenCalledTimes(1);
    expect(fixture.editor.openProject).not.toHaveBeenCalled();
    expect(getConversation).not.toHaveBeenCalled();
    expect(fixture.editor.project).toBe(fixture.projectA);
    expect(host.querySelector('[data-testid="active-page"]')?.textContent).toBe('projects');
  });

  it('aborts explicit Open project folder on save failure and opens it once otherwise', async () => {
    fixture.editor.project = fixture.projectA;
    fixture.editor.hasUnsavedTimeline = true;
    fixture.editor.saveTimeline.mockImplementationOnce(async () => false);
    await mountApp();

    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="open-project-folder"]')!.click());
    await flush();
    expect(fixture.editor.saveTimeline).toHaveBeenCalledTimes(1);
    expect(fixture.editor.openProjectFolder).not.toHaveBeenCalled();
    expect(fixture.editor.project).toBe(fixture.projectA);
    expect(host.querySelector('[data-testid="active-page"]')?.textContent).toBe('projects');

    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="open-project-folder"]')!.click());
    await flush();
    expect(fixture.editor.saveTimeline).toHaveBeenCalledTimes(2);
    expect(fixture.editor.openProjectFolder).toHaveBeenCalledOnce();
    expect(fixture.editor.openProjectFolder).toHaveBeenCalledWith('editing');
    expect(host.querySelector('[data-testid="active-page"]')?.textContent).toBe('edit');
  });
});

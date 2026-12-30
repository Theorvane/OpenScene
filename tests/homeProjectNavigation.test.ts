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
    projects: [] as Array<{
      readonly id: string;
      readonly name: string;
      readonly updatedAt: string;
      readonly storage?: 'internal' | 'external';
      readonly folderName?: string;
    }>,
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
    prepareProjectNavigation: vi.fn(() => ({
      isCurrent: () => true,
      openProject: async (id: string, isActive: () => boolean) => {
        if (!isActive()) return false;
        return await editor.openProject(id);
      }
    }))
  };
  return { calls, editor, projectA, projectB };
});

type Bridge = {
  agentChatHistoryList: ReturnType<typeof vi.fn>;
  agentChatHistoryGet: ReturnType<typeof vi.fn>;
  agentChatHistoryDelete: ReturnType<typeof vi.fn>;
  deleteProject: ReturnType<typeof vi.fn>;
};

let bridge: Bridge;

vi.mock('../src/renderer/src/editor/useTimelineEditor', () => ({ useTimelineEditor: () => fixture.editor }));
vi.mock('../src/renderer/src/AppShell', () => ({
  AppShell: ({ activePage, onPageChange, onChatLockChange, chatRestoreRequest, inlineAgentChat, children }: {
    readonly activePage: { readonly id: string };
    readonly onPageChange: (pageId: string) => void;
    readonly onChatLockChange?: (locked: boolean) => void;
    readonly chatRestoreRequest?: { readonly conversationId: string } | null;
    readonly inlineAgentChat?: boolean;
    readonly children: ReactNode;
  }) => createElement('div', {},
    createElement('span', { 'data-testid': 'active-page' }, activePage.id),
    createElement('span', { 'data-testid': 'chat-restore' }, chatRestoreRequest?.conversationId ?? ''),
    createElement('span', { 'data-testid': 'inline-chat' }, String(inlineAgentChat === true)),
    createElement('button', { 'data-testid': 'go-projects', onClick: () => onPageChange('projects') }, 'Home'),
    createElement('button', { 'data-testid': 'go-edit', onClick: () => onPageChange('edit') }, 'Edit'),
    createElement('button', { 'data-testid': 'lock-chat', onClick: () => onChatLockChange?.(true) }, 'Lock chat'),
    createElement('button', { 'data-testid': 'unlock-chat', onClick: () => onChatLockChange?.(false) }, 'Unlock chat'),
    children)
}));
vi.mock('../src/renderer/src/ProjectCover', () => ({ ProjectCover: () => null }));
vi.mock('../src/renderer/src/editor/TimelineEditor', () => ({
  TimelineEditor: ({ onEditorViewChange }: { readonly onEditorViewChange?: (view: 'timeline' | 'canvas' | 'shorts') => void }) =>
    createElement('div', {},
      createElement('button', { 'data-testid': 'set-timeline', onClick: () => onEditorViewChange?.('timeline') }, 'Timeline'),
      createElement('button', { 'data-testid': 'set-canvas', onClick: () => onEditorViewChange?.('canvas') }, 'Canvas'))
}));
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

function chatButton(title: string): HTMLButtonElement {
  const button = [...host.querySelectorAll<HTMLButtonElement>('.projects-home__chat')]
    .find(item => item.textContent?.includes(title));
  expect(button, `Missing chat ${title}`).toBeDefined();
  return button!;
}

function removeButtonFor(name: string): HTMLButtonElement {
  const row = [...host.querySelectorAll<HTMLElement>('.projects-home__row')]
    .find(item => item.querySelector('.projects-home__project-name')?.textContent === name);
  const button = row?.querySelector<HTMLButtonElement>('.projects-home__row-remove');
  expect(button, `Missing remove button for ${name}`).toBeDefined();
  return button!;
}

function dialogButton(dialog: Element, label: string): HTMLButtonElement {
  const button = [...dialog.querySelectorAll<HTMLButtonElement>('button')]
    .find(item => item.textContent?.trim() === label);
  expect(button, `Missing dialog button ${label}`).toBeDefined();
  return button!;
}

function chatEntry(projectId: string, conversationId: string, title: string) {
  return {
    projectId,
    projectName: projectId === fixture.projectB.id ? 'Project B' : 'Project A',
    conversationId,
    title,
    updatedAt: '2026-12-30T01:00:00.000Z',
    messageCount: 1
  };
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
  fixture.editor.deleteCurrentProject.mockReset().mockResolvedValue(true);
  fixture.editor.refreshProjects.mockReset().mockResolvedValue(undefined);
  bridge = {
    agentChatHistoryList: vi.fn(async () => ({ ok: true, value: [] })),
    agentChatHistoryGet: vi.fn(async () => ({ ok: true, value: null })),
    agentChatHistoryDelete: vi.fn(async () => ({ ok: true, value: true })),
    deleteProject: vi.fn(async () => ({ ok: true, value: { deleted: true } }))
  };
  Object.defineProperty(window, 'videoTool', { configurable: true, value: bridge });
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  document.body.querySelectorAll('[role="dialog"]').forEach(element => element.remove());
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

  it('blocks Home project and chat mutations while chat is busy or awaiting approval but leaves rail navigation available', async () => {
    bridge.agentChatHistoryList.mockResolvedValue({
      ok: true,
      value: [chatEntry(fixture.projectA.id, 'conv-a', 'Saved chat')]
    });
    await mountApp();
    await flush();

    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="lock-chat"]')!.click());
    await flush();
    expect(projectButton('Project B').disabled).toBe(true);
    expect(host.querySelector<HTMLButtonElement>('[data-testid="open-project-folder"]')!.disabled).toBe(true);
    expect(chatButton('Saved chat').disabled).toBe(true);
    expect(removeButtonFor('Project A').disabled).toBe(true);

    await act(async () => projectButton('Project B').click());
    await act(async () => chatButton('Saved chat').click());
    await flush();
    expect(fixture.editor.openProject).not.toHaveBeenCalled();
    expect(bridge.agentChatHistoryGet).not.toHaveBeenCalled();

    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="go-edit"]')!.click());
    expect(host.querySelector('[data-testid="active-page"]')?.textContent).toBe('edit');
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="go-projects"]')!.click());
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="unlock-chat"]')!.click());
    await flush();
    expect(projectButton('Project B').disabled).toBe(false);
  });

  it('aborts opening saved chat history when saving unsaved edits fails', async () => {
    fixture.editor.project = fixture.projectA;
    fixture.editor.hasUnsavedTimeline = true;
    fixture.editor.saveTimeline.mockImplementationOnce(async () => false);
    Object.defineProperty(window, 'videoTool', {
      configurable: true,
      value: {
        agentChatHistoryList: vi.fn(async () => ({ ok: true, value: [chatEntry(fixture.projectB.id, 'saved-chat', 'Saved chat')] })),
        agentChatHistoryGet: vi.fn(async () => ({ ok: true, value: null }))
      }
    });
    await mountApp();
    await flush();
    await act(async () => chatButton('Saved chat').click());
    await flush();

    expect(fixture.editor.saveTimeline).toHaveBeenCalledTimes(1);
    expect(fixture.editor.openProject).not.toHaveBeenCalled();
    expect(host.querySelector('[data-testid="active-page"]')?.textContent).toBe('projects');
  });

  it('ignores a slow saved-chat restore that resolves after another project opens', async () => {
    fixture.editor.project = fixture.projectA;
    bridge.agentChatHistoryList.mockResolvedValue({
      ok: true,
      value: [chatEntry(fixture.projectA.id, 'conv-a', 'Slow chat')]
    });
    let finishRead!: (value: unknown) => void;
    const slowRead = new Promise(resolve => { finishRead = resolve; });
    bridge.agentChatHistoryGet.mockReturnValue(slowRead);
    await mountApp();
    await flush();

    await act(async () => chatButton('Slow chat').click());
    await flush();
    expect(bridge.agentChatHistoryGet).toHaveBeenCalledTimes(1);

    await act(async () => projectButton('Project B').click());
    await flush();
    expect(fixture.editor.openProject).toHaveBeenCalledWith(fixture.projectB.id);
    expect(host.querySelector('[data-testid="active-page"]')?.textContent).toBe('edit');

    await act(async () => {
      finishRead({ ok: true, value: { id: 'conv-a', title: 'Slow chat', createdAt: '2026-12-30T01:00:00.000Z', updatedAt: '2026-12-30T01:00:00.000Z', messages: [] } });
      await Promise.resolve();
    });
    await flush();
    expect(host.querySelector('[data-testid="chat-restore"]')?.textContent).toBe('');
  });

  it('keeps the newest saved-chat restore when an older same-project read resolves last', async () => {
    fixture.editor.project = fixture.projectA;
    bridge.agentChatHistoryList.mockResolvedValue({
      ok: true,
      value: [
        chatEntry(fixture.projectA.id, 'conv-old', 'Older chat'),
        chatEntry(fixture.projectA.id, 'conv-new', 'Newer chat')
      ]
    });
    let finishOld!: (value: unknown) => void;
    let finishNew!: (value: unknown) => void;
    bridge.agentChatHistoryGet.mockImplementation(({ conversationId }: { conversationId: string }) =>
      new Promise(resolve => {
        if (conversationId === 'conv-old') finishOld = resolve;
        else finishNew = resolve;
      })
    );
    await mountApp();
    await flush();

    await act(async () => chatButton('Older chat').click());
    await act(async () => chatButton('Newer chat').click());
    await flush();
    expect(bridge.agentChatHistoryGet).toHaveBeenCalledTimes(2);

    await act(async () => {
      finishNew({ ok: true, value: { id: 'conv-new', title: 'Newer chat', createdAt: '2026-12-30T01:00:00.000Z', updatedAt: '2026-12-30T01:00:00.000Z', messages: [] } });
      await Promise.resolve();
    });
    await flush();
    expect(host.querySelector('[data-testid="chat-restore"]')?.textContent).toBe('conv-new');

    await act(async () => {
      finishOld({ ok: true, value: { id: 'conv-old', title: 'Older chat', createdAt: '2026-12-30T01:00:00.000Z', updatedAt: '2026-12-30T01:00:00.000Z', messages: [] } });
      await Promise.resolve();
    });
    await flush();
    expect(host.querySelector('[data-testid="chat-restore"]')?.textContent).toBe('conv-new');
  });

  it('opens a restored saved chat in the chat view and surfaces missing or failed reads without navigating', async () => {
    fixture.editor.project = fixture.projectA;
    bridge.agentChatHistoryList.mockResolvedValue({
      ok: true,
      value: [chatEntry(fixture.projectA.id, 'conv-a', 'Saved chat')]
    });
    bridge.agentChatHistoryGet
      .mockResolvedValueOnce({
        ok: true,
        value: { id: 'conv-a', title: 'Saved chat', createdAt: '2026-12-30T01:00:00.000Z', updatedAt: '2026-12-30T01:00:00.000Z', messages: [] }
      })
      .mockResolvedValueOnce({ ok: true, value: null })
      .mockResolvedValueOnce({ ok: false, error: { code: 'READ_FAILED', message: 'disk offline' } });
    await mountApp();
    await flush();

    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="set-timeline"]')!.click());
    expect(host.querySelector('[data-testid="inline-chat"]')?.textContent).toBe('false');
    await act(async () => chatButton('Saved chat').click());
    await flush();
    expect(host.querySelector('[data-testid="active-page"]')?.textContent).toBe('edit');
    expect(host.querySelector('[data-testid="inline-chat"]')?.textContent).toBe('true');
    expect(host.querySelector('[data-testid="chat-restore"]')?.textContent).toBe('conv-a');

    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="go-projects"]')!.click());
    await flush();
    await act(async () => chatButton('Saved chat').click());
    await flush();
    expect(host.querySelector('[data-testid="active-page"]')?.textContent).toBe('projects');
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('saved conversation was not found');

    await act(async () => chatButton('Saved chat').click());
    await flush();
    expect(host.querySelector('[data-testid="active-page"]')?.textContent).toBe('projects');
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('disk offline');
  });

  it('opens a saved chat for another project after reading it and switches to the chat view', async () => {
    fixture.editor.project = fixture.projectA;
    bridge.agentChatHistoryList.mockResolvedValue({
      ok: true,
      value: [chatEntry(fixture.projectB.id, 'conv-b', 'Project B chat')]
    });
    bridge.agentChatHistoryGet.mockResolvedValue({
      ok: true,
      value: { id: 'conv-b', title: 'Project B chat', createdAt: '2026-12-30T01:00:00.000Z', updatedAt: '2026-12-30T01:00:00.000Z', messages: [] }
    });
    await mountApp();
    await flush();
    await act(async () => chatButton('Project B chat').click());
    await flush();

    expect(fixture.editor.openProject).toHaveBeenCalledWith(fixture.projectB.id);
    expect(fixture.editor.project).toBe(fixture.projectB);
    expect(host.querySelector('[data-testid="active-page"]')?.textContent).toBe('edit');
    expect(host.querySelector('[data-testid="chat-restore"]')?.textContent).toBe('conv-b');
    expect(host.querySelector('[data-testid="inline-chat"]')?.textContent).toBe('true');
  });

  it('cancels a pending saved-chat restore when returning to Edit and editing the timeline', async () => {
    fixture.editor.project = fixture.projectA;
    bridge.agentChatHistoryList.mockResolvedValue({
      ok: true,
      value: [chatEntry(fixture.projectB.id, 'conv-b', 'Project B chat')]
    });
    let finishRead!: (value: unknown) => void;
    bridge.agentChatHistoryGet.mockReturnValue(new Promise(resolve => { finishRead = resolve; }));
    await mountApp();
    await flush();
    await act(async () => chatButton('Project B chat').click());
    await flush();
    expect(bridge.agentChatHistoryGet).toHaveBeenCalledTimes(1);

    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="go-edit"]')!.click());
    expect(host.querySelector('[data-testid="active-page"]')?.textContent).toBe('edit');
    fixture.editor.hasUnsavedTimeline = true;
    fixture.editor.statusMessage = { tone: 'neutral', text: 'edited on A' };

    await act(async () => {
      finishRead({ ok: true, value: { id: 'conv-b', title: 'Project B chat', createdAt: '2026-12-30T01:00:00.000Z', updatedAt: '2026-12-30T01:00:00.000Z', messages: [] } });
      await Promise.resolve();
    });
    await flush();
    expect(fixture.editor.openProject).not.toHaveBeenCalled();
    expect(fixture.editor.project).toBe(fixture.projectA);
    expect(fixture.editor.hasUnsavedTimeline).toBe(true);
    expect(host.querySelector('[data-testid="active-page"]')?.textContent).toBe('edit');
    expect(host.querySelector('[data-testid="chat-restore"]')?.textContent).toBe('');
  });

  it('cancels a pending saved-chat restore when the chat lock is acquired during a slow read', async () => {
    fixture.editor.project = fixture.projectA;
    bridge.agentChatHistoryList.mockResolvedValue({
      ok: true,
      value: [chatEntry(fixture.projectB.id, 'conv-b', 'Project B chat')]
    });
    let finishRead!: (value: unknown) => void;
    bridge.agentChatHistoryGet.mockReturnValue(new Promise(resolve => { finishRead = resolve; }));
    await mountApp();
    await flush();
    await act(async () => chatButton('Project B chat').click());
    await flush();

    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="lock-chat"]')!.click());
    await flush();
    await act(async () => {
      finishRead({ ok: true, value: { id: 'conv-b', title: 'Project B chat', createdAt: '2026-12-30T01:00:00.000Z', updatedAt: '2026-12-30T01:00:00.000Z', messages: [] } });
      await Promise.resolve();
    });
    await flush();
    expect(fixture.editor.openProject).not.toHaveBeenCalled();
    expect(fixture.editor.project).toBe(fixture.projectA);
    expect(host.querySelector('[data-testid="active-page"]')?.textContent).toBe('projects');
    expect(host.querySelector('[data-testid="chat-restore"]')?.textContent).toBe('');
  });

  it('shows an alert when the current saved-chat read rejects and ignores a stale rejection', async () => {
    fixture.editor.project = fixture.projectA;
    bridge.agentChatHistoryList.mockResolvedValue({
      ok: true,
      value: [chatEntry(fixture.projectA.id, 'conv-a', 'Saved chat')]
    });
    let rejectRead!: (reason: unknown) => void;
    bridge.agentChatHistoryGet.mockReturnValue(new Promise((_resolve, reject) => { rejectRead = reject; }));
    await mountApp();
    await flush();
    await act(async () => chatButton('Saved chat').click());
    await flush();

    await act(async () => {
      rejectRead(new Error('ipc failed'));
      await Promise.resolve();
    });
    await flush();
    expect(host.querySelector('[data-testid="active-page"]')?.textContent).toBe('projects');
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Could not load the saved conversation');

    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="go-edit"]')!.click());
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="go-projects"]')!.click());
    let rejectStale!: (reason: unknown) => void;
    bridge.agentChatHistoryGet.mockReturnValue(new Promise((_resolve, reject) => { rejectStale = reject; }));
    await act(async () => chatButton('Saved chat').click());
    await flush();
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="go-edit"]')!.click());
    await act(async () => {
      rejectStale(new Error('stale ipc failed'));
      await Promise.resolve();
    });
    await flush();
    expect(host.querySelector('[role="alert"]')).toBeNull();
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

  it('confirms managed deletion with storage and unsaved-edit impact and blocks deletion on cancel', async () => {
    fixture.editor.project = fixture.projectA;
    fixture.editor.hasUnsavedTimeline = true;
    await mountApp();

    await act(async () => removeButtonFor('Project A').click());
    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog!.textContent).toContain('copied assets from app storage');
    expect(dialog!.textContent).toContain('cannot be undone');
    expect(dialog!.textContent).toContain('Unsaved edits in the open project will be lost');

    await act(async () => dialogButton(dialog!, 'Cancel').click());
    await flush();
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    expect(fixture.editor.deleteCurrentProject).not.toHaveBeenCalled();
    expect(fixture.editor.projects).toHaveLength(2);

    await act(async () => removeButtonFor('Project A').click());
    const confirmDialog = document.body.querySelector<HTMLElement>('[role="dialog"]');
    expect(confirmDialog).not.toBeNull();
    await act(async () => dialogButton(confirmDialog!, 'Delete permanently').click());
    await flush();
    expect(fixture.editor.deleteCurrentProject).toHaveBeenCalledTimes(1);
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
  });

  it('confirms external reference removal keeps the folder on disk', async () => {
    fixture.editor.projects = [
      { id: fixture.projectA.id, name: 'Project A', updatedAt: '2026-12-30T00:00:00.000Z', storage: 'external', folderName: 'External Folder' }
    ];
    await mountApp();

    await act(async () => removeButtonFor('Project A').click());
    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog!.textContent).toContain('folder and files stay on disk');
    expect(dialogButton(dialog!, 'Remove from list')).toBeDefined();
    await act(async () => dialogButton(dialog!, 'Cancel').click());
    await flush();
    expect(bridge.deleteProject).not.toHaveBeenCalled();

    await act(async () => removeButtonFor('Project A').click());
    const confirmDialog = document.body.querySelector<HTMLElement>('[role="dialog"]');
    await act(async () => dialogButton(confirmDialog!, 'Remove from list').click());
    await flush();
    expect(bridge.deleteProject).toHaveBeenCalledWith({ projectId: fixture.projectA.id });
  });
});

// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
const sessions = vi.hoisted(() => ({
  startNewSession: vi.fn(),
  switchSession: vi.fn(async () => {}),
  sessions: [{ conversationId: 'session-a', title: 'First cut', updatedAt: '', isActive: true }]
}));
vi.mock('../src/renderer/src/AgentChatContext', () => ({
  useAgentChat: () => ({ ...sessions, isBusy: false, pendingApproval: null })
}));
const sidebarPath = '../src/renderer/src/ProjectSidebar';
const { ProjectSidebar } = await import(sidebarPath);
it('nests edited versions under the version they were created from', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const open = vi.fn();
  try {
    await act(async () => root.render(createElement(ProjectSidebar, {
      projects: [
        { id: 'root', name: 'Project' },
        { id: 'third', name: 'Nested Edit', editVersion: { rootProjectId: 'root', parentProjectId: 'second', number: 3 } },
        { id: 'second', name: 'First Child', editVersion: { rootProjectId: 'root', parentProjectId: 'root', number: 2 } },
        { id: 'short-a', name: 'Short A', editVersion: { rootProjectId: 'root', parentProjectId: 'second', number: 4, kind: 'shorts', autoClipRunId: 'run-a' } },
        { id: 'short-b', name: 'Short B', editVersion: { rootProjectId: 'root', parentProjectId: 'second', number: 5, kind: 'shorts', autoClipRunId: 'run-a' } }
      ], activeProjectId: 'third', busy: false, onSelect: vi.fn(), onCreate: vi.fn(), onOpen: vi.fn(),
      onOpenChat: vi.fn(), onOpenVideoChat: open, onRename: vi.fn(), onCloseProject: vi.fn(), onRemove: vi.fn()
    })));
    expect(host.querySelectorAll('.desktop-project-row__select')).toHaveLength(1);
    const nested = host.querySelector<HTMLButtonElement>('.desktop-project-sessions__list .desktop-project-sessions__list .desktop-project-sessions__list button');
    expect(nested?.textContent).toContain('Nested Edit');
    await act(async () => nested?.click());
    expect(open).toHaveBeenCalledWith(expect.objectContaining({ projectId: 'third' }));
    const groups = host.querySelectorAll('.desktop-project-autoclip');
    expect(groups).toHaveLength(1);
    expect(groups[0]?.parentElement?.parentElement?.parentElement?.firstElementChild?.textContent).toContain('First Child');
    const result = [...groups[0]!.querySelectorAll<HTMLButtonElement>('[data-chat-tab]')];
    expect(result.map(button => button.textContent)).toEqual(['Short A', 'Short B']);
    await act(async () => result[1]?.click());
    expect(open).toHaveBeenLastCalledWith(expect.objectContaining({ projectId: 'short-b' }));
  } finally { act(() => root.unmount()); host.remove(); }
});

it('offers one create/open action and confirms external removal without claiming to delete files', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.createElement('div'); document.body.append(host); const root = createRoot(host);
  const openChat = vi.fn();
  const openFolder = vi.fn();
  const remove = vi.fn(async () => false);
  try {
    await act(async () => root.render(createElement(ProjectSidebar, { projects: [{ id: 'a', name: 'Fixture', storage: 'external' }], activeProjectId: 'a', busy: false, onSelect: vi.fn(), onCreate: vi.fn(), onOpen: openFolder, onOpenChat: openChat, onRename: vi.fn(), onCloseProject: vi.fn(), onRemove: remove })));
    expect(host.querySelectorAll('[aria-label="새 프로젝트"]')).toHaveLength(1);
    expect(host.querySelectorAll('.desktop-projects__actions button')).toHaveLength(1);
    await act(async () => host.querySelector('.desktop-projects__actions button')!.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.querySelector('input')).not.toBeNull();
    expect(dialog.querySelector('button[type="submit"]')?.textContent).toBe('폴더 선택');
    await act(async () => [...dialog.querySelectorAll('button')].find(button => button.textContent === '프로젝트 폴더 열기')!.click());
    expect(openFolder).toHaveBeenCalledOnce();
    const session = host.querySelector<HTMLButtonElement>('.desktop-project-sessions__session')!;
    expect(session.textContent).toBe('First cut');
    expect(session.getAttribute('aria-current')).toBe('true');
    await act(async () => session.click());
    expect(sessions.switchSession).toHaveBeenCalledWith('session-a');
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="새 채팅 세션"]')!.click());
    expect(sessions.startNewSession).toHaveBeenCalledOnce();
    expect(openChat).toHaveBeenCalledTimes(2);
    act(() => { host.querySelector<HTMLDetailsElement>('details')!.open = true; });
    await act(async () => [...host.querySelectorAll('button')].find(button => button.textContent === '삭제')!.click());
    expect(document.body.textContent).toContain('폴더와 파일은 보존');
    expect(remove).not.toHaveBeenCalled();
    await act(async () => [...document.querySelectorAll('button')].find(button => button.textContent === '목록에서 제거')!.click());
    expect(remove).toHaveBeenCalledWith('a');
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(document.querySelector('[role="alert"]')?.textContent).toContain('삭제하지 못했습니다');
    // FocusScope restores focus asynchronously. Await that semantic event,
    // within the existing test deadline, instead of racing a fixed 10 ms sleep.
    let focused!: (event: FocusEvent) => void;
    const restored = new Promise<void>(resolve => {
      focused = event => { if (event.target === host.querySelector('summary')) resolve(); };
      document.addEventListener('focusin', focused);
    });
    try {
      await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="프로젝트 작업 닫기"]')!.click());
      await restored;
      expect(document.activeElement).toBe(host.querySelector('summary'));
    } finally { document.removeEventListener('focusin', focused); }
  } finally { act(() => root.unmount()); host.remove(); }
});

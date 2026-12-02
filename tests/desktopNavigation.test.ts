// @vitest-environment jsdom
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
const approval = vi.hoisted(() => ({ pending: null as object | null }));
vi.mock('../src/renderer/src/AgentChatContext', () => ({ AgentChatProvider: ({ children }: { children: ReactNode }) => children, useAgentChat: () => ({ isBusy: false, pendingApproval: approval.pending }) }));
vi.mock('../src/renderer/src/AgentChatPanel', () => ({ AgentChatPanel: () => createElement('textarea', { 'aria-label': 'Chat draft', defaultValue: '' }) }));
const shellPath = '../src/renderer/src/AppShell';
const { AppShell } = await import(shellPath);

it('keeps the natural chat draft mounted but hides chat and its toggle in detail modes', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.createElement('div'); document.body.append(host); const root = createRoot(host);
  const props = { activePage: { id: 'edit', chromeLabel: 'Editor' }, hasActiveProject: true, onPageChange: vi.fn(), activeProjectContext: null } as any;
  try {
    await act(async () => root.render(createElement(AppShell, { ...props, inlineAgentChat: true }, 'Workspace')));
    const draft = host.querySelector('textarea')!; draft.value = 'Keep my cut request';
    await act(async () => root.render(createElement(AppShell, { ...props, inlineAgentChat: false }, 'Workspace')));
    expect(draft.closest('[hidden]')).not.toBeNull();
    expect([...host.querySelectorAll('button')].some(button => button.textContent === 'Assistant')).toBe(false);
    await act(async () => root.render(createElement(AppShell, { ...props, inlineAgentChat: true }, 'Workspace')));
    expect(host.querySelector('textarea')).toBe(draft);
    expect(draft.value).toBe('Keep my cut request');
    expect(draft.closest('[hidden]')).toBeNull();
    approval.pending = { toolCallId: 'awaiting-edit' };
    await act(async () => root.render(createElement(AppShell, { ...props, inlineAgentChat: true }, 'Workspace')));
    expect(host.querySelector('#desktop-sidebar')?.hasAttribute('inert')).toBe(true);
    approval.pending = null;
    await act(async () => root.render(createElement(AppShell, { ...props, inlineAgentChat: true }, 'Workspace')));
    expect(host.querySelector('#desktop-sidebar')?.hasAttribute('inert')).toBe(false);
  } finally { approval.pending = null; act(() => root.unmount()); host.remove(); }
});

it('keeps settings and menus in the custom title bar while the native overlay owns caption buttons', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const onPageChange = vi.fn();
  try {
    await act(async () => root.render(createElement(AppShell, {
      activePage: { id: 'edit', chromeLabel: 'Editor' } as any, hasActiveProject: true,
      onPageChange, activeProjectContext: null, children: 'Workspace'
    })));
    const chrome = host.querySelector('.desktop-shell__chrome-content')!;
    const leading = chrome.querySelector('.desktop-shell__chrome-leading')!;
    expect(leading.children[0]?.className).toBe('desktop-shell__app-icon');
    expect(leading.children[1]?.className).toBe('application-menu');
    expect(leading.children[2]?.getAttribute('aria-controls')).toBe('desktop-sidebar');
    const menu = chrome.querySelector<HTMLButtonElement>('#application-menu-trigger')!;
    expect(chrome.querySelector('[role="menu"]')).toBeNull();
    await act(async () => menu.click());
    expect(chrome.querySelector('[role="menu"] [aria-label="파일"]')).not.toBeNull();
    await act(async () => chrome.querySelector<HTMLButtonElement>('[aria-label="파일"]')!.click());
    expect(chrome.querySelector('[role="menu"][aria-label="파일"] [aria-label="타임라인 저장"]')).not.toBeNull();
    await act(async () => document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    expect(chrome.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(menu);
    expect(chrome.querySelector('.desktop-window-controls')).toBeNull();
    await act(async () => chrome.querySelector<HTMLButtonElement>('[aria-label="설정"]')!.click());
    expect(onPageChange).toHaveBeenCalledWith('settings');
  } finally {
    act(() => root.unmount());
    host.remove();
  }
});

// @vitest-environment jsdom
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APP_PAGE_BY_ID } from '../src/renderer/src/appPages';
import {
  EDITOR_SHORTCUT_DEFAULT_PREFERENCES,
  getEditorShortcutBindings,
  isEditorShortcutBindingMatch
} from '../src/renderer/src/editor/editorShortcuts';

const state = vi.hoisted(() => ({
  isBusy: false,
  pendingApproval: null as object | null,
  input: '',
  setInput: vi.fn()
}));

vi.mock('../src/renderer/src/AgentChatContext', () => ({
  AgentChatProvider: ({ children }: { readonly children: ReactNode }) => children,
  useAgentChat: () => ({
    isBusy: state.isBusy,
    pendingApproval: state.pendingApproval,
    input: state.input,
    setInput: state.setInput,
    localChatRuntime: null
  })
}));
vi.mock('../src/renderer/src/AgentChatPanel', () => ({
  AgentChatPanel: () => createElement('textarea', { 'aria-label': 'Chat draft', defaultValue: '' })
}));
vi.mock('../src/renderer/src/editor/TimelineEditorLeftDock', () => ({ TimelineEditorLeftDock: () => null }));
vi.mock('../src/renderer/src/LlmProviderContext', () => ({
  useLlmModel: () => ({ credentialStatus: {}, accountRevision: 0 })
}));
vi.mock('../src/renderer/src/ChatGptAuthContext', () => ({
  useChatGptAuth: () => ({ isConnected: false })
}));

const shellPath = '../src/renderer/src/AppShell';
const { AppShell } = await import(shellPath);

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  state.isBusy = false;
  state.pendingApproval = null;
  state.setInput.mockClear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  window.localStorage.clear();
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

async function renderShell(options: {
  readonly pageId: keyof typeof APP_PAGE_BY_ID;
  readonly onPageChange?: (pageId: string) => void;
  readonly editorTabs?: ReactNode;
}): Promise<ReturnType<typeof vi.fn>> {
  const onPageChange = vi.fn(options.onPageChange ?? (() => {}));
  await act(async () => root.render(createElement(AppShell, {
    activePage: APP_PAGE_BY_ID[options.pageId],
    hasActiveProject: false,
    onPageChange,
    activeProjectContext: null,
    editorTabs: options.editorTabs
  }, createElement('div', { 'data-testid': 'page-content' }, 'Content'))));
  return onPageChange;
}

describe('fixed six-rail shell navigation', () => {
  it('renders six ordered rails with the active rail selected', async () => {
    await renderShell({ pageId: 'projects' });
    const nav = host.querySelector('nav[aria-label="Primary navigation"]');
    expect(nav).not.toBeNull();
    const buttons = [...nav!.querySelectorAll<HTMLButtonElement>('.app-rail__item')];
    expect(buttons.map(button => button.getAttribute('data-rail-id'))).toEqual([
      'projects', 'source', 'create', 'edit', 'publish', 'settings'
    ]);
    expect(buttons[0]?.getAttribute('aria-current')).toBe('page');
    expect(buttons.slice(1).every(button => !button.hasAttribute('aria-current'))).toBe(true);
    expect(buttons.map(button => button.getAttribute('aria-keyshortcuts'))).toEqual([
      'Alt+1', 'Alt+2', 'Alt+3', 'Alt+4', 'Alt+5', 'Alt+6'
    ]);
  });

  it('switches rails from the fixed rail even while an agent turn or approval is pending', async () => {
    state.isBusy = true;
    state.pendingApproval = { proposalId: 'pending', toolCallId: 'tool' };
    const onPageChange = await renderShell({ pageId: 'projects' });

    const workspace = host.querySelector('.desktop-shell__workspace')!;
    expect(workspace.hasAttribute('inert')).toBe(false);
    expect(workspace.getAttribute('aria-busy')).toBe('false');
    const railButtons = [...host.querySelectorAll<HTMLButtonElement>('.app-rail__item')];
    expect(railButtons.some(button => button.disabled)).toBe(false);
    await act(async () => railButtons.find(button => button.getAttribute('data-rail-id') === 'publish')!.click());
    expect(onPageChange).toHaveBeenCalledWith('publish');
  });

  it('scopes mutation locks to the Edit workspace and hides Edit chrome on other rails', async () => {
    await renderShell({ pageId: 'projects' });
    expect(host.querySelector('#desktop-sidebar')?.hasAttribute('hidden')).toBe(true);
    expect(host.querySelector('.desktop-shell__editor-tabs')).toBeNull();
    expect(host.querySelector('[aria-controls="desktop-sidebar"]')).toBeNull();

    state.isBusy = true;
    await renderShell({ pageId: 'edit', editorTabs: createElement('div', { 'data-testid': 'tabs' }, 'Tabs') });
    expect(host.querySelector('.desktop-shell__workspace')?.hasAttribute('inert')).toBe(true);
    expect(host.querySelector('.desktop-shell__workspace')?.getAttribute('aria-busy')).toBe('true');
    expect(host.querySelector('#desktop-sidebar')?.hasAttribute('hidden')).toBe(false);
    expect(host.querySelector('#desktop-sidebar')?.hasAttribute('inert')).toBe(true);
    expect(host.querySelector('.desktop-shell__editor-tabs')).not.toBeNull();
    expect([...host.querySelectorAll<HTMLButtonElement>('.app-rail__item')].some(button => button.disabled)).toBe(false);
  });

  it('reports chat busy and pending-approval locks to the app while keeping rail navigation usable', async () => {
    const onChatLockChange = vi.fn();
    const render = async (): Promise<void> => {
      await act(async () => root.render(createElement(AppShell, {
        activePage: APP_PAGE_BY_ID.projects,
        hasActiveProject: false,
        onPageChange: vi.fn(),
        onChatLockChange,
        activeProjectContext: null
      }, createElement('div', null, 'Content'))));
    };
    await render();
    expect(onChatLockChange).toHaveBeenLastCalledWith(false);
    onChatLockChange.mockClear();

    state.isBusy = true;
    await render();
    expect(onChatLockChange).toHaveBeenLastCalledWith(true);
    expect([...host.querySelectorAll<HTMLButtonElement>('.app-rail__item')].some(button => button.disabled)).toBe(false);
    state.isBusy = false;
    state.pendingApproval = null;
    await render();
    expect(onChatLockChange).toHaveBeenLastCalledWith(false);
    onChatLockChange.mockClear();

    state.pendingApproval = { proposalId: 'pending', toolCallId: 'tool' };
    await render();
    expect(onChatLockChange).toHaveBeenLastCalledWith(true);
  });

  it('uses non-conflicting Alt+1-6 navigation shortcuts and ignores typing targets', async () => {
    const onPageChange = await renderShell({ pageId: 'projects' });

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '4', altKey: true, bubbles: true }));
    });
    expect(onPageChange).toHaveBeenCalledWith('edit');

    onPageChange.mockClear();
    const input = document.createElement('input');
    const textarea = document.createElement('textarea');
    const editable = document.createElement('div');
    editable.setAttribute('contenteditable', 'true');
    document.body.append(input, textarea, editable);
    try {
      for (const target of [input, textarea, editable]) {
        await act(async () => {
          target.dispatchEvent(new KeyboardEvent('keydown', { key: '5', altKey: true, bubbles: true }));
        });
      }
      expect(onPageChange).not.toHaveBeenCalled();
    } finally {
      input.remove(); textarea.remove(); editable.remove();
    }

    for (let index = 1; index <= 6; index += 1) {
      const event = { altKey: true, ctrlKey: false, key: String(index), metaKey: false, shiftKey: false };
      expect(
        getEditorShortcutBindings(EDITOR_SHORTCUT_DEFAULT_PREFERENCES)
          .some(binding => isEditorShortcutBindingMatch(event, binding)),
        `Alt+${index} must not collide with an editor shortcut`
      ).toBe(false);
    }
  });
});

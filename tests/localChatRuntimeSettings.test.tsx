// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { LocalChatRuntimeSettings } from '../src/renderer/src/LocalChatRuntimeSettings';
import { setLanguage } from '../src/renderer/src/i18n';

it('starts provider installation and sign-in and refreshes when the user returns', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  setLanguage('en');
  const request = vi.fn()
    .mockResolvedValueOnce({ ok: true, value: 'not-installed' })
    .mockResolvedValueOnce({ ok: true, value: 'sign-in-required' })
    .mockResolvedValueOnce({ ok: true, value: 'unknown' })
    .mockResolvedValueOnce({ ok: true, value: 'connected' });
  vi.stubGlobal('videoTool', { localChatRuntime: request });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  async function click(text: string): Promise<void> {
    const button = Array.from(host.querySelectorAll('button')).find(button => button.textContent === text);
    expect(button).toBeDefined();
    await act(async () => button!.click());
  }
  try {
    await act(async () => root.render(createElement(LocalChatRuntimeSettings, { runtime: 'codex', name: 'Codex CLI', visible: true })));
    await click('Install CLI');
    await click('Connect CLI');
    expect(host.textContent).toContain('Complete sign-in');
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    expect(host.textContent).toContain('Connected');
    expect(request.mock.calls).toEqual([['codex', 'status'], ['codex', 'install'], ['codex', 'connect'], ['codex', 'status']]);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it.each([
  { runtime: 'opencode' as const, name: 'OpenCode CLI', reason: 'text-only isolation cannot be enforced' },
  { runtime: 'agy' as const, name: 'Antigravity CLI', reason: 'global and plugin hooks' }
])('explains the $runtime isolation gate without probing or changing its login', async ({ runtime, name, reason }) => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  setLanguage('en');
  const request = vi.fn();
  vi.stubGlobal('videoTool', { localChatRuntime: request });
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    await act(async () => root.render(createElement(LocalChatRuntimeSettings, { runtime, name, visible: true })));
    expect(host.textContent).toContain(reason);
    expect([...host.querySelectorAll('button')].every(button => button.disabled)).toBe(true);
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    expect(request).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

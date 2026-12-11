// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { AgentChatMessageView } from '../src/renderer/src/AgentChatMessageView';
import { setLanguage } from '../src/renderer/src/i18n';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const text = '어떤 방식으로 편집할까요?\n\n```openscene-choices\n' + JSON.stringify({ choices: [
  { label: '전체 길이 유지', message: '전체 길이를 유지하면서 스타일만 입혀 주세요.' },
  { label: '하이라이트로 줄이기', message: '하이라이트로 줄이고 싶어요.' }
] }) + '\n```';
let cleanup = async (): Promise<void> => {};
afterEach(async () => { await cleanup(); vi.restoreAllMocks(); });

async function mount(role: 'assistant' | 'user' = 'assistant'): Promise<HTMLElement> {
  setLanguage('en');
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  cleanup = async () => { await act(async () => root.unmount()); host.remove(); };
  await act(async () => root.render(createElement(AgentChatMessageView, {
    message: { id: 'question', role, text }
  })));
  return host;
}

it('keeps history readable but never activates choices without the current-turn callback', async () => {
  const host = await mount();
  expect(host.textContent).toContain('어떤 방식으로 편집할까요?');
  expect(host.textContent).not.toContain('openscene-choices');
  expect(host.querySelector('button')).toBeNull();
});

it('does not interpret user-provided choice blocks as agent actions', async () => {
  const host = await mount('user');
  expect(host.querySelector('button')).toBeNull();
  expect(host.textContent).toContain('"message"');
});

it('retains saved-edit actions across version tabs in the same family without showing unrelated results', async () => {
  const { AgentChatShortsReviewContext } = await import('../src/renderer/src/AgentChatMessageView');
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  cleanup = async () => { await act(async () => root.unmount()); host.remove(); };
  const onOpen = vi.fn();
  const render = async (parentProjectId: string) => act(async () => root.render(createElement(AgentChatShortsReviewContext.Provider, {
    value: { activeProjectId: 'sibling', familyProjectIds: ['root', 'sibling'], onOpenVideoResult: onOpen }
  }, createElement(AgentChatMessageView, { message: { id: 'created', role: 'tool', toolName: 'createProjectEdit', text: JSON.stringify({ success: true, projectId: 'child', parentProjectId, name: '편집 2' }) } }))));
  await render('root');
  expect(host.querySelectorAll('.video-result-actions button')).toHaveLength(3);
  await act(async () => host.querySelector<HTMLButtonElement>('.video-result-actions button')!.click());
  expect(onOpen).toHaveBeenCalledWith('child', 'timeline');
  await render('unrelated');
  expect(host.querySelector('.video-result-actions')).toBeNull();
});

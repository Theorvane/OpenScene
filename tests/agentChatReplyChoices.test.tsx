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

async function mount(role: 'assistant' | 'user' = 'assistant', disabled = false, choose?: (reply: string) => Promise<void>): Promise<HTMLElement> {
  setLanguage('en');
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  cleanup = async () => { await act(async () => root.unmount()); host.remove(); };
  await act(async () => root.render(createElement(AgentChatMessageView, {
    message: { id: 'question', role, text }, onChooseReply: choose, replyChoicesDisabled: disabled
  })));
  return host;
}

it('renders real labelled buttons, hides protocol text and submits the chosen ordinary reply once', async () => {
  let finish!: () => void;
  const choose = vi.fn(() => new Promise<void>(resolve => { finish = resolve; }));
  const host = await mount('assistant', false, choose);
  const buttons = host.querySelectorAll<HTMLButtonElement>('button');
  expect([...buttons].map(button => button.textContent)).toEqual(['전체 길이 유지', '하이라이트로 줄이기']);
  expect(host.textContent).not.toContain('openscene-choices');
  expect(host.textContent).not.toContain('"message"');
  await act(async () => { buttons[0]!.click(); buttons[1]!.click(); });
  expect(choose).toHaveBeenCalledExactlyOnceWith('전체 길이를 유지하면서 스타일만 입혀 주세요.');
  expect(buttons[1]!.disabled).toBe(true);
  await act(async () => finish());
});

it('prevents stale, busy, draft or model-unavailable choices through the disabled guard', async () => {
  const choose = vi.fn(async () => {});
  const host = await mount('assistant', true, choose);
  await act(async () => { host.querySelector<HTMLButtonElement>('button')!.click(); });
  expect(choose).not.toHaveBeenCalled();
});

it('keeps history readable but never activates choices without the current-turn callback', async () => {
  const host = await mount();
  expect(host.textContent).toContain('어떤 방식으로 편집할까요?');
  expect(host.textContent).not.toContain('openscene-choices');
  expect(host.querySelector('button')).toBeNull();
});

it('does not interpret user-provided choice blocks as agent actions', async () => {
  const choose = vi.fn(async () => {});
  const host = await mount('user', false, choose);
  expect(host.querySelector('button')).toBeNull();
  expect(host.textContent).toContain('"message"');
});

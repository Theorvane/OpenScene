// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { AgentChatQuestionCard } from '../src/renderer/src/AgentChatQuestionCard';
import { setLanguage } from '../src/renderer/src/i18n';
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const choices = [{ label: 'Full length', message: 'Keep the full video.' }, { label: 'Highlights', message: 'Make a highlight cut.' }];
let cleanup = async (): Promise<void> => {};
afterEach(async () => { await cleanup(); });
async function mount(onChoose = vi.fn(async (_reply: string) => {}), disabled = false) {
  setLanguage('en');
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host); const dismiss = vi.fn();
  cleanup = async () => { await act(async () => root.unmount()); host.remove(); };
  await act(async () => root.render(createElement(AgentChatQuestionCard, { question: 'How should we edit?', choices, disabled, onChoose, onDismiss: dismiss })));
  return { host, dismiss, onChoose };
}
it('shows a named question, numbered options and the actual reply before submitting once', async () => {
  let finish!: () => void;
  const choose = vi.fn((_reply: string) => new Promise<void>(resolve => { finish = resolve; }));
  const { host } = await mount(choose);
  expect(host.querySelector('h3')?.textContent).toBe('How should we edit?');
  expect([...host.querySelectorAll('.agent-chat-question__number')].map(x => x.textContent)).toEqual(['1', '2']);
  expect(host.textContent).toContain('Keep the full video.');
  const buttons = host.querySelectorAll<HTMLButtonElement>('.agent-chat-replies__choice');
  await act(async () => { buttons[0]!.click(); buttons[1]!.click(); });
  expect(choose).toHaveBeenCalledExactlyOnceWith('Keep the full video.');
  expect(buttons[1]!.disabled).toBe(true);
  await act(async () => finish());
});
it('sends a trimmed custom answer, respects IME and leaves errors retryable', async () => {
  const choose = vi.fn(async (_reply: string) => { throw new Error('offline'); });
  const { host } = await mount(choose);
  const input = host.querySelector('input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '  About five minutes  ');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true })));
  expect(choose).not.toHaveBeenCalled();
  await act(async () => host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  expect(choose).toHaveBeenCalledExactlyOnceWith('About five minutes');
  expect(host.querySelector('[role="alert"]')).not.toBeNull();
  expect(input.value).toBe('  About five minutes  ');
  expect(host.querySelector<HTMLButtonElement>('[type="submit"]')!.disabled).toBe(false);
});
it('disables answer actions while preserving local dismissal without sending a default', async () => {
  const { host, dismiss, onChoose } = await mount(undefined, true);
  await act(async () => host.querySelector<HTMLButtonElement>('.agent-chat-replies__choice')!.click());
  expect(onChoose).not.toHaveBeenCalled();
  const skip = [...host.querySelectorAll('button')].find(b => b.textContent === 'Skip')!;
  await act(async () => skip.click());
  expect(dismiss).toHaveBeenCalledOnce();
  expect(onChoose).not.toHaveBeenCalled();
});

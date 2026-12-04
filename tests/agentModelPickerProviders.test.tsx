// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
const state = vi.hoisted(() => ({
  models: [
    { id: 'openai/test', providerId: 'openai', providerLabel: 'OpenAI', label: 'GPT sample', available: true },
    { id: 'anthropic/test', providerId: 'anthropic', providerLabel: 'Anthropic', label: 'Claude sample', available: true }
  ],
  select: vi.fn(), runtime: vi.fn()
}));
vi.mock('../src/renderer/src/AiDomainModelContext', () => ({ useAiDomainModel: () => ({
  selectedModel: () => state.models[0], setSelectedModelId: state.select, models: state.models,
  modelsLoading: false, hasConnectedProvider: true, modelLoadErrors: {}, refreshModels: vi.fn()
}) }));
vi.mock('../src/renderer/src/LlmProviderContext', () => ({ useLlmModel: () => ({ credentialStatus: { openaiApiKey: true, anthropicApiKey: true } }) }));
vi.mock('../src/renderer/src/ChatGptAuthContext', () => ({ useChatGptAuth: () => ({ isConnected: false }) }));
import { AgentModelPicker } from '../src/renderer/src/AgentModelPicker';
import { setLanguage } from '../src/renderer/src/i18n';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let cleanup = async (): Promise<void> => {};
afterEach(async () => { await cleanup(); vi.clearAllMocks(); });
async function mount(): Promise<HTMLElement> {
  setLanguage('en');
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  cleanup = async () => { await act(async () => root.unmount()); host.remove(); };
  await act(async () => root.render(createElement(AgentModelPicker, { reasoningEffort: undefined, onReasoningEffortChange: vi.fn(), onLocalChatRuntimeChange: state.runtime })));
  await act(async () => host.querySelector<HTMLButtonElement>('.agent-model-picker__trigger')!.click());
  return host;
}
function provider(name: string): HTMLButtonElement {
  return Array.from(document.querySelectorAll<HTMLButtonElement>('.agent-model-picker__providers button')).find(button => button.textContent === name)!;
}
function list(): string { return document.querySelector('.agent-model-picker__models')?.textContent ?? ''; }

it('explains and disables Antigravity without discovering its models', async () => {
  const discover = vi.fn(async () => ({ ok: true, value: [] }));
  vi.stubGlobal('videoTool', { localChatModels: discover });
  try {
    await mount();
    const option = Array.from(document.querySelectorAll<HTMLButtonElement>('.agent-model-picker__option')).find(button => button.textContent?.includes('Antigravity CLI'))!;
    expect(option.disabled).toBe(true);
    expect(option.textContent).toContain('global and plugin hooks');
    await act(async () => option.click());
    expect(state.runtime).not.toHaveBeenCalled();
    expect(discover.mock.calls).not.toContainEqual(['agy']);
  } finally { vi.unstubAllGlobals(); }
});

it('starts with All first and filters API and CLI options without changing the chosen model', async () => {
  const host = await mount();
  expect(document.querySelector('.agent-model-picker__providers button')?.textContent).toBe('All');
  expect(provider('All').getAttribute('aria-pressed')).toBe('true');
  expect(list()).toContain('GPT sample'); expect(list()).toContain('Claude sample');
  await act(async () => provider('Anthropic').click());
  expect(list()).toContain('Claude sample'); expect(list()).toContain('Claude Code');
  expect(list()).not.toContain('GPT sample'); expect(list()).not.toContain('Codex CLI');
  expect(state.select).not.toHaveBeenCalled(); expect(state.runtime).not.toHaveBeenCalled();
  await act(async () => provider('OpenAI').click());
  expect(list()).toContain('GPT sample'); expect(list()).toContain('Codex CLI');
  expect(list()).not.toContain('Claude sample');
  await act(async () => provider('All').click());
  expect(list()).toContain('Claude sample');
  await act(async () => host.querySelector<HTMLButtonElement>('.agent-model-picker__trigger')!.click());
  await act(async () => host.querySelector<HTMLButtonElement>('.agent-model-picker__trigger')!.click());
  expect(provider('All').getAttribute('aria-pressed')).toBe('true');
});

it('searches only within the selected provider and retains explicit model selection', async () => {
  await mount();
  await act(async () => provider('Anthropic').click());
  const search = document.querySelector<HTMLInputElement>('input[aria-label="Search models"]')!;
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => { setValue.call(search, 'GPT'); search.dispatchEvent(new Event('input', { bubbles: true })); });
  expect(list()).toContain('No matching models.');
  expect(list()).not.toContain('GPT sample');
  await act(async () => { setValue.call(search, 'Claude sample'); search.dispatchEvent(new Event('input', { bubbles: true })); });
  const option = Array.from(document.querySelectorAll<HTMLButtonElement>('.agent-model-picker__option')).find(button => button.textContent?.includes('Claude sample'))!;
  await act(async () => option.click());
  expect(state.select).toHaveBeenCalledWith('edit-agent', 'anthropic/test');
});

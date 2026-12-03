// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
const state = vi.hoisted(() => ({ revision: 0, connected: true, credentials: { 'anthropicApiKey': true } }));
vi.mock('../src/renderer/src/LlmProviderContext', () => ({ useLlmModel: () => ({ credentialStatus: state.credentials, accountRevision: state.revision }) }));
vi.mock('../src/renderer/src/ChatGptAuthContext', () => ({ useChatGptAuth: () => ({ isConnected: state.connected }) }));
vi.mock('../src/renderer/src/AgentChatContext', () => ({ useAgentChat: () => ({ isBusy: false }) }));
const barPath = '../src/renderer/src/ProviderUsageBar';
const { ProviderUsageBar } = await import(barPath);
const i18nPath = '../src/renderer/src/i18n';
const { setLanguage } = await import(i18nPath);

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const host = document.createElement('div');
const root = createRoot(host);
afterEach(async () => { await act(async () => root.render(null)); state.revision = 0; state.connected = true; setLanguage('ko'); vi.restoreAllMocks(); });
function bridge(read: () => Promise<unknown>): void { Object.defineProperty(window, 'videoTool', { value: { getProviderUsage: read }, configurable: true }); }
it('renders actual quota as native meters, distinguishes request tokens and localizes the strip', async () => {
  setLanguage('en');
  bridge(async () => ({ ok: true, value: { codex: { state: 'available', windows: [{ usedPercent: 23, windowSeconds: 18000, resetsAt: 1800000000000 }] }, recentRequests: { anthropic: { totalTokens: 1200, reportedAt: Date.now() } } } }));
  await act(async () => root.render(createElement(ProviderUsageBar)));
  expect(host.querySelector('meter')?.getAttribute('value')).toBe('23');
  expect(host.textContent).toContain('23%');
  expect(host.textContent).toContain('Latest request');
  expect(host.textContent).not.toContain('최근');
  expect(host.querySelector('time')?.dateTime).toBe(new Date(1800000000000).toISOString());
});
it('rejects a late read from the previous account revision', async () => {
  let finish!: (result: unknown) => void;
  const read = vi.fn().mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
    .mockResolvedValue({ ok: true, value: { codex: { state: 'available', windows: [{ usedPercent: 7 }] }, recentRequests: {} } });
  bridge(read);
  await act(async () => root.render(createElement(ProviderUsageBar)));
  state.revision++;
  await act(async () => root.render(createElement(ProviderUsageBar)));
  await act(async () => finish({ ok: true, value: { codex: { state: 'available', windows: [{ usedPercent: 99 }] }, recentRequests: {} } }));
  expect(host.querySelector('meter')?.getAttribute('value')).toBe('7');
  expect(host.textContent).not.toContain('99%');
});
it('never presents an unknown quota as zero percent and exposes a refresh action', async () => {
  bridge(async () => ({ ok: true, value: { codex: { state: 'unavailable', windows: [] }, recentRequests: {} } }));
  await act(async () => root.render(createElement(ProviderUsageBar)));
  expect(host.querySelector('meter')).toBeNull();
  expect(host.textContent).toContain('한도 확인 불가');
  expect(host.querySelector('button')?.getAttribute('aria-label')).toBe('사용량 새로고침');
});

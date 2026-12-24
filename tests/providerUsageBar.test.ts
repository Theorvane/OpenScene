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
  expect(host.querySelector('button[aria-label="사용량 새로고침"]')).not.toBeNull();
});

it('opens the usage panel, switches density and opens provider accounts', async () => {
  setLanguage('en');
  const manage = vi.fn();
  bridge(async () => ({ ok: true, value: { codex: { state: 'available', windows: [{ usedPercent: 28, resetsAt: 1800000000000 }] }, recentRequests: {} } }));
  await act(async () => root.render(createElement(ProviderUsageBar, { onManageAccounts: manage })));
  await act(async () => host.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]')?.click());
  const panel = document.body.querySelector('#provider-usage-panel')!;
  expect(panel.querySelector('meter')?.getAttribute('value')).toBe('28');
  expect(panel.querySelector('time')).not.toBeNull();
  const compact = [...panel.querySelectorAll('button')].find(button => button.textContent === 'Compact');
  await act(async () => compact?.click());
  expect(compact?.getAttribute('aria-pressed')).toBe('true');
  expect(panel.querySelector('time')).toBeNull();
  const accounts = [...panel.querySelectorAll('button')].find(button => button.textContent?.includes('Manage accounts'));
  await act(async () => accounts?.click());
  expect(manage).toHaveBeenCalledOnce();
  expect(document.body.querySelector('#provider-usage-panel')).toBeNull();
});

it('opens detailed usage by clicking the CLI percentage in the status bar', async () => {
  setLanguage('en');
  state.connected = false;
  bridge(async () => ({ ok: true, value: { codex: null,
    cliQuotas: { agy: [{ label: 'Gemini · weekly', usedPercent: 28.4 }] },
    recentRequests: { 'local-cli:claude-code': { totalTokens: 1200, reportedAt: Date.now() } }
  } }));
  await act(async () => root.render(createElement(ProviderUsageBar)));
  const percentage = [...host.querySelectorAll('.provider-usage-bar__window span')].find(node => node.textContent === '28.4%') as HTMLElement;
  await act(async () => percentage.click());
  const panel = document.body.querySelector('#provider-usage-panel');
  expect(panel?.textContent).toContain('Antigravity CLI');
  expect(panel?.textContent).toContain('Claude Code');
  expect(panel?.querySelector('meter')?.getAttribute('value')).toBe('28.4');
});
it('shows a same-account Codex quota once and Claude subscription windows without requiring a request first',async()=>{
  setLanguage('en');
  bridge(async()=>({ok:true,value:{codex:{state:'available',accountKey:'same',windows:[{usedPercent:23,windowSeconds:18000}]},cliAccountKeys:{codex:'same'},cliQuotas:{codex:[{usedPercent:24,windowSeconds:18000}],'claude-code':[{usedPercent:36,windowSeconds:18000},{usedPercent:15,windowSeconds:604800}]},recentRequests:{}}}));
  await act(async()=>root.render(createElement(ProviderUsageBar)));
  expect(host.querySelectorAll('.provider-usage-bar__name').length).toBe(3);
  expect(host.textContent).not.toContain('Codex CLI');expect(host.textContent).toContain('Claude Code');
  expect([...host.querySelectorAll('meter')].map(m=>m.value)).toEqual([23,36]);
  expect(host.querySelector('meter')?.getAttribute('aria-label')).toContain('Codex');
});

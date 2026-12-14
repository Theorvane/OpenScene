import { describe, expect, it, vi } from 'vitest';
import { localCliTokenTotal, parseCodexQuota, readCodexQuota, ProviderRequestUsage } from '../src/main/providerUsage';
import { parseAgyQuota, parseCodexCliQuota } from '../src/main/localCliUsage';

describe('provider usage', () => {
  it('normalizes CLI quotas and counts each CLI token report once', () => {
    expect(parseAgyQuota({ command: { data: { groups: [{ name: 'Gemini', buckets: [
      { window: 'weekly', remaining_fraction: 0.75, reset_time: '2026-12-08T06:05:45Z' },
      { window: '5h', remaining_fraction: 1, reset_time: '1970-01-01T00:00:00Z' },
      { remaining_fraction: 2 }
    ] }] } } })).toEqual([
      { label: 'Gemini · weekly', usedPercent: 25, resetsAt: Date.parse('2026-12-08T06:05:45Z') },
      { label: 'Gemini · 5h', usedPercent: 0 }
    ]);
    expect(parseCodexCliQuota({ rateLimits: { primary: { usedPercent: 12.5, windowDurationMins: 300 } } })).toEqual([{ usedPercent: 12.5, windowSeconds: 18000 }]);
    expect(localCliTokenTotal('agy', { total_tokens: 70, input_tokens: 50, cache_read_tokens: 40 })).toBe(70);
    expect(localCliTokenTotal('codex', { input_tokens: 50, cached_input_tokens: 40, output_tokens: 5 })).toBe(55);
    expect(localCliTokenTotal('claude-code', { input_tokens: 10, output_tokens: 15, cache_read_input_tokens: 30, cache_creation_input_tokens: 5 })).toBe(60);
    expect(localCliTokenTotal('opencode', { total: 78, input: 60, output: 11, cache: { read: 3 }, reasoning: 4 })).toBe(78);
  });
  it('keeps actual quota windows distinct from absent and malformed values', () => {
    expect(parseCodexQuota({ rate_limit: { primary_window: { used_percent: 23, limit_window_seconds: 18000, reset_at: 1800000000 }, secondary_window: { used_percent: 0, limit_window_seconds: 604800, reset_at: 1800500000 } } })).toEqual([
      { usedPercent: 23, windowSeconds: 18000, resetsAt: 1800000000000 },
      { usedPercent: 0, windowSeconds: 604800, resetsAt: 1800500000000 }
    ]);
    expect(parseCodexQuota({ rate_limit: { primary_window: { used_percent: 150 }, secondary_window: { used_percent: '0' } } })).toEqual([]);
    expect(parseCodexQuota(null)).toEqual([]);
  });
  it('only fetches the fixed HTTPS endpoint and never returns credentials', async () => {
    const credentials = { accessToken: 'secret', accountId: 'account' };
    const fetchImpl = vi.fn(async (_url: string | URL | Request, _options?: RequestInit) => new Response(JSON.stringify({ rate_limit: { primary_window: { used_percent: 42 } } })));
    const result = await readCodexQuota({ acquireCredentials: async () => credentials }, fetchImpl);
    expect(fetchImpl.mock.calls[0]?.[0]).toBe('https://chatgpt.com/backend-api/wham/usage');
    expect(JSON.stringify(result)).not.toContain('secret');
    expect(result).toMatchObject({ state: 'available', windows: [{ usedPercent: 42 }], accountKey: expect.any(String) });
  });
  it('discards responses if the account changed during a read and sanitizes failures', async () => {
    let n = 0;
    expect(await readCodexQuota({ acquireCredentials: async () => ({ accessToken: 'secret', accountId: String(n++) }) }, async () => new Response('{}'))).toEqual({ state: 'unavailable', windows: [] });
    expect(await readCodexQuota({ acquireCredentials: async () => { throw Error('secret token'); } })).toEqual({ state: 'unavailable', windows: [] });
  });
  it('stores the latest completed request per transport without summing repeated context', () => {
    const ledger = new ProviderRequestUsage();
    ledger.record('openai', { input_tokens: 10, output_tokens: 5, total_tokens: 15 });
    ledger.record('openai', { input_tokens: 12, output_tokens: 6, total_tokens: 18 });
    ledger.record('codex', { input_tokens: 100, output_tokens: 2, total_tokens: 102 });
    expect(ledger.snapshot().openai?.totalTokens).toBe(18);
    expect(ledger.snapshot().codex?.totalTokens).toBe(102);
    ledger.record('openai', { total_tokens: -1 });
    expect(ledger.snapshot().openai?.totalTokens).toBe(18);
    const oldEpoch = ledger.epoch();
    ledger.invalidate();
    ledger.record('openai', { total_tokens: 99 }, oldEpoch);
    expect(ledger.snapshot()).toEqual({});
  });
});
it('retains only a verified opaque identity for CLI fallback after a quota network failure',async()=>{
  const result=await readCodexQuota({acquireCredentials:async()=>({accessToken:'private',accountId:'owned-account'})},async()=>{throw new Error('offline');});
  expect(result).toMatchObject({state:'unavailable',windows:[],accountKey:expect.any(String)});expect(JSON.stringify(result)).not.toContain('owned-account');
});
it('identifies the CLI selected workspace and does not treat API-key sessions as subscription accounts',async()=>{
  const {codexUsageIdentity}=await import('../src/main/localCliUsage');const {usageAccountKey}=await import('../src/main/localSubscriptionUsage');
  expect(codexUsageIdentity({account:{type:'chatgpt'},workspaceRouting:{chatgptAccountId:'workspace'}})).toBe(usageAccountKey('codex','workspace'));
  expect(codexUsageIdentity({account:{type:'chatgpt'}},'verified-file-key')).toBe('verified-file-key');
  expect(codexUsageIdentity({account:{type:'apiKey'}},'old-file-key')).toBeUndefined();
});

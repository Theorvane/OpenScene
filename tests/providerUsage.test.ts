import { describe, expect, it, vi } from 'vitest';
import { parseCodexQuota, readCodexQuota, ProviderRequestUsage } from '../src/main/providerUsage';

describe('provider usage', () => {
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
    expect(result).toEqual({ state: 'available', windows: [{ usedPercent: 42 }] });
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

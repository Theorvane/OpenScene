import { usageAccountKey, readUsageResponse } from './localSubscriptionUsage';
import type { CodexQuota, ProviderQuotaWindow, ProviderRecentRequest } from '../shared/providerUsage';
import type { LocalChatRuntime } from '../shared/agentChat';

function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
function finite(value: unknown): value is number { return typeof value === 'number' && Number.isFinite(value); }
export function parseCodexQuota(payload: unknown): ProviderQuotaWindow[] {
  const limits = object(object(payload).rate_limit);
  return [limits.primary_window, limits.secondary_window].flatMap(value => {
    const row = object(value);
    if (!finite(row.used_percent) || row.used_percent < 0 || row.used_percent > 100) return [];
    return [{ usedPercent: row.used_percent,
      ...(finite(row.limit_window_seconds) && row.limit_window_seconds > 0 ? { windowSeconds: row.limit_window_seconds } : {}),
      ...(finite(row.reset_at) && row.reset_at > 0 && row.reset_at < 8_640_000_000_000 ? { resetsAt: row.reset_at * 1000 } : {}) }];
  });
}

/** Fixed origin, no redirects, short timeout; never forward upstream bodies/errors to the renderer. */
export async function readCodexQuota(service: { acquireCredentials(): Promise<{ accessToken: string; accountId: string }> }, fetchImpl: typeof fetch = fetch): Promise<CodexQuota> {
  const unavailable: CodexQuota = { state: 'unavailable', windows: [] };
  try {
    const credentials = await service.acquireCredentials();
    let windows: ProviderQuotaWindow[] = [];
    try {
      const response = await fetchImpl('https://chatgpt.com/backend-api/wham/usage', {
        headers: { Authorization: `Bearer ${credentials.accessToken}`, 'ChatGPT-Account-Id': credentials.accountId, Accept: 'application/json' },
        redirect: 'error', signal: AbortSignal.timeout(10_000)
      });
      if (response.ok) windows = parseCodexQuota(await readUsageResponse(response));
      else await response.body?.cancel();
    } catch { /* Keep a verified identity for a same-account CLI fallback. */ }
    const current = await service.acquireCredentials();
    if (current.accountId !== credentials.accountId || current.accessToken !== credentials.accessToken) return unavailable;
    return { state: windows.length ? 'available' : 'unavailable', windows, accountKey: usageAccountKey('codex', credentials.accountId) };
  } catch { return unavailable; }
}

export class ProviderRequestUsage {
  private generation = 0;
  epoch(): number { return this.generation; }
  invalidate(): void { this.generation++; this.latest.clear(); }
  private readonly latest = new Map<string, ProviderRecentRequest>();
  record(provider: string, usage: { total_tokens?: number; input_tokens?: number; output_tokens?: number } | undefined, epoch = this.generation): void {
    if (epoch !== this.generation || !usage) return;
    const total = usage.total_tokens ?? ((usage.input_tokens ?? 0) + (usage.output_tokens ?? 0));
    if (!Number.isSafeInteger(total) || total <= 0) return;
    this.latest.set(provider, { totalTokens: total, reportedAt: Date.now() });
  }
  snapshot(): Readonly<Record<string, ProviderRecentRequest>> { return Object.fromEntries(this.latest); }
}
export const providerRequestUsage = new ProviderRequestUsage();

export function localCliTokenTotal(runtime: LocalChatRuntime, value: unknown): number | undefined {
  const usage = object(value);
  const count = (token: unknown): number => typeof token === 'number' && Number.isSafeInteger(token) && token >= 0 ? token : 0;
  if (runtime === 'opencode') {
    const cache = object(usage.cache);
    return count(usage.total) || (count(usage.input) + count(usage.output) + count(usage.reasoning) + count(cache.read) + count(cache.write)) || undefined;
  }
  const total = count(usage.total_tokens) || count(usage.input_tokens) + count(usage.output_tokens) +
    (runtime === 'claude-code' ? count(usage.cache_read_input_tokens) + count(usage.cache_creation_input_tokens) : 0);
  return total || undefined;
}

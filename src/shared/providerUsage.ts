import type { LocalChatRuntime } from './agentChat';

/** Main-only credentials are intentionally absent from the status-bar contract. */
export type ProviderQuotaWindow = {
  readonly usedPercent: number;
  readonly label?: string;
  readonly windowSeconds?: number;
  readonly resetsAt?: number;
};
export type CodexQuota = {
  readonly accountKey?: string;
  readonly state: 'available' | 'unavailable';
  readonly windows: readonly ProviderQuotaWindow[];
};
export type ProviderRecentRequest = {
  readonly totalTokens: number;
  readonly reportedAt: number;
};
export type ProviderUsageSnapshot = {
  readonly codex: CodexQuota | null;
  readonly cliAccountKeys?: Partial<Record<LocalChatRuntime, string>>;
  readonly cliQuotas?: Partial<Record<LocalChatRuntime, readonly ProviderQuotaWindow[]>>;
  /** Latest completed request observed by this app process, keyed by connection. */
  readonly recentRequests: Readonly<Record<string, ProviderRecentRequest>>;
};

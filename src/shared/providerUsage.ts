/** Main-only credentials are intentionally absent from the status-bar contract. */
export type ProviderQuotaWindow = {
  readonly usedPercent: number;
  readonly windowSeconds?: number;
  readonly resetsAt?: number;
};
export type CodexQuota = {
  readonly state: 'available' | 'unavailable';
  readonly windows: readonly ProviderQuotaWindow[];
};
export type ProviderRecentRequest = {
  readonly totalTokens: number;
  readonly reportedAt: number;
};
export type ProviderUsageSnapshot = {
  readonly codex: CodexQuota | null;
  /** Latest completed Edit Agent/AutoClip request this app process observed, not an account total. */
  readonly recentRequests: Readonly<Record<string, ProviderRecentRequest>>;
};

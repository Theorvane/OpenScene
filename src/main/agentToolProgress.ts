import type { AgentChatToolProgress } from '../shared/agentChat';

export type ReportToolProgress = (progress: AgentChatToolProgress) => void;

export function toolProgressReporter(config: { configurable?: Record<string, unknown> } | undefined): ReportToolProgress | undefined {
  const reporter = config?.configurable?.reportAgentToolProgress;
  return typeof reporter === 'function' ? reporter as ReportToolProgress : undefined;
}

export function measuredToolPercent(completed: number, total: number | undefined): number | undefined {
  if (!Number.isFinite(completed) || completed < 0 || total === undefined || !Number.isFinite(total) || total <= 0) return undefined;
  return Math.round(100 * Math.min(1, completed / total));
}

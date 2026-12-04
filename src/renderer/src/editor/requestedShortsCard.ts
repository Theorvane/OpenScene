import type { AgentChatDisplayMessage } from '../../../shared/agentChat';
import type { ShortsJob, ShortsJobStage } from '../../../shared/shortsTypes';
import { formatShortsStageLabel } from './shorts/shortsReviewState';

export const SHORTS_CARD_TOOL_NAMES: ReadonlySet<string> = new Set([
  'startShortsSelection',
  'createAutoClipShorts',
  'createShortsProjects',
  'exportShortsVideos',
  'getShortsJob',
  'listShortsJobs'
]);

const VALID_SHORTS_STAGES: ReadonlySet<ShortsJobStage> = new Set([
  'transcribing',
  'selecting',
  'review',
  'creating',
  'exporting',
  'completed',
  'partial',
  'failed',
  'cancelling',
  'cancelled'
]);

export type RequestedShortsCardSummary = {
  readonly editTabs?: boolean;
  readonly sourceProjectId: string;
  readonly jobId: string;
  readonly stage: ShortsJobStage;
  readonly stageLabel: string;
  readonly cleanupComplete: boolean;
  readonly candidateCount: number;
  readonly resultCount: number;
  readonly ownedProjectIds: readonly string[];
};

type ParsedShortsJobRecord = {
  readonly outputMode?: 'edit-tabs';
  readonly id: string;
  readonly sourceProjectId: string;
  readonly parentJobId?: string;
  readonly stage: ShortsJobStage;
  readonly cleanupComplete: boolean;
  readonly candidateCount: number;
  readonly resultProjectIds: readonly string[];
  readonly createdAt: string;
};

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function isShortsJobStage(value: unknown): value is ShortsJobStage {
  return typeof value === 'string' && VALID_SHORTS_STAGES.has(value as ShortsJobStage);
}

/** True when a durable job is a reviewable source job belonging to `sourceProjectId`. */
export function isReviewableSourceShortsJob(job: ShortsJob, sourceProjectId: string): boolean {
  return job.sourceProjectId === sourceProjectId && !job.parentJobId && job.outputMode !== 'edit-tabs' && (job.recipes?.length ?? 0) > 0;
}

/** Returns the source project plus any materialized result project IDs owned by the job. */
export function shortsJobOwnedProjectIds(job: Pick<ShortsJob, 'sourceProjectId' | 'items'>): readonly string[] {
  const owned = new Set<string>([job.sourceProjectId]);
  for (const item of job.items) {
    if (isNonEmptyString(item.resultProjectId)) {
      owned.add(item.resultProjectId);
    }
  }
  return [...owned];
}

function parseShortsJobRecord(value: unknown): ParsedShortsJobRecord | null {
  if (!isPlainRecord(value)) return null;
  if (!isNonEmptyString(value['id'])) return null;
  if (!isNonEmptyString(value['sourceProjectId'])) return null;
  if (!isShortsJobStage(value['stage'])) return null;
  if (typeof value['cleanupComplete'] !== 'boolean') return null;

  const rawParentJobId = value['parentJobId'];
  if (rawParentJobId !== undefined && !isNonEmptyString(rawParentJobId)) return null;

  const rawItems = value['items'];
  if (!Array.isArray(rawItems)) return null;
  const resultProjectIds: string[] = [];
  for (const item of rawItems) {
    if (!isPlainRecord(item)) return null;
    const resultProjectId = item['resultProjectId'];
    if (resultProjectId !== undefined && !isNonEmptyString(resultProjectId)) return null;
    if (isNonEmptyString(resultProjectId) && !resultProjectIds.includes(resultProjectId)) {
      resultProjectIds.push(resultProjectId);
    }
  }

  const rawRecipes = value['recipes'];
  let candidateCount = 0;
  if (rawRecipes !== undefined) {
    if (!Array.isArray(rawRecipes)) return null;
    for (const recipe of rawRecipes) {
      if (!isPlainRecord(recipe)) return null;
      const candidate = recipe['candidate'];
      if (!isPlainRecord(candidate) || !isNonEmptyString(candidate['id'])) return null;
      candidateCount += 1;
    }
  }

  const createdAt = typeof value['createdAt'] === 'string' ? value['createdAt'] : '';
  return {
    ...(value['outputMode'] === 'edit-tabs' ? { outputMode: 'edit-tabs' } : {}),
    id: value['id'],
    sourceProjectId: value['sourceProjectId'],
    ...(rawParentJobId === undefined ? {} : { parentJobId: rawParentJobId }),
    stage: value['stage'],
    cleanupComplete: value['cleanupComplete'],
    candidateCount,
    resultProjectIds,
    createdAt
  };
}

function isJobInProjectScope(job: ParsedShortsJobRecord, activeProjectId: string): boolean {
  return job.sourceProjectId === activeProjectId || job.resultProjectIds.includes(activeProjectId);
}

/**
 * Pure structural parser extracting reviewable shorts job summaries strictly from
 * validated shorts tool messages (`{ ok: true, value: ShortsJob | ShortsJob[] }`).
 * Never inspects user or assistant free text.
 */
export function extractRequestedShortsCards(
  message: AgentChatDisplayMessage,
  activeProjectId: string | null
): readonly RequestedShortsCardSummary[] {
  if (!isNonEmptyString(activeProjectId)) return [];
  if (message.role !== 'tool') return [];
  if (!isNonEmptyString(message.toolName) || !SHORTS_CARD_TOOL_NAMES.has(message.toolName)) return [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(message.text.trim());
  } catch {
    return [];
  }
  if (!isPlainRecord(parsed) || parsed['ok'] !== true || !('value' in parsed)) return [];

  const rawValue = parsed['value'];
  const rawRecords = Array.isArray(rawValue) ? rawValue : [rawValue];
  const jobs = rawRecords
    .map(parseShortsJobRecord)
    .filter((job): job is ParsedShortsJobRecord => job !== null);
  if (jobs.length === 0) return [];

  const cardsByKey = new Map<string, { readonly summary: RequestedShortsCardSummary; readonly isSource: boolean; readonly createdAt: string }>();

  for (const job of jobs) {
    if (!isJobInProjectScope(job, activeProjectId)) continue;

    const isSource = job.parentJobId === undefined;
    if (isSource) {
      if (job.candidateCount <= 0 && job.outputMode !== 'edit-tabs') continue;
    } else if (job.parentJobId === job.id || (job.candidateCount <= 0 && job.resultProjectIds.length === 0)) {
      continue;
    }

    const reviewJobId = isSource ? job.id : job.parentJobId!;
    const key = `${job.sourceProjectId}:${reviewJobId}`;
    const owned = new Set<string>([job.sourceProjectId, ...job.resultProjectIds]);
    const existing = cardsByKey.get(key);

    if (existing) {
      const mergedOwned = [...new Set([...existing.summary.ownedProjectIds, ...owned])];
      if (isSource && !existing.isSource) {
        cardsByKey.set(key, {
          isSource: true,
          createdAt: job.createdAt,
          summary: {
            ...(job.outputMode === 'edit-tabs' ? { editTabs: true } : {}),
            sourceProjectId: job.sourceProjectId,
            jobId: reviewJobId,
            stage: job.stage,
            stageLabel: formatShortsStageLabel(job.stage, job.cleanupComplete),
            cleanupComplete: job.cleanupComplete,
            candidateCount: job.candidateCount,
            resultCount: Math.max(job.resultProjectIds.length, existing.summary.resultCount),
            ownedProjectIds: mergedOwned
          }
        });
      } else {
        cardsByKey.set(key, {
          isSource: existing.isSource,
          createdAt: existing.createdAt,
          summary: {
            ...existing.summary,
            candidateCount: Math.max(existing.summary.candidateCount, job.candidateCount),
            resultCount: Math.max(existing.summary.resultCount, job.resultProjectIds.length),
            ownedProjectIds: mergedOwned
          }
        });
      }
      continue;
    }

    cardsByKey.set(key, {
      isSource,
      createdAt: job.createdAt,
      summary: {
        ...(job.outputMode === 'edit-tabs' ? { editTabs: true } : {}),
        sourceProjectId: job.sourceProjectId,
        jobId: reviewJobId,
        stage: job.stage,
        stageLabel: formatShortsStageLabel(job.stage, job.cleanupComplete),
        cleanupComplete: job.cleanupComplete,
        candidateCount: job.candidateCount,
        resultCount: job.resultProjectIds.length,
        ownedProjectIds: [...owned]
      }
    });
  }

  return [...cardsByKey.values()]
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
    .map((entry) => entry.summary);
}

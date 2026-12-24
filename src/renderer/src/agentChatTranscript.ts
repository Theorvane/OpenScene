/** Transcript reconciliation and tool result summaries. */

import type { AgentChatDisplayMessage } from '../../shared/agentChat';

/**
 * Keeps the user's turn on screen when a turn fails. The main process records
 * a message only once the graph accepts it, so a provider error can come back
 * with a transcript that never contains what was just typed.
 */
export function mergePendingUserMessage(
  serverMessages: readonly AgentChatDisplayMessage[],
  pending: AgentChatDisplayMessage
): readonly AgentChatDisplayMessage[] {
  const lastUserMessage = [...serverMessages].reverse().find((message) => message.role === 'user');
  return lastUserMessage?.text === pending.text ? serverMessages : [...serverMessages, pending];
}

export type AgentChatToolStatus = 'ok' | 'failed' | 'unknown';

export interface AgentChatToolResult {
  readonly status: AgentChatToolStatus;
  /** One line for the collapsed row. */
  readonly summary: string;
  /** The full payload, pretty-printed when it is JSON. */
  readonly detail: string;
}

export type SavedVideoEdit = { readonly id: string; readonly name: string };

export function savedVideoEditForTool(message: AgentChatDisplayMessage, activeProjectId: string | null): SavedVideoEdit | null {
  if (message.role !== 'tool' || (message.toolName !== 'createProjectEdit' && message.toolName !== 'renderHyperframesTitle') || !activeProjectId) return null;
  try {
    const record = JSON.parse(message.text) as Record<string, unknown>;
    if (record.success !== true || record.parentProjectId !== activeProjectId || typeof record.projectId !== 'string' ||
      !/^[\w-]{1,128}$/u.test(record.projectId) || record.projectId === activeProjectId ||
      typeof record.name !== 'string' || !record.name.trim()) return null;
    return { id: record.projectId, name: record.name.slice(0, 128) };
  } catch {
    return null;
  }
}

const SUMMARY_MAX_LENGTH = 90;

function truncate(text: string, limit: number): string {
  const collapsed = text.replace(/\s+/g, ' ').trim();
  return collapsed.length <= limit ? collapsed : `${collapsed.slice(0, limit - 1)}…`;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Names the payload carries, so the collapsed row says what came back. */
function summarizeFields(record: Record<string, unknown>): string {
  const fields = Object.keys(record).filter((key) => key !== 'success');
  return fields.length === 0 ? 'no payload' : truncate(fields.join(', '), SUMMARY_MAX_LENGTH);
}

export function describeAgentChatToolResult(text: string): AgentChatToolResult {
  const trimmed = text.trim();
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    const firstLine = trimmed.split('\n').find((line) => line.trim().length > 0) ?? '';
    const failed = /^Tool ".+" failed:/u.test(firstLine);
    return { status: failed ? 'failed' : 'unknown', summary: truncate(firstLine, SUMMARY_MAX_LENGTH), detail: trimmed };
  }
  if (!isPlainRecord(parsed)) {
    return { status: 'unknown', summary: truncate(trimmed, SUMMARY_MAX_LENGTH), detail: trimmed };
  }

  const success = parsed['success'] ?? parsed['ok'];
  const value = isPlainRecord(parsed['value']) ? parsed['value'] : parsed;
  const stageFailed = value['stage'] === 'failed' || value['stage'] === 'partial';
  const failedItem = Array.isArray(value['items']) ? value['items'].find(item => isPlainRecord(item) && typeof item['error'] === 'string') : undefined;
  const rawError = parsed['error'] ?? (stageFailed ? value['error'] ?? failedItem?.error : undefined);
  const error = isPlainRecord(rawError) ? rawError.message : rawError;
  const failed = success === false || typeof error === 'string' || stageFailed || parsed['isError'] === true;
  return {
    status: failed ? 'failed' : success === true ? 'ok' : 'unknown',
    summary: typeof error === 'string' && error.trim().length > 0
      ? truncate(error, SUMMARY_MAX_LENGTH)
      : summarizeFields(parsed),
    detail: JSON.stringify(parsed, null, 2)
  };
}

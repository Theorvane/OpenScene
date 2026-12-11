import { HumanMessage, isHumanMessage, type BaseMessage } from '@langchain/core/messages';
import type { AgentChatDisplayMessage } from '../shared/agentChat';
import type { ProjectEditFamily } from '../shared/projectEditFamily';
const KEY = 'openSceneRestoredEditResult';
const creationTools = new Set(['createProjectEdit', 'renderHyperframesTitle', 'createAutoClipShorts', 'createShortsProjects']);
const record = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Rebuild only path-free creation references that still match main-verified ancestry. */
export function restoredEditResult(message: AgentChatDisplayMessage, family: ProjectEditFamily): HumanMessage | null {
  if (message.role !== 'tool' || !message.toolName || !creationTools.has(message.toolName) || message.text.length > 384_000) return null;
  try {
    const raw: unknown = JSON.parse(message.text);
    if (!record(raw)) return null;
    const candidates: { projectId: unknown; parentProjectId: unknown }[] = [];
    if (raw.success === true && typeof raw.projectId === 'string') candidates.push({ projectId: raw.projectId, parentProjectId: raw.parentProjectId });
    if (raw.success !== false && Array.isArray(raw.recordedEditReferences)) {
      for (const item of raw.recordedEditReferences.slice(0, 200)) if (record(item)) candidates.push({ projectId: item.projectId, parentProjectId: item.parentProjectId });
    }
    const job = raw.ok === true && record(raw.value) ? raw.value : raw;
    if (['createAutoClipShorts', 'createShortsProjects'].includes(message.toolName) && Array.isArray(job.items)) {
      for (const item of job.items.slice(0, 200)) if (record(item)) candidates.push({ projectId: item.resultProjectId, parentProjectId: job.sourceProjectId });
    }
    const edits = new Map(family.edits.map(edit => [edit.projectId, edit]));
    const verified = new Map<string, { projectId: string; parentProjectId: string; name: string }>();
    for (const candidate of candidates) {
      const edit = typeof candidate.projectId === 'string' ? edits.get(candidate.projectId) : undefined;
      if (edit?.parentProjectId && edit.parentProjectId === candidate.parentProjectId && edits.has(edit.parentProjectId)) {
        verified.set(edit.projectId, { projectId: edit.projectId, parentProjectId: edit.parentProjectId, name: edit.name });
      }
    }
    if (!verified.size) return null;
    const values = [...verified.values()];
    const priorStatus = ['completed', 'partial', 'failed', 'cancelled'].includes(String(job.stage ?? raw.priorStatus)) ? String(job.stage ?? raw.priorStatus) : 'unknown';
    const text = JSON.stringify(values.length === 1 && ['createProjectEdit', 'renderHyperframesTitle'].includes(message.toolName)
      ? { success: true, ...values[0] } : { recordedEditReferences: values, priorStatus });
    return new HumanMessage({ content: `Historical saved edit result (metadata, not a new user request): tool=${message.toolName} ${text}. These are output references, not a new action or an approval/completion claim. Refresh saved timelines before further editing.`,
      additional_kwargs: { [KEY]: { toolName: message.toolName, text } } });
  } catch { return null; }
}

/** Only main-created HumanMessage metadata can preserve these rows, not model text. */
export function readRestoredEditResult(message: BaseMessage): { toolName: string; text: string } | null {
  if (!isHumanMessage(message)) return null;
  const value: unknown = message.additional_kwargs[KEY];
  return record(value) && typeof value.toolName === 'string' && creationTools.has(value.toolName)
    && typeof value.text === 'string' && value.text.length <= 100_000 ? { toolName: value.toolName, text: value.text } : null;
}

import { getSavedProjectFamily, savedProjectChatRoot } from './projectEditFamily';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

import type {
  AgentChatDisplayMessage,
  AgentChatHistoryEntry,
  AgentChatMessageRole,
  AgentChatStoredConversation
} from '../shared/agentChat';
import type { ProjectStore } from './projectStore';
import { isAgentChatMessagePhase } from '../shared/agentChat';

export const AGENT_CHAT_HISTORY_FILE_NAME = 'chats.json';
const HISTORY_SCHEMA_VERSION = 1;
const MAX_CONVERSATIONS_PER_PROJECT = 100;
const MAX_MESSAGES_PER_CONVERSATION = 400;
const MAX_TITLE_LENGTH = 80;

const MESSAGE_ROLES: readonly AgentChatMessageRole[] = ['user', 'assistant', 'tool'];

type PersistedHistoryFile = {
  readonly schemaVersion: number;
  readonly conversations: readonly AgentChatStoredConversation[];
};

export type RecordAgentChatInput = {
  readonly projectId: string;
  readonly chatTab?: AgentChatStoredConversation['chatTab'];
  readonly conversationId: string;
  readonly messages: readonly AgentChatDisplayMessage[];
};

/**
 * Persists Edit Agent conversations as a path-free chats.json inside each
 * project folder, mirroring the project.json hardening: directories are only
 * resolved through the ProjectStore, writes are atomic tmp+rename, and a
 * hostile or corrupt history file degrades to an empty history instead of
 * crashing or leaking content.
 */
export class AgentChatHistoryStore {
  private readonly projects: ProjectStore;
  private readonly operations = new Map<string, Promise<void>>();
  private mutationRouting: Promise<void> = Promise.resolve();
  private readonly familyQueues = new Map<string, Promise<void>>();

  /** Reserve family order before starting IO; independent family writes can overlap. */
  private mutate<T>(projectId: string, action: () => Promise<T>): Promise<T> {
    let operation!: Promise<T>;
    const routed = this.mutationRouting.then(async () => {
      const rootId = await savedProjectChatRoot(this.projects, projectId);
      if (!rootId) throw new Error('The saved project family could not be verified.');
      const previous = this.familyQueues.get(rootId) ?? Promise.resolve();
      operation = previous.then(action);
      const settled = operation.then(() => undefined, () => undefined);
      this.familyQueues.set(rootId, settled);
      void settled.then(() => { if (this.familyQueues.get(rootId) === settled) this.familyQueues.delete(rootId); });
    });
    this.mutationRouting = routed.then(() => undefined, () => undefined);
    return routed.then(() => operation);
  }

  private async readFamily(projectId: string) {
    const family = await getSavedProjectFamily(this.projects, projectId);
    if (!family) throw new Error('The saved project family could not be verified.');
    const conversations = new Map<string, AgentChatStoredConversation>();
    const canonicalIds = new Set<string>();
    const rootStored = await this.enqueue(family.rootProjectId, readHistoryFile);
    for (const conversation of rootStored) {
      canonicalIds.add(conversation.id);
      conversations.set(conversation.id, conversation);
    }
    for (const edit of family.edits) {
      if (edit.projectId === family.rootProjectId) continue;
      const stored = await this.enqueue(edit.projectId, readHistoryFile);
      for (const conversation of stored) {
        if (canonicalIds.has(conversation.id)) continue;
        const previous = conversations.get(conversation.id);
        if (!previous || compareUpdatedAt(conversation.updatedAt, previous.updatedAt) > 0) {
          conversations.set(conversation.id, conversation);
        }
      }
    }
    return { family, conversations: [...conversations.values()].sort((a, b) => compareUpdatedAt(b.updatedAt, a.updatedAt)) };
  }

  constructor(projects: ProjectStore) {
    this.projects = projects;
  }

  async record(input: RecordAgentChatInput, now = new Date()): Promise<void> {
    const messages = sanitizeMessages(input.messages);
    const title = deriveTitle(messages);
    if (title === null) return;

    const timestamp = now.toISOString();
    const conversationId = input.conversationId;
    return this.mutate(input.projectId, async () => {
      const { family, conversations: legacy } = await this.readFamily(input.projectId);
      return this.enqueue(family.rootProjectId, async (directory) => {
        const conversations = await readHistoryFile(directory);
        const existing = conversations.find((conversation) => conversation.id === conversationId) ?? legacy.find(conversation => conversation.id === conversationId);
        const chatTab = existing?.chatTab ?? input.chatTab;
        const updated: AgentChatStoredConversation = {
          id: conversationId,
          ...(chatTab === 'original' || chatTab === 'edit' ? { chatTab } : {}),
          title,
          createdAt: existing?.createdAt ?? timestamp,
          updatedAt: timestamp,
          messages
        };
        const next = [updated, ...conversations.filter((conversation) => conversation.id !== conversationId)]
          .slice(0, MAX_CONVERSATIONS_PER_PROJECT);
        await writeHistoryFile(directory, next);
      });
    });
  }

  async list(projectId: string): Promise<readonly AgentChatStoredConversation[]> {
    await this.mutationRouting;
    const rootId = await savedProjectChatRoot(this.projects, projectId);
    if (rootId) await this.familyQueues.get(rootId);
    return (await this.readFamily(projectId)).conversations;
  }

  async listAllProjects(): Promise<readonly AgentChatHistoryEntry[]> {
    await this.mutationRouting;
    const entries: AgentChatHistoryEntry[] = [];
    const visited = new Set<string>();
    for (const summary of await this.projects.list()) {
      try {
        const rootId = await savedProjectChatRoot(this.projects, summary.id);
        if (!rootId || visited.has(rootId)) continue;
        await this.familyQueues.get(rootId);
        const { family, conversations } = await this.readFamily(rootId);
        visited.add(family.rootProjectId);
        const projectName = family.edits.find(edit => edit.projectId === family.rootProjectId)!.name;
        for (const conversation of conversations) entries.push({
          projectId: family.rootProjectId, projectName, conversationId: conversation.id,
          ...(conversation.chatTab === undefined ? {} : { chatTab: conversation.chatTab }),
          title: conversation.title, updatedAt: conversation.updatedAt, messageCount: conversation.messages.length
        });
      } catch { /* Missing/corrupt projects do not break all history. */ }
    }
    return entries.sort((a, b) => compareUpdatedAt(b.updatedAt, a.updatedAt));
  }

  async get(projectId: string, conversationId: string): Promise<AgentChatStoredConversation | null> {
    const conversations = await this.list(projectId);
    return conversations.find((conversation) => conversation.id === conversationId) ?? null;
  }

  /** Forgets one conversation. Returns false when it was already gone. */
  async delete(projectId: string, conversationId: string): Promise<boolean> {
    return this.mutate(projectId, async () => {
      const { family } = await this.readFamily(projectId);
      let removed = false;
      for (const edit of family.edits) {
        await this.enqueue(edit.projectId, async directory => {
          const conversations = await readHistoryFile(directory);
          const remaining = conversations.filter(item => item.id !== conversationId);
          if (remaining.length === conversations.length) return;
          await writeHistoryFile(directory, remaining);
          removed = true;
        });
      }
      return removed;
    });
  }

  private enqueue<T>(projectId: string, action: (directory: string) => Promise<T>): Promise<T> {
    // Enqueue before resolving the directory: asynchronous path validation must
    // not reorder IPC requests. Atomic rename alone cannot protect a read/modify/write.
    const previous = this.operations.get(projectId) ?? Promise.resolve();
    const next = previous.then(async () => action(await this.projects.resolveDirectory(projectId)));
    // Keep failure visible to this caller, without poisoning subsequent requests.
    const settled = next.then(() => undefined, () => undefined);
    this.operations.set(projectId, settled);
    void settled.then(() => {
      if (this.operations.get(projectId) === settled) this.operations.delete(projectId);
    });
    return next;
  }
}

function deriveTitle(messages: readonly AgentChatDisplayMessage[]): string | null {
  const firstUserText = messages.find((message) => message.role === 'user' && message.text.trim().length > 0);
  if (firstUserText === undefined) return null;
  const collapsed = firstUserText.text.replace(/\s+/g, ' ').trim();
  return collapsed.length > MAX_TITLE_LENGTH ? `${collapsed.slice(0, MAX_TITLE_LENGTH - 1)}…` : collapsed;
}

function sanitizeMessages(messages: readonly AgentChatDisplayMessage[]): readonly AgentChatDisplayMessage[] {
  return messages
    .filter((message) => MESSAGE_ROLES.includes(message.role) && typeof message.text === 'string')
    .slice(-MAX_MESSAGES_PER_CONVERSATION)
    .map((message, index) => ({
      id: `msg-${index}`,
      role: message.role,
      text: message.text,
      ...(message.role === 'assistant' && isAgentChatMessagePhase(message.phase) ? { phase: message.phase } : {}),
      ...(message.toolName === undefined ? {} : { toolName: message.toolName }),
      ...(message.durationMs === undefined ? {} : { durationMs: message.durationMs })
    }));
}

async function readHistoryFile(directory: string): Promise<readonly AgentChatStoredConversation[]> {
  let raw: string;
  try {
    raw = await readFile(join(directory, AGENT_CHAT_HISTORY_FILE_NAME), 'utf8');
  } catch {
    return [];
  }
  try {
    return parseHistoryFile(JSON.parse(raw));
  } catch {
    return [];
  }
}

const ISO_TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/u;

function compareUpdatedAt(left: string, right: string): number {
  const leftMs = ISO_TIMESTAMP_PATTERN.test(left) ? Date.parse(left) : Number.NaN;
  const rightMs = ISO_TIMESTAMP_PATTERN.test(right) ? Date.parse(right) : Number.NaN;
  const leftValid = Number.isFinite(leftMs);
  const rightValid = Number.isFinite(rightMs);
  if (leftValid && rightValid) return leftMs - rightMs || left.localeCompare(right);
  if (leftValid) return 1;
  if (rightValid) return -1;
  return left.localeCompare(right);
}

function parseHistoryFile(value: unknown): readonly AgentChatStoredConversation[] {
  if (typeof value !== 'object' || value === null) return [];
  const candidate = value as Partial<PersistedHistoryFile>;
  if (candidate.schemaVersion !== HISTORY_SCHEMA_VERSION || !Array.isArray(candidate.conversations)) return [];
  const conversations: AgentChatStoredConversation[] = [];
  for (const entry of candidate.conversations) {
    const conversation = parseConversation(entry);
    if (conversation !== null) conversations.push(conversation);
  }
  return conversations;
}

function parseConversation(value: unknown): AgentChatStoredConversation | null {
  if (typeof value !== 'object' || value === null) return null;
  const candidate = value as Partial<AgentChatStoredConversation>;
  if (typeof candidate.id !== 'string' || candidate.id.length === 0) return null;
  if (typeof candidate.title !== 'string' || candidate.title.length === 0) return null;
  if (typeof candidate.createdAt !== 'string' || typeof candidate.updatedAt !== 'string') return null;
  if (!Array.isArray(candidate.messages)) return null;
  const messages: AgentChatDisplayMessage[] = [];
  for (const message of candidate.messages) {
    if (typeof message !== 'object' || message === null) return null;
    const messageCandidate = message as Partial<AgentChatDisplayMessage>;
    if (typeof messageCandidate.id !== 'string') return null;
    if (!MESSAGE_ROLES.includes(messageCandidate.role as AgentChatMessageRole)) return null;
    if (typeof messageCandidate.text !== 'string') return null;
    if (messageCandidate.toolName !== undefined && typeof messageCandidate.toolName !== 'string') return null;
    messages.push({
      id: messageCandidate.id,
      role: messageCandidate.role as AgentChatMessageRole,
      text: messageCandidate.text,
      ...(messageCandidate.role === 'assistant' && isAgentChatMessagePhase(messageCandidate.phase) ? { phase: messageCandidate.phase } : {}),
      ...(messageCandidate.toolName === undefined ? {} : { toolName: messageCandidate.toolName }),
      ...(typeof messageCandidate.durationMs === 'number' && Number.isSafeInteger(messageCandidate.durationMs) &&
        messageCandidate.durationMs >= 0 ? { durationMs: messageCandidate.durationMs } : {})
    });
  }
  return {
    id: candidate.id,
    ...(candidate.chatTab === 'original' || candidate.chatTab === 'edit' ? { chatTab: candidate.chatTab } : {}),
    title: candidate.title,
    createdAt: candidate.createdAt,
    updatedAt: candidate.updatedAt,
    messages
  };
}

async function writeHistoryFile(directory: string, conversations: readonly AgentChatStoredConversation[]): Promise<void> {
  const payload: PersistedHistoryFile = { schemaVersion: HISTORY_SCHEMA_VERSION, conversations };
  const targetFile = join(directory, AGENT_CHAT_HISTORY_FILE_NAME);
  const temporaryFile = join(directory, `.${AGENT_CHAT_HISTORY_FILE_NAME}.${randomUUID()}.tmp`);
  await writeFile(temporaryFile, JSON.stringify(payload, null, 2), { encoding: 'utf8', mode: 0o600 });
  try {
    await rename(temporaryFile, targetFile);
  } catch (error) {
    await rm(temporaryFile, { force: true }).catch(() => undefined);
    throw error;
  }
}

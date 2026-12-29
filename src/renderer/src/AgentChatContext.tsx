import { createContext, useContext, useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import type { AgentChatApprovalMode, AgentChatToolActivity } from '../../shared/agentChat';
import type { AgentChatContextUsage, AgentChatDisplayMessage, AgentChatHistoryEntry, AgentChatStatus, AgentToolApprovalDecision, AgentToolCallProposal, AgentChatInteractionMode } from '../../shared/agentChat';
import { LOCAL_CHAT_MODEL_IDS, prepareProjectForAgentApproval, prepareProjectForAgentSend, type LocalChatModel, type LocalChatRuntime } from '../../shared/agentChat';
import type { EditAgentProjectContext } from '../../shared/editAgentContext';
import type { AiDomainModelConfig } from '../../shared/aiDomainModels';
import { isProviderConnected } from '../../shared/llmProviders';
import { type ReasoningEffort } from '../../shared/openAiAuth';
import {
  REASONING_EFFORT_STORAGE_KEY,
  parseReasoningEfforts,
  resolveReasoningEffort,
  serializeReasoningEfforts,
  withReasoningEffort
} from './reasoningEffortPreferences';
import { buildAgentChatSessionRows, type AgentChatSessionRow } from './agentChatSessions';
import { mergePendingUserMessage } from './agentChatTranscript';
import { useAiDomainModel } from './AiDomainModelContext';
import { useLlmModel } from './LlmProviderContext';
import { readProjectChatDraft, writeProjectChatDraft } from './workspaceRestore';

function createConversationId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `conv-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

type QueuedMessage = { readonly id: string; readonly text: string };

interface AgentChatController {
  readonly approvalMode: AgentChatApprovalMode;
  readonly activity: AgentChatToolActivity | null;
  readonly setApprovalMode: (mode: AgentChatApprovalMode) => void;
  readonly interactionMode: AgentChatInteractionMode;
  readonly selectedModel: AiDomainModelConfig;
  readonly isLocalModel: boolean;
  readonly hasConnectedProvider: boolean;
  /** True when the selected model's provider is usable: local, or cloud with a stored key. */
  readonly modelReady: boolean;
  readonly localChatRuntime: LocalChatRuntime | null;
  readonly localChatModel: LocalChatModel | null;
  readonly setLocalChatRuntime: (runtime: LocalChatRuntime | null, model?: LocalChatModel) => void;
  /** Thinking effort chosen for the active model (undefined = provider default). */
  readonly reasoningEffort: ReasoningEffort | undefined;
  readonly setReasoningEffort: (effort: ReasoningEffort | undefined) => void;
  readonly input: string;
  readonly setInput: (value: string) => void;
  readonly messages: readonly AgentChatDisplayMessage[];
  readonly pendingApproval: AgentToolCallProposal | null;
  readonly status: AgentChatStatus;
  readonly error: string | undefined;
  readonly isBusy: boolean;
  readonly activeProject: EditAgentProjectContext | null;
  /** Context window consumed by the conversation, when a turn reported it. */
  readonly contextUsage: AgentChatContextUsage | undefined;
  /** Saved conversations for this project, plus the one currently open. */
  readonly sessions: readonly AgentChatSessionRow[];
  readonly historyEntries: readonly AgentChatHistoryEntry[];
  readonly startNewSession: () => void;
  readonly switchSession: (conversationId: string) => Promise<void>;
  readonly sendMessage: (text: string) => Promise<void>;
  readonly queuedMessages: readonly QueuedMessage[];
  readonly isCancelling: boolean;
  readonly sendMessageNow: (text: string) => void;
  readonly prioritizeQueuedMessage: (id: string) => void;
  readonly removeQueuedMessage: (id: string) => void;
  readonly respondToApproval: (decision: AgentToolApprovalDecision, feedback?: string) => Promise<void>;
  readonly cancelConversation: () => Promise<void>;
  readonly resetConversation: () => Promise<void>;
  /** Folds the conversation into a summary so it keeps fitting the window. */
  readonly compactConversation: () => Promise<void>;
}

const AgentChatContext = createContext<AgentChatController | null>(null);

/** A persisted conversation to load into the chat panel (from home screen history). */
export type AgentChatRestoreRequest = {
  readonly conversationId: string;
  readonly messages: readonly AgentChatDisplayMessage[];
};

type AgentChatProviderProps = {
  readonly hasUnsavedTimeline?: boolean;
  readonly activeProject: EditAgentProjectContext | null;
  readonly prepareProject?: () => Promise<boolean>;
  readonly restoreRequest?: AgentChatRestoreRequest | null;
  readonly onRestoreHandled?: () => void;
  readonly children: ReactNode;
};

export function AgentChatProvider({ activeProject, prepareProject, hasUnsavedTimeline = true, restoreRequest = null, onRestoreHandled, children }: AgentChatProviderProps): ReactElement {
  const [interactionMode, setInteractionMode] = useState<AgentChatInteractionMode>('project-tools');
  const { providerConfig, credentialStatus } = useLlmModel();
  const { selectedModel: getSelectedDomainModel, hasConnectedProvider } = useAiDomainModel();
  const selectedModel = getSelectedDomainModel('edit-agent');
  const [{ runtime: localChatRuntime, model: localChatModel }, setLocalSelection] = useState<{
    runtime: LocalChatRuntime | null; model: LocalChatModel | null;
  }>({ runtime: null, model: null });
  const setLocalChatRuntime = (runtime: LocalChatRuntime | null, model?: LocalChatModel): void => {
    setLocalSelection({ runtime, model: runtime && model ? model : null });
  };
  const localModelId = localChatRuntime
    ? `${LOCAL_CHAT_MODEL_IDS[localChatRuntime]}${localChatModel ? `/${localChatModel.id}` : ''}` : null;
  const conversationIdRef = useRef<string>(createConversationId());

  const projectId = activeProject?.rootProjectId ?? activeProject?.projectId ?? null;
  const sessionKey = projectId;
  const readSharedDraft = () => readProjectChatDraft(projectId, activeProject ? [
    `${activeProject.projectId}:${activeProject.chatTab ?? 'edit'}`, `${projectId}:edit`, `${projectId}:original`
  ] : []);
  const [input, setInputState] = useState(readSharedDraft);
  const setInput = (draft: string): void => {
    setInputState(draft);
    writeProjectChatDraft(projectId, draft);
  };
  const [messages, setMessages] = useState<readonly AgentChatDisplayMessage[]>([]);
  const [pendingApproval, setPendingApprovalState] = useState<AgentToolCallProposal | null>(null);
  const activeChatProjectIdRef = useRef<string | null>(null);
  activeChatProjectIdRef.current = projectId;
  const approvalScopeRef = useRef<{ projectId: string | null; conversationId: string } | null>(null);
  const setPendingApproval = (proposal: AgentToolCallProposal | null, scope = {
    projectId: activeChatProjectIdRef.current, conversationId: conversationIdRef.current
  }): void => {
    approvalScopeRef.current = proposal === null ? null : scope;
    setPendingApprovalState(proposal);
  };
  const [status, setStatus] = useState<AgentChatStatus>('idle');
  const [activity, setActivity] = useState<AgentChatToolActivity | null>(null);
  const [error, setError] = useState<string | undefined>(undefined);
  const [isBusy, setIsBusy] = useState(false);
  const [isCancelling, setIsCancelling] = useState(false);
  const [queues, setQueues] = useState<ReadonlyMap<string, readonly QueuedMessage[]>>(new Map());
  const queuedMessages = queues.get(conversationIdRef.current) ?? [];
  const pausedQueues = useRef(new Set<string>());
  const turnInFlight = useRef(false);
  const turnRevision = useRef(0);
  const [contextUsage, setContextUsage] = useState<AgentChatContextUsage | undefined>(undefined);
  const [historyEntries, setHistoryEntries] = useState<readonly AgentChatHistoryEntry[]>([]);
  const [historyProjectId, setHistoryProjectId] = useState<string | null>(null);
  // Re-read after each turn so a session that just got its title shows it.
  const [historyRevision, setHistoryRevision] = useState(0);
  const [activeConversationId, setActiveConversationId] = useState(conversationIdRef.current);
  const [automaticConversation, setAutomaticConversation] = useState<string | null>(null);
  const approvalMode = automaticConversation === activeConversationId ? 'auto-edit' : 'ask';
  // Transcript restored from history: sent along with the next message so the
  // main process can re-seed an empty (e.g. post-relaunch) conversation thread.
  const restoredSeedRef = useRef<readonly AgentChatDisplayMessage[] | null>(null);
  const cancelInFlightRef = useRef<Promise<void> | null>(null);
  // Effort is stored per model, so switching models keeps each choice.
  const [reasoningEfforts, setReasoningEfforts] = useState<Readonly<Record<string, ReasoningEffort>>>(() => {
    if (typeof window === 'undefined') return {};
    try {
      return parseReasoningEfforts(window.localStorage.getItem(REASONING_EFFORT_STORAGE_KEY));
    } catch {
      return {};
    }
  });

  const isLocalModel = selectedModel.executionPath === 'local';
  // OpenAI has two connection methods: a stored API key, or ChatGPT sign-in for
  // Codex-family models. Either one makes the model runnable.
  const openAiAuthMode = selectedModel.openAiAuthMode ?? 'api-key';
  const reasoningModel = localModelId ? { id: localModelId, efforts: localChatModel?.efforts } : selectedModel;
  const reasoningEffort = resolveReasoningEffort(reasoningEfforts, reasoningModel);

  const setReasoningEffort = (effort: ReasoningEffort | undefined): void => {
    setReasoningEfforts((current) => {
      const next = withReasoningEffort(current, reasoningModel.id, effort);
      if (next !== current) {
        try {
          window.localStorage.setItem(REASONING_EFFORT_STORAGE_KEY, serializeReasoningEfforts(next));
        } catch {
          // The in-memory choice stays usable when local storage is unavailable.
        }
      }
      return next;
    });
  };
  const modelReady = localModelId !== null || (selectedModel.available && selectedModel.id.length > 0 &&
    (openAiAuthMode === 'chatgpt' || isProviderConnected(selectedModel.providerId, credentialStatus)));

  const activeSessionKeyRef = useRef(sessionKey);
  activeSessionKeyRef.current = sessionKey;
  const previousSessionKeyRef = useRef(sessionKey);
  const [renderedSessionKey, setRenderedSessionKey] = useState(sessionKey);
  const hydratedSessionsRef = useRef(new Set<string>());
  const projectSessionsRef = useRef(new Map<string, {
    conversationId: string;
    messages: readonly AgentChatDisplayMessage[];
    input: string;
    contextUsage: AgentChatContextUsage | undefined;
  }>());

  const activateSession = (conversationId: string, transcript: readonly AgentChatDisplayMessage[] | null, draft = ''): void => {
    conversationIdRef.current = conversationId;
    setActiveConversationId(conversationId);
    restoredSeedRef.current = transcript;
    setInteractionMode('project-tools');
    setMessages(transcript ?? []);
    setPendingApproval(null);
    setStatus('idle');
    setActivity(null);
    setError(undefined);
    setInputState(draft);
    setContextUsage(undefined);
  };

  useEffect(() => {
    const previousKey = previousSessionKeyRef.current;
    if (previousKey === sessionKey) return;
    if (previousKey !== null) {
      projectSessionsRef.current.set(previousKey, { conversationId: conversationIdRef.current, messages, input, contextUsage });
    }

    previousSessionKeyRef.current = sessionKey;
    setRenderedSessionKey(sessionKey);
    const session = sessionKey === null ? undefined : projectSessionsRef.current.get(sessionKey);
    activateSession(session?.conversationId ?? createConversationId(), session?.messages ?? null, session?.input ?? readSharedDraft());
    if (session !== undefined) {
      setContextUsage(session.contextUsage);
    }
  }, [sessionKey]);

  useEffect(() => {
    if (restoreRequest === null) return;
    activateSession(restoreRequest.conversationId, restoreRequest.messages);
    onRestoreHandled?.();
  }, [restoreRequest, onRestoreHandled]);

  useEffect(() => {
    if (projectId === null) {
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const response = await window.videoTool.agentChatHistoryList();
        if (!cancelled && response.ok) {
          setHistoryEntries(response.value);
          setHistoryProjectId(projectId);
        }
      } catch {
        // Keep a usable conversation when history is temporarily unavailable.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [projectId, historyRevision]);

  const sessions = buildAgentChatSessionRows({ entries: historyEntries, projectId, activeConversationId });

  const startNewSession = (): void => {
    if (isBusy || pendingApproval) return;
    activateSession(createConversationId(), null);
    setHistoryRevision((revision) => revision + 1);
  };

  const switchSession = async (conversationId: string, preserveDraft = false): Promise<void> => {
    if (isBusy || pendingApproval || projectId === null || conversationId === conversationIdRef.current) return;
    const previousConversationId = conversationIdRef.current;
    setIsBusy(true);
    try {
      const response = await window.videoTool.agentChatHistoryGet({ projectId, conversationId });
      if (activeSessionKeyRef.current !== sessionKey || conversationIdRef.current !== previousConversationId) return;
      if (!response.ok || response.value === null) {
        setStatus('error');
        setError(response.ok ? 'That conversation is no longer in this project.' : response.error.message);
        return;
      }
      activateSession(conversationId, response.value.messages, preserveDraft ? input : '');
    } catch (cause) {
      if (activeSessionKeyRef.current === sessionKey && conversationIdRef.current === previousConversationId) {
        setStatus('error');
        setError(cause instanceof Error ? cause.message : 'Could not open the chat session.');
      }
    } finally {
      setIsBusy(false);
    }
  };

  useEffect(() => {
    if (historyProjectId !== projectId || isBusy || projectId === null || sessionKey === null || sessionKey !== renderedSessionKey ||
      hydratedSessionsRef.current.has(sessionKey)) return;
    hydratedSessionsRef.current.add(sessionKey);
    const cached = projectSessionsRef.current.get(sessionKey);
    if (cached?.messages.length || messages.length) return;
    const saved = historyEntries.filter(entry => entry.projectId === projectId).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
    if (saved) void switchSession(saved.conversationId, true);
  }, [sessionKey, renderedSessionKey, historyProjectId, historyEntries, isBusy]);

  const subscribeToTurnProgress = (conversationId: string): (() => void) | undefined =>
    window.videoTool.onAgentChatProgress?.(progress => {
      if (progress.conversationId === conversationId && conversationIdRef.current === conversationId &&
        activeSessionKeyRef.current === sessionKey && cancelInFlightRef.current === null) {
        setMessages(progress.messages);
        setActivity(progress.activity ?? null);
      }
    });

  const sendTurn = async (text: string, clearDraft: boolean): Promise<void> => {
    if (turnInFlight.current || cancelInFlightRef.current || pendingApproval || !modelReady || renderedSessionKey !== sessionKey) return;
    turnInFlight.current = true;
    const revision = ++turnRevision.current;
    const requestScope = { projectId: activeChatProjectIdRef.current, conversationId: conversationIdRef.current };
    const isCurrent = () => revision === turnRevision.current &&
      activeChatProjectIdRef.current === requestScope.projectId && conversationIdRef.current === requestScope.conversationId;

    // Echo the turn immediately. The main-process round trip takes as long as
    // the model does, so waiting for it leaves the panel looking like the
    // message was dropped.
    const pendingUserMessage: AgentChatDisplayMessage = {
      id: `pending-user-${createConversationId()}`,
      role: 'user',
      text
    };
    setMessages((current) => [...current, pendingUserMessage]);
    setIsBusy(true);
    setError(undefined);


    setStatus('thinking');
    if (clearDraft) setInput('');

    let unsubscribe: (() => void) | undefined;
    try {
      if (activeProject !== null && !await prepareProjectForAgentSend(interactionMode, prepareProject)) {
        throw new Error('Save the open timeline before asking the agent to edit it.');
      }
      if (!isCurrent()) return;
      unsubscribe = subscribeToTurnProgress(requestScope.conversationId);
      const response = await window.videoTool.agentChatSend({
        conversationId: conversationIdRef.current,
        text,
        approvalMode,
        modelId: localModelId ?? selectedModel.id,
        interactionMode,
        hasUnsavedTimeline,
        ollamaBaseUrl: providerConfig.ollamaBaseUrl,
        activeProject: activeProject ?? undefined,
        openAiAuthMode: localModelId === null ? openAiAuthMode : undefined,
        reasoningEffort,
        restoredMessages: restoredSeedRef.current ?? undefined
      });

      if (!isCurrent()) return;
      if (response.ok) {
        const emptyEarlyError = response.value.status === 'error' && response.value.messages.length === 0;
        if (!emptyEarlyError) {
          restoredSeedRef.current = null;
          setMessages(
            response.value.status === 'error'
              ? mergePendingUserMessage(response.value.messages, pendingUserMessage)
              : response.value.messages
          );
        }
        setContextUsage(response.value.contextUsage);
        setHistoryRevision((revision) => revision + 1);
        setPendingApproval(response.value.pendingApproval, requestScope);
        setStatus(response.value.status);
        setError(response.value.error);


      } else {
        // The echoed turn stays on screen so the error reads as a reply to it.
        setStatus('error');
        setError(response.error.message);

      }
    } catch (cause) {
      if (!isCurrent()) return;
      setStatus('error');
      setError(cause instanceof Error ? cause.message : 'Agent request failed.');

    } finally {
      unsubscribe?.();
      turnInFlight.current = false;
      setActivity(null);
      setIsBusy(false);
    }
  };

  const respondToApproval = async (decision: AgentToolApprovalDecision, feedback?: string): Promise<void> => {
    if (!pendingApproval || isBusy || turnInFlight.current || cancelInFlightRef.current) return;
    turnInFlight.current = true;
    const revision = ++turnRevision.current;
    const proposal = pendingApproval;
    const scope = approvalScopeRef.current;
    const assertApprovalScope = (): void => {
      if (scope === null || approvalScopeRef.current !== scope || activeChatProjectIdRef.current !== scope.projectId || conversationIdRef.current !== scope.conversationId) {
        throw new Error('The approval belongs to another project or conversation. Cancel it before continuing.');
      }
    };

    setIsBusy(true);
    setError(undefined);

    let unsubscribe: (() => void) | undefined;
    try {
      assertApprovalScope();
      if (activeProject !== null && !await prepareProjectForAgentApproval(proposal.toolName, decision, prepareProject, interactionMode)) {
        throw new Error('Save the open timeline before approving the agent edit.');
      }
      if (revision !== turnRevision.current) return;
      assertApprovalScope();
      unsubscribe = subscribeToTurnProgress(scope!.conversationId);
      const response = await window.videoTool.agentChatApprove({
        conversationId: scope!.conversationId,
        proposalId: proposal.proposalId,
        toolCallId: proposal.toolCallId,
        decision,
        ...(feedback === undefined || feedback.trim().length === 0 ? {} : { feedback })
      });

      if (revision !== turnRevision.current || conversationIdRef.current !== scope?.conversationId) return;
      if (response.ok) {
        setContextUsage(response.value.contextUsage);
        setMessages(response.value.messages);
        setPendingApproval(response.value.pendingApproval, scope!);
        setStatus(response.value.status);
        setError(response.value.error);


      } else {
        setStatus('error');
        setError(response.error.message);

      }
    } catch (cause) {
      if (revision !== turnRevision.current) return;
      setStatus('error');
      setError(cause instanceof Error ? cause.message : 'Agent approval failed.');

    } finally {
      unsubscribe?.();
      turnInFlight.current = false;
      setActivity(null);
      setIsBusy(false);
    }
  };

  const stopCurrentTurn = async (): Promise<void> => {
    if (typeof window.videoTool?.agentChatCancel !== 'function') return;
    if (cancelInFlightRef.current !== null) return cancelInFlightRef.current;
    const conversationId = conversationIdRef.current;
    ++turnRevision.current;
    setIsCancelling(true);
    const promise = Promise.resolve().then(async () => {
      try {
        const response = await window.videoTool.agentChatCancel({ conversationId });
        if (conversationIdRef.current !== conversationId) return;
        if (response.ok) {
          restoredSeedRef.current = response.value.messages;
          setContextUsage(response.value.contextUsage);
          setMessages(response.value.messages);
          setPendingApproval(response.value.pendingApproval);
          setStatus(response.value.status);
          setError(response.value.error);
        } else {
          setStatus('error');
          setError(response.error.message);
        }
      } catch (cause) {
        if (conversationIdRef.current !== conversationId) return;
        setStatus('error');
        setError(cause instanceof Error ? cause.message : '요청을 중지하지 못했습니다. 다시 시도하세요.');
      } finally {
        cancelInFlightRef.current = null;
        setIsCancelling(false);
      }
    });
    cancelInFlightRef.current = promise;
    return promise;
  };

  const cancelConversation = async (): Promise<void> => {
    pausedQueues.current.add(conversationIdRef.current);
    await stopCurrentTurn();
  };

  const updateQueue = (conversationId: string, update: (queue: readonly QueuedMessage[]) => readonly QueuedMessage[]): void => {
    setQueues(current => {
      const next = new Map(current);
      const queue = update(current.get(conversationId) ?? []);
      if (queue.length) next.set(conversationId, queue);
      else next.delete(conversationId);
      return next;
    });
  };
  const enqueue = (text: string, first = false): boolean => {
    if (!text.trim() || !modelReady || renderedSessionKey !== sessionKey) return false;
    const entry = { id: createConversationId(), text };
    updateQueue(conversationIdRef.current, queue => first ? [entry, ...queue] : [...queue, entry]);
    setInput('');
    return true;
  };
  const sendMessage = async (text: string): Promise<void> => {
    if (!text.trim() || !modelReady || renderedSessionKey !== sessionKey) return;
    if (isBusy || turnInFlight.current || isCancelling || pendingApproval || queuedMessages.length) {
      enqueue(text);
      return;
    }
    pausedQueues.current.delete(conversationIdRef.current);
    await sendTurn(text, true);
  };
  const unblockQueue = (): void => {
    pausedQueues.current.delete(conversationIdRef.current);
    if (isBusy || pendingApproval || turnInFlight.current) void stopCurrentTurn();
    else if (status === 'error') setStatus('idle');
  };
  const sendMessageNow = (text: string): void => {
    if (!isCancelling && enqueue(text, true)) unblockQueue();
  };
  const prioritizeQueuedMessage = (id: string): void => {
    const message = queuedMessages.find(item => item.id === id);
    if (!message || isCancelling || !modelReady) return;
    updateQueue(conversationIdRef.current, queue => [message, ...queue.filter(item => item.id !== id)]);
    unblockQueue();
  };
  const removeQueuedMessage = (id: string) => updateQueue(conversationIdRef.current, queue => queue.filter(item => item.id !== id));

  useEffect(() => {
    const conversationId = conversationIdRef.current;
    const next = queuedMessages[0];
    if (!next || isBusy || turnInFlight.current || isCancelling || pendingApproval || status === 'error' ||
      !modelReady || renderedSessionKey !== sessionKey || pausedQueues.current.has(conversationId)) return;
    updateQueue(conversationId, queue => queue.filter(item => item.id !== next.id));
    void sendTurn(next.text, false);
  }, [queues, activeConversationId, isBusy, isCancelling, pendingApproval, status, modelReady, renderedSessionKey, sessionKey]);

  const compactConversation = async (): Promise<void> => {
    if (isBusy || pendingApproval || cancelInFlightRef.current) return;
    const revision = ++turnRevision.current;
    const conversationId = conversationIdRef.current;
    setIsBusy(true);
    setStatus('thinking');
    try {
      const response = await window.videoTool.agentChatCompact({ conversationId });
      if (revision !== turnRevision.current || conversationIdRef.current !== conversationId) return;
      if (!response.ok) {
        setStatus('error');
        setError(response.error.message);

        return;
      }
      restoredSeedRef.current = null;
      setMessages(response.value.messages);
      setPendingApproval(response.value.pendingApproval);
      setStatus(response.value.status);
      setError(response.value.error);

      setContextUsage(response.value.contextUsage);
    } catch (cause) {
      if (revision !== turnRevision.current || conversationIdRef.current !== conversationId) return;
      setStatus('error');
      setError(cause instanceof Error ? cause.message : 'Could not compact the conversation.');

    } finally {
      setIsBusy(false);
    }
  };

  const resetConversation = async (): Promise<void> => {
    if (isBusy || cancelInFlightRef.current) return;
    const revision = ++turnRevision.current;
    const conversationId = conversationIdRef.current;
    setIsBusy(true);
    try {
      const response = await window.videoTool.agentChatReset({ conversationId });
      if (revision !== turnRevision.current || conversationIdRef.current !== conversationId) return;
      if (!response.ok) {
        setStatus('error');
        setError(response.error.message);

        return;
      }

      restoredSeedRef.current = null;
      updateQueue(conversationId, () => []);
      pausedQueues.current.delete(conversationId);
      setMessages([]);
      setPendingApproval(null);
      setStatus('idle');
      setError(undefined);


    } catch (cause) {
      if (revision !== turnRevision.current || conversationIdRef.current !== conversationId) return;
      setStatus('error');
      setError(cause instanceof Error ? cause.message : 'Could not reset the agent conversation.');

    } finally {
      setIsBusy(false);
    }
  };

  const controller: AgentChatController = {
    approvalMode,
    activity,
    setApprovalMode: mode => setAutomaticConversation(mode === 'auto-edit' ? activeConversationId : null),
    interactionMode,
    selectedModel,
    hasConnectedProvider,
    isLocalModel,
    modelReady,
    localChatRuntime,
    localChatModel,
    setLocalChatRuntime,
    reasoningEffort,
    setReasoningEffort,
    input,
    setInput,
    messages,
    pendingApproval,
    status,
    error,
    isBusy,
    activeProject,
    contextUsage,
    sessions,
    historyEntries,
    startNewSession,
    switchSession,
    sendMessage,
    queuedMessages,
    isCancelling,
    sendMessageNow,
    prioritizeQueuedMessage,
    removeQueuedMessage,
    respondToApproval,
    cancelConversation,
    resetConversation,
    compactConversation
  };

  return <AgentChatContext.Provider value={controller}>{children}</AgentChatContext.Provider>;
}

export function useAgentChat(): AgentChatController {
  const context = useContext(AgentChatContext);
  if (context === null) {
    throw new Error('useAgentChat must be used within AgentChatProvider.');
  }
  return context;
}

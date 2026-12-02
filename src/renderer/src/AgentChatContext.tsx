import { createContext, useContext, useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import type { AgentChatApprovalMode, AgentChatToolActivity } from '../../shared/agentChat';
import type { AgentChatContextUsage, AgentChatDisplayMessage, AgentChatHistoryEntry, AgentChatStatus, AgentToolApprovalDecision, AgentToolCallProposal, AgentChatInteractionMode } from '../../shared/agentChat';
import { prepareProjectForAgentApproval, prepareProjectForAgentSend } from '../../shared/agentChat';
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
import { buildAgentChatSessionRows, latestChatForVideoTab, type AgentChatSessionRow } from './agentChatSessions';
import { mergePendingUserMessage } from './agentChatTranscript';
import { useAiDomainModel } from './AiDomainModelContext';
import { useLlmModel } from './LlmProviderContext';
import { readVideoChatDraft, writeVideoChatDraft } from './workspaceRestore';

function createConversationId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `conv-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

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
  const conversationIdRef = useRef<string>(createConversationId());

  const projectId = activeProject?.projectId ?? null;
  const chatTab = activeProject?.chatTab;
  const sessionKey = projectId === null ? null : `${projectId}:${chatTab ?? 'project'}`;
  const draftKey = chatTab === undefined ? null : sessionKey;
  const [input, setInputState] = useState(() => readVideoChatDraft(draftKey));
  const setInput = (draft: string): void => {
    setInputState(draft);
    writeVideoChatDraft(draftKey, draft);
  };
  const [messages, setMessages] = useState<readonly AgentChatDisplayMessage[]>([]);
  const [pendingApproval, setPendingApprovalState] = useState<AgentToolCallProposal | null>(null);
  const activeProjectIdRef = useRef<string | null>(null);
  activeProjectIdRef.current = activeProject?.projectId ?? null;
  const approvalScopeRef = useRef<{ projectId: string | null; conversationId: string } | null>(null);
  const setPendingApproval = (proposal: AgentToolCallProposal | null, scope = {
    projectId: activeProjectIdRef.current, conversationId: conversationIdRef.current
  }): void => {
    approvalScopeRef.current = proposal === null ? null : scope;
    setPendingApprovalState(proposal);
  };
  const [status, setStatus] = useState<AgentChatStatus>('idle');
  const [activity, setActivity] = useState<AgentChatToolActivity | null>(null);
  const [error, setError] = useState<string | undefined>(undefined);
  const [isBusy, setIsBusy] = useState(false);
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
  const reasoningEffort = resolveReasoningEffort(reasoningEfforts, selectedModel);

  const setReasoningEffort = (effort: ReasoningEffort | undefined): void => {
    setReasoningEfforts((current) => {
      const next = withReasoningEffort(current, selectedModel.id, effort);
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
  const modelReady = selectedModel.available && selectedModel.id.length > 0 &&
    (openAiAuthMode === 'chatgpt' || isProviderConnected(selectedModel.providerId, credentialStatus));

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
    activateSession(session?.conversationId ?? createConversationId(), session?.messages ?? null, session?.input ?? readVideoChatDraft(draftKey));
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

  const entriesForTab = chatTab === undefined ? historyEntries : historyEntries.filter(entry => (entry.chatTab ?? 'edit') === chatTab);
  const sessions = buildAgentChatSessionRows({ entries: entriesForTab, projectId, activeConversationId });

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
      if (!response.ok || response.value === null || (chatTab !== undefined && (response.value.chatTab ?? 'edit') !== chatTab)) {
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
    if (historyProjectId !== projectId || isBusy || projectId === null || sessionKey === null || sessionKey !== renderedSessionKey || chatTab === undefined ||
      hydratedSessionsRef.current.has(sessionKey)) return;
    hydratedSessionsRef.current.add(sessionKey);
    const cached = projectSessionsRef.current.get(sessionKey);
    if (cached?.messages.length || messages.length) return;
    const saved = latestChatForVideoTab(historyEntries, { projectId, chatTab });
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

  const sendMessage = async (text: string): Promise<void> => {
    if (text.trim().length === 0 || isBusy || pendingApproval || !modelReady || renderedSessionKey !== sessionKey) return;
    const requestScope = { projectId: activeProjectIdRef.current, conversationId: conversationIdRef.current };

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
    setInput('');

    let unsubscribe: (() => void) | undefined;
    try {
      if (activeProject !== null && !await prepareProjectForAgentSend(interactionMode, prepareProject)) {
        throw new Error('Save the open timeline before asking the agent to edit it.');
      }
      if (activeProjectIdRef.current !== requestScope.projectId || conversationIdRef.current !== requestScope.conversationId) {
        throw new Error('The active project changed. Send the request again from the intended project.');
      }
      unsubscribe = subscribeToTurnProgress(requestScope.conversationId);
      const response = await window.videoTool.agentChatSend({
        conversationId: conversationIdRef.current,
        text,
        approvalMode,
        modelId: selectedModel.id,
        interactionMode,
        hasUnsavedTimeline,
        ollamaBaseUrl: providerConfig.ollamaBaseUrl,
        activeProject: activeProject ?? undefined,
        openAiAuthMode,
        reasoningEffort,
        restoredMessages: restoredSeedRef.current ?? undefined
      });

      if (response.ok) {
        restoredSeedRef.current = null;
        setContextUsage(response.value.contextUsage);
        setHistoryRevision((revision) => revision + 1);
        setMessages(
          response.value.status === 'error'
            ? mergePendingUserMessage(response.value.messages, pendingUserMessage)
            : response.value.messages
        );
        setPendingApproval(response.value.pendingApproval, requestScope);
        setStatus(response.value.status);
        setError(response.value.error);


      } else {
        // The echoed turn stays on screen so the error reads as a reply to it.
        setStatus('error');
        setError(response.error.message);

      }
    } catch (cause) {
      setStatus('error');
      setError(cause instanceof Error ? cause.message : 'Agent request failed.');

    } finally {
      unsubscribe?.();
      setActivity(null);
      setIsBusy(false);
    }
  };

  const respondToApproval = async (decision: AgentToolApprovalDecision, feedback?: string): Promise<void> => {
    if (!pendingApproval || isBusy) return;
    const proposal = pendingApproval;
    const scope = approvalScopeRef.current;
    const assertApprovalScope = (): void => {
      if (scope === null || approvalScopeRef.current !== scope || activeProjectIdRef.current !== scope.projectId || conversationIdRef.current !== scope.conversationId) {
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
      assertApprovalScope();
      unsubscribe = subscribeToTurnProgress(scope!.conversationId);
      const response = await window.videoTool.agentChatApprove({
        conversationId: scope!.conversationId,
        toolCallId: proposal.toolCallId,
        decision,
        ...(feedback === undefined || feedback.trim().length === 0 ? {} : { feedback })
      });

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
      setStatus('error');
      setError(cause instanceof Error ? cause.message : 'Agent approval failed.');

    } finally {
      unsubscribe?.();
      setActivity(null);
      setIsBusy(false);
    }
  };

  const cancelConversation = async (): Promise<void> => {
    if (typeof window.videoTool?.agentChatCancel !== 'function') return;
    if (cancelInFlightRef.current !== null) return cancelInFlightRef.current;
    const promise = (async () => {
      try {
        const response = await window.videoTool.agentChatCancel({ conversationId: conversationIdRef.current });
        if (response.ok) {
          setContextUsage(response.value.contextUsage);
          setMessages(response.value.messages);
          setPendingApproval(response.value.pendingApproval);
          setStatus(response.value.status);
          setError(response.value.error);

        }
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : '요청을 중지하지 못했습니다. 다시 시도하세요.');
      } finally {
        cancelInFlightRef.current = null;
      }
    })();
    cancelInFlightRef.current = promise;
    return promise;
  };

  const compactConversation = async (): Promise<void> => {
    if (isBusy || pendingApproval) return;
    setIsBusy(true);
    setStatus('thinking');
    try {
      const response = await window.videoTool.agentChatCompact({ conversationId: conversationIdRef.current });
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
      setStatus('error');
      setError(cause instanceof Error ? cause.message : 'Could not compact the conversation.');

    } finally {
      setIsBusy(false);
    }
  };

  const resetConversation = async (): Promise<void> => {
    if (isBusy) return;
    setIsBusy(true);
    try {
      const response = await window.videoTool.agentChatReset({ conversationId: conversationIdRef.current });
      if (!response.ok) {
        setStatus('error');
        setError(response.error.message);

        return;
      }

      restoredSeedRef.current = null;
      setMessages([]);
      setPendingApproval(null);
      setStatus('idle');
      setError(undefined);


    } catch (cause) {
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

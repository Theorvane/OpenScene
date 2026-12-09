import { useI18n } from './i18n';
import { createContext, useContext, useRef, useState, type ReactElement } from 'react';

import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

import type { AgentChatDisplayMessage } from '../../shared/agentChat';
import { parseAgentChatChoices, type AgentChatReplyChoice } from '../../shared/agentChatChoices';
import { Button } from '../components/ui';
import { VideoResultActions, type OpenVideoResult } from './VideoResultActions';
import { describeAgentChatToolResult, savedVideoEditForTool } from './agentChatTranscript';
import { extractRequestedShortsCards } from './editor/requestedShortsCard';
import { localizedVideoTabLabel } from './agentChatSessions';
import { readSentChatSkills } from './agentChatDraft';

const ROLE_LABELS: Readonly<Record<'user' | 'assistant', string>> = {
  user: 'You',
  assistant: 'Agent'
};

const TOOL_STATUS_ICONS: Readonly<Record<string, string>> = {
  ok: '✓',
  failed: '✕',
  unknown: '·'
};

function AgentChatMarkdown({ text }: { readonly text: string }): ReactElement {
  return (
    <div className="agent-chat-message__body">
      <Markdown remarkPlugins={[remarkGfm]} skipHtml components={{
        p: ({ children }) => <p className="agent-chat-message__text">{children}</p>,
        ul: ({ children, className }) => <ul className={['agent-chat-message__list', className].filter(Boolean).join(' ')}>{children}</ul>,
        ol: ({ children, start }) => <ol className="agent-chat-message__list" start={start}>{children}</ol>,
        pre: ({ children }) => <pre className="agent-chat-message__pre">{children}</pre>,
        table: ({ children }) => <div className="agent-chat-message__table-scroll"><table>{children}</table></div>
      }}>{text}</Markdown>
    </div>
  );
}

export type AgentChatShortsReviewScope = {
  readonly activeProjectId: string | null;
  readonly onOpenVideoResult?: OpenVideoResult | undefined;
  readonly navigationDisabled?: boolean;
  readonly onOpenShortsReview?: ((sourceProjectId: string, jobId: string) => void) | undefined;
};

export const AgentChatShortsReviewContext = createContext<AgentChatShortsReviewScope>({
  activeProjectId: null,
  onOpenShortsReview: undefined
});

type AgentChatMessageViewProps = {
  readonly message: AgentChatDisplayMessage;
  readonly activeProjectId?: string | null;
  readonly onOpenShortsReview?: ((sourceProjectId: string, jobId: string) => void) | undefined;
  readonly onChooseReply?: ((reply: string) => Promise<void>) | undefined;
  readonly replyChoicesDisabled?: boolean | undefined;
};

function AgentChatReplyChoices({ choices, disabled, onChoose }: {
  readonly choices: readonly AgentChatReplyChoice[];
  readonly disabled: boolean;
  readonly onChoose: (reply: string) => Promise<void>;
}): ReactElement {
  const { t } = useI18n();
  const inFlight = useRef(false);
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);
  const choose = async (reply: string): Promise<void> => {
    if (disabled || inFlight.current) return;
    inFlight.current = true;
    setSending(true); setFailed(false);
    try { await onChoose(reply); }
    catch { setFailed(true); }
    finally { inFlight.current = false; setSending(false); }
  };
  return <div className="agent-chat-replies" role="group" aria-label={t('Suggested replies')}>
    {choices.map(choice => <Button key={choice.label} size="sm" disabled={disabled || sending}
      className="agent-chat-replies__choice" onClick={() => { void choose(choice.message); }}>{choice.label}</Button>)}
    {failed && <p role="alert" className="agent-chat-replies__error">{t('Could not send this reply. Try again.')}</p>}
  </div>;
}

/**
 * One transcript row. Assistant and user turns render the agent's markdown as
 * real structure; tool turns collapse to a single status row so a JSON payload
 * never floods the conversation, and expand on demand.
 */
export function AgentChatMessageView({
  message,
  activeProjectId,
  onOpenShortsReview,
  onChooseReply,
  replyChoicesDisabled = false
}: AgentChatMessageViewProps): ReactElement {
  const { t } = useI18n();
  const shortsReviewScope = useContext(AgentChatShortsReviewContext);
  if (message.role === 'tool') {
    const resolvedProjectId = activeProjectId !== undefined ? activeProjectId : shortsReviewScope.activeProjectId;
    const resolvedOpenShortsReview = onOpenShortsReview ?? shortsReviewScope.onOpenShortsReview;
    const result = describeAgentChatToolResult(message.text);
    const shortsCards = extractRequestedShortsCards(message, resolvedProjectId);
    const savedEdit = savedVideoEditForTool(message, resolvedProjectId);
    const { onOpenVideoResult, navigationDisabled } = shortsReviewScope;
    const details = (
      <details className={`agent-chat-tool agent-chat-tool--${result.status}`}>
        <summary className="agent-chat-tool__summary">
          <span aria-hidden="true" className="agent-chat-tool__status">
            {TOOL_STATUS_ICONS[result.status]}
          </span>
          {result.status !== 'unknown' && <span className="visually-hidden">{t(result.status === 'ok' ? 'Succeeded' : 'Failed')}</span>}
          <span className="agent-chat-tool__name">{message.toolName ?? 'tool'}</span>
          <span className="agent-chat-tool__hint">{result.summary}</span>
          {message.durationMs !== undefined && <span className="agent-chat-tool__duration">
            {message.durationMs < 1000 ? `${message.durationMs} ms` : `${(message.durationMs / 1000).toFixed(1)} s`}
          </span>}
        </summary>
        <pre className="agent-chat-tool__payload">{result.detail}</pre>
      </details>
    );
    const editActions = savedEdit && onOpenVideoResult ? <article className="status-card agent-chat-shorts-card">
      <strong>{localizedVideoTabLabel(savedEdit.name, t)}</strong>
      <VideoResultActions projectId={savedEdit.id} onOpen={onOpenVideoResult} disabled={navigationDisabled} />
    </article> : null;
    if (shortsCards.length === 0 && !editActions) return details;
    return (
      <>
        {details}
        {editActions}
        {shortsCards.map((card) => (
          <article
            key={`${card.sourceProjectId}:${card.jobId}`}
            className="status-card agent-chat-shorts-card"
            data-testid="agent-chat-shorts-card"
            data-stage={card.stage}
            data-shorts-job-id={card.jobId}
            data-source-project-id={card.sourceProjectId}
            aria-label={t('요청한 쇼츠 작업 {id}', { id: card.jobId })}
          >
            <header className="agent-chat-shorts-card__header">
              <span className="agent-chat-shorts-card__icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                  <path d={card.stage === 'completed' ? 'm5 12 4 4L19 6' : card.stage === 'failed' ? 'm6 6 12 12M18 6 6 18' : card.stage === 'partial' ? 'M12 3 2 21h20L12 3ZM12 9v4m0 4h.01' : 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 4v5l3 2'} />
                </svg>
              </span>
              <h3>{t("요청한 쇼츠 작업")}</h3>
              <span className="agent-chat-shorts-card__stage">{card.stageLabel}</span>
            </header>
            <div className="agent-chat-shorts-card__meta">
              {card.candidateCount > 0 && <span>{t('후보 {count}개', { count: card.candidateCount })}</span>}
              {card.resultCount > 0 && <span>{t('결과 {count}개', { count: card.resultCount })}</span>}
            </div>
            {card.editTabs && card.resultCount > 0 && <p>{t("생성된 쇼츠는 상단 편집 탭에서 열 수 있습니다.")}</p>}
            {!card.editTabs && resolvedOpenShortsReview && (
              <footer className="agent-chat-shorts-card__actions"><button
                className="os-ui-button os-ui-button--ghost os-ui-button--sm"
                type="button"
                onClick={() => resolvedOpenShortsReview(card.sourceProjectId, card.jobId)}
              >{t("요청한 쇼츠 검토 열기")}</button></footer>
            )}
          </article>
        ))}
      </>
    );
  }

  const role = message.role;
  const parsed = role === 'assistant' ? parseAgentChatChoices(message.text) : { text: message.text, choices: [] };
  const { labels, text } = role === 'user' ? readSentChatSkills(message.text) : { labels: [], text: parsed.text };
  return (
    <div className={`agent-chat-message agent-chat-message--${role}`}>
      <span className={role === 'user' ? 'visually-hidden' : 'agent-chat-message__role'}>{t(ROLE_LABELS[role])}</span>
      {labels.length > 0 && <div className="agent-chat-draft-tags agent-chat-draft-tags--sent">
        {labels.map((label, index) => <span key={`${index}-${label}`} className="agent-chat-draft-tag"><span>{label}</span></span>)}
      </div>}
      {text && <AgentChatMarkdown text={text} />}
      {onChooseReply && parsed.choices.length > 0 && <AgentChatReplyChoices choices={parsed.choices}
        disabled={replyChoicesDisabled} onChoose={onChooseReply} />}
    </div>
  );
}

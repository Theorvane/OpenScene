import { useI18n } from './i18n';
import { createContext, useContext, type ReactElement, type ReactNode } from 'react';

import type { AgentChatDisplayMessage } from '../../shared/agentChat';
import {
  describeAgentChatToolResult,
  parseAgentChatMarkdown,
  type AgentChatInline
} from './agentChatTranscript';
import { extractRequestedShortsCards } from './editor/requestedShortsCard';

const ROLE_LABELS: Readonly<Record<'user' | 'assistant', string>> = {
  user: 'You',
  assistant: 'Agent'
};

const TOOL_STATUS_ICONS: Readonly<Record<string, string>> = {
  ok: '✓',
  failed: '✕',
  unknown: '·'
};

function renderInline(spans: readonly AgentChatInline[]): ReactNode {
  return spans.map((span, index) => {
    if (span.kind === 'strong') return <strong key={index}>{span.value}</strong>;
    if (span.kind === 'code') {
      return (
        <code key={index} className="agent-chat-message__code">
          {span.value}
        </code>
      );
    }
    return <span key={index}>{span.value}</span>;
  });
}

function AgentChatMarkdown({ text }: { readonly text: string }): ReactElement {
  return (
    <div className="agent-chat-message__body">
      {parseAgentChatMarkdown(text).map((block, index) => {
        if (block.kind === 'code') {
          return (
            <pre key={index} className="agent-chat-message__pre">
              <code>{block.value}</code>
            </pre>
          );
        }
        if (block.kind === 'bullets' || block.kind === 'ordered') {
          const items = block.items.map((spans, itemIndex) => <li key={itemIndex}>{renderInline(spans)}</li>);
          return block.kind === 'bullets' ? (
            <ul key={index} className="agent-chat-message__list">
              {items}
            </ul>
          ) : (
            <ol key={index} className="agent-chat-message__list">
              {items}
            </ol>
          );
        }
        return (
          <p key={index} className="agent-chat-message__text">
            {renderInline(block.spans)}
          </p>
        );
      })}
    </div>
  );
}

export type AgentChatShortsReviewScope = {
  readonly activeProjectId: string | null;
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
};

/**
 * One transcript row. Assistant and user turns render the agent's markdown as
 * real structure; tool turns collapse to a single status row so a JSON payload
 * never floods the conversation, and expand on demand.
 */
export function AgentChatMessageView({
  message,
  activeProjectId,
  onOpenShortsReview
}: AgentChatMessageViewProps): ReactElement {
  const { t } = useI18n();
  const shortsReviewScope = useContext(AgentChatShortsReviewContext);
  if (message.role === 'tool') {
    const resolvedProjectId = activeProjectId !== undefined ? activeProjectId : shortsReviewScope.activeProjectId;
    const resolvedOpenShortsReview = onOpenShortsReview ?? shortsReviewScope.onOpenShortsReview;
    const result = describeAgentChatToolResult(message.text);
    const shortsCards = extractRequestedShortsCards(message, resolvedProjectId);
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
    if (shortsCards.length === 0) return details;
    return (
      <>
        {details}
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
  return (
    <div className={`agent-chat-message agent-chat-message--${role}`}>
      <span className={role === 'user' ? 'visually-hidden' : 'agent-chat-message__role'}>{t(ROLE_LABELS[role])}</span>
      <AgentChatMarkdown text={message.text} />
    </div>
  );
}

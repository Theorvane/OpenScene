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
          <span className="agent-chat-tool__name">{message.toolName ?? 'tool'}</span>
          <span className="agent-chat-tool__hint">{result.summary}</span>
        </summary>
        <pre className="agent-chat-tool__payload">{result.detail}</pre>
      </details>
    );
    if (shortsCards.length === 0) return details;
    return (
      <>
        {details}
        {shortsCards.map((card) => (
          <section
            key={`${card.sourceProjectId}:${card.jobId}`}
            className="status-card agent-chat-shorts-card"
            data-testid="agent-chat-shorts-card"
            data-shorts-job-id={card.jobId}
            data-source-project-id={card.sourceProjectId}
            aria-label={`요청한 쇼츠 작업 ${card.jobId}`}
          >
            <p>
              <strong>요청한 쇼츠 작업</strong> · {card.stageLabel}
              {card.candidateCount > 0 ? ` · 후보 ${card.candidateCount}개` : ''}
              {card.resultCount > 0 ? ` · 결과 ${card.resultCount}개` : ''}
            </p>
            {resolvedOpenShortsReview && (
              <button
                type="button"
                onClick={() => resolvedOpenShortsReview(card.sourceProjectId, card.jobId)}
              >
                요청한 쇼츠 검토 열기
              </button>
            )}
          </section>
        ))}
      </>
    );
  }

  const role = message.role;
  return (
    <div className={`agent-chat-message agent-chat-message--${role}`}>
      <span className="agent-chat-message__role">{ROLE_LABELS[role]}</span>
      <AgentChatMarkdown text={message.text} />
    </div>
  );
}

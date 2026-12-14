import { useId, useRef, useState, type ReactElement } from 'react';
import type { AgentChatReplyChoice } from '../../shared/agentChatChoices';
import { Button, Input } from '../components/ui';
import { useI18n } from './i18n';

/** A clarification reply uses the normal chat path and never grants tool approval. */
export function AgentChatQuestionCard({ question, choices, disabled, hidden = false, onChoose, onDismiss }: {
  readonly question: string;
  readonly choices: readonly AgentChatReplyChoice[];
  readonly disabled: boolean;
  readonly hidden?: boolean;
  readonly onChoose: (reply: string) => Promise<void>;
  readonly onDismiss: () => void;
}): ReactElement {
  const { t } = useI18n();
  const id = useId();
  const inFlight = useRef(false);
  const composing = useRef(false);
  const [answer, setAnswer] = useState('');
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);
  const locked = disabled || sending;
  const choose = async (reply: string): Promise<void> => {
    if (disabled || inFlight.current || !reply.trim()) return;
    inFlight.current = true;
    setSending(true); setFailed(false);
    try { await onChoose(reply.trim()); }
    catch { setFailed(true); }
    finally { inFlight.current = false; setSending(false); }
  };
  return <section hidden={hidden} className="agent-chat-question" aria-labelledby={`${id}-title`}>
    <header className="agent-chat-question__header">
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="M9 9a3 3 0 0 1 6 0c0 2-3 2-3 4m0 3v1M21 11a9 9 0 0 1-9 9H4l-2 2V11a9 9 0 0 1 19 0Z" /></svg>
      <h3 id={`${id}-title`}>{question}</h3>
      <Button size="icon" variant="ghost" aria-label={t('Close reply choices')} disabled={sending} onClick={onDismiss}>×</Button>
    </header>
    <div className="agent-chat-question__body">
      <div className="agent-chat-replies" role="group" aria-label={t('Suggested replies')}>
        {choices.map((choice, index) => <Button key={choice.label} disabled={locked} className="agent-chat-replies__choice"
          onClick={() => { void choose(choice.message); }}>
          <span className="agent-chat-question__number" aria-hidden="true">{index + 1}</span>
          <span className="agent-chat-question__option"><strong>{choice.label}</strong>
            {choice.message !== choice.label && <span>{choice.message}</span>}
          </span>
        </Button>)}
      </div>
      <form className="agent-chat-question__answer" aria-labelledby={`${id}-title`} onSubmit={event => {
        event.preventDefault();
        if (!composing.current) void choose(answer);
      }}>
        <label className="agent-chat-question__answer-label" htmlFor={`${id}-answer`}>{t('Your own answer')}</label>
        <Input id={`${id}-answer`} name="answer" enterKeyHint="send" value={answer} maxLength={2000} disabled={locked}
          placeholder={t('Type your own answer…')} onChange={event => setAnswer(event.target.value)}
          onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
          onKeyDown={event => { if (event.key === 'Enter' && (composing.current || event.nativeEvent.isComposing || event.keyCode === 229)) event.preventDefault(); }} />
        <Button type="submit" size="sm" disabled={locked || !answer.trim()}>{t('Send answer')}</Button>
      </form>
      {failed && <p role="alert" className="agent-chat-replies__error">{t('Could not send this reply. Try again.')}</p>}
      {disabled && <p className="agent-chat-question__hint">{t('Send or clear your draft, and finish pending work to answer here.')}</p>}
      <footer className="agent-chat-question__footer"><Button size="sm" variant="ghost" disabled={sending} onClick={onDismiss}>{t('Skip')}</Button></footer>
    </div>
  </section>;
}

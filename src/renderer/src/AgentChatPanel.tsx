import { useI18n } from './i18n';
import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type ReactElement } from 'react';

import { contextPressure } from '../../shared/agentChatUsage';
import { useAgentChat } from './AgentChatContext';
import { AgentChatMessageView, AgentChatShortsReviewContext } from './AgentChatMessageView';
import { AgentChatQuestionCard } from './AgentChatQuestionCard';
import { parseAgentChatChoices } from '../../shared/agentChatChoices';
import { AgentModelPicker } from './AgentModelPicker';
import { EXTERNAL_MCP_TOOL_NAMES, type AgentExtensionSummary } from '../../shared/agentExtensions';
import type { OpenVideoResult } from './VideoResultActions';
import type { AgentChatDisplayMessage } from '../../shared/agentChat';
import type { MediaAsset } from '../../shared/timelineTypes';
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Input, Textarea } from '../components/ui';
import { projectAssetReference, readDraggedAssetId, TIMELINE_MEDIA_DRAG_TYPE } from './editor/mediaAssetDrag';
import { AgentChatSlashMenu, matchSlashCommand, SLASH_MENU_ID, slashOptionId, type SlashItem, type SlashMatch } from './AgentChatSlashMenu';
import { chatDraftMessage, chatSkillLabel, readChatDraft, writeChatDraft } from './agentChatDraft';

const EDITING_COMMANDS = [
  { id: 'transcribe', description: 'Transcribe speech from an imported video.', prompt: 'Transcribe the speech in the imported video. ' },
  { id: 'inspect', description: 'Inspect the video and summarize what is visible.', prompt: 'Inspect the video and summarize what is visible. ' },
  { id: 'timeline', description: 'Summarize the current timeline.', prompt: 'Summarize the current timeline. ' },
  { id: 'export', description: 'Request an MP4 export of the current edit.', prompt: 'Export the current edit as an MP4. ' }
] as const;

const APPROVAL_LABELS: Readonly<Record<string, string>> = {
  createProjectEdit: 'Create child edit',
  createAutoClipShorts: 'AutoClip 쇼츠 만들기',
  transcribeProjectVideoRange: 'Transcribe media range',
  exportProjectVideo: 'Export video',
  exportSpeechSubtitles: 'Export SRT subtitles',
  saveProjectBrandStyle: 'Save default project brand style',
  renderHyperframesTitle: 'Render a HyperFrames motion title',
  generateGoogleFlowVideo: 'Generate a Google Flow video',
  listMcpServerTools: 'Read MCP tool list',
  callMcpServerTool: 'Run MCP tool'
};

const ACTIVITY_LABELS = {
  queued: 'Waiting to transcribe…',
  normalizing: 'Extracting audio…',
  transcribing: 'Transcribing audio…',
  saving: 'Saving the SRT file…',
  rendering: 'Rendering video…',
  'copying-media': 'Copying media…',
  'reviewing-subtitles': 'Reviewing subtitle text…'
} as const;

type AgentChatPanelProps = {
  readonly width?: number;
  readonly inline?: boolean;
  readonly onOpenSettings?: (() => void) | undefined;
  readonly onDropAsset?: (assetId: string) => void;
  readonly projectAssets?: readonly Pick<MediaAsset, 'id' | 'displayName' | 'kind'>[];
  readonly onOpenVideoResult?: OpenVideoResult;
  readonly onOpenShortsReview?: ((sourceProjectId: string, jobId: string) => void) | undefined;
};

type AgentChatPanelStyle = CSSProperties & {
  readonly '--agent-chat-panel-width': string;
};

export function AgentChatPanel({ width = 360, inline = false, onOpenSettings, onOpenShortsReview, onOpenVideoResult, onDropAsset, projectAssets = [] }: AgentChatPanelProps): ReactElement {
  const { t } = useI18n();
  const {
    approvalMode,
    setApprovalMode,
    activity,
    modelReady,
    localChatRuntime,
    localChatModel,
    setLocalChatRuntime,
    input,
    setInput,
    messages,
    pendingApproval,
    status,
    error,
    isBusy,
    reasoningEffort,
    setReasoningEffort,
    activeProject,
    contextUsage,
    sendMessage,
    queuedMessages = [],
    isCancelling,
    sendMessageNow,
    prioritizeQueuedMessage,
    removeQueuedMessage,
    respondToApproval,
    compactConversation,
    cancelConversation
  } = useAgentChat();

  const draft = useMemo(() => readChatDraft(input), [input]);
  const messageToSend = chatDraftMessage(draft);
  const listEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const pendingCaret = useRef<number | null>(null);
  const [slashMatch, setSlashMatch] = useState<SlashMatch | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [extensions, setExtensions] = useState<readonly AgentExtensionSummary[]>([]);
  const menuOpen = slashMatch !== null;
  const queueing = isBusy || isCancelling || pendingApproval !== null || queuedMessages.length > 0;
  const latestMessage = messages.at(-1);
  const questionIdentity = useRef({ message: latestMessage, serial: 0 });
  if (questionIdentity.current.message !== latestMessage) questionIdentity.current = { message: latestMessage, serial: questionIdentity.current.serial + 1 };
  const question = useMemo(() => latestMessage?.role === 'assistant' ? parseAgentChatChoices(latestMessage.text) : null, [latestMessage]);
  const [dismissedQuestion, setDismissedQuestion] = useState<AgentChatDisplayMessage | null>(null);
  const replyChoicesDisabled = queueing || !modelReady || status !== 'idle' || messageToSend.trim().length > 0;
  const replyScope = useRef({ latestMessage, disabled: replyChoicesDisabled });
  replyScope.current = { latestMessage, disabled: replyChoicesDisabled };
  const chooseReply = async (message: AgentChatDisplayMessage, text: string): Promise<void> => {
    if (replyScope.current.disabled || replyScope.current.latestMessage !== message) return;
    textareaRef.current?.focus();
    await sendMessage(text);
    setDismissedQuestion(message);
  };
  const canSend = modelReady && messageToSend.trim().length > 0;
  const isMention = slashMatch?.trigger === '@';
  const commandMenuOpen = menuOpen && !isMention;
  const commands: SlashItem[] = commandMenuOpen ? [
    ...extensions.filter(entry => entry.kind === 'skill').map(entry => ({
      id: entry.id, group: t('Skills'),
      label: chatSkillLabel(entry.builtIn ? entry.id : entry.name),
      description: entry.description ? t(entry.description) : entry.name,
      prompt: t('Use the {name} skill.', { name: entry.name }) + ' '
    })),
    ...EDITING_COMMANDS.map(command => ({
      id: command.id, group: t('Editing features'), label: '/' + command.id,
      description: t(command.description), prompt: t(command.prompt.trim()) + ' '
    })),
    ...extensions.filter(entry => entry.kind === 'mcp').map(entry => ({
      id: entry.id, group: t('MCP servers'), label: '/' + entry.name.toLocaleLowerCase().replace(/\s+/g, '-'),
      description: entry.name, prompt: t('Use the {name} MCP server.', { name: entry.name }) + ' '
    }))
  ] : [];
  const assets: SlashItem[] = menuOpen && isMention ? projectAssets.map(asset => ({
    id: asset.id,
    group: t('Project files'),
    label: asset.displayName,
    description: t({ video: 'Video', audio: 'Audio', image: 'Image' }[asset.kind]),
    prompt: projectAssetReference(asset) + ' ',
    file: true
  })) : [];
  const query = slashMatch?.query.toLocaleLowerCase() ?? '';
  const menuItems = (isMention ? assets : commands)
    .filter(item => (item.label + ' ' + item.description).toLocaleLowerCase().includes(query));
  const selectedIndex = Math.min(activeIndex, Math.max(0, menuItems.length - 1));
  const selectedItem = menuItems[selectedIndex];

  useEffect(() => {
    if (!commandMenuOpen) return;
    let current = true;
    void window.videoTool?.agentExtensions?.({ kind: 'list' }).then(response => {
      if (current && response.ok) setExtensions(response.value);
    }).catch(() => undefined);
    return () => { current = false; };
  }, [commandMenuOpen]);

  useEffect(() => {
    if (pendingCaret.current === null) return;
    textareaRef.current?.setSelectionRange(pendingCaret.current, pendingCaret.current);
    pendingCaret.current = null;
  }, [input]);

  const updateSlash = (field: HTMLTextAreaElement): void => {
    const next = matchSlashCommand(field.value, field.selectionStart, field.selectionEnd);
    if (slashMatch?.trigger !== next?.trigger || slashMatch?.query !== next?.query) setActiveIndex(0);
    setSlashMatch(next);
  };
  const chooseSlashItem = (item: SlashItem): void => {
    if (!slashMatch) return;
    const prefix = draft.text.slice(0, slashMatch.start);
    const suffix = draft.text.slice(slashMatch.end);
    const text = prefix + ((prefix === '' || prefix.endsWith(' ')) && suffix.startsWith(' ') ? suffix.slice(1) : suffix);
    const id = (item.file ? 'file:' : 'command:') + item.id;
    const tag = { id, label: item.file ? '@' + item.label : item.label, prompt: item.prompt };
    pendingCaret.current = prefix.length;
    setInput(writeChatDraft({ text, tags: draft.tags.some(existing => existing.id === id) ? draft.tags : [...draft.tags, tag] }));
    setSlashMatch(null);
    textareaRef.current?.focus();
  };
  const [denialFeedback, setDenialFeedback] = useState('');
  const pressure = contextPressure(contextUsage);

  useEffect(() => {
    listEndRef.current?.scrollIntoView({ block: 'end' });
  }, [messages, pendingApproval, status, activity?.stage, activity?.toolName]);

  const submitMessage = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    void sendMessage(messageToSend);
  };

  const panelStyle: AgentChatPanelStyle = { '--agent-chat-panel-width': `${width}px` };
  const shortsReviewScope = useMemo(
    () => ({ activeProjectId: activeProject?.projectId ?? null, familyProjectIds: activeProject?.familyProjectIds, onOpenShortsReview, onOpenVideoResult,
      navigationDisabled: isBusy || pendingApproval !== null }),
    [activeProject?.projectId, activeProject?.familyProjectIds, onOpenShortsReview, onOpenVideoResult, isBusy, pendingApproval]
  );
  const rows: ({ kind: 'message'; message: AgentChatDisplayMessage } | { kind: 'work'; messages: AgentChatDisplayMessage[] })[] = [];
  for (const message of messages) {
    if (message.role !== 'tool') {
      rows.push({ kind: 'message', message });
      continue;
    }
    const previous = rows.at(-1);
    if (previous?.kind === 'work') previous.messages.push(message);
    else rows.push({ kind: 'work', messages: [message] });
  }
  const toolRunning = isBusy && Boolean(activity);
  if (toolRunning && rows.at(-1)?.kind !== 'work') rows.push({ kind: 'work', messages: [] });

  return (
    <aside
      id="app-shell-agent-chat"
      className={`agent-chat-panel-shell${inline ? ' agent-chat-panel-shell--inline' : ''}`}
      aria-label="OpenScene agent chat"
      style={panelStyle}
    >
      <div className="agent-chat-panel">
        <div className="agent-chat-log" aria-live="polite">
          <div className="agent-chat-log__column">
            <AgentChatShortsReviewContext.Provider value={shortsReviewScope}>
              {rows.map((row, index) => {
                if (row.kind === 'message') return <AgentChatMessageView key={row.message.id} message={row.message}
                  />;
                const running = toolRunning && index === rows.length - 1 ? activity : null;
                return (
                  <section className="agent-chat-work" key={row.messages[0]?.id ?? 'active-work'} aria-label={t('Work log')}>
                    <header className="agent-chat-work__heading">{t('Work log')}</header>
                    <ol className="agent-chat-work__list">
                      {row.messages.map(message => <li key={message.id}><AgentChatMessageView message={message} /></li>)}
                      {running && <li className="agent-chat-work__running">
                        <div className="agent-chat-activity__line">
                          <span role="status">{running.stage ? t(ACTIVITY_LABELS[running.stage])
                            : t('Running {tool}…', { tool: t(APPROVAL_LABELS[running.toolName] ?? running.toolName) })}</span>
                          {running.percent !== undefined && <span aria-hidden="true">{running.percent}%</span>}
                        </div>
                        {running.percent !== undefined && <progress max={100} value={running.percent} aria-label={t('Agent progress')} />}
                      </li>}
                    </ol>
                  </section>
                );
              })}
            </AgentChatShortsReviewContext.Provider>

            {pendingApproval && !isBusy && !activity && (
              <section key={pendingApproval.toolCallId} className="agent-chat-approval" aria-labelledby="agent-chat-approval-title" aria-busy={isBusy}>
                <header className="agent-chat-approval__header" role="status">
                  <span className="agent-chat-approval__icon" aria-hidden="true">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M12 21s7-3.5 7-10V5l-7-2-7 2v6c0 6.5 7 10 7 10Z" /><path d="M12 8v4m0 4h.01" />
                    </svg>
                  </span>
                  <div>
                    <p className="agent-chat-approval__label">{t('Approval required')}</p>
                    <h3 id="agent-chat-approval-title">{t(APPROVAL_LABELS[pendingApproval.toolName] ?? pendingApproval.toolName)}</h3>
                  </div>
                </header>
                {pendingApproval.toolName === 'transcribeProjectVideoRange' && (
                  <p className="agent-chat-approval__description">{t('OpenScene will transcribe the selected audio or video range locally and send the timestamped text to the selected chat model.')}</p>
                )}
                {pendingApproval.toolName === 'exportSpeechSubtitles' && (
                  <p className="agent-chat-approval__description">{t('OpenScene transcribes speech locally and sends the subtitle text to the selected model for proofreading before saving the SRT.')}</p>
                )}
                {pendingApproval.toolName === 'renderHyperframesTitle' && (
                  <p className="agent-chat-approval__description">{t('HyperFrames renders a local MP4 and saves it as an editable child video. First use may download the CLI and its browser runtime.')}</p>
                )}
                {pendingApproval.toolName === 'generateGoogleFlowVideo' && (
                  <p className="agent-chat-approval__description">{t(pendingApproval.args.backend === 'chrome'
                    ? 'The signed-in Chrome session sends your prompt and any reference frame to Google Flow and may spend Flow credits.'
                    : 'Google receives your prompt and any selected image or final video frame. Generation uses the connected Gemini API account and may incur charges.')}</p>
                )}
                {pendingApproval.toolName === 'createAutoClipShorts' && (
                  <p className="agent-chat-approval__description">{t("AutoClip uses the current timeline and its audio. It sends transcribed text to the selected model, adds child edits, and saves MP4s in the project folder.")}</p>
                )}
                <details className="agent-chat-approval__details"><summary>{t("요청 상세 보기")}</summary>
                  <pre className="agent-chat-approval__args">{JSON.stringify(pendingApproval.args, null, 2)}</pre>
                </details>
                <details className="agent-chat-approval__details">
                  <summary>{t('Add feedback for denial')}</summary>
                  <label className="agent-chat-approval__feedback">
                  <span className="visually-hidden">{t("Why are you denying this action?")}</span>
                  <Input
                    type="text"
                    value={denialFeedback}
                    onChange={(event) => setDenialFeedback(event.target.value)}
                    placeholder={t("Optional — tell the agent what to do instead")}
                    disabled={isBusy}
                  />
                  </label>
                </details>
                {pendingApproval.approvalGroup && <p className="agent-chat-approval__description">{t('Allow similar actions in this conversation and project. Changing the project or model requires approval again. Exports and external or paid actions remain separate.')}</p>}
                <div className="agent-chat-approval__actions">
                  <Button
                    variant="default"
                    disabled={isBusy}
                    onClick={() => { const feedback = denialFeedback; setDenialFeedback(''); void respondToApproval('deny', feedback); }}
                  >{t("거절")}</Button>
                  {!pendingApproval.approvalGroup && pendingApproval.toolName !== 'createAutoClipShorts' && pendingApproval.toolName !== 'exportSpeechSubtitles' && pendingApproval.toolName !== 'renderHyperframesTitle' && pendingApproval.toolName !== 'generateGoogleFlowVideo' && pendingApproval.toolName !== 'saveProjectBrandStyle' && !EXTERNAL_MCP_TOOL_NAMES.has(pendingApproval.toolName) && <Button
                    variant="ghost"
                    disabled={isBusy}
                    title={`Stop asking about ${pendingApproval.toolName} in this conversation`}
                    onClick={() => { setDenialFeedback(''); void respondToApproval('always'); }}
                  >{t("이 대화에서 허용")}</Button>}
                  {pendingApproval.approvalGroup && <Button variant="ghost" disabled={isBusy}
                    onClick={() => { setDenialFeedback(''); void respondToApproval('approve'); }}>{t('한 번 승인')}</Button>}
                  <Button
                    variant="primary"
                    disabled={isBusy}
                    onClick={() => { setDenialFeedback(''); void respondToApproval(pendingApproval.approvalGroup ? 'always' : 'approve'); }}
                  >{t(pendingApproval.approvalGroup === 'transcription' ? 'Allow transcription' : pendingApproval.approvalGroup === 'timeline-edit' ? 'Allow timeline editing' : '한 번 승인')}</Button>
                </div>
              </section>
            )}

            {error && <div className="agent-chat-error" role="alert"><p>{error}</p></div>}
            <div ref={listEndRef} />
          </div>
        </div>

        {pressure !== 'ok' && (
          <div className={`agent-chat-context-notice agent-chat-context-notice--${pressure}`} role="status">
            <span>
              {pressure === 'overflow'
                ? 'The conversation fills this model\u2019s context window. Compact it to keep going.'
                : 'This conversation is near the model\u2019s context window.'}
            </span>
            <Button variant="ghost" disabled={isBusy} onClick={() => void compactConversation()}>{t("Compact")}</Button>
          </div>
        )}

        {question && question.choices.length > 0 && latestMessage && (
          <>
            {dismissedQuestion === latestMessage && <div className="agent-chat-question-reopen"><Button size="sm" variant="ghost" onClick={() => setDismissedQuestion(null)}>{t('Show reply choices')}</Button></div>}
            <AgentChatQuestionCard hidden={dismissedQuestion === latestMessage} key={`${activeProject?.rootProjectId ?? activeProject?.projectId ?? ''}:${questionIdentity.current.serial}`}
                question={question.question ?? t('Choose how to continue')}
                choices={question.choices} disabled={replyChoicesDisabled}
                onChoose={reply => chooseReply(latestMessage, reply)}
                onDismiss={() => { setDismissedQuestion(latestMessage); textareaRef.current?.focus(); }} />
          </>
        )}

        <form className="agent-chat-panel__form" onSubmit={submitMessage}>
          {queuedMessages.length > 0 && <details className="agent-chat-queue" open>
            <summary>{t('Queued messages ({count})', { count: queuedMessages.length })}</summary>
            <ol>
              {queuedMessages.map(item => <li key={item.id}>
                <span title={item.text}>{item.text}</span>
                <Button type="button" size="sm" variant="ghost" disabled={isCancelling || !modelReady}
                  onClick={() => prioritizeQueuedMessage(item.id)}>{t('Send now')}</Button>
                <Button type="button" size="sm" variant="ghost" aria-label={t('Remove queued message')}
                  onClick={() => removeQueuedMessage(item.id)}>×</Button>
              </li>)}
            </ol>
          </details>}
          <div className="agent-chat-prompt-card" onDragOver={(event) => {
            if (onDropAsset && event.dataTransfer.types.includes(TIMELINE_MEDIA_DRAG_TYPE)) {
              event.preventDefault();
              event.dataTransfer.dropEffect = 'copy';
            }
          }} onDrop={(event) => {
            if (!onDropAsset) return;
            const assetId = readDraggedAssetId(event.dataTransfer);
            if (assetId !== undefined) {
              event.preventDefault();
              onDropAsset(assetId);
            }
          }}>
            {draft.tags.length > 0 && <div className="agent-chat-draft-tags" role="group" aria-label={t('Draft tags')}>
              {draft.tags.map(tag => (
                <Button key={tag.id} type="button" variant="ghost" size="sm" className="agent-chat-draft-tag"
                  aria-label={t('Remove tag {tag}', { tag: tag.label })} title={tag.label}
                  onClick={() => {
                    setInput(writeChatDraft({ ...draft, tags: draft.tags.filter(item => item.id !== tag.id) }));
                    textareaRef.current?.focus();
                  }}>
                  <span>{tag.label}</span><span aria-hidden="true">×</span>
                </Button>
              ))}
            </div>}
            <Textarea
              ref={textareaRef}
              id="edit-agent-prompt"
              className="agent-chat-prompt-card__textarea"
              value={draft.text}
              onChange={(event) => { setInput(writeChatDraft({ ...draft, text: event.target.value })); updateSlash(event.currentTarget); }}
              onSelect={event => updateSlash(event.currentTarget)}
              onFocus={event => updateSlash(event.currentTarget)}
              onBlur={() => setSlashMatch(null)}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || event.keyCode === 229 || event.key === 'Process') return;
                if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && queueing) {
                  event.preventDefault();
                  if (canSend && !isCancelling) sendMessageNow(messageToSend);
                  return;
                }
                if (menuOpen) {
                  if (event.key === 'Escape') {
                    event.preventDefault();
                    setSlashMatch(null);
                    return;
                  }
                  if (menuItems.length > 0 && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
                    event.preventDefault();
                    setActiveIndex((selectedIndex + (event.key === 'ArrowDown' ? 1 : -1) + menuItems.length) % menuItems.length);
                    return;
                  }
                  if (!event.shiftKey && selectedItem && (event.key === 'Enter' || event.key === 'Tab')) {
                    event.preventDefault();
                    chooseSlashItem(selectedItem);
                    return;
                  }
                  if (!event.shiftKey && event.key === 'Enter') {
                    event.preventDefault();
                    return;
                  }
                }
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault();
                  if (canSend) {
                    void sendMessage(messageToSend);
                  }
                }
              }}
              placeholder={queueing ? t('Write a follow-up…') : t("Tell OpenScene what to do…")}
              aria-label="Edit Agent prompt"
              aria-controls={menuOpen ? SLASH_MENU_ID : undefined}
              aria-activedescendant={selectedItem ? slashOptionId(selectedItem) : undefined}
            />
            {menuOpen && <AgentChatSlashMenu anchor={textareaRef} items={menuItems}
              activeIndex={selectedIndex} label={t(isMention ? 'Project files' : 'Chat commands')}
              emptyLabel={t(isMention ? (projectAssets.length === 0 ? 'No files in this project.' : 'No matching project files.') : 'No matching commands.')}
              onActive={setActiveIndex} onChoose={chooseSlashItem} />}
            <div className="agent-chat-prompt-card__toolbar">
              {!localChatRuntime && <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button type="button" variant="ghost" size="sm" className="agent-chat-permission-trigger"
                    disabled={isBusy || pendingApproval !== null} aria-label={t('Agent permissions')}>
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M12 21s7-3.5 7-10V5l-7-2-7 2v6c0 6.5 7 10 7 10Z" /><path d="m9 12 2 2 4-4" />
                    </svg>
                    <span>{t(approvalMode === 'auto-edit' ? 'Auto-approve edits' : 'Ask for approval')}</span>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent side="top" align="start" sideOffset={6} className="agent-chat-permission-menu">
                  <DropdownMenuItem className="agent-chat-permission-option" role="menuitemradio" aria-checked={approvalMode !== 'auto-edit'}
                    onSelect={() => setApprovalMode('ask')}>
                    <span className="agent-chat-permission-option__check" aria-hidden="true">✓</span>
                    <span>{t('Ask for approval')}</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem className="agent-chat-permission-option" role="menuitemradio" aria-checked={approvalMode === 'auto-edit'}
                    onSelect={() => setApprovalMode('auto-edit')}>
                    <span className="agent-chat-permission-option__check" aria-hidden="true">✓</span>
                    <span>{t('Auto-approve edits')}<small>{t('Timeline and node edits in this project')}</small></span>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>}
              <div className="agent-chat-prompt-card__meta">
                <AgentModelPicker reasoningEffort={reasoningEffort} onReasoningEffortChange={setReasoningEffort} onOpenSettings={onOpenSettings}
                  localChatRuntime={localChatRuntime} localChatModel={localChatModel} onLocalChatRuntimeChange={setLocalChatRuntime} runtimeLocked={queueing} />
              </div>
              {queueing && canSend && !isCancelling && <Button type="button" size="sm" variant="ghost" onClick={() => sendMessageNow(messageToSend)}>{t('Send now')}</Button>}
              {(isBusy || pendingApproval !== null || isCancelling) && <Button type="button" size="sm" variant="destructive" disabled={isCancelling}
                onClick={() => { void cancelConversation(); }}>{t("요청 중지")}</Button>}
              <Button
                type="submit"
                size="icon"
                variant="primary"
                disabled={!canSend}
                aria-label={queueing ? t('Queue message') : 'Send Edit Agent prompt'}
                title={queueing ? t('Queue message') : undefined}
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 18V6m-5 5 5-5 5 5" />
                </svg>
              </Button>
            </div>
          </div>
        </form>
      </div>
    </aside>
  );
}

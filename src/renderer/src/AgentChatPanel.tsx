import { useI18n } from './i18n';
import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type ReactElement } from 'react';

import { contextPressure, contextUsagePercent, formatContextUsage } from '../../shared/agentChatUsage';
import { useAgentChat } from './AgentChatContext';
import { AgentChatMessageView, AgentChatShortsReviewContext } from './AgentChatMessageView';
import { AgentModelPicker } from './AgentModelPicker';
import { EXTERNAL_MCP_TOOL_NAMES, type AgentExtensionSummary } from '../../shared/agentExtensions';
import type { AgentChatDisplayMessage } from '../../shared/agentChat';
import type { MediaAsset } from '../../shared/timelineTypes';
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Input, Textarea } from '../components/ui';
import { projectAssetReference, readDraggedAssetId, TIMELINE_MEDIA_DRAG_TYPE } from './editor/mediaAssetDrag';
import { AgentChatSlashMenu, matchSlashCommand, SLASH_MENU_ID, slashOptionId, type SlashItem, type SlashMatch } from './AgentChatSlashMenu';
import { chatDraftMessage, readChatDraft, writeChatDraft } from './agentChatDraft';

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
  listMcpServerTools: 'Read MCP tool list',
  callMcpServerTool: 'Run MCP tool'
};

const ACTIVITY_LABELS = {
  queued: 'Waiting to transcribe…',
  normalizing: 'Extracting audio…',
  transcribing: 'Transcribing audio…',
  saving: 'Saving the SRT file…',
  rendering: 'Rendering video…',
  'copying-media': 'Copying media…'
} as const;

type AgentChatPanelProps = {
  readonly width?: number;
  readonly onCollapse?: () => void;
  readonly inline?: boolean;
  readonly onOpenSettings?: (() => void) | undefined;
  readonly onDropAsset?: (assetId: string) => void;
  readonly projectAssets?: readonly Pick<MediaAsset, 'id' | 'displayName' | 'kind'>[];
  readonly onOpenShortsReview?: ((sourceProjectId: string, jobId: string) => void) | undefined;
};

type AgentChatPanelStyle = CSSProperties & {
  readonly '--agent-chat-panel-width': string;
};

export function AgentChatPanel({ width = 360, onCollapse, inline = false, onOpenSettings, onOpenShortsReview, onDropAsset, projectAssets = [] }: AgentChatPanelProps): ReactElement {
  const { t } = useI18n();
  const {
    approvalMode,
    setApprovalMode,
    activity,
    modelReady,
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
    respondToApproval,
    resetConversation,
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
  const menuOpen = slashMatch !== null && !isBusy && pendingApproval === null;
  const isMention = slashMatch?.trigger === '@';
  const commandMenuOpen = menuOpen && !isMention;
  const commands: SlashItem[] = commandMenuOpen ? [
    ...extensions.filter(entry => entry.kind === 'skill').map(entry => ({
      id: entry.id, group: t('Skills'),
      label: '/' + (entry.builtIn ? entry.id : entry.name.toLocaleLowerCase().replace(/\s+/g, '-')),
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
  const usageLabel = formatContextUsage(contextUsage);
  const usagePercent = contextUsagePercent(contextUsage);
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
    () => ({ activeProjectId: activeProject?.projectId ?? null, onOpenShortsReview }),
    [activeProject?.projectId, onOpenShortsReview]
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
        <div className="agent-chat-panel__header">
          <div className="agent-chat-project-scope">
            {activeProject === null ? (
              <span className="agent-chat-project-scope__empty">{t("Open a project to give the agent project scope.")}</span>
            ) : (
              <>
                <span className="agent-chat-project-scope__eyebrow">{t("Project scope")}</span>
                <span className="agent-chat-project-scope__name">{activeProject.name}</span>
                <span className="agent-chat-project-scope__meta">
                  {activeProject.assetCount} assets · {activeProject.trackCount} tracks
                </span>
                {usageLabel !== null && (
                  <span
                    className={`agent-chat-context-meter agent-chat-context-meter--${pressure}`}
                    title={usagePercent === null ? `${usageLabel} used` : `${usageLabel} of the context window used (${usagePercent}%)`}
                  >
                    <span className="agent-chat-context-meter__track" aria-hidden="true">
                      <span className="agent-chat-context-meter__fill" style={{ width: `${usagePercent ?? 0}%` }} />
                    </span>
                    <span className="agent-chat-context-meter__label">
                      {usageLabel}{usagePercent === null ? '' : ` · ${usagePercent}%`}
                    </span>
                  </span>
                )}
              </>
            )}
          </div>
          <div className="agent-chat-panel__actions">
            <Button variant="ghost" size="icon" onClick={resetConversation} disabled={isBusy} title={t("Reset conversation")} aria-label={t("Reset conversation")}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
                <path d="M4 6v5h5M4.5 11a7.5 7.5 0 1 1 1 7" />
              </svg>
            </Button>
            {onCollapse && <Button
              variant="ghost"
              onClick={onCollapse}
              title={t("Collapse agent chat")}
              aria-label="Collapse agent chat sidebar"
              aria-controls="app-shell-agent-chat"
              aria-expanded={true}
            >
              ⇥
            </Button>}
          </div>
        </div>

        <div className="agent-chat-log" aria-live="polite">
          <div className="agent-chat-log__column">
            <AgentChatShortsReviewContext.Provider value={shortsReviewScope}>
              {rows.map((row, index) => {
                if (row.kind === 'message') return <AgentChatMessageView key={row.message.id} message={row.message} />;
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

            {pendingApproval && !activity && (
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
                <div className="agent-chat-approval__actions">
                  <Button
                    variant="default"
                    disabled={isBusy}
                    onClick={() => { const feedback = denialFeedback; setDenialFeedback(''); void respondToApproval('deny', feedback); }}
                  >{t("거절")}</Button>
                  {pendingApproval.toolName !== 'createAutoClipShorts' && pendingApproval.toolName !== 'exportSpeechSubtitles' && !EXTERNAL_MCP_TOOL_NAMES.has(pendingApproval.toolName) && <Button
                    variant="ghost"
                    disabled={isBusy}
                    title={`Stop asking about ${pendingApproval.toolName} in this conversation`}
                    onClick={() => { setDenialFeedback(''); void respondToApproval('always'); }}
                  >{t("이 대화에서 허용")}</Button>}
                  <Button
                    variant="primary"
                    disabled={isBusy}
                    onClick={() => { setDenialFeedback(''); void respondToApproval('approve'); }}
                  >{t("한 번 승인")}</Button>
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

        <form className="agent-chat-panel__form" onSubmit={submitMessage}>
          <div className="agent-chat-prompt-card" onDragOver={(event) => {
            if (!isBusy && pendingApproval === null && onDropAsset && event.dataTransfer.types.includes(TIMELINE_MEDIA_DRAG_TYPE)) {
              event.preventDefault();
              event.dataTransfer.dropEffect = 'copy';
            }
          }} onDrop={(event) => {
            if (isBusy || pendingApproval !== null || !onDropAsset) return;
            const assetId = readDraggedAssetId(event.dataTransfer);
            if (assetId !== undefined) {
              event.preventDefault();
              onDropAsset(assetId);
            }
          }}>
            {draft.tags.length > 0 && <div className="agent-chat-draft-tags" role="group" aria-label={t('Draft tags')}>
              {draft.tags.map(tag => (
                <Button key={tag.id} type="button" variant="ghost" size="sm" className="agent-chat-draft-tag"
                  aria-label={t('Remove tag {tag}', { tag: tag.label })} title={tag.label} disabled={isBusy || pendingApproval !== null}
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
                  if (!isBusy && modelReady && pendingApproval === null && messageToSend.trim().length > 0) {
                    void sendMessage(messageToSend);
                  }
                }
              }}
              placeholder={pendingApproval ? t("Respond to the approval above first...") : t("Tell OpenScene what to do…")}
              aria-label="Edit Agent prompt"
              aria-controls={menuOpen ? SLASH_MENU_ID : undefined}
              aria-activedescendant={selectedItem ? slashOptionId(selectedItem) : undefined}
              disabled={isBusy || pendingApproval !== null}
            />
            {menuOpen && <AgentChatSlashMenu anchor={textareaRef} items={menuItems}
              activeIndex={selectedIndex} label={t(isMention ? 'Project files' : 'Chat commands')}
              emptyLabel={t(isMention ? (projectAssets.length === 0 ? 'No files in this project.' : 'No matching project files.') : 'No matching commands.')}
              onActive={setActiveIndex} onChoose={chooseSlashItem} />}
            <div className="agent-chat-prompt-card__toolbar">
              <DropdownMenu>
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
              </DropdownMenu>
              <div className="agent-chat-prompt-card__meta">
                <AgentModelPicker reasoningEffort={reasoningEffort} onReasoningEffortChange={setReasoningEffort} onOpenSettings={onOpenSettings} />
              </div>
              {isBusy ? <Button type="button" variant="destructive" onClick={() => { void cancelConversation(); }}>{t("요청 중지")}</Button> : <Button
                type="submit"
                size="icon"
                variant="primary"
                disabled={isBusy || !modelReady || pendingApproval !== null || messageToSend.trim().length === 0}
                aria-label="Send Edit Agent prompt"
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 18V6m-5 5 5-5 5 5" />
                </svg>
              </Button>}
            </div>
          </div>
        </form>
      </div>
    </aside>
  );
}

import type { ReactElement } from 'react';

import { Button } from '../components/ui';
import { SidebarIcon } from './SidebarIcon';
import { useAgentChat } from './AgentChatContext';
import { formatAgentChatTime } from './agentChatHistoryView';
import { latestChatForVideoTab, localizedVideoTabLabel, type VideoChatTab, type VideoChatTreeNode } from './agentChatSessions';
import { useI18n } from './i18n';

type Props = {
  readonly busy: boolean;
  readonly onOpenChat: () => void;
  readonly videoChatTabs?: readonly VideoChatTab[];
  readonly onOpenVideoChat?: (tab: VideoChatTab) => void;
  readonly renderVideoActions?: (projectId: string) => ReactElement | null;
};

export function AgentChatSessionPicker({ busy, onOpenChat, videoChatTabs, onOpenVideoChat, renderVideoActions }: Props): ReactElement {
  const { t } = useI18n();
  const { sessions, historyEntries, activeProject, startNewSession, switchSession, isBusy, pendingApproval } = useAgentChat();
  const disabled = busy || isBusy || pendingApproval !== null;

  if (videoChatTabs && onOpenVideoChat) {
    const renderBranches = (tabs: readonly VideoChatTreeNode[]): ReactElement =>
      <ul className="desktop-project-sessions__list">
          {tabs.map(tab => {
            if ('runId' in tab) {
              return <li key={tab.runId}>
                <details className="desktop-project-autoclip" open>
                  <summary className="desktop-project-sessions__session"><SidebarIcon name="folder" /><span>AutoClip</span></summary>
                  {renderBranches(tab.children)}
                </details>
              </li>;
            }
            const saved = latestChatForVideoTab(historyEntries ?? [], tab);
            const current = activeProject?.projectId === tab.projectId && activeProject.chatTab === tab.chatTab;
            return (
              <li key={`${tab.projectId}:${tab.chatTab}`}>
                <div className="desktop-project-video-row">
                <Button variant="navigation" size="sm" className="desktop-project-sessions__session"
                  data-chat-tab={tab.chatTab} aria-current={current ? 'true' : undefined}
                  disabled={disabled} onClick={() => onOpenVideoChat(tab)}>
                  <SidebarIcon name="video" />
                  <span className="desktop-project-sessions__tab" title={localizedVideoTabLabel(tab.label, t)}>{localizedVideoTabLabel(tab.label, t)}</span>
                  {saved && <span className="desktop-project-sessions__title" title={saved.title}>{saved.title}</span>}
                </Button>
                {renderVideoActions?.(tab.projectId)}
                </div>
                {tab.children?.length ? renderBranches(tab.children) : null}
              </li>
            );
          })}
      </ul>;
    return <section className="desktop-project-sessions" aria-label={t('Video versions')}>{renderBranches(videoChatTabs)}</section>;
  }

  return (
    <section className="desktop-project-sessions" aria-label="채팅 세션">
      <div className="desktop-project-sessions__heading">
        <span>채팅 세션</span>
        <Button
          type="button"
          variant="ghost" size="icon" className="desktop-icon-button"
          disabled={disabled}
          title="새 채팅 세션"
          aria-label="새 채팅 세션"
          onClick={() => { startNewSession(); onOpenChat(); }}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>
        </Button>
      </div>
      <ul className="desktop-project-sessions__list">
        {sessions.map(session => (
          <li key={session.conversationId}>
            <Button
              type="button"
              variant="navigation" size="sm" className="desktop-project-sessions__session"
              aria-current={session.isActive ? 'true' : undefined}
              title={session.updatedAt ? formatAgentChatTime(session.updatedAt) : undefined}
              disabled={disabled}
              onClick={() => { void switchSession(session.conversationId); onOpenChat(); }}
            >
              <SidebarIcon name="chat" />
              <span className="desktop-project-sessions__title">{session.title}</span>
              {session.updatedAt && <time className="desktop-project-sessions__time" dateTime={session.updatedAt}>{formatAgentChatTime(session.updatedAt)}</time>}
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

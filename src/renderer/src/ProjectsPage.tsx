import { useRef, useState, type ReactElement } from 'react';

import type { AgentChatHistoryEntry } from '../../shared/agentChat';
import type { LocalProjectSnapshot, LocalProjectSummary } from '../../shared/timelineTypes';
import { formatAgentChatTime, groupAgentChatHistory } from './agentChatHistoryView';
import { formatTimestamp } from './format';
import { ProjectCover } from './ProjectCover';
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '../components/ui';

type ProjectsPageProps = {
  readonly project?: LocalProjectSnapshot | null;
  readonly projects?: readonly LocalProjectSummary[];
  readonly chats?: readonly AgentChatHistoryEntry[];
  readonly onOpenProject?: (projectId: string) => Promise<void>;
  readonly onOpenProjectFolder?: () => Promise<void>;
  readonly onOpenChat?: (entry: AgentChatHistoryEntry) => Promise<void>;
  readonly onRemoveProject?: (projectId: string) => Promise<boolean>;
  readonly onDeleteChat?: (entry: AgentChatHistoryEntry) => Promise<void>;
  readonly errorText?: string | undefined;
  readonly isBusy?: boolean;
  readonly hasUnsavedTimeline?: boolean;
};

function FolderPlusIcon(): ReactElement {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="M3.5 6.25c0-.97.78-1.75 1.75-1.75h3.9c.47 0 .92.19 1.25.52l1.06 1.06c.33.33.78.52 1.25.52h6.04c.97 0 1.75.78 1.75 1.75v9.4c0 .97-.78 1.75-1.75 1.75H5.25c-.97 0-1.75-.78-1.75-1.75z" />
      <path d="M12 10.75v4.5" />
      <path d="M9.75 13h4.5" />
    </svg>
  );
}

export function ProjectsPage({
  project = null,
  projects = [],
  chats = [],
  onOpenProject,
  onOpenProjectFolder,
  onOpenChat,
  onRemoveProject,
  onDeleteChat,
  errorText,
  isBusy = false,
  hasUnsavedTimeline = false
}: ProjectsPageProps): ReactElement {
  const chatGroups = groupAgentChatHistory(chats, new Date());
  const [removeTarget, setRemoveTarget] = useState<LocalProjectSummary | null>(null);
  const [removePending, setRemovePending] = useState(false);
  const [removeError, setRemoveError] = useState('');
  const removeTrigger = useRef<HTMLButtonElement | null>(null);
  const busy = isBusy || removePending;
  const removingExternal = removeTarget?.storage === 'external';
  const unsavedOpenProject = removeTarget !== null && removeTarget.id === project?.id && hasUnsavedTimeline;

  const visibleProjects = projects;

  const openRemoveDialog = (item: LocalProjectSummary, trigger: HTMLButtonElement): void => {
    removeTrigger.current = trigger;
    setRemoveError('');
    setRemoveTarget(item);
  };
  const closeRemoveDialog = (): void => {
    if (removePending) return;
    setRemoveError('');
    setRemoveTarget(null);
  };
  const confirmRemove = async (): Promise<void> => {
    if (removeTarget === null || busy || onRemoveProject === undefined) return;
    setRemovePending(true);
    setRemoveError('');
    try {
      const removed = await onRemoveProject(removeTarget.id);
      if (removed) setRemoveTarget(null);
      else setRemoveError('Could not remove the project. Try again.');
    } catch {
      setRemoveError('Could not remove the project. Try again.');
    } finally {
      setRemovePending(false);
    }
  };

  return (
    <div className="projects-home">
      <aside className="projects-home__sidebar" aria-label="Project folders">
        <div className="projects-home__heading-row">
          <h1 id="projects-page-title" className="projects-home__heading">Home / Projects</h1>
          <Button
            variant="default"
            size="sm"
            className="projects-home__open-folder"
            data-testid="open-project-folder"
            aria-label="Open project folder"
            title="Open project folder"
            onClick={() => void onOpenProjectFolder?.()}
            disabled={isBusy}
          >
            <FolderPlusIcon />
            <span>Open project folder</span>
          </Button>
        </div>
        {errorText !== undefined && errorText.length > 0 && (
          <p role="alert" className="projects-home__error">{errorText}</p>
        )}
        {visibleProjects.length > 0 ? (
          <ul className="projects-home__list">
            {visibleProjects.map((item) => {
              const isSelected = project?.id === item.id;
              return (
                <li key={item.id} className="projects-home__row">
                  <button
                    type="button"
                    className={`projects-home__project${isSelected ? ' projects-home__project--active' : ''}`}
                    onClick={() => void onOpenProject?.(item.id)}
                    disabled={busy}
                    aria-current={isSelected ? 'true' : undefined}
                  >
                    <ProjectCover projectId={item.id} updatedAt={item.updatedAt} />
                    <span className="projects-home__project-body">
                      <span className="projects-home__project-name">{item.name}</span>
                      <span className="projects-home__type-badge">{'Editing'}</span>
                      <span className="projects-home__project-meta">
                        {item.storage === 'external' && item.folderName ? item.folderName : formatTimestamp(item.updatedAt)}
                      </span>
                    </span>
                  </button>
                  {onRemoveProject !== undefined && (
                    <button
                      type="button"
                      className="projects-home__row-remove"
                      title={item.storage === 'external'
                        ? `Remove ${item.name} from this list (the folder stays on disk)`
                        : `Delete ${item.name} and its local project files`}
                      aria-label={`Remove ${item.name} from the project list`}
                      disabled={busy}
                      onClick={event => openRemoveDialog(item, event.currentTarget)}
                    >
                      ✕
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="projects-home__empty-state">
            <p className="projects-home__empty">
              No project folders yet. Use Open project folder to open an existing OpenScene project, or turn any folder into a new project named after it.
            </p>
          </div>
        )}
      </aside>

      <section className="projects-home__chats" aria-label="Agent chat history">
        <h2 className="projects-home__chats-heading">Chats</h2>
        {chatGroups.length > 0 ? (
          chatGroups.map((group) => (
            <div key={group.id} className="projects-home__chat-group">
              <h3 className="projects-home__chat-group-title">{group.title}</h3>
              <ul className="projects-home__chat-list">
                {group.entries.map((entry) => (
                  <li key={`${entry.projectId}:${entry.conversationId}`} className="projects-home__row">
                    <button
                      type="button"
                      className="projects-home__chat"
                      onClick={() => void onOpenChat?.(entry)}
                      disabled={isBusy}
                    >
                      <span className="projects-home__chat-title">{entry.title}</span>
                      <span className="projects-home__chat-meta">
                        <span className="projects-home__chat-project">{entry.projectName}</span>
                        <span className="projects-home__chat-time">{formatAgentChatTime(entry.updatedAt)}</span>
                      </span>
                    </button>
                    {onDeleteChat !== undefined && (
                      <button
                        type="button"
                        className="projects-home__row-remove"
                        title={`Delete the "${entry.title}" conversation`}
                        aria-label={`Delete the ${entry.title} conversation`}
                        disabled={isBusy}
                        onClick={() => void onDeleteChat(entry)}
                      >
                        ✕
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ))
        ) : (
          <div className="projects-home__empty-state">
            <p className="projects-home__empty">
              Edit Agent conversations are saved with their project and will show up here once you chat inside one.
            </p>
          </div>
        )}
      </section>

      <Dialog open={removeTarget !== null} onOpenChange={open => { if (!open) closeRemoveDialog(); }}>
        <DialogContent closeLabel="Close project removal dialog" onCloseAutoFocus={event => {
          event.preventDefault();
          if (removeTrigger.current?.isConnected) removeTrigger.current.focus();
        }}>
          <DialogTitle>{removingExternal ? 'Remove from list' : 'Delete project'}</DialogTitle>
          <DialogDescription>
            {removingExternal
              ? 'Removes the project from this list. The folder and files stay on disk.'
              : 'Deletes the project and its copied assets from app storage. This cannot be undone. Original external files stay on disk.'}
            {unsavedOpenProject ? ' Unsaved edits in the open project will be lost.' : ''}
          </DialogDescription>
          {removeTarget !== null && <strong>{removeTarget.name}</strong>}
          {removeError.length > 0 && <p role="alert">{removeError}</p>}
          <DialogFooter>
            <Button variant="ghost" type="button" disabled={removePending} onClick={closeRemoveDialog}>Cancel</Button>
            <Button variant="destructive" type="button" disabled={busy} loading={removePending} onClick={() => void confirmRemove()}>
              {removingExternal ? 'Remove from list' : 'Delete permanently'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

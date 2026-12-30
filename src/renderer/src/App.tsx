import { useI18n } from './i18n';
import { readActiveVideo, writeActiveVideo } from './workspaceRestore';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react';

import type { AgentChatHistoryEntry } from '../../shared/agentChat';
import type { EditAgentProjectContext } from '../../shared/editAgentContext';
import type { AgentChatRestoreRequest } from './AgentChatContext';
import { AppShell } from './AppShell';
import { ProjectSidebar } from './ProjectSidebar';
import { ProductionStudio, type ProductionMode } from './ProductionStudio';
import { ProjectsPage } from './ProjectsPage';
import { SidebarIcon } from './SidebarIcon';
import { EditVersionTabs } from './EditVersionTabs';
import { Button } from '../components/ui';
import type { RequestedShortsContext } from './editor/RequestedShortsReview';
import { RequestedShortsWorkflow } from './editor/RequestedShortsWorkflow';
import { FirstRunOnboarding } from './FirstRunOnboarding';
import { SettingsWorkspace, type SettingsSectionId } from './SettingsWorkspace';
import { popPageHistory, pushPageHistory } from './appNavigationHistory';
import type { AppPageId } from './appPages';
import { APP_PAGE_BY_ID, APP_PAGE_STORAGE_KEY, getDefaultAppPageId, isProjectRequiredPageId, isWorkspacePageId, parseAppPagePreference } from './appPages';
import type { AppWorkspaceId } from './appWorkspaces';
import { APP_WORKSPACES, getDefaultAppWorkspaceId } from './appWorkspaces';
import { TimelineEditor, type EditorViewMode } from './editor/TimelineEditor';
import { useTimelineEditor } from './editor/useTimelineEditor';
import { readFirstRunOnboardingCompletion, resetFirstRunOnboardingCompletion, writeFirstRunOnboardingCompletion } from './firstRunOnboardingPreference';
import { closeProjectTab, openProjectTab, pruneProjectTabs, type ProjectTab } from './projectTabs';

const [EDIT_WORKSPACE] = APP_WORKSPACES;
const CLOSED_EDIT_TABS_KEY = 'openscene-closed-edit-version-tabs';

const UPCOMING_RAIL_PAGES = [
  {
    id: 'source',
    eyebrow: 'Coming soon',
    title: 'Source / Discover',
    description: 'Verified video sourcing is planned for the source phase. This rail does not search, download, or import anything yet.',
    planned: [
      'Prompt-based video search with an editable query review step',
      'Allowed sources, rights evidence, and local runtime diagnostics',
      'Approved URL or local imports that preserve provenance'
    ],
    note: 'Until this phase ships, open or import local media through a project inside Edit.'
  },
  {
    id: 'create',
    eyebrow: 'Coming soon',
    title: 'Create',
    description: 'Marketing card sets and motion demos are planned for the Create studio phase. No templates, captures, or renders are available here yet.',
    planned: [
      'Card news, OG images, thumbnails, and motion demo videos',
      'README and release evidence with brand colors and fonts',
      'Local templates and captures first, with paid generation kept per-item approved'
    ],
    note: 'Existing generation and editing surfaces remain inside Edit until Create is built.'
  },
  {
    id: 'publish',
    eyebrow: 'Coming soon',
    title: 'Publish',
    description: 'Queue/Calendar, Composer, and History/Drafts are planned for the publishing phase. This rail is not connected to accounts, drafts, or schedules yet.',
    planned: [
      'Queue and calendar views for scheduled work',
      'Composer with shared copy and platform or account overrides',
      'History and drafts with per-target receipts and retry of failed targets'
    ],
    note: 'Existing export delivery remains inside Edit and is unchanged.'
  }
] as const;

function readClosedEditTabs(): readonly string[] {
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(CLOSED_EDIT_TABS_KEY) ?? '[]');
    return Array.isArray(stored) ? stored.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

function readInitialAppPage(): AppPageId {
  if (typeof window === 'undefined') return getDefaultAppPageId();
  try {
    return parseAppPagePreference(window.localStorage.getItem(APP_PAGE_STORAGE_KEY));
  } catch {
    return getDefaultAppPageId();
  }
}

const EDITOR_MODES = [
  { view: 'shorts', label: '채팅' },
  { view: 'timeline', label: '편집' },
  { view: 'canvas', label: '노드' }
] as const satisfies readonly { view: EditorViewMode; label: string }[];

export function App(): ReactElement {
  const { t } = useI18n();
  const editor = useTimelineEditor();
  const [savedVideo] = useState(readActiveVideo);
  const [restoringVideo, setRestoringVideo] = useState(savedVideo !== null);
  const [editorView, setEditorView] = useState<EditorViewMode>(savedVideo?.view ?? 'shorts');
  const [productionMode, setProductionMode] = useState<ProductionMode | null>(null);
  const [agentLocked, setAgentLocked] = useState(false);
  const projectId = editor.project?.id ?? null;
  const activeProjectIdRef = useRef(projectId);
  activeProjectIdRef.current = projectId;
  const chatRestoreTokenRef = useRef(0);
  const handleChatLockChange = useCallback((locked: boolean): void => {
    if (locked) chatRestoreTokenRef.current += 1;
    setAgentLocked(locked);
  }, []);
  const [previewSelection, setPreviewSelection] = useState<{ projectId: string; source: boolean } | null>(null);
  const reopenProject = useRef(editor.openProject);
  reopenProject.current = editor.openProject;
  useEffect(() => {
    if (savedVideo === null) return;
    let active = true;
    void Promise.resolve().then(async () => {
      if (!active) return;
      try {
        await reopenProject.current(savedVideo.projectId, { isCurrent: () => active });
      } finally {
        if (active) setRestoringVideo(false);
      }
    });
    return () => { active = false; };
  }, [savedVideo]);
  const currentPreview = previewSelection?.projectId === projectId ? previewSelection.source : undefined;
  const sourcePreview = currentPreview === true;
  const rootEditId = editor.project?.editVersion?.rootProjectId ?? projectId;
  useEffect(() => {
    if (!restoringVideo) writeActiveVideo(projectId === null ? null : { projectId, source: false, view: editorView });
  }, [restoringVideo, projectId, editorView]);
  const setSourcePreview = useCallback((source: boolean) => {
    setPreviewSelection(projectId !== null ? { projectId, source } : null);
  }, [projectId]);
  const [closedEditTabs, setClosedEditTabs] = useState(readClosedEditTabs);
  const editTabNavigation = useRef(false);
  const [treeExportId, setTreeExportId] = useState<string | null>(null);
  const [editTabPending, setEditTabPending] = useState(false);
  const [navigationError, setNavigationError] = useState('');

  useEffect(() => {
    try {
      window.localStorage.setItem(CLOSED_EDIT_TABS_KEY, JSON.stringify(closedEditTabs));
    } catch {
      // Tab visibility remains usable when local storage is unavailable.
    }
  }, [closedEditTabs]);
  const projectPickerPending = useRef(false);
  const [activePageId, setActivePageId] = useState<AppPageId>(readInitialAppPage);
  useEffect(() => {
    try {
      window.localStorage.setItem(APP_PAGE_STORAGE_KEY, activePageId);
    } catch {
      // The active rail still works when local storage is unavailable.
    }
  }, [activePageId]);
  const [settingsSectionId, setSettingsSectionId] = useState<SettingsSectionId>('providers');
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<AppWorkspaceId>(() => getDefaultAppWorkspaceId());
  const [showFirstRunOnboarding, setShowFirstRunOnboarding] = useState(() => {
    if (typeof window === 'undefined') return false;
    return !readFirstRunOnboardingCompletion(window.localStorage).completed;
  });
  const pagePanelRefs = useRef<Partial<Record<AppPageId, HTMLElement>>>({});
  const pendingFocusPageRef = useRef<AppPageId | null>(null);
  const [chatHistory, setChatHistory] = useState<readonly AgentChatHistoryEntry[]>([]);
  const [chatRestoreRequest, setChatRestoreRequest] = useState<AgentChatRestoreRequest | null>(null);
  const shortsReviewActivationRef = useRef(0);
  const [shortsReview, setShortsReview] = useState<{
    readonly context: RequestedShortsContext;
    readonly visible: boolean;
    readonly activationId: number;
  } | null>(null);
  const [pageHistory, setPageHistory] = useState<readonly AppPageId[]>([]);
  const activePage = APP_PAGE_BY_ID[activePageId];
  const activeProjectContext = useMemo<EditAgentProjectContext | null>(() => {
    if (editor.project === null) return null;
    const claimedRoot = editor.project.editVersion?.rootProjectId;
    const rootProjectId =
      claimedRoot && editor.projects.some(project => project.id === claimedRoot)
        ? claimedRoot
        : editor.project.id;

    return {
      projectId: editor.project.id,
      rootProjectId,
      familyProjectIds: editor.projects
        .filter(project => project.id === rootProjectId || project.editVersion?.rootProjectId === rootProjectId)
        .map(project => project.id),
      chatTab: 'edit',
      name: editor.project.name,
      assetCount: editor.project.assets.length,
      trackCount: editor.project.timeline.tracks.length
    };
  }, [editor.project, editor.projects]);

  const setPagePanelRef = useCallback((pageId: AppPageId) => (element: HTMLElement | null): void => {
    if (element === null) {
      delete pagePanelRefs.current[pageId];
      return;
    }

    pagePanelRefs.current[pageId] = element;
  }, []);

  const focusPagePanel = useCallback((pageId: AppPageId): void => {
    window.requestAnimationFrame(() => {
      pagePanelRefs.current[pageId]?.focus();
    });
  }, []);

  const requestPageFocus = useCallback((pageId: AppPageId): void => {
    pendingFocusPageRef.current = pageId;
  }, []);

  const hasActiveProject = editor.project !== null;

  const navigateToPage = useCallback((pageId: AppPageId): void => {
    if (pageId === activePageId) {
      focusPagePanel(pageId);
      return;
    }
    if (activePageId === 'projects' && pageId !== 'projects') chatRestoreTokenRef.current += 1;

    setPageHistory((current) => pushPageHistory(current, activePageId));
    requestPageFocus(pageId);
    setActivePageId(pageId);
  }, [activePageId, focusPagePanel, requestPageFocus]);

  const navigateBack = useCallback((): void => {
    const { target, rest } = popPageHistory(pageHistory);
    if (target === null) return;
    setPageHistory(rest);
    // Same guard as forward navigation: a project-required page in history
    // becomes Projects when the project is gone.
    const resolved = isProjectRequiredPageId(target) && editor.project === null ? 'projects' : target;
    if (activePageId === 'projects' && resolved !== 'projects') chatRestoreTokenRef.current += 1;
    requestPageFocus(resolved);
    if (isWorkspacePageId(resolved)) setActiveWorkspaceId(resolved);
    setActivePageId(resolved);
  }, [editor.project, pageHistory, requestPageFocus]);

  const setActivePage = useCallback((pageId: AppPageId): void => {
    // All six rails are project-less; opening a project folder is an explicit
    // action inside Home / Projects, never a side effect of navigation.
    navigateToPage(pageId);
  }, [navigateToPage]);

  const completeFirstRunOnboarding = useCallback((): void => {
    writeFirstRunOnboardingCompletion(window.localStorage);
    setShowFirstRunOnboarding(false);
  }, []);

  const replayFirstRunOnboarding = useCallback((): void => {
    resetFirstRunOnboardingCompletion(window.localStorage);
    setShowFirstRunOnboarding(true);
  }, []);

  useEffect(() => {
    const pendingFocusPageId = pendingFocusPageRef.current;
    if (pendingFocusPageId === null || pendingFocusPageId !== activePageId) return;

    pendingFocusPageRef.current = null;
    focusPagePanel(activePageId);
  }, [activePageId, focusPagePanel]);

  useEffect(() => {
    // If the active project disappears (deleted or failed to load) while on a
    // project-required page, keep the natural intake visible.
    if (hasActiveProject || !isProjectRequiredPageId(activePageId)) return;

    navigateToPage('edit');
  }, [activePageId, hasActiveProject, navigateToPage]);

  const refreshChatHistory = useCallback(async (): Promise<void> => {
    if (typeof window === 'undefined' || !window.videoTool ||
      typeof window.videoTool.agentChatHistoryList !== 'function') return;
    try {
      const response = await window.videoTool.agentChatHistoryList();
      if (response.ok) setChatHistory(response.value);
    } catch {
      // Home stays usable when chat history is temporarily unavailable.
    }
  }, []);

  useEffect(() => {
    if (activePageId !== 'projects') return;
    void refreshChatHistory();
  }, [activePageId, editor.projects, refreshChatHistory]);

  const homeMutationLocked = editor.isBusy || agentLocked;

  const removeProject = useCallback(async (projectId: string): Promise<boolean> => {
    if (editor.isBusy || agentLocked) return false;
    chatRestoreTokenRef.current += 1;
    // Removing the open project has to clear the editor too, which
    // deleteCurrentProject already does; other rows only need the store call.
    if (editor.project?.id === projectId) {
      const deleted = await editor.deleteCurrentProject();
      if (deleted) void refreshChatHistory();
      return deleted;
    } else {
      const response = await window.videoTool.deleteProject({ projectId });
      if (!response.ok || !response.value.deleted) return false;
      await editor.refreshProjects();
      void refreshChatHistory();
      return true;
    }
  }, [agentLocked, editor, refreshChatHistory]);

  const deleteChatFromHistory = useCallback(async (entry: AgentChatHistoryEntry): Promise<void> => {
    if (editor.isBusy || agentLocked) return;
    if (!window.videoTool || typeof window.videoTool.agentChatHistoryDelete !== 'function') return;
    const response = await window.videoTool.agentChatHistoryDelete({
      projectId: entry.projectId,
      conversationId: entry.conversationId
    });
    if (!response.ok) return;
    setChatHistory((current) => current.filter((item) =>
      item.projectId !== entry.projectId || item.conversationId !== entry.conversationId
    ));
  }, [agentLocked, editor.isBusy]);

  const openChatFromHistory = useCallback(async (entry: AgentChatHistoryEntry): Promise<void> => {
    if (editor.isBusy || agentLocked) return;
    const requestToken = ++chatRestoreTokenRef.current;
    setNavigationError('');
    const needsProjectOpen = editor.project?.id !== entry.projectId;
    const projectAtStart = editor.project?.id ?? null;
    if (needsProjectOpen && editor.hasUnsavedTimeline && !await editor.saveTimeline()) return;
    if (requestToken !== chatRestoreTokenRef.current) return;
    if (!window.videoTool || typeof window.videoTool.agentChatHistoryGet !== 'function') {
      setNavigationError('Could not load the saved conversation.');
      return;
    }
    const navigation = needsProjectOpen ? editor.prepareProjectNavigation() : null;
    let conversation: Awaited<ReturnType<typeof window.videoTool.agentChatHistoryGet>>;
    try {
      conversation = await window.videoTool.agentChatHistoryGet({
        projectId: entry.projectId,
        conversationId: entry.conversationId
      });
    } catch {
      if (requestToken === chatRestoreTokenRef.current) setNavigationError('Could not load the saved conversation.');
      return;
    }
    if (requestToken !== chatRestoreTokenRef.current) return;
    if (activeProjectIdRef.current !== projectAtStart && activeProjectIdRef.current !== entry.projectId) return;
    if (!conversation.ok) {
      setNavigationError(conversation.error.message.length > 0 ? conversation.error.message : 'Could not load the saved conversation.');
      return;
    }
    if (conversation.value === null) {
      setNavigationError('The saved conversation was not found.');
      return;
    }
    if (needsProjectOpen) {
      if (navigation === null || !navigation.isCurrent() || activeProjectIdRef.current !== projectAtStart) return;
      const opened = await navigation.openProject(entry.projectId, () =>
        requestToken === chatRestoreTokenRef.current && activeProjectIdRef.current === projectAtStart);
      if (!opened || requestToken !== chatRestoreTokenRef.current) return;
    }
    setChatRestoreRequest({ conversationId: conversation.value.id, messages: conversation.value.messages });
    setPreviewSelection(null);
    setProductionMode(null);
    setEditorView('shorts');
    navigateToPage('edit');
  }, [agentLocked, editor, navigateToPage]);

  const clearChatRestoreRequest = useCallback((): void => {
    setChatRestoreRequest(null);
  }, []);

  const openShortsReview = useCallback((sourceProjectId: string, jobId: string): void => {
    if (editor.project === null) return;
    const activationId = ++shortsReviewActivationRef.current;
    setShortsReview((current) => ({
      context:
        current?.context.sourceProjectId === sourceProjectId && current.context.jobId === jobId
          ? current.context
          : { sourceProjectId, jobId },
      visible: true,
      activationId
    }));
    navigateToPage('edit');
  }, [editor.project, navigateToPage]);

  const closeShortsReview = useCallback((): void => {
    const activationId = ++shortsReviewActivationRef.current;
    setShortsReview((current) => (current === null ? null : { ...current, visible: false, activationId }));
  }, []);

  const reopenShortsReview = useCallback((): void => {
    const activationId = ++shortsReviewActivationRef.current;
    setShortsReview((current) => (current === null ? null : { ...current, visible: true, activationId }));
  }, []);

  const invalidateShortsReview = useCallback((): void => {
    shortsReviewActivationRef.current += 1;
    setShortsReview(null);
  }, []);

  useEffect(() => {
    if (editor.project !== null) return;
    shortsReviewActivationRef.current += 1;
    setShortsReview(null);
  }, [editor.project]);

  const workspaceIsVisible = isWorkspacePageId(activePageId);
  const [projectTabs, setProjectTabs] = useState<readonly ProjectTab[]>([]);

  // A project deleted from the list must not linger as an unopenable tab.
  useEffect(() => {
    setProjectTabs((current) => pruneProjectTabs(current, editor.projects.map((project) => project.id)));
  }, [editor.projects]);

  useEffect(() => {
    if (editor.project === null) return;
    setProjectTabs((current) => openProjectTab(current, { id: editor.project!.id, name: editor.project!.name }));
  }, [editor.project?.id, editor.project?.name]);

  /**
   * Tabs and Home share one editor, so the timeline in memory belongs to
   * whichever project is open. Persist unsaved work before loading the next one
   * rather than dropping it on a tab click.
   */
  const openProjectFromHome = useCallback(async (targetProjectId: string): Promise<void> => {
    if (homeMutationLocked) return;
    chatRestoreTokenRef.current += 1;
    if (editor.project?.id !== targetProjectId) {
      if (editor.hasUnsavedTimeline && !await editor.saveTimeline()) return;
      const opened = await editor.openProject(targetProjectId);
      if (!opened) return;
    }
    setPreviewSelection(null);
    navigateToPage('edit');
  }, [editor, homeMutationLocked, navigateToPage]);

  const openProjectFolderFromHome = useCallback(async (): Promise<void> => {
    if (homeMutationLocked || projectPickerPending.current) return;
    projectPickerPending.current = true;
    chatRestoreTokenRef.current += 1;
    try {
      if (editor.hasUnsavedTimeline && !await editor.saveTimeline()) return;
      const opened = await editor.openProjectFolder('editing');
      if (opened) {
        setPreviewSelection(null);
        navigateToPage('edit');
      }
    } finally {
      projectPickerPending.current = false;
    }
  }, [editor, homeMutationLocked, navigateToPage]);

  const closeProjectTabById = useCallback(async (targetProjectId: string): Promise<void> => {
    const next = closeProjectTab(projectTabs, targetProjectId, editor.project?.id ?? null);
    if (editor.project?.id === targetProjectId && editor.hasUnsavedTimeline && !await editor.saveTimeline()) return;
    if (editor.project?.id === targetProjectId) chatRestoreTokenRef.current += 1;
    setProjectTabs(next.tabs);
    if (editor.project?.id !== targetProjectId) return;
    if (next.activeId === null) {
      editor.closeProject();
      navigateToPage('edit');
      return;
    }
    await editor.openProject(next.activeId);
  }, [editor, navigateToPage, projectTabs]);
  const editVersions = editor.projects
    .filter(item => item.id === rootEditId || item.editVersion?.rootProjectId === rootEditId)
    .map(item => ({ id: item.id, number: item.editVersion?.number ?? 1, label: item.editVersion === undefined ? t('편집 1') : item.name }));
  if (editor.project && !editVersions.some(item => item.id === projectId)) {
    editVersions.push({ id: editor.project.id, number: editor.project.editVersion?.number ?? 1, label: editor.project.editVersion ? editor.project.name : t('편집 1') });
  }
  editVersions.sort((left, right) => left.number - right.number || left.id.localeCompare(right.id));

  const withEditTabNavigation = async (navigate: () => Promise<void>): Promise<void> => {
    if (editTabNavigation.current || editor.isBusy || editor.isSavingTimeline) return;
    editTabNavigation.current = true;
    setEditTabPending(true);
    try {
      setNavigationError('');
      await navigate();
    } catch {
      setNavigationError('편집본을 열거나 저장하지 못했습니다.');
    } finally {
      editTabNavigation.current = false;
      setEditTabPending(false);
    }
  };

  const openEditTab = async (id: string): Promise<boolean> => {
    if (editor.hasUnsavedTimeline && projectId !== id && !await editor.saveTimeline()) return false;
    if (projectId !== id) {
      chatRestoreTokenRef.current += 1;
      const navigation = editor.prepareProjectNavigation();
      if (!await navigation.openProject(id, () => editTabNavigation.current)) return false;
    }
    setPreviewSelection({ projectId: id, source: false });
    setClosedEditTabs(current => current.filter(closed => closed !== id));
    navigateToPage('edit');
    return true;
  };

  const openVideoWorkspace = (id: string, view: EditorViewMode): void => {
    void withEditTabNavigation(async () => {
      if (await openEditTab(id)) {
        setProductionMode(null);
        setEditorView(view);
      }
    });
  };

  const closeEditTab = async (id: string): Promise<void> => {
    if (projectId === id) {
      const next = editVersions.find(version => version.id !== id && !closedEditTabs.includes(version.id));
      if (next) {
        if (!await openEditTab(next.id)) return;
      } else {
        if (editor.hasUnsavedTimeline && !await editor.saveTimeline()) return;
        chatRestoreTokenRef.current += 1;
        editor.closeProject();
      }
    }
    setClosedEditTabs(current => current.includes(id) ? current : [...current, id]);
  };

  return (
      <AppShell
        exportEditor={editor}
        treeExportId={treeExportId}
        onTreeExportHandled={() => setTreeExportId(null)}
        editorTabs={productionMode === null && workspaceIsVisible && projectId !== null && <EditVersionTabs
          activeId={projectId} versions={editVersions} closedIds={closedEditTabs}
          busy={editTabPending || editor.isBusy || editor.isSavingTimeline}
          onSelect={id => { void withEditTabNavigation(async () => { await openEditTab(id); }); }}
          onClose={id => { void withEditTabNavigation(() => closeEditTab(id)); }}
          onCreate={() => { void withEditTabNavigation(async () => {
            chatRestoreTokenRef.current += 1;
            const id = await editor.createEditVersion();
            if (id !== null) setPreviewSelection({ projectId: id, source: false });
          }); }}
        />}
        sidebar={<>
          <nav className="desktop-editor-modes desktop-workspace-menu" aria-label={t('Production')}>
            {([
              { mode: null, label: 'Video editing', icon: 'timeline' },
              { mode: 'shortStudio', label: 'Shorts editing', icon: 'shortStudio' },
              { mode: 'shotStudio', label: 'Generate video', icon: 'shotStudio' }
            ] as const).map(({ mode, label, icon }) => (
              <div className="desktop-workspace-menu__group" key={label}>
                <Button variant="navigation" size="sm" aria-expanded={mode === null ? workspaceIsVisible && productionMode === null : undefined}
                  aria-current={workspaceIsVisible && productionMode === mode ? 'page' : undefined}
                  disabled={editor.isBusy} onClick={() => {
                    setProductionMode(mode);
                    if (mode === null) { setSourcePreview(false); setEditorView('timeline'); }
                    navigateToPage('edit');
                  }}>
                  <SidebarIcon name={icon} /><span>{t(label)}</span>
                </Button>
                {workspaceIsVisible && mode === null && productionMode === null && <div className="desktop-workspace-menu__children">
                  {EDITOR_MODES.map(({ view, label: viewLabel }) => (
                    <Button key={view} variant="navigation" size="sm" aria-pressed={editorView === view}
                      disabled={editor.isBusy} onClick={() => {
                        if (view === 'timeline') setSourcePreview(false);
                        setEditorView(view);
                      }}>
                      <SidebarIcon name={view} /><span>{t(viewLabel)}</span>
                    </Button>
                  ))}
                </div>}
              </div>
            ))}
          </nav>
          <ProjectSidebar projects={editor.projects} activeProjectId={editor.project?.id ?? null} busy={editor.isBusy}
            editTabPending={editTabPending}
            onExportVideo={id => { void withEditTabNavigation(async () => {
              if (editor.hasUnsavedTimeline && !await editor.saveTimeline()) return;
              if (id !== projectId) chatRestoreTokenRef.current += 1;
              const navigation = editor.prepareProjectNavigation();
              if (id !== projectId && !await navigation.openProject(id, () => editTabNavigation.current)) return;
              setPreviewSelection({ projectId: id, source: false });
              setClosedEditTabs(current => current.filter(closed => closed !== id));
              navigateToPage('edit');
              setTreeExportId(id);
            }); }}
            onOpenVideo={openVideoWorkspace}
            onOpenVideoChat={tab => openVideoWorkspace(tab.projectId, productionMode === null ? editorView : 'timeline')}
            onSelect={id => { void openProjectFromHome(id); }} onOpen={() => { void openProjectFolderFromHome(); }}
            onOpenChat={() => { setProductionMode(null); setSourcePreview(false); setEditorView('shorts'); navigateToPage('edit'); }}
            onCreate={async name => { if (editor.hasUnsavedTimeline && !await editor.saveTimeline()) return false; chatRestoreTokenRef.current += 1; const created = await editor.createProject(name); if (created) { setProductionMode(null); setEditorView('shorts'); navigateToPage('edit'); } return created; }}
            onRename={async (id, name) => { if (id === editor.project?.id) return await editor.renameProject(name); const response = await window.videoTool.renameProject({ projectId: id, name }); if (!response.ok) return false; await editor.refreshProjects(); return true; }}
            onCloseProject={id => { void closeProjectTabById(id); }} onRemove={removeProject} />
          {editor.project && (
            <RequestedShortsWorkflow
              editor={editor}
              active={workspaceIsVisible}
              reviewContext={shortsReview?.context ?? null}
              reviewVisible={shortsReview?.visible ?? false}
              reviewActivationId={shortsReview?.activationId ?? 0}
              onCloseReview={closeShortsReview}
              onReopenReview={reopenShortsReview}
              onInvalidateReview={invalidateShortsReview}
              onEdit={() => { setProductionMode(null); setSourcePreview(false); setEditorView('timeline'); navigateToPage('edit'); }}
            />
          )}
        </>}
        inlineAgentChat={productionMode !== null || editorView === 'shorts'}
        productionLayout={productionMode !== null}
        nodeEditor={productionMode === null && editorView === 'canvas'}
        activePage={activePage}
        hasActiveProject={hasActiveProject}
        onPageChange={setActivePage}
        onChatLockChange={handleChatLockChange}
        onOpenSettingsSection={sectionId => {
          setSettingsSectionId(sectionId);
          setActivePage('settings');
        }}
        activeProjectContext={activeProjectContext}
        hasUnsavedTimeline={editor.hasUnsavedTimeline}
        contentRevision={editor.contentRevision}
        contentFingerprint={editor.contentFingerprint}
        prepareAgentProject={() => editor.hasUnsavedTimeline ? editor.saveTimeline() : Promise.resolve(true)}
        studioLayout={false}
        projectTabs={projectTabs}
        activeProjectId={editor.project?.id ?? null}
        onSelectProjectTab={(projectId) => void openProjectFromHome(projectId)}
        onCloseProjectTab={(projectId) => void closeProjectTabById(projectId)}
        chatRestoreRequest={chatRestoreRequest}
        onChatRestoreHandled={clearChatRestoreRequest}
        canNavigateBack={pageHistory.length > 0}
        onNavigateBack={navigateBack}
        onOpenShortsReview={openShortsReview}
        onOpenVideoResult={openVideoWorkspace}
      >
      <div className="app-page-stack">
          {(navigationError || editor.statusMessage?.tone === 'danger' || editor.statusMessage?.tone === 'warning') && <p role="alert" className="desktop-navigation-error">{navigationError || editor.statusMessage.text}</p>}
          <section className={productionMode === null ? "app-stack local-edit-bay" : "production-page"} hidden={!workspaceIsVisible}
            id={EDIT_WORKSPACE.panelId} ref={setPagePanelRef('edit')} role="region" aria-label="Editing workspace" tabIndex={-1}>
            {productionMode !== null && <ProductionStudio
              editor={editor} mode={productionMode} active={workspaceIsVisible} onOpenResult={openVideoWorkspace} onOpenGenerationSettings={() => {
                setSettingsSectionId('video-generation'); navigateToPage('settings');
              }} />}
            {productionMode === null && <TimelineEditor editor={editor} useDesktopChrome preferProgramPreview={currentPreview === false} sourcePreview={sourcePreview} onSourcePreviewChange={setSourcePreview} editorView={editorView} onEditorViewChange={setEditorView} active={workspaceIsVisible} onOpenSettings={() => setActivePage('settings')}
              onProjects={() => { void openProjectFolderFromHome(); }} onSelectProject={(id) => { void openProjectFromHome(id); }} />}
          </section>
          <section
            aria-labelledby="projects-page-title"
            className="app-page app-page--projects"
            hidden={activePageId !== 'projects'}
            id="app-page-panel-projects"
            ref={setPagePanelRef('projects')}
            role="region"
            tabIndex={-1}
          >
            <ProjectsPage
              project={editor.project}
              projects={editor.projects}
              chats={chatHistory}
              onOpenProject={openProjectFromHome}
              onOpenProjectFolder={openProjectFolderFromHome}
              onOpenChat={openChatFromHistory}
              onRemoveProject={removeProject}
              onDeleteChat={deleteChatFromHistory}
              errorText={editor.statusMessage?.tone === 'danger' ? editor.statusMessage.text : undefined}
              isBusy={homeMutationLocked}
              hasUnsavedTimeline={editor.hasUnsavedTimeline}
            />
          </section>
          {UPCOMING_RAIL_PAGES.map((page) => (
            <section
              key={page.id}
              aria-labelledby={`${page.id}-rail-title`}
              className="app-page app-page--upcoming"
              hidden={activePageId !== page.id}
              id={APP_PAGE_BY_ID[page.id].panelId}
              ref={setPagePanelRef(page.id)}
              role="region"
              tabIndex={-1}
            >
              <div className="rail-empty" data-rail={page.id}>
                <p className="rail-empty__eyebrow">{page.eyebrow}</p>
                <h1 id={`${page.id}-rail-title`} className="rail-empty__title">{page.title}</h1>
                <p className="rail-empty__body">{page.description}</p>
                <h2 className="rail-empty__heading">Planned for this phase</h2>
                <ul className="rail-empty__list">
                  {page.planned.map((item) => <li key={item}>{item}</li>)}
                </ul>
                <p className="rail-empty__note">{page.note}</p>
              </div>
            </section>
          ))}
          <section
            aria-labelledby="settings-title"
            className="app-page app-page--settings"
            hidden={activePageId !== 'settings'}
            id="app-page-panel-settings"
            ref={setPagePanelRef('settings')}
            role="region"
            tabIndex={-1}
          >
            <SettingsWorkspace onReplayFirstRunOnboarding={replayFirstRunOnboarding}
              activeSectionId={settingsSectionId} onSectionChange={setSettingsSectionId} visible={activePageId === 'settings'}
              onBack={() => pageHistory.length > 0 ? navigateBack() : setActivePage('edit')} />
          </section>
      </div>
      {showFirstRunOnboarding && <FirstRunOnboarding onComplete={completeFirstRunOnboarding} />}
      </AppShell>
  );
}

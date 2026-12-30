import type { OpenVideoResult } from './VideoResultActions';
import { ProviderUsageBar } from './ProviderUsageBar';
import { EditorToolRail } from './editor/workbench/EditorToolRail';
import { useI18n } from './i18n';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactElement, type ReactNode } from 'react';
import type { EditAgentProjectContext } from '../../shared/editAgentContext';
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, isEditableElement } from '../components/ui';
import type { SettingsSectionId } from './SettingsWorkspace';
import { APP_PAGES, isWorkspacePageId, type AppPage, type AppPageId } from './appPages';
import { AgentChatPanel } from './AgentChatPanel';
import type { ProjectTab } from './projectTabs';
import { AgentChatProvider, useAgentChat, type AgentChatRestoreRequest } from './AgentChatContext';
import { projectAssetReference } from './editor/mediaAssetDrag';
import { readChatDraft, writeChatDraft } from './agentChatDraft';
import { ApplicationMenuProvider } from './ApplicationMenuContext';
import { ApplicationMenuBar } from './ApplicationMenuBar';
import { ExportPanel } from './editor/ExportPanel';
import { TimelineEditorLeftDock } from './editor/TimelineEditorLeftDock';
import { EditorLeftDockSplitter } from './editor/TimelineEditorLayoutControls';
import { clampEditorLeftDockWidth, toggleEditorLeftDock } from './editor/editorLayoutPreferences';
import { CompactInspectorHostProvider, isCompactInspectorLayout } from './editor/compactInspectorHost';
import { useEditorLayoutPreference } from './editor/useEditorLayoutPreference';
import type { EditorResourceTabId } from './editor/dockTabs';
import type { TimelineEditorController } from './editor/useTimelineEditor';
import './desktopNavigation.css';

const RAIL_ICONS: Readonly<Record<AppPageId, ReactElement>> = {
  projects: <path d="M3.5 6h6l2 2h9v10h-17z" />,
  source: <><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.5 4.5M8 11h6M11 8v6" /></>,
  create: <><rect x="4" y="4" width="16" height="16" rx="2" /><path d="M8 9h8M8 13h5M8 17h3" /></>,
  edit: <path d="M4 6h16M4 12h16M4 18h16M8 4v4m8 2v4m-6 2v4" />,
  publish: <><path d="M12 16V4m-4 4 4-4 4 4" /><path d="M5 14v6h14v-6" /></>,
  settings: <><circle cx="12" cy="12" r="3" /><path d="M9.8 3h4.4l.5 2.4 1.3.8 2.3-.8 2.2 3.8-1.8 1.6v1.6l1.8 1.6-2.2 3.8-2.3-.8-1.3.8-.5 2.4H9.8l-.5-2.4-1.3-.8-2.3.8-2.2-3.8 1.8-1.6v-1.6L3.5 9.2l2.2-3.8 2.3.8 1.3-.8z" /></>
};

type AppShellProps = {
  readonly inlineAgentChat?: boolean;
  readonly productionLayout?: boolean;
  readonly nodeEditor?: boolean;
  readonly activePage: AppPage;
  readonly children: ReactNode;
  readonly sidebar?: ReactNode;
  readonly exportEditor?: TimelineEditorController;
  readonly treeExportId?: string | null;
  readonly onTreeExportHandled?: () => void;
  readonly editorTabs?: ReactNode;
  readonly hasActiveProject: boolean;
  readonly onPageChange: (pageId: AppPageId) => void;
  readonly onChatLockChange?: (locked: boolean) => void;
  readonly onOpenSettingsSection?: (sectionId: SettingsSectionId) => void;
  readonly activeProjectContext: EditAgentProjectContext | null;
  readonly contentRevision?: number;
  readonly contentFingerprint?: string | null;
  readonly prepareAgentProject?: () => Promise<boolean>;
  readonly hasUnsavedTimeline?: boolean;
  readonly studioLayout?: boolean;
  readonly projectTabs?: readonly ProjectTab[];
  readonly activeProjectId?: string | null;
  readonly onSelectProjectTab?: (projectId: string) => void;
  readonly onCloseProjectTab?: (projectId: string) => void;
  readonly chatRestoreRequest?: AgentChatRestoreRequest | null;
  readonly onChatRestoreHandled?: () => void;
  readonly canNavigateBack?: boolean;
  readonly onNavigateBack?: () => void;
  readonly onOpenVideoResult?: OpenVideoResult;
  readonly onOpenShortsReview?: ((sourceProjectId: string, jobId: string) => void) | undefined;
};

function AppShellContent({ activePage, children, sidebar, onPageChange, onChatLockChange, onOpenSettingsSection, activeProjectContext, inlineAgentChat = false, productionLayout = false, nodeEditor = false, hasUnsavedTimeline, onOpenShortsReview, onOpenVideoResult, exportEditor, editorTabs, treeExportId, onTreeExportHandled }: AppShellProps): ReactElement {
  const { t } = useI18n();
  const { isBusy, pendingApproval, input, setInput } = useAgentChat();
  const navigationLocked = isBusy || pendingApproval !== null;
  useEffect(() => {
    onChatLockChange?.(navigationLocked);
  }, [navigationLocked, onChatLockChange]);
  const pageIsEdit = activePage.id === 'edit';
  const pageIsSettings = activePage.id === 'settings';
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [exportOpen, setExportOpen] = useState(false);
  const [resourceTab, setResourceTab] = useState<EditorResourceTabId>('media');
  const [compactWorkspace, setCompactWorkspace] = useState(false);
  const workspaceRef = useRef<HTMLDivElement | null>(null);
  const { layoutPreference, updateLayoutPreference } = useEditorLayoutPreference();
  const settingsActive = pageIsSettings;
  const sidebarVisible = sidebarOpen && pageIsEdit;
  const editorActive = pageIsEdit && !productionLayout;
  const workspaceLocked = isBusy && pageIsEdit;
  const naturalVisible = inlineAgentChat && isWorkspacePageId(activePage.id);
  const precisionEditorActive = editorActive && !naturalVisible && !nodeEditor && exportEditor !== undefined;
  const inspectorInRightSidebar = precisionEditorActive && compactWorkspace && layoutPreference.inspectorPlacement !== 'floating';
  const resourcesVisible = editorActive && layoutPreference.leftDockVisible && exportEditor !== undefined;
  const canExport = activePage.id === 'edit' && !navigationLocked && exportEditor?.project != null && !exportEditor.isBusy;
  const pageLabel = activePage.chromeLabel ?? activePage.id;
  const chromeTitle = pageIsEdit ? activeProjectContext?.name ?? t(pageLabel) : t(pageLabel);
  useEffect(() => {
    // Alt+1..6 only selects a rail; no shortcut triggers publishing or any other mutation.
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (isEditableElement(event.target)) return;
      if (event.target instanceof Element && event.target.closest('[role="dialog"], [role="menu"], [role="menubar"]')) return;
      const index = Number(event.key) - 1;
      if (!Number.isInteger(index) || index < 0 || index >= APP_PAGES.length) return;
      const page = APP_PAGES[index];
      if (page === undefined) return;
      event.preventDefault();
      onPageChange(page.id);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onPageChange]);
  useEffect(() => {
    const element = workspaceRef.current;
    if (!element) return;
    const measure = (width?: number): void => {
      const workspaceWidth = width ?? element.getBoundingClientRect().width;
      const windowWidth = typeof window === 'undefined' ? 0 : window.innerWidth;
      setCompactWorkspace(isCompactInspectorLayout(workspaceWidth, windowWidth));
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver((entries) => {
          const entry = entries?.[0];
          measure(entry?.contentRect?.width);
        });
    observer?.observe(element);
    const onResize = (): void => measure();
    window.addEventListener('resize', onResize);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', onResize);
    };
  }, []);
  useEffect(() => {
    if (!inspectorInRightSidebar && resourceTab === 'properties') {
      setResourceTab('media');
    }
  }, [inspectorInRightSidebar, resourceTab]);
  const toggleCompactInspector = useCallback((): void => {
    if (resourcesVisible && resourceTab === 'properties') {
      updateLayoutPreference(current => ({ ...current, leftDockVisible: false }));
      return;
    }
    setResourceTab('properties');
    updateLayoutPreference(current => ({
      ...current,
      leftDockVisible: true,
      inspectorVisible: true,
      inspectorPlacement: current.inspectorPlacement === 'floating' ? 'right' : current.inspectorPlacement
    }));
  }, [resourceTab, resourcesVisible, updateLayoutPreference]);
  const compactInspectorHost = useMemo(
    () => ({ inspectorInRightSidebar, toggleCompactInspector }),
    [inspectorInRightSidebar, toggleCompactInspector]
  );
  useEffect(() => {
    if (treeExportId && treeExportId === exportEditor?.project?.id) {
      setExportOpen(true);
      onTreeExportHandled?.();
    }
  }, [treeExportId, exportEditor?.project?.id, onTreeExportHandled]);
  const openExport = (): void => {
    if (!canExport || !exportEditor) return;
    void (async () => {
      if (!exportEditor.hasUnsavedTimeline || await exportEditor.saveTimeline()) setExportOpen(true);
    })();
  };
  const toggleResources = (): void => updateLayoutPreference(toggleEditorLeftDock);
  const insertPrompt = (text: string): void => {
    if (!naturalVisible || navigationLocked) return;
    const draft = readChatDraft(input);
    const existing = draft.text.trimEnd();
    setInput(writeChatDraft({ ...draft, text: existing ? `${existing}\n${text}` : text }));
    document.getElementById('edit-agent-prompt')?.focus();
  };
  const insertAssetReference = (assetId: string): void => {
    const asset = exportEditor?.project?.assets.find(item => item.id === assetId);
    if (asset) insertPrompt(projectAssetReference(asset));
  };
  return <main className="app-shell desktop-shell app-shell--workspace" data-sidebar-open={sidebarVisible} data-resources-open={resourcesVisible} data-compact-inspector={inspectorInRightSidebar}
    style={{ '--desktop-resource-width': `${resourcesVisible ? layoutPreference.leftDockWidth : 0}px` } as CSSProperties}>
    <header className="product-chrome desktop-shell__chrome" aria-label={t("Application chrome")}>
      <div className="desktop-shell__chrome-content" data-has-tabs={editorActive && Boolean(editorTabs)}>
        <div className="desktop-shell__chrome-leading">
        <ApplicationMenuBar brandLabel="OpenScene" editorActive={editorActive && !isBusy && !exportEditor?.isBusy}
          onExport={exportEditor === undefined ? undefined : openExport}
          canExport={canExport} onProjects={() => onPageChange('projects')} onSettings={() => onPageChange('settings')} onToggleAssistant={() => {}} assistantVisible={naturalVisible} canToggleAssistant={false} />
        {pageIsEdit && <Button variant="ghost" size="icon" className="desktop-icon-button" aria-label={t("프로젝트 사이드바 전환")} title={t("프로젝트 사이드바")} aria-controls="desktop-sidebar" aria-expanded={sidebarOpen} onClick={() => setSidebarOpen(value => !value)}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16"/></svg>
        </Button>}

        {hasUnsavedTimeline && editorActive && Boolean(editorTabs) && <span className="desktop-shell__unsaved" role="status" aria-label={t("저장하지 않은 편집 내용")} title={t("저장하지 않은 편집 내용")}>·</span>}
        </div>
        {editorActive && editorTabs ? (
          <>
            <span className="desktop-shell__title visually-hidden">{activeProjectContext?.name ?? 'OpenScene'}</span>
            <div className="desktop-shell__editor-tabs" inert={navigationLocked}>{editorTabs}</div>
          </>
        ) : (
          <span className="desktop-shell__title" title={chromeTitle}>{chromeTitle}{hasUnsavedTimeline && activePage.id !== 'settings' ? ' ·' : ''}</span>
        )}
        <div className="desktop-shell__drag-space" aria-hidden="true" />

        <div className="desktop-shell__chrome-trailing">
        {resourcesVisible && <EditorToolRail activeTabId={resourceTab} onActiveTabChange={setResourceTab} includeProject={false} includeProperties={inspectorInRightSidebar} iconOnly />}

        {editorActive && exportEditor && (
          <Button variant="ghost" size="icon" className="desktop-icon-button" aria-label={t("소스 사이드바 전환")}
            title={t("파일, 오디오, 텍스트")} aria-controls="desktop-resource-sidebar" aria-expanded={resourcesVisible}
            onClick={toggleResources}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
              <rect x="3" y="4" width="18" height="16" rx="3" /><path d="M15 4v16" />
            </svg>
          </Button>
        )}

        </div>
      </div>
    </header>
    <div className="desktop-shell__layout">
      <nav className="app-rail" aria-label={t("Primary navigation")}>
        {APP_PAGES.map((page, index) => (
          <Button key={page.id} variant="navigation" size="sm" className="app-rail__item" data-rail-id={page.id}
            aria-current={activePage.id === page.id ? 'page' : undefined}
            aria-keyshortcuts={`Alt+${index + 1}`}
            aria-label={t(page.label)}
            title={`${t(page.label)} (Alt+${index + 1})`}
            onClick={() => onPageChange(page.id)}>
            <span className="app-rail__icon" aria-hidden="true">{RAIL_ICONS[page.id]}</span>
            <span className="app-rail__label">{t(page.label)}</span>
          </Button>
        ))}
      </nav>
      <aside id="desktop-sidebar" className="desktop-sidebar" aria-label={t("프로젝트 탐색")} hidden={!sidebarVisible} inert={navigationLocked && pageIsEdit}>
        <div className="desktop-sidebar__scroll">{sidebar}</div>
        <div className="desktop-sidebar__footer">
        <Button variant="ghost" size="icon" className="desktop-icon-button desktop-shell__settings"
          aria-label={activePage.id === 'settings' ? t("편집으로 돌아가기") : t("설정")}
          aria-pressed={activePage.id === 'settings'}
          title={activePage.id === 'settings' ? t("편집으로 돌아가기") : t("설정")}
          onClick={() => onPageChange(activePage.id === 'settings' ? 'edit' : 'settings')}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="3" />
            <path d="M9.8 3h4.4l.5 2.4 1.3.8 2.3-.8 2.2 3.8-1.8 1.6v1.6l1.8 1.6-2.2 3.8-2.3-.8-1.3.8-.5 2.4H9.8l-.5-2.4-1.3-.8-2.3.8-2.2-3.8 1.8-1.6v-1.6L3.5 9.2l2.2-3.8 2.3.8 1.3-.8z" />
          </svg>
        </Button>
        {onOpenSettingsSection && <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" className="desktop-icon-button" aria-label={t('Help')} title={t('Help')}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
                <circle cx="12" cy="12" r="9" /><path d="M9.5 9a2.5 2.5 0 1 1 4 2c-1 .7-1.5 1-1.5 2M12 16h.01" />
              </svg>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="start" sideOffset={6}>
            <DropdownMenuItem onSelect={() => onOpenSettingsSection('shortcuts')}>{t('Shortcuts')}</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => onOpenSettingsSection('local-tools')}>{t('Local Tools')}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>}
        {activePage.id === 'edit' && exportEditor && <div className="desktop-sidebar__footer-editor">
          <Button variant="ghost" size="icon" className="desktop-icon-button" aria-label={t('Export video')} title={t('Export video')}
            disabled={!canExport} onClick={openExport}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 15V3m-4 4 4-4 4 4M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6" />
            </svg>
          </Button>
        </div>}
        </div>
      </aside>
      <div className={`desktop-shell__content${naturalVisible ? productionLayout ? ' desktop-shell__content--production' : ' desktop-shell__content--natural' : ''}`}>
        <div ref={workspaceRef} className="desktop-shell__workspace" aria-busy={workspaceLocked} inert={workspaceLocked}>
          <CompactInspectorHostProvider value={compactInspectorHost}>
            {children}
          </CompactInspectorHostProvider>
        </div>
        <div className="desktop-shell__chat" hidden={!naturalVisible}>
          <AgentChatPanel inline projectAssets={exportEditor?.project?.assets ?? []} onOpenSettings={() => onPageChange('settings')}
            onOpenShortsReview={onOpenShortsReview} {...(onOpenVideoResult ? { onOpenVideoResult } : {})} onDropAsset={insertAssetReference} />
        </div>
      </div>
      {editorActive && exportEditor && <>
        <EditorLeftDockSplitter leftDockVisible={resourcesVisible} leftDockWidth={layoutPreference.leftDockWidth} rightAligned
          onLeftDockWidthChange={width => updateLayoutPreference(current => ({ ...current, leftDockWidth: clampEditorLeftDockWidth(width) }))} />
        <aside id="desktop-resource-sidebar" className="desktop-resource-sidebar" aria-label={t(inspectorInRightSidebar ? "파일, 오디오, 텍스트, 속성" : "파일, 오디오, 텍스트")}
          style={{ width: layoutPreference.leftDockWidth }} hidden={!resourcesVisible} inert={navigationLocked}>
          <TimelineEditorLeftDock hideToolRail includeProperties={inspectorInRightSidebar} activeTabId={resourceTab} editor={exportEditor} leftDockVisible={resourcesVisible}
            projectPanelFloating={false} onActiveTabChange={setResourceTab}
            destination={naturalVisible ? 'chat' : nodeEditor ? 'canvas' : 'timeline'} onInsertPrompt={insertPrompt} onInsertAssetReference={insertAssetReference} />
        </aside>
      </>}
    </div>
    <ProviderUsageBar onManageAccounts={() => { if (onOpenSettingsSection) onOpenSettingsSection('providers'); else onPageChange('settings'); }} />
    {exportEditor && <ExportPanel editor={exportEditor} dialog={{ open: exportOpen, onOpenChange: setExportOpen }}
      onOpenPublishing={onOpenSettingsSection ? () => { setExportOpen(false); onOpenSettingsSection('publishing'); } : undefined} />}
  </main>;
}

export function AppShell(props: AppShellProps): ReactElement {
  return <AgentChatProvider activeProject={props.activeProjectContext} hasUnsavedTimeline={props.hasUnsavedTimeline ?? true}
    {...(props.prepareAgentProject === undefined ? {} : { prepareProject: props.prepareAgentProject })}
    restoreRequest={props.chatRestoreRequest ?? null} {...(props.onChatRestoreHandled === undefined ? {} : { onRestoreHandled: props.onChatRestoreHandled })}>
    <ApplicationMenuProvider><AppShellContent {...props} /></ApplicationMenuProvider>
  </AgentChatProvider>;
}

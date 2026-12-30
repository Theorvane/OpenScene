import { readFile } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

const APP_SOURCE_URL = new URL('../src/renderer/src/App.tsx', import.meta.url);
const APP_SHELL_SOURCE_URL = new URL('../src/renderer/src/AppShell.tsx', import.meta.url);
const DESIGN_SOURCE_URL = new URL('../DESIGN.md', import.meta.url);

async function readSource(url: URL): Promise<string> {
  return readFile(url, 'utf8');
}

describe('app page shell source contract', () => {
  it('keeps active page state separate from active workspace state', async () => {
    const app = await readSource(APP_SOURCE_URL);

    expect(app).toContain('const [activePageId, setActivePageId] = useState<AppPageId>(readInitialAppPage);');
    expect(app).toContain('const [activeWorkspaceId, setActiveWorkspaceId] = useState<AppWorkspaceId>(() => getDefaultAppWorkspaceId());');
    expect(app).toContain('const workspaceIsVisible = isWorkspacePageId(activePageId);');
    // The studio keeps creation tools inside one shared workspace frame.
    expect(app).not.toContain('<HomePage');
    expect(app).toContain('<TimelineEditor editor={editor}');
    expect(app).toContain('aria-label="Editing workspace"');
    expect(app).toContain('<SettingsWorkspace onReplayFirstRunOnboarding={replayFirstRunOnboarding}');
    expect(app).toContain("onBack={() => pageHistory.length > 0 ? navigateBack() : setActivePage('edit')}");
    expect(app).toContain('hidden={!workspaceIsVisible}');
  });

  it('mounts the real Home / Projects page and renders honest placeholders for upcoming rails', async () => {
    const app = await readSource(APP_SOURCE_URL);

    expect(app).toContain("import { ProjectsPage } from './ProjectsPage';");
    expect(app).toContain('<ProjectsPage');
    expect(app).toContain('hidden={activePageId !== \'projects\'}');
    expect(app).toContain('onOpenProjectFolder={openProjectFolderFromHome}');
    expect(app).toContain('hidden={activePageId !== page.id}');
    for (const title of ['Source / Discover', 'Create', 'Publish']) {
      expect(app).toContain(`title: '${title}'`);
    }
    expect(app).toContain("eyebrow: 'Coming soon'");
    expect(app).toContain("description: 'Verified video sourcing is planned for the source phase.");
    expect(app).toContain("description: 'Marketing card sets and motion demos are planned for the Create studio phase.");
    expect(app).toContain("description: 'Queue/Calendar, Composer, and History/Drafts are planned for the publishing phase.");
    // Navigation never opens a project picker implicitly.
    expect(app).not.toContain("if (pageId === 'projects') {");
    expect(app).toContain('const setActivePage = useCallback((pageId: AppPageId): void => {');
  });

  it('guards project replacement with explicit save failure aborts', async () => {
    const app = await readSource(APP_SOURCE_URL);

    expect(app).toContain('const openProjectFromHome = useCallback(async (targetProjectId: string): Promise<void> => {');
    expect(app).toContain('if (editor.hasUnsavedTimeline && !await editor.saveTimeline()) return;');
    expect(app).toContain('const openProjectFolderFromHome = useCallback(async (): Promise<void> => {');
    expect(app).toContain('const opened = await editor.openProjectFolder(\'editing\');');
    expect(app).toContain('if (homeMutationLocked || projectPickerPending.current) return;');
    expect(app).toContain('const opened = await editor.openProject(targetProjectId);');
    expect(app).toContain('if (opened) {');
    expect(app).toContain("navigateToPage('edit');");
    expect(app).toContain('const hasActiveProject = editor.project !== null;');
    expect(app).toContain('onOpenProject={openProjectFromHome}');
    expect(app).toContain('onSelect={id => { void openProjectFromHome(id); }}');
    expect(app).toContain('onSelectProject={(id) => { void openProjectFromHome(id); }}');
  });

  it('renders the fixed six-rail navigation and scopes edit chrome to the Edit rail', async () => {
    const [app, appShell] = await Promise.all([readSource(APP_SOURCE_URL), readSource(APP_SHELL_SOURCE_URL)]);

    expect(appShell).toContain('onPageChange: (pageId: AppPageId) => void;');
    expect(appShell).not.toContain('app-page-panel-home');
    expect(appShell).toContain('<nav className="app-rail" aria-label={t("Primary navigation")}>');
    expect(appShell).toContain('{APP_PAGES.map((page, index) => (');
    expect(appShell).toContain('aria-current={activePage.id === page.id ? \'page\' : undefined}');
    expect(appShell).toContain('className="app-rail__item"');
    expect(appShell).toContain('onPageChange(page.id)');
    expect(appShell).toContain('const pageIsEdit = activePage.id === \'edit\';');
    expect(appShell).toContain('const sidebarVisible = sidebarOpen && pageIsEdit;');
    expect(appShell).toContain('const workspaceLocked = isBusy && pageIsEdit;');
    expect(appShell).toContain('aria-busy={workspaceLocked}');
    expect(appShell).toContain('inert={workspaceLocked}');
    expect(appShell).toContain('inert={navigationLocked && pageIsEdit}');
    expect(appShell).toContain('aria-keyshortcuts={`Alt+${index + 1}`}');
    expect(appShell).toContain('if (isEditableElement(event.target)) return;');
    expect(appShell).not.toContain('publishNow');
    expect(appShell).toContain('onPageChange(activePage.id === \'settings\' ? \'edit\' : \'settings\')');
    expect(app).toContain('<ProjectSidebar projects={editor.projects}');
    expect(appShell).toContain('desktop-icon-button desktop-shell__settings');
    expect(app).not.toContain('AppWorkspaceNavigation');
    expect(app).not.toContain('aria-label="Application workspaces"');
  });

  it('offers Back navigation over a bounded page-history stack with the same project guard', async () => {
    const [app, appShell] = await Promise.all([readSource(APP_SOURCE_URL), readSource(APP_SHELL_SOURCE_URL)]);

    expect(app).toContain('pushPageHistory(current, activePageId)');
    expect(app).toContain('const navigateBack = useCallback');
    expect(app).toContain("isProjectRequiredPageId(target) && editor.project === null ? 'projects' : target");
    expect(app).toContain('if (isWorkspacePageId(resolved)) setActiveWorkspaceId(resolved);');
    expect(app).toContain('canNavigateBack={pageHistory.length > 0}');
    expect(app).toContain('onNavigateBack={navigateBack}');
    expect(appShell).toContain('aria-label={t("프로젝트 사이드바 전환")}');
  });

  it('keeps mounted workspace panels directly labeled after removing the sidebar', async () => {
    const app = await readSource(APP_SOURCE_URL);

    expect(app).toContain('aria-label="Editing workspace"');
    expect(app).toContain('id={EDIT_WORKSPACE.panelId}');
    // Voice and video generation are dock tabs inside the editor, not pages.
    expect(app).not.toContain('VOICE_GENERATION_WORKSPACE');
    expect(app).not.toContain('VIDEO_GENERATION_WORKSPACE');
  });

  it('documents the workspace tab strip as the only workspace entry surface', async () => {
    const design = await readSource(DESIGN_SOURCE_URL);

    expect(design).toContain('Timeline mode');
    expect(design).toContain('Canvas mode');
    expect(design).toContain('two views of the same saved timeline');
    expect(design).not.toContain('a left sidebar for workspace navigation');
    expect(design).not.toContain('Application workspace switching belongs to `AppWorkspaceNavigation`');
  });
});

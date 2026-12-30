import type { AppWorkspaceId } from './appWorkspaces';

export const APP_PAGE_IDS = ['projects', 'source', 'create', 'edit', 'publish', 'settings'] as const;
export type AppPageId = (typeof APP_PAGE_IDS)[number];

export type AppPage = {
  readonly id: AppPageId;
  readonly label: string;
  readonly chromeLabel: string;
  readonly panelId: string;
};

export type WorkspacePageId = Extract<AppPageId, AppWorkspaceId>;

export const APP_PAGES = [
  {
    id: 'projects',
    label: 'Home / Projects',
    chromeLabel: 'Home',
    panelId: 'app-page-panel-projects'
  },
  {
    id: 'source',
    label: 'Source / Discover',
    chromeLabel: 'Source / Discover',
    panelId: 'app-page-panel-source'
  },
  {
    id: 'create',
    label: 'Create',
    chromeLabel: 'Create',
    panelId: 'app-page-panel-create'
  },
  {
    id: 'edit',
    label: 'Edit',
    chromeLabel: 'Editing',
    panelId: 'app-workspace-panel-edit'
  },
  {
    id: 'publish',
    label: 'Publish',
    chromeLabel: 'Publish',
    panelId: 'app-page-panel-publish'
  },
  {
    id: 'settings',
    label: 'Settings',
    chromeLabel: 'Settings',
    panelId: 'app-page-panel-settings'
  }
] as const satisfies readonly AppPage[];

export const APP_PAGE_BY_ID = {
  projects: APP_PAGES[0],
  source: APP_PAGES[1],
  create: APP_PAGES[2],
  edit: APP_PAGES[3],
  publish: APP_PAGES[4],
  settings: APP_PAGES[5]
} as const satisfies Readonly<Record<AppPageId, AppPage>>;

export const APP_PAGE_STORAGE_KEY = 'openscene.active-page';

export function getDefaultAppPageId(): AppPageId {
  return 'projects';
}

export function isAppPageId(value: unknown): value is AppPageId {
  return typeof value === 'string' && (APP_PAGE_IDS as readonly string[]).includes(value);
}

export function parseAppPagePreference(stored: string | null | undefined): AppPageId {
  return isAppPageId(stored) ? stored : getDefaultAppPageId();
}

export function isWorkspacePageId(pageId: AppPageId): pageId is WorkspacePageId {
  switch (pageId) {
    case 'edit':
      return true;
    case 'projects':
    case 'source':
    case 'create':
    case 'publish':
    case 'settings':
      return false;
    default:
      return assertNever(pageId);
  }
}

/** All six rails are project-less entry points; a project is opened explicitly. */
export function isProjectRequiredPageId(pageId: AppPageId): boolean {
  switch (pageId) {
    case 'projects':
    case 'source':
    case 'create':
    case 'edit':
    case 'publish':
    case 'settings':
      return false;
    default:
      return assertNever(pageId);
  }
}

function assertNever(value: never): never {
  throw new Error(`Unexpected app page id: ${String(value)}`);
}

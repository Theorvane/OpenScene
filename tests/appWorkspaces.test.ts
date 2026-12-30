import { describe, expect, it } from 'vitest';

import {
  APP_PAGE_BY_ID,
  APP_PAGE_IDS,
  APP_PAGE_STORAGE_KEY,
  APP_PAGES,
  getDefaultAppPageId,
  isProjectRequiredPageId,
  isWorkspacePageId,
  parseAppPagePreference
} from '../src/renderer/src/appPages';
import { APP_WORKSPACE_IDS, APP_WORKSPACES, getDefaultAppWorkspaceId } from '../src/renderer/src/appWorkspaces';

describe('app workspaces', () => {
  it('returns a single editor workspace: voice and video generation are dock tabs, not pages', () => {
    const workspaces = APP_WORKSPACES;

    expect(APP_WORKSPACE_IDS).toEqual(['edit']);
    expect(getDefaultAppWorkspaceId()).toBe('edit');
    expect(workspaces.map((workspace) => workspace.id)).toEqual(APP_WORKSPACE_IDS);
    expect(workspaces.map((workspace) => workspace.label)).toEqual(['Editing']);
    expect(workspaces.map((workspace) => workspace.navId)).toEqual(['app-workspace-nav-edit']);
    expect(workspaces.map((workspace) => workspace.panelId)).toEqual(['app-workspace-panel-edit']);
    expect(workspaces.map((workspace) => workspace.statusLabel)).toEqual(['Local timeline']);
  });

  it('returns the fixed six-rail page model with Home / Projects as the initial page', () => {
    const pages = APP_PAGES;

    expect(APP_PAGE_IDS).toEqual(['projects', 'source', 'create', 'edit', 'publish', 'settings']);
    expect(getDefaultAppPageId()).toBe('projects');
    expect(pages.map((page) => page.id)).toEqual(APP_PAGE_IDS);
    expect(pages.map((page) => page.label)).toEqual([
      'Home / Projects',
      'Source / Discover',
      'Create',
      'Edit',
      'Publish',
      'Settings'
    ]);
    expect(APP_PAGE_BY_ID.projects.panelId).toBe('app-page-panel-projects');
    expect(APP_PAGE_BY_ID.source.panelId).toBe('app-page-panel-source');
    expect(APP_PAGE_BY_ID.create.panelId).toBe('app-page-panel-create');
    expect(APP_PAGE_BY_ID.publish.panelId).toBe('app-page-panel-publish');
    expect(APP_PAGE_BY_ID.settings.panelId).toBe('app-page-panel-settings');
    expect(isWorkspacePageId('projects')).toBe(false);
    expect(isWorkspacePageId('source')).toBe(false);
    expect(isWorkspacePageId('create')).toBe(false);
    expect(isWorkspacePageId('edit')).toBe(true);
    expect(isWorkspacePageId('publish')).toBe(false);
    expect(isWorkspacePageId('settings')).toBe(false);
  });

  it('keeps every rail project-less and validates restored page state safely', () => {
    expect(APP_PAGE_STORAGE_KEY).toBe('openscene.active-page');
    for (const pageId of APP_PAGE_IDS) {
      expect(isProjectRequiredPageId(pageId)).toBe(false);
      expect(parseAppPagePreference(pageId)).toBe(pageId);
    }
    expect(parseAppPagePreference(null)).toBe('projects');
    expect(parseAppPagePreference('')).toBe('projects');
    expect(parseAppPagePreference('unknown-page')).toBe('projects');
  });
});

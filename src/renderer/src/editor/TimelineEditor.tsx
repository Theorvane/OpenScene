import { useI18n } from '../i18n';
import { useCallback, useEffect, useMemo, useState, type CSSProperties, type ReactElement, type ReactNode } from 'react';
import { EditorWorkbenchShell } from './workbench/EditorWorkbenchShell';

import { AssetMetadataProbeHost } from './AssetMetadataProbeHost';
import { EDITOR_INSPECTOR_DOCK_TAB_IDS, getDefaultEditorDockTabs, getDefaultEditorLeftDockTabId } from './dockTabs';
import type { EditorLeftDockTabId } from './dockTabs';
import { EditorFloatingPanelFrame } from './EditorFloatingPanelFrame';
import {
  bringEditorFloatingPanelToFront,
  clampEditorInspectorWidth,
  clampEditorLeftDockWidth,
  clampEditorProgramPercent,
  EDITOR_LAYOUT_FLOATING_PRESETS,
  moveEditorFloatingPanel,
  resetEditorLayoutPreference,
  setEditorFloatingPanelMode,
  setEditorFloatingPanels,
  setEditorInspectorPlacement,
  toggleEditorInspector,
  toggleEditorLeftDock,
  type EditorFloatingPanel,
  type EditorFloatingPanelId,
  type EditorFloatingPresetId,
  type EditorLayoutPreference
} from './editorLayoutPreferences';
import { ExportPanel } from './ExportPanel';
import { InspectorPanel } from './InspectorPanel';
import { EditorPreview } from './EditorPreview';
import { ProjectRail } from './ProjectRail';
import { TimelineCanvas } from './TimelineCanvas';
import { TimelineEditorLeftDock } from './TimelineEditorLeftDock';
import { EditorInspectorSplitter, EditorLeftDockSplitter, EditorProgramSplitter } from './TimelineEditorLayoutControls';
import { useEditorLayoutPreference } from './useEditorLayoutPreference';
import { useEditorNativeMenuCommands } from './useEditorNativeMenuCommands';
import { useEditorShortcutPreference } from './useEditorShortcutPreference';
import type { TimelineEditorController } from './useTimelineEditor';
import { useTimelineShortcuts } from './useTimelineShortcuts';
import { useAgentChat } from '../AgentChatContext';
import { WorkspaceShell } from '../../components/workspace';
import { Button } from '../../components/ui';
import '../../styles/workspace-shell.css';
import type { TabDefinition } from '../ui';
import { VideoConnectionCanvas } from './VideoConnectionCanvas';
import './videoCanvas.css';
import './editorWorkbench.css';

export type InspectorTabId = (typeof EDITOR_INSPECTOR_DOCK_TAB_IDS)[number];

export type EditorViewMode = 'timeline' | 'canvas' | 'shorts';

type TimelineEditorProps = {
  readonly sourcePreview?: boolean;
  readonly preferProgramPreview?: boolean;
  readonly onSourcePreviewChange?: (source: boolean) => void;
  readonly editorView?: EditorViewMode;
  readonly onEditorViewChange?: (view: EditorViewMode) => void;
  readonly active?: boolean;
  readonly useDesktopChrome?: boolean;
  readonly editor: TimelineEditorController;
  readonly onProjectSettings?: () => void;
  readonly onOpenSettings?: () => void;
  readonly onProjects?: () => void;
  readonly onSelectProject?: (projectId: string) => void;
};

const INSPECTOR_TAB_LABELS: Readonly<Record<InspectorTabId, string>> = {
  asset: 'Asset',
  selection: 'Selection'
};

function getInspectorTabs(editor: TimelineEditorController): readonly TabDefinition<InspectorTabId>[] {
  const dockTabs = editor.project === null ? null : getDefaultEditorDockTabs(editor.project).inspector;

  return EDITOR_INSPECTOR_DOCK_TAB_IDS.map((tabId) => {
    const dockTab = dockTabs?.find((tab) => tab.id === tabId);
    const label = tabId === 'selection' ? 'Clip' : dockTab?.label ?? INSPECTOR_TAB_LABELS[tabId];
    // Without a project there is nothing to inspect at all.
    const disabled = editor.project === null ? true : dockTab?.disabled === true;

    return disabled ? { id: tabId, label, disabled: true } : { id: tabId, label };
  });
}

type InspectorIdentityInput = {
  readonly selectedAssetId: string;
  readonly selectedClipId: string;
};

type EditorWorkspaceStyle = CSSProperties & {
  readonly '--editor-left-dock-width': string;
  readonly '--editor-inspector-width': string;
  readonly '--editor-program-percent': string;
  readonly '--editor-timeline-percent': string;
};

const FLOATING_PANEL_LABELS: Readonly<Record<EditorFloatingPanelId, string>> = {
  export: 'Export',
  inspector: 'Inspector',
  program: 'Program Monitor',
  project: 'Project Dock'
};

type FloatingPanelRenderInput = {
  readonly child: ReactNode;
  readonly floatingPanel: EditorFloatingPanel;
  readonly panelId: EditorFloatingPanelId;
};

function getDefaultInspectorTabId({ selectedAssetId, selectedClipId }: InspectorIdentityInput): InspectorTabId {
  if (selectedAssetId.length > 0 && selectedClipId.length === 0) return 'asset';
  return 'selection';
}

export function TimelineEditor({ sourcePreview, preferProgramPreview = false, onSourcePreviewChange, editorView: controlledView, onEditorViewChange, active = true, useDesktopChrome = false, editor, onProjectSettings, onOpenSettings, onProjects, onSelectProject }: TimelineEditorProps): ReactElement {
  const { t } = useI18n();
  const [localView, setLocalView] = useState<EditorViewMode>('shorts');
  const editorView = controlledView ?? localView;
  const [previewChoice, setPreviewChoice] = useState<{ projectId: string | null; source: boolean }>({ projectId: null, source: false });
  const inspectingSource = (editor.project?.assets.some(asset => asset.kind === 'video') ?? false) &&
    ((!preferProgramPreview && !(editor.project?.timeline.tracks.some(track => track.clips.length > 0) ?? false)) || (sourcePreview ?? (previewChoice.projectId === editor.project?.id && previewChoice.source)));
  const setInspectingSource = useCallback((source: boolean) => { setPreviewChoice({ projectId: editor.project?.id ?? null, source }); onSourcePreviewChange?.(source); }, [editor.project?.id, onSourcePreviewChange]);
  const canvasMode = editorView === 'canvas';
  const shortsMode = editorView === 'shorts';
  const fullStageMode = canvasMode || shortsMode;
  useEffect(() => {
    const closeOutside = (event: globalThis.PointerEvent) => {
      document.querySelectorAll<HTMLDetailsElement>('details.workbench-menu[open]').forEach(menu => {
        if (!menu.contains(event.target as Node)) menu.open = false;
      });
    };
    const closeWithEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      document.querySelectorAll<HTMLDetailsElement>('details.workbench-menu[open]').forEach(menu => {
        if (menu.contains(document.activeElement)) menu.querySelector('summary')?.focus();
        menu.open = false;
      });
    };
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('keydown', closeWithEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('keydown', closeWithEscape);
    };
  }, []);
  const chat = useAgentChat();
  const { isBusy: isAgentBusy, pendingApproval } = chat;
  const [leftDockTabId, setLeftDockTabId] = useState<EditorLeftDockTabId>('project');
  const [inspectorTabId, setInspectorTabId] = useState<InspectorTabId>('selection');
  const { layoutPreference, updateLayoutPreference } = useEditorLayoutPreference();
  const { shortcutPreferences } = useEditorShortcutPreference();
  const selectEditorView = (view: EditorViewMode): void => {
    if (view === 'timeline') setInspectingSource(false);
    setLocalView(view);
    onEditorViewChange?.(view);
    try {
      localStorage.setItem('openvideo-editor-view', view);
    } catch {
      // The selected view remains usable when browser storage is unavailable.
    }
  };
  const inspectorTabs = getInspectorTabs(editor);
  const projectIdentity = editor.project?.id ?? '';
  const selectedAssetIdentity = editor.selectedAsset?.id ?? '';
  const selectedClipIdentity = editor.selectedClip?.clip.id ?? '';

  useEffect(() => {
    setInspectorTabId(getDefaultInspectorTabId({ selectedAssetId: selectedAssetIdentity, selectedClipId: selectedClipIdentity }));
  }, [projectIdentity, selectedAssetIdentity, selectedClipIdentity]);

  useEffect(() => {
    setLeftDockTabId(getDefaultEditorLeftDockTabId({ hasProject: projectIdentity.length > 0, selectedAssetId: '' }));
  }, [projectIdentity]);

  const setProgramPercent = (programPercent: number): void => {
    updateLayoutPreference((currentPreference) => ({ ...currentPreference, programPercent: clampEditorProgramPercent(programPercent) }));
  };

  const setLeftDockWidth = (leftDockWidth: number): void => {
    updateLayoutPreference((currentPreference) => ({ ...currentPreference, leftDockWidth: clampEditorLeftDockWidth(leftDockWidth) }));
  };

  const setInspectorWidth = (inspectorWidth: number): void => {
    updateLayoutPreference((currentPreference) => ({ ...currentPreference, inspectorWidth: clampEditorInspectorWidth(inspectorWidth) }));
  };

  const workspaceClassName = [
    'os-editor-workbench--unified',
    canvasMode ? 'os-editor-workbench--canvas' : null,
    shortsMode ? 'os-editor-workbench--shorts' : null,
    fullStageMode || useDesktopChrome || !layoutPreference.leftDockVisible ? null : 'os-editor-workbench--tools-right',
    fullStageMode || useDesktopChrome || !layoutPreference.leftDockVisible ? 'os-editor-workbench--left-hidden' : null,
    layoutPreference.inspectorVisible && !useDesktopChrome ? null : 'os-editor-workbench--inspector-hidden',
    `os-editor-workbench--inspector-${layoutPreference.inspectorPlacement}`
  ].filter((className): className is string => className !== null).join(' ');

  const workspaceStyle: EditorWorkspaceStyle = {
    '--editor-left-dock-width': `${layoutPreference.leftDockWidth}px`,
    '--editor-inspector-width': `${layoutPreference.inspectorWidth}px`,
    '--editor-program-percent': `${layoutPreference.programPercent}fr`,
    '--editor-timeline-percent': `${100 - layoutPreference.programPercent}fr`
  };
  const workspaceProjects = editor.projects.map((project) => ({ id: project.id, name: project.name, updatedAtLabel: project.updatedAt }));

  const inspectorPanel = <InspectorPanel activeTabId={inspectorTabId} editor={editor} tabs={inspectorTabs} onActiveTabChange={setInspectorTabId} />;
  const dockedInspectorVisible = layoutPreference.inspectorVisible && layoutPreference.inspectorPlacement !== 'floating';
  const floatingProjectVisible = layoutPreference.floatingPanels.project.floating;
  const floatingProgramVisible = layoutPreference.floatingPanels.program.floating;
  const floatingInspectorVisible = layoutPreference.inspectorVisible && layoutPreference.floatingPanels.inspector.floating;
  const floatingExportVisible = layoutPreference.floatingPanels.export.floating;
  const resetLayout = (): void => updateLayoutPreference(() => resetEditorLayoutPreference());
  const toggleInspector = (): void => updateLayoutPreference(toggleEditorInspector);
  const toggleLeftDock = (): void => updateLayoutPreference(toggleEditorLeftDock);
  const setFloatingPanelMode = (panelId: EditorFloatingPanelId, floating: boolean): void => {
    updateLayoutPreference((currentPreference) => setEditorFloatingPanelMode(currentPreference, panelId, floating));
  };
  const setInspectorPlacement = (placement: EditorLayoutPreference['inspectorPlacement']): void => {
    updateLayoutPreference((currentPreference) => setEditorInspectorPlacement(currentPreference, placement));
  };
  const applyFloatingPreset = (presetId: EditorFloatingPresetId): void => {
    updateLayoutPreference((currentPreference) => setEditorFloatingPanels(currentPreference, EDITOR_LAYOUT_FLOATING_PRESETS[presetId].floatingPanels));
  };
  const focusFloatingPanel = (panelId: EditorFloatingPanelId): void => {
    updateLayoutPreference((currentPreference) => bringEditorFloatingPanelToFront(currentPreference, panelId));
  };
  const moveFloatingPanel = (panelId: EditorFloatingPanelId, panel: EditorFloatingPanel): void => {
    updateLayoutPreference((currentPreference) => moveEditorFloatingPanel(currentPreference, panelId, panel));
  };
  const renderFloatingPanel = ({ child, floatingPanel, panelId }: FloatingPanelRenderInput): ReactElement => (
    <EditorFloatingPanelFrame
      key={panelId}
      label={FLOATING_PANEL_LABELS[panelId]}
      panel={floatingPanel}
      panelId={panelId}
      onClose={(id) => setFloatingPanelMode(id, false)}
      onFocusPanel={focusFloatingPanel}
      onMovePanel={moveFloatingPanel}
    >
      {child}
    </EditorFloatingPanelFrame>
  );

  useTimelineShortcuts({
    canSplit: editor.selectedClip !== null,
    isLocked: isAgentBusy || fullStageMode || !active,
    timelinePlaybackAvailable: active && !inspectingSource,
    clearSelection: editor.clearSelection,
    deleteSelectedClip: editor.deleteSelectedClip,
    duplicateSelectedClip: editor.duplicateSelectedClip,
    goToTimelineEnd: editor.goToTimelineEnd,
    goToTimelineStart: editor.goToTimelineStart,
    moveSelectedClip: editor.moveSelectedClip,
    saveTimeline: () => { void editor.saveTimeline(); },
    stepPlayhead: editor.stepPlayhead,
    redoTimeline: editor.redoTimeline,
    resetLayout,
    selectAllClips: editor.selectAllClips,
    setIsPlaying: editor.setIsPlaying,
    shortcutPreferences,
    splitAtPlayhead: editor.splitAtPlayhead,
    toggleInspector: useDesktopChrome ? () => undefined : toggleInspector,
    toggleLeftDock,
    undoTimeline: editor.undoTimeline
  });

  useEditorNativeMenuCommands({
    editor,
    timelinePlaybackAvailable: active && !inspectingSource,
    canvasMode,
    inspectorAvailable: !useDesktopChrome,
    shortcutPreferences,
    isAgentBusy,
    layoutPreference,
    onApplyFloatingPreset: applyFloatingPreset,
    onResetLayout: resetLayout,
    onSetFloatingPanelMode: setFloatingPanelMode,
    onSetInspectorPlacement: setInspectorPlacement,
    onToggleInspector: toggleInspector,
    onToggleLeftDock: toggleLeftDock
  });

  return (
    <WorkspaceShell
      showSidebar={false}
      showHeader={!useDesktopChrome}
      showProjectMenu={false}
      persistentContent
      mode={canvasMode ? 'node' : shortsMode ? 'natural' : 'precision'}
      onModeChange={(mode) => selectEditorView(mode === 'node' ? 'canvas' : mode === 'natural' ? 'shorts' : 'timeline')}
      projects={workspaceProjects}
      showCandidateNavigation={false}
      saveScopeLabel="현재 프로젝트 타임라인"
      activeProjectId={editor.project?.id ?? null}
      onSelectProject={(id) => onSelectProject?.(id)}
      onNewVideo={() => { void (async () => {
        if (editor.hasUnsavedTimeline && !await editor.saveTimeline()) return;
        await editor.createProject();
      })(); }}
      onOpenAssets={() => { selectEditorView('timeline'); setLeftDockTabId('media'); updateLayoutPreference((current) => ({ ...current, leftDockVisible: true })); }}
      onOpenSettings={() => onOpenSettings?.()}
      canUndo={editor.canUndoTimeline && !isAgentBusy && !editor.isBusy}
      onUndo={editor.undoTimeline}
      onRedo={editor.redoTimeline}
      canRedo={editor.canRedoTimeline && !isAgentBusy && !editor.isBusy}
      {...(editor.project === null || !editor.hasUnsavedTimeline || isAgentBusy || editor.isBusy || editor.isSavingTimeline ? {} : { onSave: () => { void editor.saveTimeline(); } })}
      showProjectIdentity={false}
      showSettingsShortcut={false}
      onProjectSettings={onProjectSettings}
      actions={(!useDesktopChrome && (fullStageMode || !floatingExportVisible)) ? <ExportPanel editor={editor} /> : null}
      safety={{ sourcePreserved: editor.project !== null, dirty: editor.hasUnsavedTimeline, saving: editor.isSavingTimeline,
        pendingApprovalCount: pendingApproval === null ? 0 : 1 }}
    >
    <EditorWorkbenchShell
      className={workspaceClassName}
      style={workspaceStyle}
      labelledBy="timeline-editor-title"
      left={useDesktopChrome ? null : <TimelineEditorLeftDock
        activeTabId={leftDockTabId}
        editor={editor}
        leftDockVisible={!fullStageMode && layoutPreference.leftDockVisible}
        projectPanelFloating={layoutPreference.floatingPanels.project.floating}
        onActiveTabChange={setLeftDockTabId}
      />}

      leftSplitter={fullStageMode || useDesktopChrome ? null : <EditorLeftDockSplitter leftDockVisible={layoutPreference.leftDockVisible} leftDockWidth={layoutPreference.leftDockWidth} onLeftDockWidthChange={setLeftDockWidth} rightAligned />}

      auxiliary={<AssetMetadataProbeHost
        failuresByAssetId={editor.metadataProbeFailuresByAssetId}
        onMetadata={editor.updateAssetMetadata}
        onProbeFailure={editor.reportMetadataProbeFailure}
        project={editor.project}
        retryRevisionsByAssetId={editor.metadataProbeRetryRevisionsByAssetId}
      />}

      program={<main className="editor-program-region" id="editor-program-panel" aria-labelledby="timeline-editor-title">
        {/* Keep the monitor's accessible heading while the workspace shell renders the visible project header. */}
        <div className="visually-hidden">
          <p className="section-kicker">Local studio</p>
          <h1 id="timeline-editor-title">OpenScene</h1>
          <span className="editor-program-region__subtitle">{t("Timeline editor")}</span>
        </div>
        <div className="editor-view" hidden={!canvasMode}>
          {editor.project === null ? (
            <section className="editor-node-start" aria-labelledby="editor-node-start-title">
              <h2 id="editor-node-start-title">{t("노드 편집기")}</h2>
              <p>{t("프로젝트를 열거나 새로 만들어 노드 편집을 시작하세요.")}</p>
              <div className="editor-node-start__actions">
                <Button variant="primary" disabled={isAgentBusy || editor.isBusy} onClick={() => void editor.createProject()}>{t("새 프로젝트")}</Button>
                {onProjects && <Button variant="default" disabled={isAgentBusy || editor.isBusy} onClick={onProjects}>{t("프로젝트 폴더 열기")}</Button>}
              </div>
            </section>
          ) : (
            <VideoConnectionCanvas key={editor.project.id} editor={editor} active={active && canvasMode} showHistoryControls={false} sharedAssetLibrary={useDesktopChrome}
              locked={isAgentBusy || editor.isBusy} onPreview={() => selectEditorView('timeline')} />
          )}
        </div>
        <div className={shortsMode ? 'editor-view editor-view--natural' : 'editor-view editor-view--precision'} hidden={canvasMode}>
          {floatingProgramVisible && !shortsMode
            ? <div className="empty-slate">Program Monitor is floating above the workspace.</div>
            : <EditorPreview editor={editor} active={active && !canvasMode} sourceMode={inspectingSource} onSourceModeChange={setInspectingSource} reviewMode={shortsMode} showPreviewSwitch={!useDesktopChrome} showImport={!useDesktopChrome} />}
        </div>
      </main>}

      programSplitter={fullStageMode ? null : <EditorProgramSplitter programPercent={layoutPreference.programPercent} onProgramPercentChange={setProgramPercent} />}

      inspector={!useDesktopChrome && !fullStageMode && dockedInspectorVisible ? inspectorPanel : null}

      inspectorSplitter={fullStageMode || useDesktopChrome ? null : <EditorInspectorSplitter
        inspectorPlacement={layoutPreference.inspectorPlacement}
        inspectorVisible={layoutPreference.inspectorVisible}
        inspectorWidth={layoutPreference.inspectorWidth}
        leftDockVisible={!useDesktopChrome && layoutPreference.leftDockVisible}
        leftDockWidth={layoutPreference.leftDockWidth}
        toolsOnRight
        onInspectorWidthChange={setInspectorWidth}
      />}

      floatingPanels={fullStageMode ? null : <div className="editor-floating-layer" aria-label="Floating workspace panels">
        {floatingProjectVisible && renderFloatingPanel({ child: <ProjectRail editor={editor} />, floatingPanel: layoutPreference.floatingPanels.project, panelId: 'project' })}
        {floatingProgramVisible && renderFloatingPanel({ child: <EditorPreview editor={editor} active={active && !canvasMode} sourceMode={inspectingSource} onSourceModeChange={setInspectingSource} showPreviewSwitch={!useDesktopChrome} showImport={!useDesktopChrome} />, floatingPanel: layoutPreference.floatingPanels.program, panelId: 'program' })}
        {!useDesktopChrome && floatingInspectorVisible && renderFloatingPanel({ child: inspectorPanel, floatingPanel: layoutPreference.floatingPanels.inspector, panelId: 'inspector' })}
        {!useDesktopChrome && floatingExportVisible && renderFloatingPanel({ child: <ExportPanel editor={editor} />, floatingPanel: layoutPreference.floatingPanels.export, panelId: 'export' })}
      </div>}

      timeline={!fullStageMode ? <div className="live-workspace-timeline"><TimelineCanvas id="editor-timeline-panel" editor={editor} showHistoryControls={false} /></div> : null}
    />
    </WorkspaceShell>
  );
}

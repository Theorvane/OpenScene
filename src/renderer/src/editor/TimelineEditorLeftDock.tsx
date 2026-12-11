import { useI18n } from '../i18n';
import { useEffect, useState, type ReactElement } from 'react';

import { EffectsToolPanel } from './EffectsToolPanel';
import { EditorToolRail } from './workbench/EditorToolRail';
import { DEFAULT_MEDIA_LIBRARY_FILTERS, type MediaLibraryFilters } from '../../../shared/mediaLibraryView';
import { AssetBin } from './AssetBin';
import { getDefaultInspectorTabId, getInspectorTabDefinitions, type EditorInspectorTabId, type EditorResourceTabId } from './dockTabs';
import { InspectorPanel } from './InspectorPanel';
import { ProjectRail } from './ProjectRail';
import { TitleToolPanel } from './TitleToolPanel';
import type { TimelineEditorController } from './useTimelineEditor';

type TimelineEditorLeftDockProps<TTabId extends EditorResourceTabId = EditorResourceTabId> = {
  readonly hideToolRail?: boolean;
  readonly includeProperties?: boolean;
  readonly activeTabId: TTabId;
  readonly editor: TimelineEditorController;
  readonly leftDockVisible: boolean;
  readonly projectPanelFloating: boolean;
  readonly onActiveTabChange: (tabId: TTabId) => void;
  readonly destination?: 'chat' | 'timeline' | 'canvas';
  readonly onInsertPrompt?: (text: string) => void;
  readonly onInsertAssetReference?: (assetId: string) => void;
};

export function TimelineEditorLeftDock<TTabId extends EditorResourceTabId = EditorResourceTabId>({ hideToolRail = false, includeProperties = false, activeTabId, editor, leftDockVisible, projectPanelFloating, onActiveTabChange, destination, onInsertPrompt, onInsertAssetReference }: TimelineEditorLeftDockProps<TTabId>): ReactElement {
  const { t } = useI18n();
  const [mediaFilters, setMediaFilters] = useState<MediaLibraryFilters>(DEFAULT_MEDIA_LIBRARY_FILTERS);
  const [audioFilters, setAudioFilters] = useState<MediaLibraryFilters>(DEFAULT_MEDIA_LIBRARY_FILTERS);
  const [inspectorTabId, setInspectorTabId] = useState<EditorInspectorTabId>('selection');
  const projectId = editor.project?.id ?? null;
  const selectedAssetId = editor.selectedAsset?.id ?? '';
  const selectedClipId = editor.selectedClip?.clip.id ?? '';
  useEffect(() => {
    setMediaFilters(DEFAULT_MEDIA_LIBRARY_FILTERS);
    setAudioFilters(DEFAULT_MEDIA_LIBRARY_FILTERS);
  }, [projectId]);
  useEffect(() => {
    setInspectorTabId(getDefaultInspectorTabId({ selectedAssetId, selectedClipId }));
  }, [projectId, selectedAssetId, selectedClipId]);

  const mediaOptions = destination === 'chat' ? {
    placeLabel: '채팅에 추가',
    allowUnreadyPlacement: true,
    ...(onInsertAssetReference ? { onUseAsset: onInsertAssetReference } : {})
  } : destination === 'canvas' ? {
    placeLabel: '노드에 소스 추가',
    onUseAsset: (assetId: string) => { editor.placeAssetOnTimeline(assetId); }
  } : {};

  return <div className="editor-left-dock" id="editor-left-dock-panel" role="region" aria-label={t("Editor tools")} hidden={!leftDockVisible}>
    {!hideToolRail && <EditorToolRail activeTabId={activeTabId} onActiveTabChange={onActiveTabChange} includeProject={destination === undefined} includeProperties={includeProperties} />}
    <div className="editor-tool-panel" id="editor-tool-panel" role="tabpanel" aria-labelledby={`editor-tool-tab-${activeTabId}`}>
      {activeTabId === 'project'
        ? (projectPanelFloating ? <div className="empty-slate">The project panel is floating above the editor.</div> : <ProjectRail editor={editor} />)
        : activeTabId === 'media'
          ? <AssetBin editor={editor} filters={mediaFilters} onFiltersChange={setMediaFilters} allowImportWithoutProject={destination !== undefined} {...mediaOptions} />
          : activeTabId === 'audio'
            ? <AssetBin editor={editor} filter="audio" filters={audioFilters} onFiltersChange={setAudioFilters} allowImportWithoutProject={destination !== undefined} {...mediaOptions} />
            : activeTabId === 'effects'
              ? <EffectsToolPanel key={projectId} editor={editor} allowPlacement={destination === 'chat'} />
              : activeTabId === 'properties'
                ? <InspectorPanel activeTabId={inspectorTabId} editor={editor} tabs={getInspectorTabDefinitions(editor.project)} onActiveTabChange={setInspectorTabId} />
                : <TitleToolPanel editor={editor} destination={destination ?? 'timeline'} />}
    </div>
  </div>;
}

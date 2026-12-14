import { useI18n } from '../i18n';
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { ProgramMonitor } from './ProgramMonitor';
import { SourceMediaPreview } from './SourceMediaPreview';
import type { TimelineEditorController } from './useTimelineEditor';

/** One preview owner across all editing presentations; source time is explicitly separate. */
export function EditorPreview({ editor, active, onSourceModeChange, sourceMode, reviewMode = false, showPreviewSwitch = true, showImport = true }: { readonly editor: TimelineEditorController; readonly active: boolean; readonly onSourceModeChange?: (source: boolean) => void; readonly sourceMode?: boolean; readonly reviewMode?: boolean; readonly showPreviewSwitch?: boolean; readonly showImport?: boolean }): ReactElement {
  const { t } = useI18n();
  const [inspectSource, setInspectSource] = useState(false);
  const sourcePositions = useRef(new Map<string, number>());
  const project = editor.project;
  const hasClips = project?.timeline.tracks.some(track => track.clips.length > 0) ?? false;
  const hasVideo = project?.assets.some(asset => asset.kind === 'video') ?? false;
  const source = sourceMode ?? (hasVideo && (inspectSource || !hasClips));
  const transcript = project?.ai?.transcriptionDraft;
  useEffect(() => { setInspectSource(false); }, [project?.id]);
  useEffect(() => { if ((!active || source) && editor.isPlaying) editor.setIsPlaying(false); }, [active, source, editor.isPlaying, editor.setIsPlaying]);
  return <section className="editor-preview" aria-label={t("영상 미리보기")}>
    {(showPreviewSwitch || showImport) && <div className="editor-preview__toolbar">
      {showPreviewSwitch && <div role="group" aria-label={t("미리보기 대상")}>
        <button type="button" data-testid="preview-edit" aria-pressed={!source} disabled={!hasClips} onClick={() => { setInspectSource(false); onSourceModeChange?.(false); }}>{t("편집 결과")}</button>
        <button type="button" data-testid="preview-source" aria-pressed={source} disabled={!hasVideo} onClick={() => { editor.setIsPlaying(false); setInspectSource(true); onSourceModeChange?.(true); }}>{t("원본")}</button>
      </div>}
      {showImport && <button type="button" className="editor-preview__import" disabled={editor.isBusy} onClick={() => { void editor.importAssets(undefined, { placeFirstVideo: true }); }}>{t("영상 추가")}</button>}
    </div>}
    {source && project !== null
      ? <SourceMediaPreview key={project.id} projectId={project.id} assets={project.assets} selectedAssetId={editor.selectedAsset?.id ?? null} onSelectAsset={editor.setSelectedAssetId} active={active} reviewMode={reviewMode} showTracks={false}
          playbackPositions={sourcePositions.current}
          captionSource={transcript ? { projectId: project.id, assetId: transcript.sourceAssetId, captions: transcript.cues } : null} />
      : <ProgramMonitor editor={editor} reviewMode={reviewMode} />}
  </section>;
}

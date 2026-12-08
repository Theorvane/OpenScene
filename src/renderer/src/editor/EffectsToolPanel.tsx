import { useMemo, useState, type ReactElement } from 'react';
import { clipTimelineEndMs } from '../../../shared/timelineClipGeometry';
import { Button } from '../../components/ui';
import { formatDuration } from '../format';
import { useI18n } from '../i18n';
import { mediaAssetReady } from './editorTimelineView';
import { VisualEffectsInspector } from './VisualEffectsInspector';
import type { TimelineEditorController } from './useTimelineEditor';

export function EffectsToolPanel({ editor, allowPlacement }: {
  readonly editor: TimelineEditorController;
  readonly allowPlacement: boolean;
}): ReactElement {
  const { t } = useI18n();
  const { project, selectedClip, isBusy } = editor;
  const [assetId, setAssetId] = useState('');
  const clips = useMemo(() => {
    if (!project) return [];
    const assets = new Map(project.assets.map(asset => [asset.id, asset]));
    return project.timeline.tracks.flatMap(track => track.kind === 'video' ? track.clips.flatMap(clip => {
      const asset = assets.get(clip.assetId);
      return asset?.kind === 'video' || asset?.kind === 'image'
        ? [{ id: clip.id, asset, track, start: clip.timelineStartMs, end: clipTimelineEndMs(clip) }]
        : [];
    }) : []);
  }, [project]);
  const selected = clips.find(clip => clip.id === selectedClip?.clip.id);
  const usedAssets = new Set(clips.map(clip => clip.asset.id));
  const imported = allowPlacement ? project?.assets.filter(asset =>
    (asset.kind === 'video' || asset.kind === 'image') && !usedAssets.has(asset.id)) ?? [] : [];
  const assetToPlace = imported.find(asset => asset.id === assetId);

  return <div className="effects-tool-panel">
    <div className="effects-tool-panel__targets">
      <label>
        {t('Clip for effects')}
        <select className="os-ui-input" disabled={isBusy || clips.length === 0} value={selected?.id ?? ''}
          onChange={event => {
            const next = clips.find(clip => clip.id === event.currentTarget.value);
            if (!next) return;
            editor.setSelectedClipId(next.id);
            if (editor.playheadMs < next.start || editor.playheadMs >= next.end) {
              editor.setPlayheadMs(next.start, project?.timeline);
            }
          }}>
          <option value="" disabled>{t(clips.length ? 'Select a video or image clip' : 'No video or image clips on the timeline')}</option>
          {clips.map(clip => <option key={clip.id} value={clip.id}>
            {clip.asset.displayName} · {clip.track.name} · {formatDuration(clip.start)}–{formatDuration(clip.end)}
          </option>)}
        </select>
      </label>
      {imported.length > 0 && <details open={clips.length === 0 || undefined}>
        <summary>{t('Add media to the timeline')}</summary>
        <label>
          {t('Project media')}
          <select className="os-ui-input" disabled={isBusy} value={assetToPlace?.id ?? ''}
            onChange={event => setAssetId(event.currentTarget.value)}>
            <option value="" disabled>{t('Choose imported media')}</option>
            {imported.map(asset => <option key={asset.id} value={asset.id} disabled={!mediaAssetReady(asset)}>{asset.displayName}</option>)}
          </select>
        </label>
        <Button size="sm" disabled={isBusy || !assetToPlace} onClick={() => {
          if (assetToPlace && editor.placeAssetOnTimeline(assetToPlace.id)) setAssetId('');
        }}>{t('Add to timeline')}</Button>
      </details>}
    </div>
    {selected && <fieldset className="inspector-fields" disabled={isBusy}><VisualEffectsInspector editor={editor} /></fieldset>}
  </div>;
}

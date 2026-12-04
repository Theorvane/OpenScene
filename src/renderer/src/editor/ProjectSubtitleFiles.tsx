import { useState, type ReactElement } from 'react';
import { Button } from '../../components/ui';
import { useI18n } from '../i18n';
import { SUBTITLE_FILE_DRAG_TYPE } from './mediaAssetDrag';
import { useProjectSubtitleFiles } from './useProjectSubtitleFiles';
import type { LibraryViewMode } from './workbench/LibraryViewToggle';

export function ProjectSubtitleFiles({ projectId, onPlace, editorBusy, inCanvas, viewMode }: {
  readonly projectId: string;
  readonly onPlace: (fileId: string) => Promise<boolean>;
  readonly editorBusy: boolean;
  readonly inCanvas: boolean;
  readonly viewMode: LibraryViewMode;
}): ReactElement {
  const { t } = useI18n();
  const { files, loadError } = useProjectSubtitleFiles(projectId);
  const [error, setError] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const selected = files.find(file => file.id === selectedId);
  const runAction = async (action: () => Promise<{ ok: true } | { ok: false; error: { message: string } }>): Promise<void> => {
    setBusy(true);
    setError('');
    try {
      const response = await action();
      if (!response.ok) setError(response.error.message);
    } catch {
      setError('Could not update subtitle files.');
    } finally {
      setBusy(false);
    }
  };

  return <div className="title-tool-panel__list" aria-label={t('Subtitle files')}>
    <div className="asset-bin__toolbar" role="toolbar" aria-label={t('Subtitle file actions')}>
      <Button size="sm" disabled={busy} onClick={() => void runAction(() => window.videoTool.importProjectSubtitle(projectId))}>
        {t('Import subtitles')}
      </Button>
      <Button size="sm" variant="primary" disabled={busy || editorBusy || !selected} onClick={() => {
        if (selected) void onPlace(selected.id);
      }}>{t(inCanvas ? 'Add subtitle node' : 'Place on timeline')}</Button>
      <Button size="sm" disabled={busy || !selected} onClick={() => {
        if (selected) void runAction(() => window.videoTool.revealProjectSubtitle(projectId, selected.id));
      }}>{t('Show in folder')}</Button>
      <Button size="sm" variant="ghost" disabled={busy || !selected} onClick={() => {
        if (selected && window.confirm(t('Remove {file} from the project?', { file: selected.name }))) {
          void runAction(() => window.videoTool.removeProjectSubtitle(projectId, selected.id));
        }
      }}>{t('Remove from project')}</Button>
    </div>
    {files.length === 0 && <p className="empty-slate">{t('No subtitle files yet.')}</p>}
    {files.length > 0 && <div role="list" className={`asset-grid asset-grid--${viewMode === 'grid' ? 'tiles' : 'list'}`}>
      {files.map(file => {
        const selected = selectedId === file.id;
        const cardClass = viewMode === 'grid' ? 'asset-tile' : 'asset-row';
        return <div key={file.id} role="listitem" className="asset-tile-entry">
          <button type="button" className={`${cardClass}${selected ? ` ${cardClass}--selected` : ''}`}
            draggable={inCanvas && !busy && !editorBusy} onDragStart={event => {
              event.dataTransfer.setData(SUBTITLE_FILE_DRAG_TYPE, file.id);
              event.dataTransfer.effectAllowed = 'copy';
            }}
            aria-pressed={selected} title={file.name} onClick={() => setSelectedId(file.id)}>
            {viewMode === 'grid' ? <span className="asset-tile__preview" aria-hidden="true">
              <span className="asset-tile__kind badge">SRT</span>
              <span className="asset-tile__glyph">CC</span>
            </span> : <span className="badge">SRT</span>}
            <span className="asset-tile__name">{file.name}</span>
          </button>
        </div>;
      })}
    </div>}
    {(error || loadError) && <p role="alert">{t(error || loadError)}</p>}
  </div>;
}

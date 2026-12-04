import { useI18n } from '../i18n';
import { useState, type ReactElement } from 'react';
import { Button, Input } from '../../components/ui';

import { formatDuration } from '../format';
import { ProjectSubtitleFiles } from './ProjectSubtitleFiles';
import type { TimelineEditorController } from './useTimelineEditor';
import { LibraryViewToggle, type LibraryViewMode } from './workbench/LibraryViewToggle';

type TitleToolPanelProps = {
  readonly editor: TimelineEditorController;
  readonly destination?: 'chat' | 'timeline' | 'canvas';
};

export function TitleToolPanel({ editor, destination = 'timeline' }: TitleToolPanelProps): ReactElement {
  const { t } = useI18n();
  const [selectedTitleId, setSelectedTitleId] = useState('');
  const [viewMode, setViewMode] = useState<LibraryViewMode>('grid');
  const showTimelineTitles = destination === 'timeline';
  const titles = [...(editor.project?.timeline.titles ?? [])].sort((a, b) => a.timelineStartMs - b.timelineStartMs);
  const title = titles.find(item => item.id === selectedTitleId) ?? editor.titleAtPlayhead;

  return (
    <section className="title-tool-panel" aria-labelledby="title-tool-heading">
      <div className="panel-heading asset-bin__header">
        <h2 className="asset-bin__title" id="title-tool-heading">{t('Subtitles')}</h2>
        {editor.project && <LibraryViewToggle mode={viewMode} onChange={setViewMode} />}
      </div>
      {editor.project && <ProjectSubtitleFiles key={editor.project.id} projectId={editor.project.id}
        onPlace={editor.placeSubtitleFile} editorBusy={editor.isBusy} inCanvas={destination === 'canvas'} viewMode={viewMode} />}
      {editor.project === null ? (
        <div className="empty-slate">{t("Open a project to manage subtitles.")}</div>
      ) : showTimelineTitles && (
        <>
          {title !== null && (
            <div className="title-tool-panel__current">
              <label className="field-label" htmlFor="editor-title-tool-text">{t("Edit title")}</label>
              <Input
                id="editor-title-tool-text"
                value={title.text}
                onChange={(event) => editor.editTitle(title.id, { text: event.currentTarget.value })}
              />
              <Button variant="ghost" onClick={() => editor.deleteTitle(title.id)}>{t("Delete title")}</Button>
            </div>
          )}
          <div className="title-tool-panel__list" aria-label={t("Timeline titles")}>
            {titles.length === 0 ? <div className="empty-slate">{t("No titles yet.")}</div> : titles.map((entry) => (
              <button
                key={entry.id}
                className={`title-tool-panel__item${title?.id === entry.id ? ' title-tool-panel__item--active' : ''}`}
                type="button"
                onClick={() => {
                  setSelectedTitleId(entry.id);
                  editor.setPlayheadMs(entry.timelineStartMs);
                }}
                aria-current={title?.id === entry.id ? 'true' : undefined}
              >
                <strong>{entry.text}</strong>
                <small>{formatDuration(entry.timelineStartMs)} – {formatDuration(entry.timelineEndMs)}</small>
              </button>
            ))}
          </div>
        </>
      )}
    </section>
  );
}

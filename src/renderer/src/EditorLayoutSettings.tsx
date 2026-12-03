import { useI18n } from './i18n';
import type { ReactElement } from 'react';

import { Button } from '../components/ui';
import {
  clampEditorProgramPercent,
  EDITOR_LAYOUT_MAX_PROGRAM_PERCENT,
  EDITOR_LAYOUT_MIN_PROGRAM_PERCENT,
  resetEditorLayoutPreference,
  toggleEditorLeftDock
} from './editor/editorLayoutPreferences';
import { useEditorLayoutPreference } from './editor/useEditorLayoutPreference';

function SettingsSwitch({ labelId, checked, onToggle }: {
  readonly labelId: string;
  readonly checked: boolean;
  readonly onToggle: () => void;
}): ReactElement {
  return (
    <button type="button" role="switch" aria-labelledby={labelId} aria-checked={checked}
      className={`settings-switch${checked ? ' settings-switch--on' : ''}`} onClick={onToggle}>
      <span className="settings-switch__thumb" aria-hidden="true" />
    </button>
  );
}

export function EditorLayoutSettings(): ReactElement {
  const { t } = useI18n();
  const { layoutPreference, updateLayoutPreference } = useEditorLayoutPreference();

  return (
    <>
      <section className="settings-group" aria-labelledby="editor-settings-panels">
        <h3 className="settings-subheading" id="editor-settings-panels">{t("Editor panels")}</h3>
        <div className="settings-list">
          <div className="settings-list__row">
            <div className="settings-list__main settings-list__main--stacked">
              <span className="settings-list__name" id="editor-settings-tools">{t("Show editing tools")}</span>
              <span className="settings-list__note">{t("Files, audio, and text in the right sidebar.")}</span>
            </div>
            <SettingsSwitch labelId="editor-settings-tools" checked={layoutPreference.leftDockVisible}
              onToggle={() => updateLayoutPreference(toggleEditorLeftDock)} />
          </div>
        </div>
      </section>
      <section className="settings-group" aria-labelledby="editor-settings-layout">
        <h3 className="settings-subheading" id="editor-settings-layout">{t("Preview and timeline")}</h3>
        <div className="settings-list">
          <div className="settings-list__row">
            <label className="settings-list__name" htmlFor="editor-settings-preview-size">{t("Preview height")}</label>
            <div className="settings-list__actions">
              <input type="range" id="editor-settings-preview-size" min={EDITOR_LAYOUT_MIN_PROGRAM_PERCENT}
                max={EDITOR_LAYOUT_MAX_PROGRAM_PERCENT} value={Math.round(layoutPreference.programPercent)}
                aria-valuetext={`${Math.round(layoutPreference.programPercent)} percent`}
                onChange={(event) => {
                  const programPercent = clampEditorProgramPercent(event.currentTarget.valueAsNumber);
                  updateLayoutPreference(current => ({ ...current, programPercent }));
                }} />
              <output htmlFor="editor-settings-preview-size">{Math.round(layoutPreference.programPercent)}%</output>
            </div>
          </div>
          <div className="settings-list__row">
            <span className="settings-list__name">{t("Restore default panel layout")}</span>
            <Button onClick={() => updateLayoutPreference(resetEditorLayoutPreference)}>{t("Reset layout")}</Button>
          </div>
        </div>
      </section>
    </>
  );
}

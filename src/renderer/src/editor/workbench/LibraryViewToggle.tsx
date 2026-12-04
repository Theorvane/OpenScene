import { useI18n } from '../../i18n';

export type LibraryViewMode = 'grid' | 'list';

export function LibraryViewToggle({ mode, onChange }: { mode: LibraryViewMode; onChange: (mode: LibraryViewMode) => void }) {
  const { t } = useI18n();
  return <div className="asset-bin__view-toggle" role="group" aria-label={t('Library view mode')}>
    {(['grid', 'list'] as const).map(option => (
      <button key={option} type="button" aria-pressed={mode === option}
        aria-label={t(option === 'grid' ? 'Grid view' : 'List view')}
        className={`asset-bin__view-button${mode === option ? ' asset-bin__view-button--active' : ''}`}
        onClick={() => onChange(option)}>{t(option === 'grid' ? 'Grid' : 'List')}</button>
    ))}
  </div>;
}

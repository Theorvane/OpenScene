import type { ReactElement } from 'react';
import { Button } from '../components/ui';
import { useI18n } from './i18n';

export type OpenVideoResult = (projectId: string, view: 'shorts' | 'timeline' | 'canvas') => void;

export function VideoResultActions({ projectId, onOpen, disabled }: {
  readonly projectId: string;
  readonly onOpen: OpenVideoResult;
  readonly disabled?: boolean | undefined;
}): ReactElement {
  const { t } = useI18n();
  return <div className="video-result-actions">
    <Button size="sm" disabled={disabled} onClick={() => onOpen(projectId, 'timeline')}>{t('Open in editor')}</Button>
    <Button size="sm" disabled={disabled} onClick={() => onOpen(projectId, 'canvas')}>{t('Open in nodes')}</Button>
    <Button size="sm" disabled={disabled} onClick={() => onOpen(projectId, 'shorts')}>{t('Open video chat')}</Button>
  </div>;
}

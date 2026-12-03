import { useI18n } from './i18n';
import { localizedVideoTabLabel } from './agentChatSessions';
import type { ReactElement } from 'react';

import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '../components/ui';

export type EditVersionTab = { readonly id: string; readonly label: string };
type Props = {
  readonly versions: readonly EditVersionTab[];
  readonly activeId: string;
  readonly closedIds: readonly string[];
  readonly busy: boolean;
  readonly onSelect: (id: string) => void;
  readonly onClose: (id: string) => void;
  readonly onCreate: () => void;
};

export function EditVersionTabs({ versions, activeId, closedIds, busy, onSelect, onClose, onCreate }: Props): ReactElement {
  const { t } = useI18n();
  const hidden = versions.filter(version => closedIds.includes(version.id) && version.id !== activeId);
  const visible = versions.filter(version => !hidden.includes(version));
  const labelFor = (name: string): string => localizedVideoTabLabel(name, t);
  return (
    <nav className="edit-version-tabs" aria-label={t("영상 편집본")}>
      <div className="edit-version-tabs__list">
        {visible.map(version => (
          <div className="edit-version-tabs__tab" key={version.id} data-active={version.id === activeId}>
            <Button className="edit-version-tabs__select" variant="navigation" size="sm" aria-pressed={version.id === activeId} title={labelFor(version.label)} disabled={busy} onClick={() => onSelect(version.id)}>
              <span className="edit-version-tabs__label">{labelFor(version.label)}</span>
            </Button>
            <Button className="edit-version-tabs__close" variant="ghost" size="icon" aria-label={t('{label} 탭 닫기', { label: labelFor(version.label) })} disabled={busy} onClick={() => onClose(version.id)}>
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="m4 4 8 8m0-8-8 8" /></svg>
            </Button>
          </div>
        ))}
      </div>
      <div className="edit-version-tabs__actions">
        {hidden.length > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="sm" disabled={busy}>{t("다시 열기")}</Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {hidden.map(version => <DropdownMenuItem key={version.id} onSelect={() => onSelect(version.id)}>{labelFor(version.label)}</DropdownMenuItem>)}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        <Button variant="ghost" size="icon" aria-label={t("새 편집본 만들기")} title={t("새 편집본 만들기")} disabled={busy} onClick={onCreate}>
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="M3 8h10M8 3v10" /></svg>
        </Button>
      </div>
    </nav>
  );
}

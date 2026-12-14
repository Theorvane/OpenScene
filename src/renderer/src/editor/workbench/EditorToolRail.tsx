import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '../../../components/ui';
import { useI18n } from '../../i18n';
import { useRef, type KeyboardEvent, type ReactElement, type ReactNode } from 'react';

import {
  getNextEditorDockTabId,
  type EditorDockNavigationKey,
  type EditorResourceTabId
} from '../dockTabs';

export type EditorToolRailProps<TTabId extends EditorResourceTabId = EditorResourceTabId> = {
  readonly iconOnly?: boolean;
  readonly activeTabId: TTabId;
  readonly onActiveTabChange: (tabId: TTabId) => void;
  readonly includeProject?: boolean;
  readonly includeProperties?: boolean;
};

type ToolTabSpec = {
  readonly id: EditorResourceTabId;
  readonly label: string;
  readonly icon: ReactNode;
};

function railIcon(children: ReactNode): ReactElement {
  return (
    <svg
      width={16}
      height={16}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

const TOOL_TABS: readonly ToolTabSpec[] = [
  {
    id: 'project',
    label: 'Project',
    icon: railIcon(<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />)
  },
  {
    id: 'media',
    label: 'Files',
    icon: railIcon(
      <>
        <rect x="3" y="4" width="18" height="16" rx="2" />
        <path d="M7 4v16M17 4v16M3 10h4M17 10h4M3 14h4M17 14h4" />
      </>
    )
  },
  {
    id: 'audio',
    label: 'Audio',
    icon: railIcon(<path d="M4 14v-4M8 17V7M12 20V4M16 17V7M20 14v-4" />)
  },
  {
    id: 'text',
    label: 'Subtitles',
    icon: railIcon(<><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M10 10.5a2 2 0 1 0 0 3m7-3a2 2 0 1 0 0 3" /></>)
  },
  {
    id: 'effects',
    label: 'Effects',
    icon: railIcon(<path d="M12 3l2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5L12 3z" />)
  },
  {
    id: 'properties',
    label: 'Properties',
    icon: railIcon(
      <>
        <path d="M4 7h10M18 7h2M4 12h4M12 12h8M4 17h12M20 17h0" />
        <circle cx="16" cy="7" r="2" />
        <circle cx="10" cy="12" r="2" />
        <circle cx="18" cy="17" r="2" />
      </>
    )
  }
];

const NAVIGATION_KEYS = new Set<string>(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End']);

export function EditorToolRail<TTabId extends EditorResourceTabId = EditorResourceTabId>({
  activeTabId,
  onActiveTabChange,
  includeProject = true,
  includeProperties = false,
  iconOnly = false
}: EditorToolRailProps<TTabId>): ReactElement {
  const { t } = useI18n();
  const visibleTabs = TOOL_TABS.filter((tab) => {
    if (!includeProject && tab.id === 'project') return false;
    if (!includeProperties && tab.id === 'properties') return false;
    return true;
  });
  const buttonRefs = useRef<Partial<Record<EditorResourceTabId, HTMLButtonElement | null>>>({});

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, tabId: EditorResourceTabId): void => {
    if (!NAVIGATION_KEYS.has(event.key)) return;
    event.preventDefault();
    const nextTabId = getNextEditorDockTabId({
      currentTabId: tabId,
      key: event.key as EditorDockNavigationKey,
      tabs: visibleTabs
    }) as TTabId;
    if (nextTabId !== activeTabId) {
      onActiveTabChange(nextTabId);
    }
    buttonRefs.current[nextTabId]?.focus();
  };

  return (
    <>
    <div className={`editor-tool-rail${iconOnly ? " editor-tool-rail--icons" : ""}`} role="tablist" aria-label={t("Editor tools")}>
      {visibleTabs.map((tab) => {
        const isActive = tab.id === activeTabId;
        return (
          <button
            key={tab.id}
            ref={(element) => { buttonRefs.current[tab.id] = element; }}
            id={`editor-tool-tab-${tab.id}`}
            type="button"
            aria-label={t(tab.label)}
            title={t(tab.label)}
            role="tab"
            aria-selected={isActive}
            aria-controls="editor-tool-panel"
            tabIndex={isActive ? 0 : -1}
            className={`editor-tool-tab${isActive ? ' editor-tool-tab--active' : ''}`}
            onClick={() => onActiveTabChange(tab.id as TTabId)}
            onKeyDown={(event) => onKeyDown(event, tab.id)}
          >
            {tab.icon}
            <span className={iconOnly ? "visually-hidden" : undefined}>{t(tab.label)}</span>
          </button>
        );
      })}
    </div>
    {iconOnly && <div className="editor-tool-overflow">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" className="editor-tool-overflow__trigger" aria-label={t('More editor tools')} title={t('More editor tools')}>
            {railIcon(<path d="M5 12h.01M12 12h.01M19 12h.01" strokeWidth="3" />)}
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {visibleTabs.map(tab => <DropdownMenuItem key={tab.id} onSelect={() => onActiveTabChange(tab.id as TTabId)}>
            {tab.icon}<span>{t(tab.label)}</span>{tab.id === activeTabId && <span aria-hidden="true">?</span>}
          </DropdownMenuItem>)}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>}
    </>
  );
}

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactElement } from 'react';
import { Button } from '../components/ui';
import type { TimelineMenuCommandId } from '../../shared/timelineMenuCommands';
import type { WindowMenuAction } from '../../shared/windowMenuActions';
import { useApplicationMenuController } from './ApplicationMenuContext';
import { useI18n } from './i18n';

import brandLight from '../../../resources/brand/open-slate/openscene-lockup-light.svg';
import brandDark from '../../../resources/brand/open-slate/openscene-lockup-dark.svg';
import './openSlateBrand.css';

type Item = { readonly label: string; readonly run: () => void; readonly disabled?: boolean; readonly checked?: boolean; readonly shortcut?: string } | null;
type Props = {
  readonly brandLabel?: string;
  readonly editorActive: boolean;
  readonly onExport?: (() => void) | undefined;
  readonly canExport?: boolean;
  readonly onProjects: () => void;
  readonly onSettings: () => void;
  readonly onToggleAssistant: () => void;
  readonly assistantVisible: boolean;
  readonly canToggleAssistant: boolean;
};

/** Native accelerators stay installed; these menus share the editor's command controller. */
export function ApplicationMenuBar(props: Props): ReactElement {
  const { t } = useI18n();
  const controller = useApplicationMenuController();
  const [open, setOpen] = useState<'categories' | number | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const textTarget = (): boolean => previousFocus.current?.matches('input:not([type="range"]):not([type="color"]):not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="submit"]), textarea, [contenteditable="true"], [role="textbox"]') ?? false;
  const native = (action: WindowMenuAction): void => {
    previousFocus.current?.focus();
    window.videoTool.performWindowMenuAction(action);
  };
  const command = (id: TimelineMenuCommandId, label: string, shortcut?: string): Item => ({
    label,
    run: () => controller?.run(id),
    disabled: !props.editorActive || !controller?.state.commands[id].enabled,
    ...(/^(toggle|setInspector)/.test(id) ? { checked: controller?.state.commands[id].checked ?? false } : {}),
    ...(controller?.shortcuts[id] ? { shortcut: controller.shortcuts[id] } : controller === null && shortcut ? { shortcut } : {})
  });
  const edit = (id: 'undo' | 'redo', shortcut: string): Item => textTarget()
    ? { label: id === 'undo' ? 'Undo' : 'Redo', run: () => native(id === 'undo' ? 'undoText' : 'redoText'), shortcut }
    : command(id, id === 'undo' ? 'Undo' : 'Redo', shortcut);
  const menus: readonly { readonly label: string; readonly items: readonly Item[] }[] = [
    { label: 'File', items: [
      { label: 'Projects', run: props.onProjects }, null,
      command('undo', 'Undo', 'Ctrl+Z'), command('redo', 'Redo', 'Ctrl+Shift+Z'),
      command('saveTimeline', 'Save timeline', 'Ctrl+S'),
      ...(props.onExport ? [{ label: 'Export…', run: props.onExport, disabled: props.canExport !== true }] : []), null,
      { label: 'Close window', run: () => native('close'), shortcut: 'Alt+F4' }
    ] },
    { label: 'Edit', items: [
      ...(textTarget() ? [edit('undo', 'Ctrl+Z'), edit('redo', 'Ctrl+Shift+Z'), null] : []),
      { label: 'Cut', run: () => native('cut'), shortcut: 'Ctrl+X', disabled: !textTarget() },
      { label: 'Copy', run: () => native('copy'), shortcut: 'Ctrl+C' },
      { label: 'Paste', run: () => native('paste'), shortcut: 'Ctrl+V', disabled: !textTarget() },
      textTarget() ? { label: 'Select all', run: () => native('selectAll'), shortcut: 'Ctrl+A' } : command('selectAllClips', 'Select all clips'),
      command('clearClipSelection', 'Clear clip selection')
    ] },
    { label: 'Clip', items: [
      command('splitAtPlayhead', 'Split at playhead', 'S'),
      command('trimStartToPlayhead', 'Trim start to playhead'), command('trimEndToPlayhead', 'Trim end to playhead'), null,
      command('duplicateClip', 'Duplicate clip'), command('deleteClips', 'Delete selected clips', 'Delete'), null,
      command('detachAudio', 'Detach audio')
    ] },
    { label: 'View', items: [
      command('toggleLeftDock', 'Media library'),
      { label: 'Assistant', run: props.onToggleAssistant, checked: props.assistantVisible, disabled: !props.canToggleAssistant }, null,
      { label: 'Zoom in', run: () => native('zoomIn'), shortcut: 'Ctrl++' },
      { label: 'Zoom out', run: () => native('zoomOut'), shortcut: 'Ctrl+−' },
      { label: 'Actual size', run: () => native('resetZoom'), shortcut: 'Ctrl+0' }, null,
      { label: 'Full screen', run: () => native('fullscreen'), shortcut: 'F11' }
    ] },
    { label: 'Timeline', items: [
      command('playPause', controller?.state.playPauseLabel ?? 'Play', 'Space'), command('rewind', 'Rewind'), null,
      command('addVideoTrack', 'Add video track'), command('addAudioTrack', 'Add audio track')
    ] },
    { label: 'Workspace', items: [
      command('toggleProjectFloating', 'Float project'), command('toggleProgramFloating', 'Float program'),
      ...(props.onExport ? [] : [command('toggleExportFloating', 'Float export')]), null,
      command('applyCompactReviewPreset', 'Compact review'), command('applyReviewDeckPreset', 'Review deck'), command('resetLayout', 'Reset layout')
    ] },
    { label: 'Help', items: [{ label: 'Updates and version', run: props.onSettings }] }
  ];

  useEffect(() => {
    const closeOutside = (event: PointerEvent): void => {
      if (!root.current?.contains(event.target as Node)) setOpen(null);
    };
    const close = (): void => setOpen(null);
    document.addEventListener('pointerdown', closeOutside);
    window.addEventListener('blur', close);
    return () => { document.removeEventListener('pointerdown', closeOutside); window.removeEventListener('blur', close); };
  }, []);

  const rememberFocus = (): void => {
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && !root.current?.contains(focused)) previousFocus.current = focused;
  };

  useEffect(() => {
    if (document.documentElement.dataset.platform !== 'win32') return;
    const access = (event: globalThis.KeyboardEvent): void => {
      const category = event.altKey && !event.ctrlKey && !event.metaKey
        ? ['f', 'e', 'c', 'v', 't', 'w', 'h'].indexOf(event.key.toLowerCase()) : -1;
      const opensCategories = event.key === 'F10' && !event.shiftKey;
      if (!opensCategories && category < 0) return;
      event.preventDefault();
      const focused = document.activeElement;
      if (focused instanceof HTMLElement && !root.current?.contains(focused)) previousFocus.current = focused;
      setOpen(opensCategories ? 'categories' : category);
    };
    window.addEventListener('keydown', access);
    return () => window.removeEventListener('keydown', access);
  }, []);

  useLayoutEffect(() => {
    if (open !== null) root.current?.querySelector<HTMLButtonElement>('[role="menu"] button:not(:disabled)')?.focus();
  }, [open]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (open === null) return;
    if (event.key === 'Escape' || event.key === 'Tab') {
      if (event.key === 'Escape') event.preventDefault();
      setOpen(null);
      trigger.current?.focus();
      return;
    }
    if (event.key === 'ArrowLeft' && typeof open === 'number') {
      event.preventDefault();
      setOpen('categories');
      return;
    }
    const items = Array.from(root.current?.querySelectorAll<HTMLButtonElement>('[role="menu"] button:not(:disabled)') ?? []);
    if (items.length === 0) return;
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === 'ArrowRight' && open === 'categories' && current >= 0) {
      event.preventDefault();
      setOpen(current);
      return;
    }
    let next: number;
    if (event.key === 'ArrowDown') next = (current + 1) % items.length;
    else if (event.key === 'ArrowUp') next = current <= 0 ? items.length - 1 : current - 1;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = items.length - 1;
    else return;
    event.preventDefault();
    items[next]?.focus();
  };

  const category = typeof open === 'number' ? menus[open] : undefined;
  return (
    <div className="application-menu" ref={root} onKeyDown={onKeyDown}>
      <Button ref={trigger} variant="ghost" size="icon" className={props.brandLabel ? "desktop-icon-button desktop-shell__brand" : "desktop-icon-button"}
        id="application-menu-trigger" aria-label={props.brandLabel ? `${props.brandLabel} · ${t('Application menu')}` : t('Application menu')} title={t('Application menu')}
        aria-haspopup="menu" aria-expanded={open !== null} aria-controls={open === null ? undefined : 'application-menu-popup'}
        onPointerDown={rememberFocus}
        onClick={() => { rememberFocus(); setOpen(current => current === null ? 'categories' : null); }}>
        {props.brandLabel ? <span className="open-slate-brand" aria-hidden="true">
          <img className="open-slate-brand__light" src={brandLight} alt="" />
          <img className="open-slate-brand__dark" src={brandDark} alt="" />
        </span> : <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <circle cx="5" cy="12" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="19" cy="12" r="1.6" />
        </svg>}
      </Button>
      {open !== null && (
        <div className="application-menu__popup" id="application-menu-popup" role="menu" aria-label={t(category?.label ?? 'Application menu')}>
          {category === undefined ? menus.map((menu, index) => (
            <button type="button" key={menu.label} role="menuitem" tabIndex={-1}
              aria-label={t(menu.label)} onClick={() => setOpen(index)}>
              <span>{t(menu.label)}</span>
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="m6 4 4 4-4 4" /></svg>
            </button>
          )) : <>
            <button type="button" className="application-menu__back" role="menuitem" tabIndex={-1} aria-label="Back to application menu" onClick={() => setOpen('categories')}>
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="m10 4-4 4 4 4" /></svg>
              <span>{t(category.label)}</span>
            </button>
            <div role="separator" />
            {category.items.map((item, index) => item === null ? <div role="separator" key={index} /> : (
              <button key={item.label} type="button" aria-label={t(item.label)}
                role={item.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
                aria-checked={item.checked} disabled={item.disabled} tabIndex={-1}
                onClick={() => {
                  setOpen(null);
                  (previousFocus.current?.isConnected ? previousFocus.current : trigger.current)?.focus();
                  item.run();
                }}>
                <span className="application-menu__check" aria-hidden="true">{item.checked ? '✓' : ''}</span>
                <span>{t(item.label)}</span>
                {item.shortcut && <kbd>{item.shortcut}</kbd>}
              </button>
            ))}
          </>}
        </div>
      )}
    </div>
  );
}

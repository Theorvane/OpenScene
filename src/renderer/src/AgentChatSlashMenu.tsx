import { useLayoutEffect, useRef, useState, type ReactElement, type RefObject } from 'react';
import { createPortal } from 'react-dom';

export type SlashMatch = { readonly trigger: '/' | '@'; readonly start: number; readonly end: number; readonly query: string };
export type SlashItem = {
  readonly id: string;
  readonly group: string;
  readonly label: string;
  readonly description: string;
  readonly prompt: string;
  readonly file?: true;
};

export const SLASH_MENU_ID = 'agent-chat-slash-menu';
export const slashOptionId = (item: SlashItem): string => `${SLASH_MENU_ID}-${item.id}`;

export function matchSlashCommand(value: string, start: number, end: number): SlashMatch | null {
  if (start !== end) return null;
  const match = /(?:^|\s)\/([\p{L}\p{N}_-]*)$/u.exec(value.slice(0, start));
  const mention = /(?:^|\s)@([^\s@/]*)$/u.exec(value.slice(0, start));
  if (!match && !mention) return null;
  const query = (mention ?? match)![1]!;
  const remaining = (mention ? /^[^\s@/]*/u : /^[\p{L}\p{N}_-]*/u).exec(value.slice(start))?.[0] ?? '';
  return { trigger: mention ? '@' : '/', start: start - query.length - 1, end: start + remaining.length, query };
}

export function AgentChatSlashMenu({ anchor, items, activeIndex, label, emptyLabel, onActive, onChoose }: {
  readonly anchor: RefObject<HTMLTextAreaElement | null>;
  readonly items: readonly SlashItem[];
  readonly activeIndex: number;
  readonly label: string;
  readonly emptyLabel: string;
  readonly onActive: (index: number) => void;
  readonly onChoose: (item: SlashItem) => void;
}): ReactElement {
  const activeRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ left: 0, bottom: 0, width: 0, maxHeight: 0 });
  useLayoutEffect(() => {
    const composer = anchor.current?.parentElement;
    if (!composer) return;
    const measure = (): void => {
      const bounds = composer.getBoundingClientRect();
      setPosition({ left: bounds.left, bottom: window.innerHeight - bounds.top + 4, width: bounds.width,
        maxHeight: Math.max(0, Math.min(300, bounds.top - 12)) });
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(composer);
    window.addEventListener('resize', measure);
    return () => { observer?.disconnect(); window.removeEventListener('resize', measure); };
  }, [anchor]);
  useLayoutEffect(() => {
    activeRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [activeIndex]);

  return createPortal(
    <div id={SLASH_MENU_ID} role="listbox" aria-label={label} className="agent-chat-slash-menu"
      style={position} onMouseDown={event => event.preventDefault()}>
      {items.length === 0 && <div className="agent-chat-slash-menu__heading">{emptyLabel}</div>}
      {items.map((item, index) => (
        <div key={item.id}>
          {(index === 0 || items[index - 1]?.group !== item.group) && (
            <div className="agent-chat-slash-menu__heading" aria-hidden="true">{item.group}</div>
          )}
          <div ref={index === activeIndex ? activeRef : null} id={slashOptionId(item)} role="option"
            aria-selected={index === activeIndex} className="agent-chat-slash-menu__option" data-file={item.file}
            onMouseEnter={() => onActive(index)} onClick={() => onChoose(item)}>
            {item.file && <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
              <path d="M6 3h8l4 4v14H6zM14 3v5h4M9 12h6m-6 4h6" />
            </svg>}
            <strong>{item.label}</strong>
            <span>{item.description}</span>
          </div>
        </div>
      ))}
    </div>,
    document.body
  );
}

import type { ReactElement } from 'react';

export type EditorEditPointNavigationProps = {
  readonly disabled?: boolean;
  readonly onPrevious: () => void;
  readonly onNext: () => void;
};

/** Accessible button group for stepping the timeline playhead between edit points. */
export function EditorEditPointNavigation({
  disabled = false,
  onPrevious,
  onNext
}: EditorEditPointNavigationProps): ReactElement {
  return (
    <div className="edit-point-navigation" role="group" aria-label="Edit point navigation">
      <button
        type="button"
        className="edit-point-navigation__button"
        disabled={disabled}
        aria-label="Previous edit point"
        title="Previous edit point"
        onClick={onPrevious}
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
          <path d="M6 5v14" />
          <path d="M18 6l-8 6 8 6V6z" />
        </svg>
      </button>
      <button
        type="button"
        className="edit-point-navigation__button"
        disabled={disabled}
        aria-label="Next edit point"
        title="Next edit point"
        onClick={onNext}
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
          <path d="M18 5v14" />
          <path d="M6 6l8 6-8 6V6z" />
        </svg>
      </button>
    </div>
  );
}

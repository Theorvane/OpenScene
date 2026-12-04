import { useCallback, useEffect, useRef, useState, type FocusEvent, type KeyboardEvent, type ReactElement } from 'react';

export type TimingCommitFieldProps = {
  readonly label: string;
  readonly valueMs: number;
  readonly minMs?: number;
  readonly maxMs?: number;
  readonly disabled?: boolean;
  readonly resetKey?: string | number;
  readonly onCommit: (ms: number) => void;
};

const OUTSIDE_GESTURE_EVENTS = ['focusin', 'pointerdown', 'mousedown', 'click', 'keydown'] as const;

function formatSecondsFromMs(ms: number): string {
  return (ms / 1000).toFixed(3);
}

/**
 * Accessible seconds input with explicit Apply commit button and committed-value readout.
 * Deduplicates gesture-paired commits (paired blur -> Apply, Enter -> blur) without swallowing
 * subsequent independent Apply retries when the host rejects a requested timing edit.
 */
export function TimingCommitField({
  label,
  valueMs,
  minMs = 0,
  maxMs,
  disabled = false,
  resetKey,
  onCommit
}: TimingCommitFieldProps): ReactElement {
  const safeMinMs = Number.isFinite(minMs) ? Math.max(0, Math.round(minMs)) : 0;
  const safeMaxMs = maxMs !== undefined && Number.isFinite(maxMs) ? Math.max(safeMinMs, Math.round(maxMs)) : null;

  const clampMs = (ms: number): number => {
    const rounded = Math.round(ms);
    const lowerClamped = Math.max(safeMinMs, rounded);
    return safeMaxMs === null ? lowerClamped : Math.min(safeMaxMs, lowerClamped);
  };

  const committedMs = Number.isFinite(valueMs) ? clampMs(valueMs) : safeMinMs;
  const formattedCommitted = formatSecondsFromMs(committedMs);

  const [draft, setDraft] = useState(formattedCommitted);
  const applyButtonRef = useRef<HTMLButtonElement | null>(null);
  const pointerDownOnApplyRef = useRef(false);
  const blurCommittedMsRef = useRef<number | null>(null);
  const enterCommittedMsRef = useRef<number | null>(null);
  const detachOutsideListenersRef = useRef<(() => void) | null>(null);

  const detachOutsideListeners = useCallback((): void => {
    detachOutsideListenersRef.current?.();
    detachOutsideListenersRef.current = null;
  }, []);

  const clearBlurGesture = useCallback((): void => {
    blurCommittedMsRef.current = null;
    pointerDownOnApplyRef.current = false;
    detachOutsideListeners();
  }, [detachOutsideListeners]);

  const clearAllGestureRefs = useCallback((): void => {
    clearBlurGesture();
    enterCommittedMsRef.current = null;
  }, [clearBlurGesture]);

  const armBlurCommittedGesture = useCallback((committedDraftMs: number): void => {
    detachOutsideListeners();
    blurCommittedMsRef.current = committedDraftMs;

    const onDocumentCapture = (event: Event): void => {
      const applyButton = applyButtonRef.current;
      const target = event.target;
      const isInsideApply = applyButton !== null && target instanceof Node && applyButton.contains(target);

      if (event.type === 'keydown') {
        clearBlurGesture();
        return;
      }

      if (event.type === 'focusin') {
        if (isInsideApply && pointerDownOnApplyRef.current) return;
        clearBlurGesture();
        return;
      }

      if (!isInsideApply) {
        clearBlurGesture();
      }
    };

    for (const eventName of OUTSIDE_GESTURE_EVENTS) {
      document.addEventListener(eventName, onDocumentCapture, true);
    }
    detachOutsideListenersRef.current = () => {
      for (const eventName of OUTSIDE_GESTURE_EVENTS) {
        document.removeEventListener(eventName, onDocumentCapture, true);
      }
    };
  }, [clearBlurGesture, detachOutsideListeners]);

  useEffect(() => () => {
    detachOutsideListeners();
  }, [detachOutsideListeners]);

  useEffect(() => {
    setDraft(formattedCommitted);
    clearAllGestureRefs();
  }, [clearAllGestureRefs, committedMs, formattedCommitted, resetKey]);

  const parseDraftMs = (raw: string): number | null => {
    const trimmed = raw.trim();
    if (trimmed.length === 0) return null;
    const seconds = Number(trimmed);
    if (!Number.isFinite(seconds)) return null;
    return clampMs(seconds * 1000);
  };

  const clampedDraftMs = parseDraftMs(draft);
  const canApply = !disabled && clampedDraftMs !== null && clampedDraftMs !== committedMs;

  const handleApply = (): void => {
    if (disabled) return;
    const blurCommittedMs = blurCommittedMsRef.current;
    clearAllGestureRefs();
    if (clampedDraftMs === null) return;
    if (clampedDraftMs === committedMs) {
      setDraft(formattedCommitted);
      return;
    }
    if (blurCommittedMs !== null && blurCommittedMs === clampedDraftMs) {
      return;
    }
    setDraft(formatSecondsFromMs(clampedDraftMs));
    onCommit(clampedDraftMs);
  };

  const handleBlur = (event: FocusEvent<HTMLInputElement>): void => {
    if (disabled) return;
    if (enterCommittedMsRef.current !== null) {
      enterCommittedMsRef.current = null;
      pointerDownOnApplyRef.current = false;
      return;
    }
    if (clampedDraftMs === null) {
      clearBlurGesture();
      return;
    }
    if (clampedDraftMs === committedMs) {
      clearBlurGesture();
      setDraft(formattedCommitted);
      return;
    }

    const relatedTarget = event.relatedTarget;
    const isPairedPointerApplyBlur =
      relatedTarget !== null
        ? pointerDownOnApplyRef.current && relatedTarget === applyButtonRef.current
        : true;

    if (isPairedPointerApplyBlur) {
      armBlurCommittedGesture(clampedDraftMs);
    } else {
      clearBlurGesture();
    }

    setDraft(formatSecondsFromMs(clampedDraftMs));
    onCommit(clampedDraftMs);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      clearAllGestureRefs();
      setDraft(formattedCommitted);
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      if (disabled || clampedDraftMs === null) return;
      if (clampedDraftMs === committedMs) {
        clearAllGestureRefs();
        setDraft(formattedCommitted);
        return;
      }
      clearBlurGesture();
      enterCommittedMsRef.current = clampedDraftMs;
      setDraft(formatSecondsFromMs(clampedDraftMs));
      onCommit(clampedDraftMs);
    }
  };

  return (
    <div className="os-timing-commit">
      <input
        type="number"
        className="property-number-input os-timing-commit__input"
        aria-label={label}
        {...(clampedDraftMs === null ? { 'aria-invalid': true as const } : {})}
        min={safeMinMs / 1000}
        {...(safeMaxMs === null ? {} : { max: safeMaxMs / 1000 })}
        step={0.001}
        disabled={disabled}
        value={draft}
        onFocus={clearAllGestureRefs}
        onChange={(event) => {
          clearAllGestureRefs();
          setDraft(event.currentTarget.value);
        }}
        onBlur={handleBlur}
        onKeyDown={handleKeyDown}
      />
      <button
        ref={applyButtonRef}
        type="button"
        className="os-timing-commit__apply"
        aria-label={`Apply ${label}`}
        disabled={!canApply}
        onPointerDown={() => {
          if (!disabled) pointerDownOnApplyRef.current = true;
        }}
        onMouseDown={() => {
          if (!disabled) pointerDownOnApplyRef.current = true;
        }}
        onBlur={clearBlurGesture}
        onClick={handleApply}
      >
        Apply
      </button>
      <output
        className="os-timing-commit__output"
        aria-label={`${label} committed value`}
        data-committed-ms={committedMs}
      >
        {`${formattedCommitted}s`}
      </output>
    </div>
  );
}

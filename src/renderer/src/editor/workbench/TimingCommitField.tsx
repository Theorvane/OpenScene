import { useEffect, useRef, useState, type KeyboardEvent, type ReactElement } from 'react';

export type TimingCommitFieldProps = {
  readonly label: string;
  readonly valueMs: number;
  readonly minMs?: number;
  readonly maxMs?: number;
  readonly disabled?: boolean;
  readonly resetKey?: string | number;
  readonly onCommit: (ms: number) => void;
};

function formatSecondsFromMs(ms: number): string {
  return (ms / 1000).toFixed(3);
}

/**
 * Accessible seconds input with explicit Apply commit button and committed-value readout.
 * Deduplicates gesture-paired commits (blur -> Apply, Enter -> blur) without blocking retries
 * when the host rejects a requested timing edit.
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
  const blurCommittedMsRef = useRef<number | null>(null);
  const enterCommittedMsRef = useRef<number | null>(null);

  useEffect(() => {
    setDraft(formattedCommitted);
    blurCommittedMsRef.current = null;
    enterCommittedMsRef.current = null;
  }, [committedMs, formattedCommitted, resetKey]);

  const parseDraftMs = (raw: string): number | null => {
    const trimmed = raw.trim();
    if (trimmed.length === 0) return null;
    const seconds = Number(trimmed);
    if (!Number.isFinite(seconds)) return null;
    return clampMs(seconds * 1000);
  };

  const clampedDraftMs = parseDraftMs(draft);
  const canApply = !disabled && clampedDraftMs !== null && clampedDraftMs !== committedMs;

  const clearGestureRefs = (): void => {
    blurCommittedMsRef.current = null;
    enterCommittedMsRef.current = null;
  };

  const handleApply = (): void => {
    if (disabled) return;
    const blurCommittedMs = blurCommittedMsRef.current;
    clearGestureRefs();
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

  const handleBlur = (): void => {
    if (disabled) return;
    if (enterCommittedMsRef.current !== null) {
      enterCommittedMsRef.current = null;
      return;
    }
    if (clampedDraftMs === null) return;
    if (clampedDraftMs === committedMs) {
      setDraft(formattedCommitted);
      return;
    }
    blurCommittedMsRef.current = clampedDraftMs;
    setDraft(formatSecondsFromMs(clampedDraftMs));
    onCommit(clampedDraftMs);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      clearGestureRefs();
      setDraft(formattedCommitted);
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      if (disabled || clampedDraftMs === null) return;
      if (clampedDraftMs === committedMs) {
        setDraft(formattedCommitted);
        return;
      }
      blurCommittedMsRef.current = null;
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
        onFocus={clearGestureRefs}
        onChange={(event) => {
          clearGestureRefs();
          setDraft(event.currentTarget.value);
        }}
        onBlur={handleBlur}
        onKeyDown={handleKeyDown}
      />
      <button
        type="button"
        className="os-timing-commit__apply"
        aria-label={`Apply ${label}`}
        disabled={!canApply}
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

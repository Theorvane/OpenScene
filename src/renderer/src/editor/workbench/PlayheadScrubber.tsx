import type { ChangeEvent, KeyboardEvent, ReactElement } from 'react';

export type PlayheadScrubberProps = {
  readonly playheadMs: number;
  readonly durationMs: number;
  readonly disabled?: boolean;
  readonly formatTime: (ms: number) => string;
  readonly onSeek: (ms: number) => void;
};

const ARROW_STEP_MS = 100;
const SHIFT_ARROW_STEP_MS = 1000;
const PAGE_STEP_MS = 1000;

/**
 * Native accessible timeline playhead scrubber (`<input type="range">` + `<output>` readout).
 * Supports direct value changes as well as keyboard arrow, page, Home, and End navigation.
 */
export function PlayheadScrubber({
  playheadMs,
  durationMs,
  disabled = false,
  formatTime,
  onSeek
}: PlayheadScrubberProps): ReactElement {
  const safeDuration = Number.isFinite(durationMs) && durationMs > 0 ? Math.round(durationMs) : 0;
  const clampMs = (ms: number): number => Math.min(safeDuration, Math.max(0, Math.round(ms)));
  const clampedPlayhead = Number.isFinite(playheadMs) ? clampMs(playheadMs) : 0;
  const isDisabled = disabled || safeDuration <= 0;

  const handleChange = (event: ChangeEvent<HTMLInputElement>): void => {
    if (isDisabled) return;
    const nextMs = Number(event.currentTarget.value);
    if (!Number.isFinite(nextMs)) return;
    onSeek(clampMs(nextMs));
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (isDisabled) return;
    const step = event.shiftKey ? SHIFT_ARROW_STEP_MS : ARROW_STEP_MS;
    let nextMs: number | null = null;

    switch (event.key) {
      case 'ArrowLeft':
      case 'ArrowDown':
        nextMs = clampMs(clampedPlayhead - step);
        break;
      case 'ArrowRight':
      case 'ArrowUp':
        nextMs = clampMs(clampedPlayhead + step);
        break;
      case 'PageDown':
        nextMs = clampMs(clampedPlayhead - PAGE_STEP_MS);
        break;
      case 'PageUp':
        nextMs = clampMs(clampedPlayhead + PAGE_STEP_MS);
        break;
      case 'Home':
        nextMs = 0;
        break;
      case 'End':
        nextMs = safeDuration;
        break;
      default:
        return;
    }

    event.preventDefault();
    event.stopPropagation();
    onSeek(nextMs);
  };

  return (
    <div className="os-playhead-scrubber">
      <input
        type="range"
        className="os-playhead-scrubber__range"
        aria-label="Timeline playhead position"
        min={0}
        max={safeDuration}
        step={1}
        value={clampedPlayhead}
        disabled={isDisabled}
        aria-valuetext={`Playhead at ${formatTime(clampedPlayhead)} of ${formatTime(safeDuration)}`}
        onChange={handleChange}
        onKeyDown={handleKeyDown}
      />
      <output
        className="os-playhead-scrubber__readout"
        aria-label="Timeline playhead readout"
        data-playhead-ms={clampedPlayhead}
      >
        {formatTime(clampedPlayhead)}
      </output>
    </div>
  );
}

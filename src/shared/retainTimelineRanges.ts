import { clipTimelineEndMs, sourceTimeMsAt } from './timelineClipGeometry';
import { timelineDurationMs } from './timelineLogic';
import { pruneInvalidTransitions } from './timelineMetadataLogic';
import type { TimelineDocument } from './timelineTypes';
import { parseTimelineDocument } from './timelineValidators';

export type TimelineRange = { readonly startMs: number; readonly endMs: number };

/** Ripple all tracks and timed text together in the timeline clock. */
export function retainTimelineRanges(timeline: TimelineDocument, ranges: readonly TimelineRange[]): TimelineDocument {
  const duration = timelineDurationMs(timeline);
  let offset = 0;
  let previousEnd = 0;
  if (ranges.length === 0 || ranges.length > 32) throw new Error('Choose between 1 and 32 timeline ranges.');
  const cuts = ranges.map(({ startMs, endMs }) => {
    if (!Number.isSafeInteger(startMs) || !Number.isSafeInteger(endMs) ||
      startMs < previousEnd || endMs <= startMs || endMs > duration) {
      throw new Error('Timeline ranges must be ordered, non-overlapping, and within the current edit.');
    }
    const shift = offset - startMs;
    offset += endMs - startMs;
    previousEnd = endMs;
    return { startMs, endMs, shift, clipIds: new Map<string, string>() };
  });
  const tracks = timeline.tracks.map(track => ({
    ...track,
    clips: cuts.flatMap((cut, index) => track.clips.flatMap(clip => {
      const startMs = Math.max(cut.startMs, clip.timelineStartMs);
      const endMs = Math.min(cut.endMs, clipTimelineEndMs(clip));
      if (endMs <= startMs) return [];
      const id = `range-${index}-${cut.clipIds.size}`;
      cut.clipIds.set(clip.id, id);
      return [{
        ...clip,
        id,
        timelineStartMs: startMs + cut.shift,
        sourceStartMs: sourceTimeMsAt(clip, startMs),
        sourceEndMs: Math.min(sourceTimeMsAt(clip, endMs), clip.sourceEndMs),
        keyframes: clip.keyframes.filter(key => key.timelineTimeMs >= startMs && key.timelineTimeMs <= endMs)
          .map(key => ({ ...key, timelineTimeMs: key.timelineTimeMs + cut.shift }))
      }];
    }))
  }));
  if (!tracks.some(track => track.kind === 'video' && track.clips.length > 0)) {
    throw new Error('The selected ranges contain no video from the timeline.');
  }
  const transitions = cuts.flatMap(({ clipIds }) => timeline.transitions.flatMap(transition => {
    const fromClipId = clipIds.get(transition.fromClipId);
    const toClipId = clipIds.get(transition.toClipId);
    return fromClipId && toClipId ? [{ ...transition, fromClipId, toClipId }] : [];
  }));
  const titles = cuts.flatMap((cut, index) => (timeline.titles ?? []).flatMap((title, titleIndex) => {
    const startMs = Math.max(cut.startMs, title.timelineStartMs);
    const endMs = Math.min(cut.endMs, title.timelineEndMs);
    if (endMs <= startMs) return [];
    const suffix = `-range-${index}-${titleIndex}`;
    return [{
      ...title,
      id: title.id.slice(0, 128 - suffix.length) + suffix,
      timelineStartMs: startMs + cut.shift,
      timelineEndMs: endMs + cut.shift
    }];
  }));
  const child = parseTimelineDocument(pruneInvalidTransitions({ schemaVersion: timeline.schemaVersion, tracks, transitions, titles }));
  if (!child) throw new Error('The resulting edit exceeds the timeline limits or contains invalid clips.');
  return child;
}

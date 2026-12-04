import { parseTimelineDocument } from '../../../shared/timelineDocumentValidators';
import type { LocalProjectSnapshot, TimelineDocument } from '../../../shared/timelineTypes';

const prefix = 'openscene.timeline-draft:';

export function recoverTimelineDraft(project: LocalProjectSnapshot): TimelineDocument | null {
  try {
    const draft = JSON.parse(window.localStorage.getItem(prefix + project.id) ?? 'null') as
      { base: string; timeline: unknown } | null;
    if (!draft || draft.base !== JSON.stringify(project.timeline)) return null;
    const timeline = parseTimelineDocument(draft.timeline);
    if (!timeline) return null;
    const known = new Set(project.assets.map(asset => asset.id));
    const tracks = [...timeline.tracks, ...(timeline.canvas?.sourceTimeline?.tracks ?? [])];
    if (tracks.some(track => track.clips.some(clip => !known.has(clip.assetId)))) return null;
    return timeline;
  } catch {
    return null;
  }
}

export function storeTimelineDraft(projectId: string, base: string, timeline: TimelineDocument): void {
  try {
    const key = prefix + projectId;
    if (JSON.stringify(timeline) === base) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, JSON.stringify({ base, timeline }));
  } catch {
    // Project saves remain available if renderer storage is disabled or full.
  }
}

import { expect, it } from 'vitest';
import { applyEditorOperations, editingCapabilities } from '../src/shared/editorOperations';
import { createInitialTimeline } from '../src/shared/timelineLogic';
import { DEFAULT_CLIP_EFFECTS, DEFAULT_AUDIO_TRACK_MIX, DEFAULT_TITLE, type TimelineDocument } from '../src/shared/timelineTypes';
const timeline = (): TimelineDocument => ({ ...createInitialTimeline(), tracks: [
 { id: 'video', kind: 'video', name: 'Video', clips: [{ id: 'v', assetId: 'picture', timelineStartMs: 0, sourceStartMs: 100_000, sourceEndMs: 120_000, sourceDurationMs: 200_000, effects: { ...DEFAULT_CLIP_EFFECTS, speed: 2 }, keyframes: [{ property: 'opacity', timelineTimeMs: 0, value: 0, interpolation: 'linear' }, { property: 'opacity', timelineTimeMs: 10_000, value: 1, interpolation: 'linear' }] }] },
 { id: 'audio', kind: 'audio', name: 'Voice', mix: { ...DEFAULT_AUDIO_TRACK_MIX }, clips: [{ id: 'a', assetId: 'voice', timelineStartMs: 0, sourceStartMs: 50_000, sourceEndMs: 60_000, sourceDurationMs: 100_000, effects: { ...DEFAULT_CLIP_EFFECTS }, keyframes: [] }] }
], titles: [{ ...DEFAULT_TITLE, id: 'caption', text: 'Speech', timelineStartMs: 4000, timelineEndMs: 7000 }] });
it('inserts a synchronized pause across speed-adjusted video, separate audio, captions and animation', () => {
 const original = timeline(); const before = JSON.stringify(original);
 const result = applyEditorOperations(original, [{ action: 'timeline.insertGap', atMs: 5000, durationMs: 2000, idPrefix: 'chapter' }]);
 expect(result.success, result.success ? '' : result.error).toBe(true); if (!result.success) throw new Error(result.error);
 const [video, audio] = result.timeline.tracks;
 expect(video!.clips).toMatchObject([{ timelineStartMs: 0, sourceEndMs: 110_000 }, { timelineStartMs: 7000, sourceStartMs: 110_000, sourceEndMs: 120_000 }]);
 expect(audio!.clips).toMatchObject([{ timelineStartMs: 0, sourceEndMs: 55_000 }, { timelineStartMs: 7000, sourceStartMs: 55_000, sourceEndMs: 60_000 }]);
 expect(video!.clips[0]!.keyframes).toContainEqual({ property: 'opacity', timelineTimeMs: 5000, value: 0.5, interpolation: 'linear' });
 expect(video!.clips[1]!.keyframes).toContainEqual({ property: 'opacity', timelineTimeMs: 7000, value: 0.5, interpolation: 'linear' });
 expect(result.timeline.titles).toMatchObject([{ timelineStartMs: 4000, timelineEndMs: 5000 }, { timelineStartMs: 7000, timelineEndMs: 9000 }]);
 expect(JSON.stringify(original)).toBe(before);
 expect(editingCapabilities().operations).toHaveProperty('timeline.insertGap');
});
it('rejects invalid insertion batches without touching the input', () => {
 for (const fields of [{ atMs: -1, durationMs: 2000 }, { atMs: 5000, durationMs: 0 }, { atMs: 11000, durationMs: 2000 }, { atMs: 5000, durationMs: Number.MAX_SAFE_INTEGER }]) {
  const original = timeline(); const before = JSON.stringify(original);
  expect(applyEditorOperations(original, [{ action: 'timeline.insertGap', idPrefix: 'bad', ...fields }]).success).toBe(false);
  expect(JSON.stringify(original)).toBe(before);
 }
});

import { describe, expect, it } from 'vitest';
import { connectVideoClips, getParallelPlaybackConnections, subtitlePlaybackGroups } from '../src/shared/videoCanvas';
import { DEFAULT_CLIP_EFFECTS, DEFAULT_TITLE, type TimelineDocument } from '../src/shared/timelineTypes';
import { createInitialTimeline } from '../src/shared/timelineLogic';
import { OpenVideoMcpServer } from '../src/main/openVideoMcpServer';
import { createAgentChatTools, agentChatMutatingToolNames } from '../src/main/agentChatTools';

function sequence(): TimelineDocument {
  const base = createInitialTimeline();
  return {
    ...base,
    tracks: base.tracks.map((track) => track.kind !== 'video' ? track : {
      ...track, clips: ['a', 'b', 'c'].map((id, index) => ({
        id, assetId: id, timelineStartMs: index * 2000, sourceStartMs: 1000, sourceEndMs: 3000,
        sourceDurationMs: 6000, effects: { ...DEFAULT_CLIP_EFFECTS, speed: id === 'c' ? 2 : 1 }, keyframes: [{ timelineTimeMs: index * 2000 + 200, property: 'opacity' as const, value: 0.5, interpolation: 'linear' as const }]
      }))
    }),
    transitions: [{ fromClipId: 'a', toClipId: 'b', type: 'crossfade', durationMs: 300 }]
  };
}

describe('connected video canvas', () => {
  it('keeps each subtitle file in one node and links only the video clips with overlapping cues', () => {
    const file = '79f56ca1-75e9-447b-9de5-68b4cdd45501';
    const title = (id: string, start: number, end: number) => ({
      ...DEFAULT_TITLE, id, timelineStartMs: start, timelineEndMs: end
    });
    const groups = subtitlePlaybackGroups([
      title(`imported-subtitle-${file}-1`, 1000, 2000),
      title(`imported-subtitle-${file}-2`, 4000, 4500),
      title('transcript-caption-fixture-1', 2000, 3000),
      title('auto-caption-fixture-1', 3000, 4000),
      title('regular-title', 5000, 5500)
    ], sequence().tracks);
    expect(groups).toEqual([
      { id: file, kind: 'file', count: 2, startMs: 1000, endMs: 4500, videoClipIds: ['a', 'c'] },
      { id: 'captions', kind: 'captions', count: 2, startMs: 2000, endMs: 4000, videoClipIds: ['b'] },
      { id: 'titles', kind: 'titles', count: 1, startMs: 5000, endMs: 5500, videoClipIds: [] }
    ]);
  });

  it('links overlapping audio to each video clip without linking adjoining or out-of-range clips', () => {
    const pose = sequence();
    const timeline = { ...pose, tracks: pose.tracks.map(track => track.kind !== 'audio' ? track : {
      ...track,
      clips: [
        { id: 'shared', assetId: 'audio', timelineStartMs: 1500, sourceStartMs: 0, sourceEndMs: 2500, sourceDurationMs: 3000, effects: DEFAULT_CLIP_EFFECTS, keyframes: [] },
        { id: 'after', assetId: 'audio', timelineStartMs: 5000, sourceStartMs: 0, sourceEndMs: 1000, sourceDurationMs: 3000, effects: DEFAULT_CLIP_EFFECTS, keyframes: [] }
      ]
    }) };
    expect(getParallelPlaybackConnections(timeline.tracks)).toEqual([
      { audioClipId: 'shared', videoClipId: 'a' }, { audioClipId: 'shared', videoClipId: 'b' }
    ]);
  });

  it('moves the target after its source, preserves source ranges, respects playback speed and drops obsolete transitions', () => {
    const before = sequence();
    const after = connectVideoClips(before, 'a', 'c')!;
    const clips = after.tracks.find((track) => track.kind === 'video')!.clips;
    expect(clips.map((clip) => [clip.id, clip.timelineStartMs])).toEqual([['a', 0], ['c', 2000], ['b', 3000]]);
    expect(clips.every((clip) => clip.sourceStartMs === 1000 && clip.sourceEndMs === 3000)).toBe(true);
    expect(after.transitions).toEqual([]);
    expect(clips.map((clip) => clip.keyframes[0]?.timelineTimeMs)).toEqual([200, 2200, 3200]);
    expect(before.tracks.find((track) => track.kind === 'video')!.clips.map((clip) => clip.id)).toEqual(['a', 'b', 'c']);
  });

  it('rejects missing clips, self connections and clips on separate tracks', () => {
    expect(connectVideoClips(sequence(), 'a', 'a')).toBeNull();
    expect(connectVideoClips(sequence(), 'a', 'missing')).toBeNull();
    const before = sequence();
    const track = before.tracks.find((candidate) => candidate.kind === 'video')!;
    expect(connectVideoClips({
      ...before, tracks: [{ ...track, clips: track.clips.slice(0, 1) }, { ...track, id: 'other', clips: track.clips.slice(1) }]
    }, 'a', 'b')).toBeNull();
  });

  it('exposes approved child editing and excludes legacy job-based generation tools from Edit Agent', async () => {
    const tools = await createAgentChatTools(new OpenVideoMcpServer());
    const names = tools.map((tool) => tool.name);
    expect(names).toContain('createProjectEdit');
    expect(agentChatMutatingToolNames(tools).has('createProjectEdit')).toBe(true);
    expect(names).not.toContain('createVideoJob');
    expect(names).not.toContain('createImageJob');
    expect(names).not.toContain('createSpeechJob');
    expect(names).toContain('watchProjectVideo');
    expect(names).toContain('transcribeProjectVideoRange');
  });
});

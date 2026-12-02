import { clipDurationMs, clipTimelineEndMs } from './timelineClipGeometry';
import { isAutomaticCaptionId } from './captionStyle';
import type { TimelineDocument, TimelineTitle } from './timelineTypes';

export function subtitlePlaybackGroups(titles: readonly TimelineTitle[], tracks: TimelineDocument['tracks']) {
  const groups = new Map<string, { kind: 'file' | 'captions' | 'titles'; titles: TimelineTitle[] }>();
  for (const title of titles) {
    const fileId = /^imported-subtitle-([a-f0-9-]{36})-/iu.exec(title.id)?.[1];
    const kind = fileId ? 'file' : isAutomaticCaptionId(title.id) ? 'captions' : 'titles';
    const id = fileId ?? kind;
    let group = groups.get(id);
    if (!group) {
      group = { kind, titles: [] };
      groups.set(id, group);
    }
    group.titles.push(title);
  }
  const videos = tracks.filter(track => track.kind === 'video').flatMap(track => track.clips);
  return Array.from(groups, ([id, group]) => {
    const cues = group.titles.sort((a, b) => a.timelineStartMs - b.timelineStartMs);
    return {
      id, kind: group.kind, count: cues.length, startMs: cues[0]!.timelineStartMs,
      endMs: cues.reduce((end, cue) => Math.max(end, cue.timelineEndMs), 0),
      videoClipIds: videos.filter(clip => {
        const endMs = clipTimelineEndMs(clip);
        return cues.some(cue => cue.timelineStartMs < endMs && cue.timelineEndMs > clip.timelineStartMs);
      }).map(clip => clip.id)
    };
  });
}

export function getParallelPlaybackConnections(tracks: TimelineDocument['tracks']): readonly {
  readonly audioClipId: string;
  readonly videoClipId: string;
}[] {
  const sorted = tracks.map(track => ({
    kind: track.kind,
    clips: [...track.clips].sort((left, right) => left.timelineStartMs - right.timelineStartMs)
  }));
  const videos = sorted.filter(track => track.kind === 'video');
  const audio = sorted.filter(track => track.kind === 'audio');
  const connections: { audioClipId: string; videoClipId: string }[] = [];
  for (const videoTrack of videos) {
    for (const audioTrack of audio) {
      let nextAudio = 0;
      for (const video of videoTrack.clips) {
        while (nextAudio < audioTrack.clips.length && clipTimelineEndMs(audioTrack.clips[nextAudio]!) <= video.timelineStartMs) nextAudio++;
        const videoEnd = clipTimelineEndMs(video);
        for (let index = nextAudio; index < audioTrack.clips.length; index++) {
          const sound = audioTrack.clips[index]!;
          if (sound.timelineStartMs >= videoEnd) break;
          if (clipTimelineEndMs(sound) > video.timelineStartMs) connections.push({ audioClipId: sound.id, videoClipId: video.id });
        }
      }
    }
  }
  return connections;
}

/** Connect two clips on one track and ripple that track into a continuous sequence. */
export function connectVideoClips(timeline: TimelineDocument, fromId: string, toId: string): TimelineDocument | null {
  if (fromId === toId) return null;
  const track = timeline.tracks.find((candidate) => candidate.kind === 'video' &&
    candidate.clips.some((clip) => clip.id === fromId) && candidate.clips.some((clip) => clip.id === toId));
  if (track === undefined) return null;
  const target = track.clips.find((clip) => clip.id === toId)!;
  const ordered = [...track.clips].sort((left, right) => left.timelineStartMs - right.timelineStartMs)
    .filter((clip) => clip.id !== toId);
  ordered.splice(ordered.findIndex((clip) => clip.id === fromId) + 1, 0, target);
  let cursor = 0;
  const clips = ordered.map((clip) => {
    const offsetMs = cursor - clip.timelineStartMs;
    const next = {
      ...clip, timelineStartMs: cursor,
      keyframes: clip.keyframes.map((keyframe) => ({ ...keyframe, timelineTimeMs: keyframe.timelineTimeMs + offsetMs }))
    };
    cursor += clipDurationMs(clip);
    return next;
  });
  const updated = { ...timeline, tracks: timeline.tracks.map((candidate) => candidate.id === track.id ? { ...candidate, clips } : candidate) };
  const validCuts = updated.tracks.flatMap((candidate) => {
    if (candidate.kind !== 'video') return [];
    const sorted = [...candidate.clips].sort((left, right) => left.timelineStartMs - right.timelineStartMs);
    return sorted.flatMap((clip, index) => {
      const next = sorted[index + 1];
      return next !== undefined && clip.timelineStartMs + clipDurationMs(clip) === next.timelineStartMs
        ? [{ fromClipId: clip.id, toClipId: next.id }] : [];
    });
  });
  return {
    ...updated,
    transitions: updated.transitions.filter((transition) => validCuts.some((cut) =>
      cut.fromClipId === transition.fromClipId && cut.toClipId === transition.toClipId))
  };
}

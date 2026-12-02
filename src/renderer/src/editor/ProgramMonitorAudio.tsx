import { useEffect, useRef, useState, type ReactElement } from 'react';
import type { ProgramMonitorAudioLayer } from './programMonitorPreview';
import { syncTimelineMediaPlayback, syncTimelineMediaTime, syncTimelineMediaVolume } from './programMonitorMediaSync';

export function ProgramMonitorAudio({ projectId, layer, playing, muted }: {
  readonly projectId: string;
  readonly layer: ProgramMonitorAudioLayer;
  readonly playing: boolean;
  readonly muted: boolean;
}): ReactElement | null {
  const assetId = layer.asset?.id;
  const [url, setUrl] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    if (assetId === undefined) return;
    let active = true;
    void window.videoTool.getAssetPlaybackUrl({ projectId, assetId }).then(response => {
      if (active && response.ok) setUrl(response.value.url);
    }).catch(() => undefined);
    return () => { active = false; };
  }, [assetId, projectId]);

  useEffect(() => {
    syncTimelineMediaTime(audioRef.current, layer.sourceTimeMs);
    syncTimelineMediaVolume({ media: audioRef.current, volume: layer.mediaVolume });
  }, [url, layer.sourceTimeMs, layer.mediaVolume]);

  useEffect(() => {
    const audio = audioRef.current;
    if (audio === null) return;
    syncTimelineMediaPlayback({ media: audio, shouldPlay: playing, onPlayRejected: () => undefined });
    return () => audio.pause();
  }, [url, playing]);

  return url === null ? null : <audio hidden ref={audioRef} src={url} muted={muted} preload="auto" />;
}

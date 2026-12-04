import { useEffect, useRef, useState, type ReactElement } from 'react';
import { selectSourcePreviewAsset, sourcePreviewDurationMs } from '../../../shared/sourceMediaPreview';
import { buildSourcePreviewTracks, sourcePreviewCaptions, type SourceAudioStatus, type SourceCaptionSnapshot } from '../../../shared/sourcePreviewTimeline';
import type { SubtitleCue } from '../../../shared/narrationPlan';
import { SourceTrackTimeline } from './SourceTrackTimeline';
import { PlaybackTransport, ReviewPlaybackTransport } from './PlaybackTransport';
import { useI18n } from '../i18n';

type SourceAsset = {
  readonly id: string;
  readonly kind: string;
  readonly displayName: string;
  readonly metadata?: { readonly durationMs?: number } | null;
};
type Props = {
  readonly projectId: string;
  readonly assets: readonly SourceAsset[];
  readonly selectedAssetId: string | null;
  readonly active: boolean;
  readonly showTracks?: boolean;
  readonly reviewMode?: boolean;
  readonly playbackPositions?: Map<string, number>;
  readonly onSelectAsset?: (id: string) => void;
  readonly captionSource?: SourceCaptionSnapshot | null;
};

export function SourceMediaPreview(props: Props): ReactElement | null {
  const { t } = useI18n();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const asset = selectSourcePreviewAsset(props.assets, props.onSelectAsset ? props.selectedAssetId : selectedId ?? props.selectedAssetId);
  if (asset === null) return null;
  const playbackKey = JSON.stringify([props.projectId, asset.id]);
  return <div className={props.reviewMode ? 'source-media-preview source-media-preview--review program-monitor clip-controls' : 'source-media-preview'} data-review-mode={props.reviewMode}>
    {!props.onSelectAsset && <header className="source-media-preview__header">
      <h2>{t('원본 영상')}</h2>
      {props.onSelectAsset ? <span>{asset.displayName}</span> : <select aria-label={t('확인할 원본 영상')} value={asset.id} onChange={event => { setSelectedId(event.target.value); }}>
        {props.assets.filter(item => item.kind === 'video').map(item => <option key={item.id} value={item.id}>{item.displayName}</option>)}
      </select>}
      <span>{t('전체 길이 · 원본 확인')}</span>
    </header>}
    <SourcePlayer key={playbackKey} projectId={props.projectId} asset={asset} active={props.active}
      initialPositionMs={props.playbackPositions?.get(playbackKey) ?? 0}
      onPositionChange={position => props.playbackPositions?.set(playbackKey, position)}
      reviewMode={props.reviewMode ?? false} showTracks={props.showTracks ?? !props.reviewMode} captions={sourcePreviewCaptions(props.captionSource, props.projectId, asset.id)} />
  </div>;
}

function SourcePlayer({ projectId, asset, active, reviewMode, showTracks, captions, initialPositionMs, onPositionChange }: { readonly projectId: string; readonly asset: SourceAsset; readonly active: boolean; readonly reviewMode: boolean; readonly showTracks: boolean; readonly captions: readonly SubtitleCue[]; readonly initialPositionMs: number; readonly onPositionChange: (position: number) => void }): ReactElement {
  const { t } = useI18n();
  const videoRef = useRef<HTMLVideoElement>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [decodedDuration, setDecodedDuration] = useState(0);
  const [positionMs, setPositionMs] = useState(initialPositionMs);
  const pendingPositionMs = useRef<number | null>(initialPositionMs);
  const [isPlaying, setIsPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [audioStatus, setAudioStatus] = useState<SourceAudioStatus>('unknown');
  const durationMs = sourcePreviewDurationMs(asset.metadata?.durationMs, decodedDuration);
  useEffect(() => {
    let live = true;
    setError(null);
    void window.videoTool.getAssetPlaybackUrl({ projectId, assetId: asset.id }).then(response => {
      if (!live) return;
      if (response.ok) setUrl(response.value.url);
      else setError(response.error.message);
    }).catch(() => { if (live) setError('원본 영상을 불러오지 못했습니다.'); });
    return () => { live = false; };
  }, [projectId, asset.id, retry]);
  useEffect(() => { if (!active && videoRef.current?.paused === false) videoRef.current.pause(); }, [active]);
  const updatePosition = (position: number): void => {
    setPositionMs(position);
    onPositionChange(position);
  };
  const seek = (value: number): void => {
    const video = videoRef.current;
    if (video === null || durationMs <= 0) return;
    try {
      video.currentTime = Math.max(0, Math.min(value, durationMs)) / 1000;
      const position = Math.round(video.currentTime * 1000);
      if (pendingPositionMs.current !== null) pendingPositionMs.current = position;
      updatePosition(position);
    }
    catch { setError('아직 이동할 수 없습니다. 영상 로딩 후 다시 시도하세요.'); }
  };
  const disabled = url === null || durationMs <= 0 || error !== null;
  const togglePlayback = async (): Promise<void> => {
    const video = videoRef.current;
    if (video === null || disabled || !active) return;
    if (isPlaying) { video.pause(); return; }
    if (video.ended || positionMs >= durationMs) seek(0);
    try { await video.play(); } catch { setError('재생을 시작하지 못했습니다. 다시 시도하세요.'); }
  };
  const tracks = showTracks ? buildSourcePreviewTracks({ durationMs, fileName: asset.displayName, audioStatus, captions }) : [];
  const picture = <>
    <video ref={videoRef} src={url ?? undefined} controls={false} disablePictureInPicture disableRemotePlayback playsInline preload="metadata" aria-label={t('원본 미리보기: {name}', { name: asset.displayName })}
      onLoadedMetadata={event => {
        const video = event.currentTarget as HTMLVideoElement & { readonly audioTracks?: { readonly length: number } };
        setDecodedDuration(video.duration);
        setAudioStatus(video.audioTracks === undefined ? 'unknown' : video.audioTracks.length > 0 ? 'present' : 'absent');
        if (pendingPositionMs.current !== null) {
          const measuredDuration = sourcePreviewDurationMs(asset.metadata?.durationMs, video.duration);
          const position = Math.min(pendingPositionMs.current, measuredDuration);
          pendingPositionMs.current = null;
          if (position > 0) video.currentTime = position / 1000;
          updatePosition(position);
        }
      }}
      onPlay={event => { if (!active) event.currentTarget.pause(); else setIsPlaying(true); }}
      onPause={() => setIsPlaying(false)} onEnded={() => setIsPlaying(false)}
      onVolumeChange={event => setMuted(event.currentTarget.muted)}
      onDurationChange={event => setDecodedDuration(event.currentTarget.duration)}
      onTimeUpdate={event => {
        if (pendingPositionMs.current === null) updatePosition(Math.round(event.currentTarget.currentTime * 1000));
      }}
      onError={() => setError('이 영상을 미리 볼 수 없습니다. 파일과 지원 코덱을 확인하세요.')} />
    {error !== null && <div role="alert">{t(error)} <button type="button" onClick={() => { setRetry(value => value + 1); videoRef.current?.load(); }}>{t('다시 시도')}</button></div>}
    {url === null && error === null && <p>{t('원본 영상 불러오는 중…')}</p>}
  </>;
  const transport = {
    positionMs, durationMs, playing: isPlaying, disabled, onSeek: seek, muted,
    onToggle: () => { void togglePlayback(); },
    onMute: () => {
      const video = videoRef.current;
      if (video !== null) { video.muted = !video.muted; setMuted(video.muted); }
    }
  };
  return reviewMode ? <>
    <div className="monitor-container">
      <div className="program-monitor__picture">{picture}</div>
    </div>
    <div className="monitor-controls source-media-preview__review-controls"><ReviewPlaybackTransport {...transport} /></div>
  </> : <>
    {picture}
    <div className="source-media-preview__transport"><PlaybackTransport {...transport} /></div>
    {showTracks && <SourceTrackTimeline tracks={tracks} durationMs={durationMs} positionMs={positionMs} disabled={disabled} onSeek={seek} />}
  </>;
}

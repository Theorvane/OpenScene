import { PlaybackTransport, ReviewPlaybackTransport } from './PlaybackTransport';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactElement, type ReactNode, type SyntheticEvent } from 'react';

import type { TimelineEditorController } from './useTimelineEditor';
import { effectCssFilter, effectCssTransform } from './clipEffectControls';
import { buildTimelineView } from './editorTimelineView';
import {
  programMonitorPreviewLoadState,
  type ProgramMonitorPreviewLoadState
} from './mediaLoadFailures';
import {
  syncTimelineMediaPlayback,
  syncTimelineMediaTime,
  syncTimelineMediaVolume,
  type TimelineMediaEffectsElement
} from './programMonitorMediaSync';
import { buildProgramMonitorPreview, type ProgramMonitorAudioLayer, type ProgramMonitorVisualLayer } from './programMonitorPreview';
import { ProgramMonitorAudio } from './ProgramMonitorAudio';
import { titlePreviewLayout, titlesAt } from '../../../shared/titlePreviewLayout';
import { resolvedTitleStyle } from '../../../shared/captionStyle';
import { titleFontCssFamily, titleShadowColor } from '../../../shared/titleTypography';
import { useTitleFontFaces } from './useTitleFontFaces';
import { outputFrameFor } from '../../../shared/outputFrame';
import { DEFAULT_EXPORT_FRAME, EXPORT_FRAME_CHANGE_EVENT, readExportFramePreference } from './exportFramePreference';
import { useI18n } from '../i18n';

type ProgramMonitorProps = {
  readonly editor: TimelineEditorController;
  readonly exportControl?: ReactNode;
  readonly reviewMode?: boolean;
};

type ProgramMonitorMediaElement = (HTMLAudioElement | HTMLVideoElement) & TimelineMediaEffectsElement;

type PreviewRequestAttempt = {
  completed: boolean;
  readonly id: number;
  timeoutId: number | null;
};

const PREVIEW_REQUEST_TIMEOUT_MS = 8_000;

function clearPreviewRequestTimeout(attempt: PreviewRequestAttempt): void {
  if (attempt.timeoutId === null) return;
  window.clearTimeout(attempt.timeoutId);
  attempt.timeoutId = null;
}

function firstPreviewLayerAsset(
  visualLayer: ProgramMonitorVisualLayer | null,
  audioLayer: ProgramMonitorAudioLayer | undefined
) {
  return visualLayer?.asset ?? audioLayer?.asset ?? null;
}

export function ProgramMonitor({ editor, exportControl, reviewMode = false }: ProgramMonitorProps): ReactElement {
  const { t } = useI18n();
  const [previewLoadState, setPreviewLoadState] = useState<ProgramMonitorPreviewLoadState>(
    programMonitorPreviewLoadState({ type: 'loading' })
  );
  const [previewRetryRevision, setPreviewRetryRevision] = useState(0);
  const [readyAttemptId, setReadyAttemptId] = useState(0);
  const [previewMuted, setPreviewMuted] = useState(false);
  const [scale, setScale] = useState('Fit');
  const [resolution, setResolution] = useState('Full');
  const [showSafeMargins, setShowSafeMargins] = useState(false);
  const [readyAssetId, setReadyAssetId] = useState<string | null>(null);
  /*
    The preview pane's size in CSS pixels, watched rather than assumed.

    A title's numbers are output-frame pixels, so drawing them needs to know how
    far the frame was shrunk to fit this pane — and the pane changes size every
    time a splitter moves, so a value read once is wrong for the rest of the
    session.
  */
  const [frameSize, setFrameSize] = useState({ width: 0, height: 0 });
  const frameRef = useRef<HTMLDivElement | null>(null);
  
  const mediaRef = useRef<ProgramMonitorMediaElement | null>(null);
  const currentPreviewAttemptRef = useRef<PreviewRequestAttempt | null>(null);
  const nextPreviewAttemptIdRef = useRef(0);
  const playbackRequestRevisionRef = useRef(0);
  const project = editor.project;
  const previewState = project === null ? null : buildProgramMonitorPreview({
    assets: project.assets,
    frameHeight: frameSize.height > 0 ? frameSize.height : undefined,
    frameWidth: frameSize.width > 0 ? frameSize.width : undefined,
    playheadMs: editor.playheadMs,
    timeline: project.timeline
  });
  const primaryVisualLayer = previewState?.primaryVisualLayer ?? null;
  const primaryAudioLayer = previewState?.audioLayers[0];
  const asset = firstPreviewLayerAsset(primaryVisualLayer, primaryAudioLayer) ?? editor.selectedAsset;
  const assetId = asset?.id ?? null;
  const projectId = project?.id ?? null;
  const timelineView = project === null ? null : buildTimelineView(project.timeline, project.assets);
  const durationMs = timelineView?.durationMs ?? 0;
  const readyPreviewAssetId = previewLoadState.status === 'ready' ? readyAssetId : null;
  const activePreviewAssetId = primaryVisualLayer?.asset?.id ?? primaryAudioLayer?.asset?.id ?? null;
  const readyPreviewIsActivePlaybackClip = activePreviewAssetId !== null && readyPreviewAssetId === activePreviewAssetId;
  const activeClipEffects = readyPreviewIsActivePlaybackClip ? primaryVisualLayer?.effects ?? null : null;
  const mediaSourceTimeMs = readyPreviewIsActivePlaybackClip ? primaryVisualLayer?.sourceTimeMs ?? primaryAudioLayer?.sourceTimeMs ?? null : null;
  const mediaVolume = readyPreviewIsActivePlaybackClip ? primaryVisualLayer?.effects.volume ?? primaryAudioLayer?.mediaVolume ?? null : null;
  const audioLayers = previewState?.audioLayers.slice(primaryVisualLayer === null ? 1 : 0) ?? [];
  const activeVideoStyle: CSSProperties | undefined = activeClipEffects === null ? undefined : {
    opacity: activeClipEffects.opacity,
    transform: effectCssTransform(activeClipEffects),
    // The grade, shown where the change is meant to be visible. Undefined when
    // the clip is neutral, so the monitor carries no filter that does nothing.
    filter: effectCssFilter(activeClipEffects)
  };
  const blackOverlayStyle: CSSProperties | undefined = previewState === null || previewState.blackOpacity === 0 ? undefined : {
    background: '#000',
    inset: 0,
    opacity: previewState.blackOpacity,
    pointerEvents: 'none',
    position: 'absolute',
    zIndex: 2
  };

  const setMediaElement = useCallback((element: ProgramMonitorMediaElement | null): void => {
    if (mediaRef.current === element) return;
    playbackRequestRevisionRef.current += 1;
    mediaRef.current = element;
  }, []);

  useEffect(() => {
    setPreviewLoadState(programMonitorPreviewLoadState({ type: 'loading' }));
    setReadyAttemptId(0);
    setReadyAssetId(null);
    if (assetId === null || projectId === null) return;

    const attempt: PreviewRequestAttempt = {
      completed: false,
      id: nextPreviewAttemptIdRef.current + 1,
      timeoutId: null
    };
    nextPreviewAttemptIdRef.current = attempt.id;
    currentPreviewAttemptRef.current = attempt;

    const reportRequestFailure = (): void => {
      if (currentPreviewAttemptRef.current !== attempt || attempt.completed) return;
      attempt.completed = true;
      clearPreviewRequestTimeout(attempt);
      currentPreviewAttemptRef.current = null;
      setReadyAssetId(null);
      setPreviewLoadState(programMonitorPreviewLoadState({ type: 'error' }));
    };

    attempt.timeoutId = window.setTimeout(reportRequestFailure, PREVIEW_REQUEST_TIMEOUT_MS);
    void window.videoTool.getAssetPlaybackUrl({ projectId, assetId }).then((response) => {
      if (currentPreviewAttemptRef.current !== attempt || attempt.completed) return;
      if (!response.ok) {
        reportRequestFailure();
        return;
      }
      attempt.completed = true;
      clearPreviewRequestTimeout(attempt);
      setReadyAttemptId(attempt.id);
      setReadyAssetId(assetId);
      setPreviewLoadState(programMonitorPreviewLoadState({ type: 'ready', url: response.value.url }));
    }, reportRequestFailure);

    return () => {
      attempt.completed = true;
      clearPreviewRequestTimeout(attempt);
      if (currentPreviewAttemptRef.current === attempt) currentPreviewAttemptRef.current = null;
    };
  }, [assetId, previewRetryRevision, projectId]);

  const reportMediaFailure = useCallback((attemptId: number): void => {
    const attempt = currentPreviewAttemptRef.current;
    if (attempt === null || attempt.id !== attemptId) return;
    currentPreviewAttemptRef.current = null;
    setReadyAssetId(null);
    setPreviewLoadState(programMonitorPreviewLoadState({ type: 'error' }));
    editor.setIsPlaying(false);
  }, [editor.setIsPlaying]);

  const handleMediaEnded = useCallback((event: SyntheticEvent<ProgramMonitorMediaElement>): void => {
    if (mediaRef.current !== event.currentTarget) return;
    playbackRequestRevisionRef.current += 1;
    editor.setIsPlaying(false);
  }, [editor.setIsPlaying]);

  useEffect(() => {
    syncTimelineMediaTime(mediaRef.current, mediaSourceTimeMs);
  }, [editor.playheadMs, mediaSourceTimeMs, readyAttemptId]);

  useEffect(() => {
    syncTimelineMediaVolume({ media: mediaRef.current, volume: mediaVolume });
  }, [mediaVolume, readyAttemptId]);

  useEffect(() => {
    const media = mediaRef.current;
    const requestRevision = playbackRequestRevisionRef.current + 1;
    playbackRequestRevisionRef.current = requestRevision;

    syncTimelineMediaPlayback({
      media,
      shouldPlay: editor.isPlaying && readyPreviewIsActivePlaybackClip,
      onPlayRejected: () => {
        if (mediaRef.current !== media || playbackRequestRevisionRef.current !== requestRevision) return;
        editor.setIsPlaying(false);
      }
    });
  }, [editor.isPlaying, editor.setIsPlaying, readyPreviewIsActivePlaybackClip, readyAttemptId]);

  const retryPreview = (): void => {
    if (asset === null || project === null || previewLoadState.status !== 'error') return;
    setPreviewLoadState(programMonitorPreviewLoadState({ type: 'loading' }));
    setReadyAssetId(null);
    setPreviewRetryRevision((current) => current + 1);
  };

  useEffect(() => {
    const element = frameRef.current;
    if (element === null) return;
    const updateFrameSize = (width: number, height: number): void => {
      if (width > 0 && height > 0) {
        setFrameSize(current => current.width === width && current.height === height ? current : { width, height });
      }
    };
    const observer = new ResizeObserver(([entry]) => {
      if (entry) updateFrameSize(entry.contentRect.width, entry.contentRect.height);
    });
    let frame = 0;
    const onVisibilityChange = (): void => {
      cancelAnimationFrame(frame);
      if (document.visibilityState !== 'visible') return;
      frame = requestAnimationFrame(() => {
        const rect = element.getBoundingClientRect();
        updateFrameSize(rect.width, rect.height);
      });
    };
    observer.observe(element);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, []);

  const visibleTitles = titlesAt(editor.project?.timeline.titles, editor.playheadMs);
  const titleFonts = useTitleFontFaces(visibleTitles);
  const [framePreference, setFramePreference] = useState(DEFAULT_EXPORT_FRAME);
  const frameDefault = editor.project?.editVersion?.kind === 'shorts' ? 'portrait' : DEFAULT_EXPORT_FRAME;
  useEffect(() => {
    const projectId = editor.project?.id;
    setFramePreference(projectId === undefined ? DEFAULT_EXPORT_FRAME : readExportFramePreference(projectId, frameDefault));
    const onFrameChange = (event: Event): void => {
      const detail = (event as CustomEvent<{ readonly projectId: string }>).detail;
      if (projectId !== undefined && detail?.projectId === projectId) {
        setFramePreference(readExportFramePreference(projectId, frameDefault));
      }
    };
    window.addEventListener(EXPORT_FRAME_CHANGE_EVENT, onFrameChange);
    return () => window.removeEventListener(EXPORT_FRAME_CHANGE_EVENT, onFrameChange);
  }, [editor.project?.id, frameDefault]);
  const titleReferenceFrame = useMemo(
    () => editor.project === null
      ? null
      : outputFrameFor({ timeline: editor.project.timeline, assets: editor.project.assets, preference: framePreference }),
    [editor.project, framePreference]
  );

  let preview: ReactElement;
  if (asset === null || project === null) {
    preview = <div className="preview-frame__empty">{t('Select an asset or place the playhead over a video clip.')}</div>;
  } else {
    switch (previewLoadState.status) {
      case 'loading':
        preview = <div className="preview-frame__empty">{t('Preparing local preview.')}</div>;
        break;
      case 'error':
        preview = (
          <div className="preview-frame__empty" role="alert">
            <p>{previewLoadState.message}</p>
            <button className="button" type="button" onClick={retryPreview}>{t('Retry preview')}</button>
          </div>
        );
        break;
      case 'ready': {
        if (readyAssetId !== asset.id) {
          preview = <div className="preview-frame__empty">{t('Preparing local preview.')}</div>;
          break;
        }

        const onMediaFailure = (event: SyntheticEvent<ProgramMonitorMediaElement>): void => {
          if (mediaRef.current !== event.currentTarget) return;
          reportMediaFailure(readyAttemptId);
        };
        const mediaLabel = `${asset.kind === 'video' ? 'Video' : asset.kind === 'image' ? 'Image' : 'Audio'} preview: ${asset.displayName}`;
        if (asset.kind === 'video') {
          preview = <video muted={previewMuted} ref={setMediaElement} key={readyAttemptId} src={previewLoadState.url} aria-label={mediaLabel} controls={false} playsInline style={activeVideoStyle} onAbort={onMediaFailure} onEnded={handleMediaEnded} onError={onMediaFailure} />;
        } else if (asset.kind === 'image') {
          preview = <img key={readyAttemptId} src={previewLoadState.url} alt={mediaLabel} style={activeVideoStyle} onError={() => reportMediaFailure(readyAttemptId)} />;
        } else {
          preview = (
            <div className="preview-frame__empty">
              <span>{mediaLabel}</span>
              <audio muted={previewMuted} ref={setMediaElement} key={readyAttemptId} src={previewLoadState.url} aria-label={mediaLabel} controls={false} onAbort={onMediaFailure} onEnded={handleMediaEnded} onError={onMediaFailure} />
            </div>
          );
        }
        break;
      }
    }
  }

  return (
    <section className="program-monitor clip-controls" data-review-mode={reviewMode} aria-labelledby="program-monitor-title">
      <h2 id="program-monitor-title" className="visually-hidden">{t('Program Monitor')}</h2>
      {projectId !== null && audioLayers.map(layer => (
        <ProgramMonitorAudio key={JSON.stringify([projectId, layer.trackId, layer.clip.id, layer.asset?.id])}
          projectId={projectId} layer={layer} playing={editor.isPlaying} muted={previewMuted} />
      ))}

      <div className="monitor-container">
        <div className="program-monitor__picture">
          <div
            ref={frameRef}
            className="editor-preview-frame"
            role="group"
            aria-label="Selected asset and active clip preview"
            style={{ '--program-frame-ratio': titleReferenceFrame === null ? 16 / 9 : titleReferenceFrame.width / titleReferenceFrame.height } as CSSProperties}
          >
            {preview}
            {blackOverlayStyle === undefined ? null : <div aria-hidden="true" style={blackOverlayStyle} />}
            {/*
              Titles, over the picture and under the safe margins — the margins
              exist to be checked against the words, so they have to stay on top.
            */}
            {titleFonts.error && <span role="alert">{titleFonts.error}</span>}
            {visibleTitles.length > 0 && titleFonts.ready && (
              <div className="preview-titles" aria-label="Titles at the playhead">
                {visibleTitles.map((title) => {
                  const layout = titlePreviewLayout(title, frameSize, titleReferenceFrame ?? undefined, titleFonts.fonts);
                  const titleStyle = resolvedTitleStyle(title);
                  const background = titleStyle.backgroundOpacity <= 0
                    ? 'transparent'
                    : `${titleStyle.backgroundColor}${Math.round(titleStyle.backgroundOpacity * 255).toString(16).padStart(2, '0')}`;
                  return (
                    <span
                      key={title.id}
                      className="preview-title"
                      style={{
                        color: title.color,
                        fontSize: `${layout.fontSizePx}px`,
                        lineHeight: layout.lineHeight,
                        whiteSpace: 'pre',
                        width: layout.blockWidthPx === undefined ? undefined : `${layout.blockWidthPx}px`,
                        boxSizing: layout.blockWidthPx === undefined ? undefined : 'content-box',
                        fontWeight: titleStyle.fontWeight === 'bold' ? 700 : 400,
                        fontFamily: `"${titleFontCssFamily(titleStyle.fontFamily ?? 'sans')}"`,
                        fontSynthesis: 'none',
                        textShadow: titleStyle.shadow && titleStyle.shadow.opacity > 0
                          ? `${titleStyle.shadow.offsetX * layout.fontSizePx / title.sizePx}px ${titleStyle.shadow.offsetY * layout.fontSizePx / title.sizePx}px 0 ${titleShadowColor(titleStyle.shadow)}` : undefined,
                        backgroundColor: background,
                        padding: `${layout.paddingPx}px`,
                        WebkitTextStroke: layout.outlineWidthPx > 0 ? `${layout.outlineWidthPx}px ${titleStyle.outlineColor}` : undefined,
                        paintOrder: 'stroke fill',
                        transform: `translate(${layout.offsetXPx}px, ${layout.offsetYPx}px)`
                      }}
                    >
                      {layout.text}
                    </span>
                  );
                })}
              </div>
            )}
            {!reviewMode && showSafeMargins && (
              <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 5 }}>
                {/* Action Safe (90%) */}
                <div style={{ position: 'absolute', inset: '5%', border: '1px dashed rgba(6, 182, 212, 0.4)' }} />
                {/* Title Safe (80%) */}
                <div style={{ position: 'absolute', inset: '10%', border: '1px dashed rgba(99, 102, 241, 0.4)' }} />
                {/* Center Crosshair */}
                <div style={{ position: 'absolute', top: '50%', left: '25%', right: '25%', height: '1px', background: 'var(--color-line-strong)', transform: 'translateY(-50%)' }} />
                <div style={{ position: 'absolute', left: '50%', top: '25%', bottom: '25%', width: '1px', background: 'var(--color-line-strong)', transform: 'translateX(-50%)' }} />
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="monitor-controls">
        {reviewMode ? (
          <ReviewPlaybackTransport positionMs={editor.playheadMs} durationMs={durationMs} playing={editor.isPlaying} disabled={project === null || durationMs <= 0}
            seekDisabled={editor.isBusy} onSeek={editor.setPlayheadMs} onToggle={() => editor.setIsPlaying(!editor.isPlaying)} muted={previewMuted} onMute={() => setPreviewMuted(value => !value)} />
        ) : (
          <div className="program-monitor__transport">
            <PlaybackTransport positionMs={editor.playheadMs} durationMs={durationMs} playing={editor.isPlaying} disabled={project === null || durationMs <= 0}
              onSeek={editor.setPlayheadMs} onToggle={() => editor.setIsPlaying(!editor.isPlaying)} muted={previewMuted} onMute={() => setPreviewMuted(value => !value)} />
          </div>
        )}

        {/* Right: view options */}
        <div className="program-monitor__view-options">
          {/* Safe Margins Button */}
          <button
            type="button"
            aria-label="Toggle broadcast safe margins guide"
            aria-pressed={showSafeMargins}
            onClick={() => setShowSafeMargins(!showSafeMargins)}
            style={{
              background: showSafeMargins ? 'var(--surface-control-selected)' : 'transparent',
              border: 'none',
              color: showSafeMargins ? 'var(--color-primary)' : 'var(--text-weak)',
              fontSize: 'var(--text-micro)',
              padding: '2px 8px',
              borderRadius: 'var(--radius-xs)',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              height: '22px',
              transition: 'background var(--transition-fast), color var(--transition-fast)'
            }}
            title="Toggle Broadcast Safe Margins Guide"
          >
            Grid
          </button>
          {/* Zoom/Fit Selector */}
          <select
            value={scale}
            onChange={(e) => setScale(e.target.value)}
            aria-label="Preview scale"
            style={{
              background: 'transparent',
              border: 'none',
              color: 'var(--text-weak)',
              fontSize: 'var(--text-micro)',
              padding: '2px 2px',
              borderRadius: 'var(--radius-xs)',
              cursor: 'pointer'
            }}
          >
            <option value="Fit">{t('Fit')}</option>
            <option value="50%">50%</option>
            <option value="100%">100%</option>
          </select>

          {/* Quality Selector */}
          <select
            value={resolution}
            onChange={(e) => setResolution(e.target.value)}
            aria-label="Preview playback quality"
            style={{
              background: 'transparent',
              border: 'none',
              color: 'var(--text-weak)',
              fontSize: 'var(--text-micro)',
              padding: '2px 2px',
              borderRadius: 'var(--radius-xs)',
              cursor: 'pointer'
            }}
          >
            <option value="Full">{t('Full')}</option>
            <option value="1/2">1/2</option>
            <option value="1/4">1/4</option>
          </select>
          {exportControl}
        </div>
      </div>
    </section>
  );
}

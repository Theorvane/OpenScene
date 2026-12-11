import { fadeDurations } from './clipFades';
import { buildFfmpegClipMotionExprs, buildFfmpegEasingExpr, ffmpegAudioFadeCurve, type FfmpegClipMotionExprs } from './clipMotion';
/**
 * Builds the FFmpeg argument list for a timeline. Pure — it returns args and
 * never runs anything, which is why it belongs in shared: the desktop hands the
 * result to a spawned binary, and a phone can hand the same result to an FFmpeg
 * binding without the composition logic being written twice.
 */
import { layoutCaptionText } from './captionTextLayout';
import { createFontTextMeasurer } from './fontGlyphCoverage';
import { timelineDurationMs } from './timelineLogic';
import { clipColour, isGraded } from './clipColour';
import { clipDurationMs, clipSourceSpanMs, clipSpeed, clipTimelineEndMs } from './timelineClipGeometry';
import type {
  AudioTimelineTrack,
  PersistedTimelineClip,
  TimelineDocument,
  TimelineTitle,
  TransitionDescriptor
} from './timelineTypes';
import { resolvedTitleStyle, titleOutputPosition } from './captionStyle';
import type { TitleFontKey } from './titleTypography';
import { DEFAULT_METADATA_PRIVACY_MODE, ffmpegMetadataPrivacyArgs, type MetadataPrivacyMode } from './metadataPrivacy';

export type CompileFfmpegTimelineInput = {
  readonly timeline: TimelineDocument;
  readonly assetPaths: ReadonlyMap<string, string>;
  /**
   * Which assets are stills, by id.
   *
   * A still has no timeline of its own: opened the way a movie is opened it
   * yields a single frame, and the overlay it feeds runs for that one frame
   * instead of the length of its clip. `-loop 1 -t` is FFmpeg's way of saying
   * "hold this". Absent means nothing is a still, which is what every project
   * written before stills existed means.
   */
  readonly stillAssetIds?: ReadonlySet<string>;
  /**
   * Ids of assets that carry an audio stream.
   *
   * A video clip's own sound is part of the clip and is placed like any other
   * audio — but only where there is some. `[i:a:0]` on a source without an audio
   * stream fails the whole graph, and a still never has one, so a clip whose
   * asset is not named here contributes picture only.
   *
   * Absent means none, which is what every export before this did: a cut came
   * out silent unless somebody had separately placed an audio clip.
   */
  readonly audibleAssetIds?: ReadonlySet<string>;
  /**
   * A font file for `drawtext`, which cannot draw without one.
   *
   * The desktop renders with whichever FFmpeg the user has, so neither the
   * filter nor a font is guaranteed. Absent with titles present is refused by
   * name rather than discovered as a failed export.
   */
  readonly titleFontPath?: string;
  /** Required when at least one styled title requests bold. */
  readonly titleBoldFontPath?: string;
  readonly titleFontPaths?: ReadonlyMap<TitleFontKey, string>;
  readonly titleFontBytes?: ReadonlyMap<TitleFontKey, Uint8Array>;
  readonly outputPath: string;
  readonly width: number;
  readonly height: number;
  readonly frameRate: number;
  /** Output-only container metadata policy; source files are never modified. */
  readonly metadataPrivacyMode?: MetadataPrivacyMode;
};

export type CompiledFfmpegTimeline = {
  readonly args: readonly string[];
  readonly durationMs: number;
  /**
   * Whether this graph carries any sound at all.
   *
   * Reported rather than inferred later: only the compiler knows whether
   * anything survived to `[audio-out]`, and the file is checked afterwards
   * against what was actually asked for.
   */
  readonly hasSound: boolean;
};

export class FfmpegTimelineError extends Error {
  override readonly name = 'FfmpegTimelineError';
}

function seconds(milliseconds: number): string {
  return Number((milliseconds / 1_000).toFixed(6)).toString();
}

function findClip(timeline: TimelineDocument, clipId: string): PersistedTimelineClip | null {
  for (const track of timeline.tracks) {
    const clip = track.clips.find((candidate) => candidate.id === clipId);
    if (clip !== undefined) return clip;
  }
  return null;
}

function requireAssetPath(assetPaths: ReadonlyMap<string, string>, assetId: string): string {
  const path = assetPaths.get(assetId);
  if (path === undefined || path.includes('\0')) {
    throw new FfmpegTimelineError(`Timeline asset ${assetId} is unavailable.`);
  }
  return path;
}

/**
 * The grade, as `eq`, or nothing at all.
 *
 * Omitted entirely when the clip is neutral: an `eq` that changes nothing still
 * costs a pass over every frame, and a graph that reads the same as it did
 * before colour existed is easier to compare against an older export.
 */
function colourFilter(clip: PersistedTimelineClip): readonly string[] {
  if (!isGraded(clip.effects)) return [];
  const colour = clipColour(clip.effects);
  return [
    `eq=brightness=${colour.brightness}:contrast=${colour.contrast}:saturation=${colour.saturation}`,
    ...(colour.hue === 0 ? [] : [`hue=h=${colour.hue}`])
  ];
}

function videoAlphaFadeFilter(direction: 'in' | 'out', startMs: number, durationMs: number, easing: PersistedTimelineClip['effects']['easing']): string | null {
  const durSec = seconds(durationMs);
  if (durationMs <= 0 || durSec === '0') return null;
  const startSec = seconds(startMs);
  if (!easing || easing === 'linear') {
    return `fade=t=${direction}:st=${startSec}:d=${durSec}:alpha=1`;
  }
  const endSec = seconds(startMs + durationMs);
  const progress = direction === 'in' ? `(T-${startSec})/${durSec}` : `(${endSec}-T)/${durSec}`;
  const eased = buildFfmpegEasingExpr(progress, easing);
  const enable = direction === 'in' ? `lte(t,${endSec})` : `gte(t,${startSec})`;
  return `geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='alpha(X,Y)*${eased}':enable='${enable}'`;
}

function clipFadeFilters(clip: PersistedTimelineClip, audio: boolean, popFadeInMs = 0, popFadeOutMs = 0): readonly string[] {
  const duration = clipDurationMs(clip);
  const windows = fadeDurations(duration, clip.effects);
  const offset = audio ? 0 : clip.timelineStartMs;
  const filters: string[] = [];
  if (audio) {
    const audioCurve = ffmpegAudioFadeCurve(clip.effects.easing);
    const curve = audioCurve ? `:curve=${audioCurve}` : '';
    const fadeInSec = seconds(windows.fadeInMs);
    const fadeOutSec = seconds(windows.fadeOutMs);
    if (windows.fadeInMs > 0 && fadeInSec !== '0') {
      filters.push(`afade=t=in:st=${seconds(offset)}:d=${fadeInSec}${curve}`);
    }
    if (windows.fadeOutMs > 0 && fadeOutSec !== '0') {
      filters.push(`afade=t=out:st=${seconds(offset + duration - windows.fadeOutMs)}:d=${fadeOutSec}${curve}`);
    }
    return filters;
  }
  const easing = clip.effects.easing;
  const fadeIn = videoAlphaFadeFilter('in', offset, windows.fadeInMs, easing);
  if (fadeIn) filters.push(fadeIn);
  const fadeOut = videoAlphaFadeFilter('out', offset + duration - windows.fadeOutMs, windows.fadeOutMs, easing);
  if (fadeOut) filters.push(fadeOut);
  const popIn = videoAlphaFadeFilter('in', offset, popFadeInMs, easing);
  if (popIn) filters.push(popIn);
  const popOut = videoAlphaFadeFilter('out', offset + duration - popFadeOutMs, popFadeOutMs, easing);
  if (popOut) filters.push(popOut);
  return filters;
}

function videoFilter(
  clip: PersistedTimelineClip,
  inputIndex: number,
  outputLabel: string,
  fades: readonly string[] = [],
  motion: FfmpegClipMotionExprs = { scaleExpr: null, offsetXExpr: null, offsetYExpr: null, popFadeInMs: 0, popFadeOutMs: 0 }
): string {
  const start = seconds(clip.sourceStartMs);
  const end = seconds(clip.sourceEndMs);
  const offset = seconds(clip.timelineStartMs);
  const speed = clipSpeed(clip);
  const rotation = Number((clip.effects.rotation * Math.PI / 180).toFixed(8));
  const staticScaleFilter = motion.scaleExpr
    ? null
    : `scale=w='iw*${clip.effects.scale}':h='ih*${clip.effects.scale}'`;
  const dynamicScaleFilter = motion.scaleExpr
    ? `scale=w='max(2,trunc(iw*(${motion.scaleExpr})/2)*2)':h='max(2,trunc(ih*(${motion.scaleExpr})/2)*2)':eval=frame`
    : null;
  return [
    `[${inputIndex}:v:0]trim=start=${start}:end=${end}`,
    // Retimed before it is offset, so the clip lands where the timeline says
    // rather than where its original length would have put it.
    `setpts=(PTS-STARTPTS)/${speed}+${offset}/TB`,
    ...(staticScaleFilter ? [staticScaleFilter] : []),
    'format=rgba',
    ...(clip.effects.blur ? [`gblur=sigma=${clip.effects.blur}:planes=7`, 'format=rgba'] : []),
    `rotate=${rotation}:fillcolor=black@0`,
    // Colour before compositing, so the grade applies to the picture rather
    // than to the picture already faded against black — a clip at 50% opacity
    // and +0.2 brightness is a brightened clip that is then faded, which is the
    // order every editor means and the order the other renderers use.
    ...colourFilter(clip),
    // The transition ramps come after the clip's own opacity, so they scale it
    // rather than replace it: a clip held at 50% still dips to nothing.
    `colorchannelmixer=aa=${clip.effects.opacity}`,
    ...clipFadeFilters(clip, false, motion.popFadeInMs, motion.popFadeOutMs),
    ...fades,
    // Dynamic frame-evaluated scaling runs last so upstream filters (rotate, eq, fade)
    // keep a constant frame size while overlay handles per-frame overlay_w/overlay_h.
    ...(dynamicScaleFilter ? [dynamicScaleFilter] : [])
  ].join(',') + `[${outputLabel}]`;
}

/**
 * A video clip's own sound, which has no track fader behind it.
 *
 * An audio track carries a mix — gain, pan, mute — and a video track does not,
 * so the clip's own volume is the whole story. Written as its own function
 * rather than a null-check inside the other, because "there is no mix" is a
 * different fact from "the mix is neutral".
 */
function clipOnlyGain(clip: PersistedTimelineClip): number {
  return Number(clip.effects.volume.toFixed(8));
}

/**
 * `atempo`, chained, because one of them only spans half to double.
 *
 * FFmpeg's tempo filter refuses anything outside 0.5–2.0, and the honest way to
 * reach a quarter or four times is to apply it more than once — 4× is two
 * doublings. Written as a list so a rate inside the range still costs exactly
 * one filter.
 */
function tempoFilters(speed: number): readonly string[] {
  if (speed === 1) return [];
  const filters: string[] = [];
  let remaining = speed;
  while (remaining > 2) {
    filters.push('atempo=2');
    remaining /= 2;
  }
  while (remaining < 0.5) {
    filters.push('atempo=0.5');
    remaining *= 2;
  }
  filters.push(`atempo=${Number(remaining.toFixed(6))}`);
  return filters;
}

function videoAudioFilter(clip: PersistedTimelineClip, inputIndex: number, outputLabel: string): string {
  return [
    `[${inputIndex}:a:0]atrim=start=${seconds(clip.sourceStartMs)}:end=${seconds(clip.sourceEndMs)}`,
    'asetpts=PTS-STARTPTS',
    // Sound follows the picture. A clip at 2× whose audio still runs at 1× is a
    // sync bug that reads as a broken export.
    ...tempoFilters(clipSpeed(clip)),
    // Some decoders/tempo filters emit missing or non-monotonic timestamps.
    // Rebuild from the output sample count before adding timeline silence.
    'asetpts=N/SR/TB',
    `volume=${clipOnlyGain(clip)}`,
    ...clipFadeFilters(clip, true),
    'aformat=channel_layouts=stereo',
    `adelay=${clip.timelineStartMs}:all=1[${outputLabel}]`
  ].join(',');
}

/**
 * The alpha ramps a transition puts on the clips either side of a cut.
 *
 * Timed the way the program monitor times them: the window is the cut plus and
 * minus half the duration, the outgoing clip fades to nothing over the first
 * half, and the incoming clip arrives over the second. The base layer is black,
 * so what a viewer sees is a dip through black — which is what adjacent clips
 * can honestly do. They do not overlap on the timeline (the rules refuse it), so
 * there is no instant where both have a picture to dissolve between.
 *
 * `fade` rather than `colorchannelmixer`, because the mixer takes a constant and
 * a transition is the one thing here that is not one. The timestamps are
 * timeline time: `setpts` has already offset the clip by then.
 */
function transitionFades(clip: PersistedTimelineClip, transitions: readonly TransitionDescriptor[]): readonly string[] {
  const fades: string[] = [];
  for (const transition of transitions) {
    // A dip to black is drawn as its own layer over the finished picture, the
    // way the preview draws it — the clips keep their own opacity.
    if (transition.type === 'dipToBlack') continue;
    const halfMs = transition.durationMs / 2;
    if (halfMs <= 0) continue;
    if (transition.fromClipId === clip.id) {
      // The clip's end on the *timeline*: a retimed clip finishes earlier than
      // its source span would suggest, and a fade timed from the wrong end runs
      // after the picture has already gone.
      const startMs = clipTimelineEndMs(clip) - halfMs;
      fades.push(`fade=t=out:st=${seconds(startMs)}:d=${seconds(halfMs)}:alpha=1`);
    }
    if (transition.toClipId === clip.id) {
      fades.push(`fade=t=in:st=${seconds(clip.timelineStartMs)}:d=${seconds(halfMs)}:alpha=1`);
    }
  }
  return fades;
}

/**
 * A dip to black, as a black layer that arrives and leaves.
 *
 * Over everything rather than inside one clip: the preview draws it as a scrim
 * across the whole frame, so a second video track underneath dips too. Matching
 * that matters more than the fact that a per-clip fade would have been shorter
 * to write — an export that disagrees with the preview is the bug this whole
 * change exists to fix.
 */
function dipToBlackFilters(
  transition: TransitionDescriptor,
  cutMs: number,
  input: { readonly width: number; readonly height: number; readonly frameRate: number },
  inputLabel: string,
  sourceLabel: string,
  outputLabel: string
): readonly string[] {
  const halfMs = transition.durationMs / 2;
  const startMs = cutMs - halfMs;
  return [
    [
      `color=c=black:s=${input.width}x${input.height}:r=${input.frameRate}:d=${seconds(transition.durationMs)}`,
      'format=rgba',
      `fade=t=in:st=0:d=${seconds(halfMs)}:alpha=1`,
      `fade=t=out:st=${seconds(halfMs)}:d=${seconds(halfMs)}:alpha=1`,
      `setpts=PTS-STARTPTS+${seconds(startMs)}/TB[${sourceLabel}]`
    ].join(','),
    `[${inputLabel}][${sourceLabel}]overlay=x=0:y=0:enable='between(t,${seconds(startMs)},${seconds(cutMs + halfMs)})':eof_action=pass[${outputLabel}]`
  ];
}

/**
 * Escape an unquoted drawtext option through both FFmpeg parsers: option values
 * first, then filtergraph syntax. spawn uses shell:false, so no shell layer is
 * involved. The caller disables drawtext expansion to keep percent text literal.
 */
export function escapeDrawtext(text: string): string {
  const option = text.replace(/\n/g, ' ').replace(/[\\':\s]/g, character => `\\${character}`);
  return option.replace(/[\\'\[\],;]/g, character => `\\${character}`);
}

function titleFilter(
  title: TimelineTitle,
  fontPath: string,
  boldFontPath: string | undefined,
  frame: { readonly width: number; readonly height: number },
  inputLabel: string,
  outputLabel: string,
  lineOffsetY = 0
): string {
  // Centred, then offset — the same convention `overlay` uses for a clip, so a
  // number means the same distance wherever it is applied.
  const position = titleOutputPosition(title, frame);
  const style = resolvedTitleStyle(title);
  const selectedFontPath = style.fontWeight === 'bold' ? (boldFontPath ?? fontPath) : fontPath;
  const x = `(w-text_w)/2+${Math.round(position.x)}`;
  const y = `(h-text_h)/2+${Math.round(position.y + lineOffsetY)}`;
  return [
    `[${inputLabel}]drawtext=fontfile='${selectedFontPath}'`,
    `text=${escapeDrawtext(title.text)}`,
    'expansion=none',
    `fontsize=${Math.round(title.sizePx)}`,
    `fontcolor=${title.color}`,
    ...(style.shadow && style.shadow.opacity > 0 ? [
      `shadowcolor=${style.shadow.color}@${style.shadow.opacity}`,
      `shadowx=${Math.round(style.shadow.offsetX)}`,
      `shadowy=${Math.round(style.shadow.offsetY)}`
    ] : []),
    `borderw=${Math.round(style.outlineWidthPx)}`,
    `bordercolor=${style.outlineColor}`,
    `box=${style.backgroundOpacity > 0 ? 1 : 0}`,
    `boxcolor=${style.backgroundColor}@${Number(style.backgroundOpacity.toFixed(3))}`,
    `boxborderw=${Math.round(style.paddingPx)}`,
    `x=${x}`,
    `y=${y}`,
    `enable='between(t,${seconds(title.timelineStartMs)},${seconds(title.timelineEndMs)})'[${outputLabel}]`
  ].join(':');
}

function trackGain(track: AudioTimelineTrack, clip: PersistedTimelineClip): number {
  if (track.mix.muted) {
    return 0;
  }
  return Number((clip.effects.volume * 10 ** (track.mix.gainDb / 20)).toFixed(8));
}

function audioFilter(track: AudioTimelineTrack, clip: PersistedTimelineClip, inputIndex: number, outputLabel: string): string {
  const pan = track.mix.pan;
  const left = Number((pan > 0 ? 1 - pan : 1).toFixed(8));
  const right = Number((pan < 0 ? 1 + pan : 1).toFixed(8));
  return [
    `[${inputIndex}:a:0]atrim=start=${seconds(clip.sourceStartMs)}:end=${seconds(clip.sourceEndMs)}`,
    'asetpts=PTS-STARTPTS',
    ...tempoFilters(clipSpeed(clip)),
    'asetpts=N/SR/TB',
    `volume=${trackGain(track, clip)}`,
    ...clipFadeFilters(clip, true),
    'aformat=channel_layouts=stereo',
    `pan=stereo|c0=${left}*c0|c1=${right}*c1`,
    `adelay=${clip.timelineStartMs}:all=1[${outputLabel}]`
  ].join(',');
}

export function compileFfmpegTimeline(input: CompileFfmpegTimelineInput): CompiledFfmpegTimeline {
  const durationMs = timelineDurationMs(input.timeline);
  if (durationMs <= 0) {
    throw new FfmpegTimelineError('Timeline has no media to export.');
  }

  const args: string[] = [
    '-hide_banner', '-nostdin', '-n',
    '-protocol_whitelist', 'file,pipe',
    '-progress', 'pipe:1', '-nostats'
  ];
  const filters: string[] = [];
  const videoClips: Array<{ readonly clip: PersistedTimelineClip; readonly inputIndex: number }> = [];
  const audioClips: Array<{ readonly track: AudioTimelineTrack; readonly clip: PersistedTimelineClip; readonly inputIndex: number }> = [];
  /** Video clips that carry sound of their own; see `audibleAssetIds`. */
  const videoAudioClips: Array<{ readonly clip: PersistedTimelineClip; readonly inputIndex: number }> = [];
  let inputIndex = 0;
  // Inputs are declared in timeline order so -i indexes stay stable and
  // predictable; layer order is decided separately, below.
  const videoLayers: Array<Array<{ readonly clip: PersistedTimelineClip; readonly inputIndex: number }>> = [];
  for (const track of input.timeline.tracks) {
    const layer: Array<{ readonly clip: PersistedTimelineClip; readonly inputIndex: number }> = [];
    for (const clip of track.clips) {
      // The hold has to cover the clip, and the clip cannot run past its source
      // — which for a still is the hold itself — so the two are the same number.
      if (input.stillAssetIds?.has(clip.assetId) === true) {
        // The *source* span, not the timeline length: the frames are trimmed
        // and then retimed, so a still played at 2× still needs the material
        // the trim asks for before `setpts` compresses it.
        args.push('-loop', '1', '-t', seconds(clipSourceSpanMs(clip)));
      }
      args.push('-i', requireAssetPath(input.assetPaths, clip.assetId));
      if (track.kind === 'video') {
        if (clip.effects.opacity > 0 && clip.effects.scale > 0) {
          layer.push({ clip, inputIndex });
        }
        // Sound is placed whatever the picture is doing: a clip faded to nothing
        // still carries its voice, which is how a cutaway works.
        if (input.audibleAssetIds?.has(clip.assetId) === true && clip.effects.volume > 0) {
          videoAudioClips.push({ clip, inputIndex });
        }
      } else {
        audioClips.push({ track, clip, inputIndex });
      }
      inputIndex += 1;
    }
    if (track.kind === 'video') videoLayers.push(layer);
  }

  // tracks[0] is the top row in the timeline, and every NLE treats the higher
  // track as the higher layer. FFmpeg stacks each overlay on top of the last, so
  // the rows are composited bottom-first to put the top row on top. Building the
  // chain in array order — as this did — silently inverts the layers, which is
  // invisible with one video track and wrong with two.
  for (const layer of [...videoLayers].reverse()) {
    videoClips.push(...layer);
  }

  filters.push(`color=c=black:s=${input.width}x${input.height}:r=${input.frameRate}:d=${seconds(durationMs)}[video-base]`);
  let currentVideoLabel = 'video-base';
  videoClips.forEach(({ clip, inputIndex: clipInputIndex }, index) => {
    const clipLabel = `video-clip-${index}`;
    const nextLabel = `video-layer-${index}`;
    const motion = buildFfmpegClipMotionExprs(clip, input.width, input.height);
    filters.push(videoFilter(clip, clipInputIndex, clipLabel, transitionFades(clip, input.timeline.transitions), motion));
    // Timeline end, which at anything but 1× is not the source span.
    const endMs = clipTimelineEndMs(clip);
    const x = motion.offsetXExpr
      ? `(main_w-overlay_w)/2+${clip.effects.positionX}+(${motion.offsetXExpr})`
      : `(main_w-overlay_w)/2+${clip.effects.positionX}`;
    const y = motion.offsetYExpr
      ? `(main_h-overlay_h)/2+${clip.effects.positionY}+(${motion.offsetYExpr})`
      : `(main_h-overlay_h)/2+${clip.effects.positionY}`;
    filters.push(`[${currentVideoLabel}][${clipLabel}]overlay=x='${x}':y='${y}':enable='between(t,${seconds(clip.timelineStartMs)},${seconds(endMs)})':eof_action=pass[${nextLabel}]`);
    currentVideoLabel = nextLabel;
  });
  // Dips to black go over the finished picture, in cut order so two of them
  // cannot fight over the same label.
  const dips = input.timeline.transitions.filter((transition) => transition.type === 'dipToBlack');
  dips.forEach((transition, index) => {
    const toClip = findClip(input.timeline, transition.toClipId);
    if (toClip === null) return;
    const nextLabel = `video-dip-${index}`;
    filters.push(
      ...dipToBlackFilters(transition, toClip.timelineStartMs, input, currentVideoLabel, `dip-source-${index}`, nextLabel)
    );
    currentVideoLabel = nextLabel;
  });
  /*
    Titles last, over everything.

    They are drawn after the clip overlays because a title belongs on top of the
    picture rather than in it — a caption under a cutaway is still a caption.
  */
  const titles = input.timeline.titles ?? [];
  if (titles.length > 0) {
    if (!input.titleFontPath && !input.titleFontPaths?.size) {
      throw new FfmpegTimelineError(
        'This timeline has titles, and no font was supplied to draw them with.'
      );
    }
    titles.forEach((title, index) => {
      const next = `title-${index}`;
      const style = resolvedTitleStyle(title);
      const family = style.fontFamily ?? 'sans';
      const font = input.titleFontPaths?.get(`${family}:${style.fontWeight}`)
        ?? (family === 'sans' ? (style.fontWeight === 'bold' ? input.titleBoldFontPath ?? input.titleFontPath : input.titleFontPath) : undefined);
      if (!font) throw new FfmpegTimelineError(`The selected ${family} ${style.fontWeight} title font is unavailable.`);
      const bytes = input.titleFontBytes?.get(`${family}:${style.fontWeight}`);
      const measure = bytes ? createFontTextMeasurer(bytes) : null;
      const layout = layoutCaptionText(title, input, measure ?? ((text, size) => [...text].length * size));
      let lineInput = currentVideoLabel;
      const blockBackground = layout.lines.length > 1 && style.backgroundOpacity > 0;
      if (blockBackground) {
        const position = titleOutputPosition(title, input);
        const width = Math.ceil(layout.blockWidthPx + 2 * style.paddingPx);
        const height = Math.ceil(layout.lines.length * layout.lineHeightPx + 2 * style.paddingPx);
        const background = `${next}-box`;
        filters.push(`[${lineInput}]drawbox=x=(iw-${width})/2+${Math.round(position.x)}:y=(ih-${height})/2+${Math.round(position.y)}:w=${width}:h=${height}:color=${style.backgroundColor}@${Number(style.backgroundOpacity.toFixed(3))}:t=fill:enable='between(t,${seconds(title.timelineStartMs)},${seconds(title.timelineEndMs)})'[${background}]`);
        lineInput = background;
      }
      layout.lines.forEach((line, lineIndex) => {
        const lineOutput = lineIndex === layout.lines.length - 1 ? next : `${next}-line-${lineIndex}`;
        filters.push(titleFilter({ ...title, text: line || ' ', sizePx: layout.fontSizePx, ...(blockBackground ? { style: { ...style, backgroundOpacity: 0 } } : {}) }, font, undefined,
          input, lineInput, lineOutput, (lineIndex - (layout.lines.length - 1) / 2) * layout.lineHeightPx));
        lineInput = lineOutput;
      });
      currentVideoLabel = next;
    });
  }

  filters.push(`[${currentVideoLabel}]format=yuv420p[video-out]`);

  const audioLabels: string[] = [];
  audioClips.forEach(({ track, clip, inputIndex: clipInputIndex }, index) => {
    const label = `audio-clip-${index}`;
    filters.push(audioFilter(track, clip, clipInputIndex, label));
    audioLabels.push(`[${label}]`);
  });
  videoAudioClips.forEach(({ clip, inputIndex: clipInputIndex }, index) => {
    const label = `video-audio-${index}`;
    filters.push(videoAudioFilter(clip, clipInputIndex, label));
    audioLabels.push(`[${label}]`);
  });
  if (audioLabels.length > 0) {
    filters.push(`${audioLabels.join('')}amix=inputs=${audioLabels.length}:duration=longest:normalize=0,asetpts=N/SR/TB[audio-out]`);
  }

  args.push('-filter_complex', filters.join(';'), '-map', '[video-out]');
  if (audioLabels.length > 0) {
    args.push('-map', '[audio-out]', '-c:a', 'aac', '-b:a', '192k');
  } else {
    args.push('-an');
  }
  args.push(
    '-c:v', 'libx264',
    '-preset', 'medium',
    '-crf', '20',
    '-pix_fmt', 'yuv420p',
    ...ffmpegMetadataPrivacyArgs(input.metadataPrivacyMode ?? DEFAULT_METADATA_PRIVACY_MODE),
    '-movflags', '+faststart',
    '-t', seconds(durationMs),
    input.outputPath
  );
  return { args, durationMs, hasSound: audioLabels.length > 0 };
}

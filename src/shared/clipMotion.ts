import { clipDurationMs } from './timelineClipGeometry';
import {
  CLIP_CONTINUOUS_MOTIONS,
  CLIP_EFFECT_EASINGS,
  CLIP_FADE_MAX_MS,
  CLIP_MOTION_PRESETS,
  type ClipContinuousMotion,
  type ClipEffects,
  type ClipMotionPreset,
  type EffectEasing,
  type PersistedTimelineClip
} from './timelineTypes';

export type ClipMotionInput = {
  readonly easing?: EffectEasing | undefined;
  readonly motionIn?: ClipMotionPreset | undefined;
  readonly motionInMs?: number | undefined;
  readonly motionOut?: ClipMotionPreset | undefined;
  readonly motionOutMs?: number | undefined;
  readonly motionPreset?: ClipContinuousMotion | undefined;
};

export type EvaluatedClipMotion = {
  readonly scaleMultiplier: number;
  readonly offsetX: number;
  readonly offsetY: number;
  readonly opacityMultiplier: number;
};

export type FfmpegClipMotionExprs = {
  readonly scaleExpr: string | null;
  readonly offsetXExpr: string | null;
  readonly offsetYExpr: string | null;
  readonly popFadeInMs: number;
  readonly popFadeOutMs: number;
};

const SLIDE_FRACTION = 0.25;
const ZOOM_DELTA = 0.22;
const POP_SCALE_DELTA = 0.15;
const KEN_BURNS_DELTA = 0.12;
const PAN_SCALE = 1.12;
const PAN_FRACTION = 0.05;

export function isEffectEasing(value: unknown): value is EffectEasing {
  return typeof value === 'string' && (CLIP_EFFECT_EASINGS as readonly string[]).includes(value);
}

export function isClipMotionPreset(value: unknown): value is ClipMotionPreset {
  return typeof value === 'string' && (CLIP_MOTION_PRESETS as readonly string[]).includes(value);
}

export function isClipContinuousMotion(value: unknown): value is ClipContinuousMotion {
  return typeof value === 'string' && (CLIP_CONTINUOUS_MOTIONS as readonly string[]).includes(value);
}

export function applyEasing(rawProgress: number, easing: EffectEasing = 'linear'): number {
  const t = Math.max(0, Math.min(1, Number.isFinite(rawProgress) ? rawProgress : 0));
  switch (easing) {
    case 'easeIn':
      return t * t;
    case 'easeOut':
      return 1 - (1 - t) * (1 - t);
    case 'easeInOut':
      return t * t * (3 - 2 * t);
    case 'linear':
    default:
      return t;
  }
}

export function motionDurations(
  durationMs: number,
  effects: ClipMotionInput
): { readonly motionInMs: number; readonly motionOutMs: number } {
  const safeDuration = Number.isFinite(durationMs) ? Math.max(0, durationMs) : 0;
  const bounded = (value: number | undefined): number =>
    typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(CLIP_FADE_MAX_MS, value)) : 0;
  const rawIn = effects.motionIn && effects.motionIn !== 'none' ? bounded(effects.motionInMs) : 0;
  const rawOut = effects.motionOut && effects.motionOut !== 'none' ? bounded(effects.motionOutMs) : 0;
  const total = rawIn + rawOut;
  const factor = total > 0 ? Math.min(1, safeDuration / total) : 1;
  return { motionInMs: rawIn * factor, motionOutMs: rawOut * factor };
}

export function hasActiveClipMotion(effects: Partial<ClipEffects>): boolean {
  const hasIn = Boolean(effects.motionIn && effects.motionIn !== 'none' && (effects.motionInMs ?? 0) > 0);
  const hasOut = Boolean(effects.motionOut && effects.motionOut !== 'none' && (effects.motionOutMs ?? 0) > 0);
  const hasContinuous = Boolean(effects.motionPreset && effects.motionPreset !== 'none');
  return hasIn || hasOut || hasContinuous;
}

export function evaluateClipMotion(
  localMs: number,
  durationMs: number,
  effects: ClipMotionInput,
  frameWidth = 1920,
  frameHeight = 1080
): EvaluatedClipMotion {
  if (durationMs <= 0) {
    return { scaleMultiplier: 1, offsetX: 0, offsetY: 0, opacityMultiplier: 1 };
  }
  const easing = effects.easing ?? 'linear';
  const { motionInMs, motionOutMs } = motionDurations(durationMs, effects);
  const slideX = frameWidth * SLIDE_FRACTION;
  const slideY = frameHeight * SLIDE_FRACTION;
  const panX = frameWidth * PAN_FRACTION;

  let scaleMultiplier = 1;
  let offsetX = 0;
  let offsetY = 0;
  let opacityMultiplier = 1;

  if (motionInMs > 0 && effects.motionIn && effects.motionIn !== 'none') {
    const remaining = 1 - applyEasing(localMs / motionInMs, easing);
    if (remaining > 0) {
      switch (effects.motionIn) {
        case 'slideLeft':
          offsetX += slideX * remaining;
          break;
        case 'slideRight':
          offsetX -= slideX * remaining;
          break;
        case 'slideUp':
          offsetY += slideY * remaining;
          break;
        case 'slideDown':
          offsetY -= slideY * remaining;
          break;
        case 'zoomIn':
          scaleMultiplier *= 1 - ZOOM_DELTA * remaining;
          break;
        case 'zoomOut':
          scaleMultiplier *= 1 + ZOOM_DELTA * remaining;
          break;
        case 'pop':
          scaleMultiplier *= 1 - POP_SCALE_DELTA * remaining;
          opacityMultiplier *= 1 - remaining;
          break;
      }
    }
  }

  if (motionOutMs > 0 && effects.motionOut && effects.motionOut !== 'none') {
    const elapsedOut = localMs - (durationMs - motionOutMs);
    const progressOut = applyEasing(elapsedOut / motionOutMs, easing);
    if (progressOut > 0) {
      switch (effects.motionOut) {
        case 'slideLeft':
          offsetX -= slideX * progressOut;
          break;
        case 'slideRight':
          offsetX += slideX * progressOut;
          break;
        case 'slideUp':
          offsetY -= slideY * progressOut;
          break;
        case 'slideDown':
          offsetY += slideY * progressOut;
          break;
        case 'zoomIn':
          scaleMultiplier *= 1 + ZOOM_DELTA * progressOut;
          break;
        case 'zoomOut':
          scaleMultiplier *= 1 - ZOOM_DELTA * progressOut;
          break;
        case 'pop':
          scaleMultiplier *= 1 - POP_SCALE_DELTA * progressOut;
          opacityMultiplier *= 1 - progressOut;
          break;
      }
    }
  }

  if (effects.motionPreset && effects.motionPreset !== 'none') {
    const progress = applyEasing(localMs / durationMs, easing);
    switch (effects.motionPreset) {
      case 'kenBurnsIn':
        scaleMultiplier *= 1 + KEN_BURNS_DELTA * progress;
        break;
      case 'kenBurnsOut':
        scaleMultiplier *= 1 + KEN_BURNS_DELTA * (1 - progress);
        break;
      case 'panLeft':
        scaleMultiplier *= PAN_SCALE;
        offsetX += panX * (1 - 2 * progress);
        break;
      case 'panRight':
        scaleMultiplier *= PAN_SCALE;
        offsetX -= panX * (1 - 2 * progress);
        break;
    }
  }

  return { scaleMultiplier, offsetX, offsetY, opacityMultiplier };
}

function fmt(value: number): string {
  return Number(value.toFixed(6)).toString();
}

export function buildFfmpegEasingExpr(progressExpr: string, easing: EffectEasing = 'linear'): string {
  const clamped = `min(1,max(0,${progressExpr}))`;
  switch (easing) {
    case 'easeIn':
      return `pow(${clamped},2)`;
    case 'easeOut':
      return `(1-pow(1-${clamped},2))`;
    case 'easeInOut':
      return `(pow(${clamped},2)*(3-2*${clamped}))`;
    case 'linear':
    default:
      return clamped;
  }
}

export function ffmpegFadeCurve(easing: EffectEasing = 'linear'): string | null {
  switch (easing) {
    case 'easeIn':
      return 'iqsin';
    case 'easeOut':
      return 'qsin';
    case 'easeInOut':
      return 'hsin';
    case 'linear':
    default:
      return null;
  }
}

export function ffmpegAudioFadeCurve(easing: EffectEasing = 'linear'): string | null {
  return ffmpegFadeCurve(easing);
}

export function buildFfmpegClipMotionExprs(
  clip: PersistedTimelineClip,
  width: number,
  height: number
): FfmpegClipMotionExprs {
  const durationMs = clipDurationMs(clip);
  if (durationMs <= 0 || !hasActiveClipMotion(clip.effects)) {
    return { scaleExpr: null, offsetXExpr: null, offsetYExpr: null, popFadeInMs: 0, popFadeOutMs: 0 };
  }

  const easing = clip.effects.easing ?? 'linear';
  const startSec = fmt(clip.timelineStartMs / 1000);
  const durationSec = fmt(durationMs / 1000);
  const { motionInMs, motionOutMs } = motionDurations(durationMs, clip.effects);
  const slideX = fmt(width * SLIDE_FRACTION);
  const slideY = fmt(height * SLIDE_FRACTION);
  const panX = fmt(width * PAN_FRACTION);

  const scaleFactors: string[] = [];
  const xTerms: string[] = [];
  const yTerms: string[] = [];
  let popFadeInMs = 0;
  let popFadeOutMs = 0;

  const inSec = fmt(motionInMs / 1000);
  if (motionInMs > 0 && inSec !== '0' && clip.effects.motionIn && clip.effects.motionIn !== 'none') {
    const easedIn = buildFfmpegEasingExpr(`(t-${startSec})/${inSec}`, easing);
    const rem = `(1-${easedIn})`;
    switch (clip.effects.motionIn) {
      case 'slideLeft':
        xTerms.push(`(${slideX}*${rem})`);
        break;
      case 'slideRight':
        xTerms.push(`(-${slideX}*${rem})`);
        break;
      case 'slideUp':
        yTerms.push(`(${slideY}*${rem})`);
        break;
      case 'slideDown':
        yTerms.push(`(-${slideY}*${rem})`);
        break;
      case 'zoomIn':
        scaleFactors.push(`(1-${ZOOM_DELTA}*${rem})`);
        break;
      case 'zoomOut':
        scaleFactors.push(`(1+${ZOOM_DELTA}*${rem})`);
        break;
      case 'pop':
        scaleFactors.push(`(1-${POP_SCALE_DELTA}*${rem})`);
        popFadeInMs = motionInMs;
        break;
    }
  }

  const outSec = fmt(motionOutMs / 1000);
  if (motionOutMs > 0 && outSec !== '0' && clip.effects.motionOut && clip.effects.motionOut !== 'none') {
    const outStartSec = fmt((clip.timelineStartMs + durationMs - motionOutMs) / 1000);
    const easedOut = buildFfmpegEasingExpr(`(t-${outStartSec})/${outSec}`, easing);
    switch (clip.effects.motionOut) {
      case 'slideLeft':
        xTerms.push(`(-${slideX}*${easedOut})`);
        break;
      case 'slideRight':
        xTerms.push(`(${slideX}*${easedOut})`);
        break;
      case 'slideUp':
        yTerms.push(`(-${slideY}*${easedOut})`);
        break;
      case 'slideDown':
        yTerms.push(`(${slideY}*${easedOut})`);
        break;
      case 'zoomIn':
        scaleFactors.push(`(1+${ZOOM_DELTA}*${easedOut})`);
        break;
      case 'zoomOut':
        scaleFactors.push(`(1-${ZOOM_DELTA}*${easedOut})`);
        break;
      case 'pop':
        scaleFactors.push(`(1-${POP_SCALE_DELTA}*${easedOut})`);
        popFadeOutMs = motionOutMs;
        break;
    }
  }

  if (durationSec !== '0' && clip.effects.motionPreset && clip.effects.motionPreset !== 'none') {
    const easedWhole = buildFfmpegEasingExpr(`(t-${startSec})/${durationSec}`, easing);
    switch (clip.effects.motionPreset) {
      case 'kenBurnsIn':
        scaleFactors.push(`(1+${KEN_BURNS_DELTA}*${easedWhole})`);
        break;
      case 'kenBurnsOut':
        scaleFactors.push(`(1+${KEN_BURNS_DELTA}*(1-${easedWhole}))`);
        break;
      case 'panLeft':
        scaleFactors.push(`${PAN_SCALE}`);
        xTerms.push(`(${panX}*(1-2*${easedWhole}))`);
        break;
      case 'panRight':
        scaleFactors.push(`${PAN_SCALE}`);
        xTerms.push(`(-${panX}*(1-2*${easedWhole}))`);
        break;
    }
  }

  return {
    scaleExpr: scaleFactors.length > 0 ? `${fmt(clip.effects.scale)}*${scaleFactors.join('*')}` : null,
    offsetXExpr: xTerms.length > 0 ? xTerms.join('+') : null,
    offsetYExpr: yTerms.length > 0 ? yTerms.join('+') : null,
    popFadeInMs,
    popFadeOutMs
  };
}

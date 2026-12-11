import { isClipContinuousMotion, isClipMotionPreset, isEffectEasing } from './clipMotion';
import { CLIP_EFFECT_RANGES, DEFAULT_CLIP_EFFECTS } from './timelineTypes';
import type { ClipEffects } from './timelineTypes';

function isBounded(value: number, min: number, max: number): boolean {
  return Number.isFinite(value) && value >= min && value <= max;
}

export function hasOnlyClipEffectKeys(effects: Partial<ClipEffects>): boolean {
  return Object.keys(effects).every(
    (key) =>
      key === 'opacity' ||
      key === 'scale' ||
      key === 'positionX' ||
      key === 'positionY' ||
      key === 'rotation' ||
      key === 'volume' ||
      key === 'speed' || key === 'fadeInMs' || key === 'fadeOutMs' ||
      key === 'easing' || key === 'motionIn' || key === 'motionInMs' || key === 'motionOut' || key === 'motionOutMs' || key === 'motionPreset' ||
      key === 'brightness' ||
      key === 'contrast' ||
      key === 'saturation' || key === 'hue' || key === 'blur'
  );
}

export function isValidClipEffects(effects: ClipEffects): boolean {
  return (
    isBounded(effects.opacity, CLIP_EFFECT_RANGES.opacity.min, CLIP_EFFECT_RANGES.opacity.max) &&
    isBounded(effects.scale, CLIP_EFFECT_RANGES.scale.min, CLIP_EFFECT_RANGES.scale.max) &&
    isBounded(effects.positionX, CLIP_EFFECT_RANGES.positionX.min, CLIP_EFFECT_RANGES.positionX.max) &&
    isBounded(effects.positionY, CLIP_EFFECT_RANGES.positionY.min, CLIP_EFFECT_RANGES.positionY.max) &&
    isBounded(effects.rotation, CLIP_EFFECT_RANGES.rotation.min, CLIP_EFFECT_RANGES.rotation.max) &&
    isBounded(effects.volume, CLIP_EFFECT_RANGES.volume.min, CLIP_EFFECT_RANGES.volume.max) &&
    // Absent is 1, so a clip that has never been retimed is valid without
    // carrying the key. Present but outside the range is refused, not clamped:
    // a rate this cannot render is a rate it must not claim to have.
    (effects.speed === undefined || isBounded(effects.speed, CLIP_EFFECT_RANGES.speed.min, CLIP_EFFECT_RANGES.speed.max)) &&
    (effects.fadeInMs === undefined || isBounded(effects.fadeInMs, CLIP_EFFECT_RANGES.fadeInMs.min, CLIP_EFFECT_RANGES.fadeInMs.max)) &&
    (effects.fadeOutMs === undefined || isBounded(effects.fadeOutMs, CLIP_EFFECT_RANGES.fadeOutMs.min, CLIP_EFFECT_RANGES.fadeOutMs.max)) &&
    (effects.easing === undefined || isEffectEasing(effects.easing)) &&
    (effects.motionIn === undefined || isClipMotionPreset(effects.motionIn)) &&
    (effects.motionInMs === undefined || isBounded(effects.motionInMs, CLIP_EFFECT_RANGES.motionInMs.min, CLIP_EFFECT_RANGES.motionInMs.max)) &&
    (effects.motionOut === undefined || isClipMotionPreset(effects.motionOut)) &&
    (effects.motionOutMs === undefined || isBounded(effects.motionOutMs, CLIP_EFFECT_RANGES.motionOutMs.min, CLIP_EFFECT_RANGES.motionOutMs.max)) &&
    (effects.motionPreset === undefined || isClipContinuousMotion(effects.motionPreset)) &&
    // Absent is neutral, the same bargain speed strikes.
    (effects.brightness === undefined ||
      isBounded(effects.brightness, CLIP_EFFECT_RANGES.brightness.min, CLIP_EFFECT_RANGES.brightness.max)) &&
    (effects.contrast === undefined ||
      isBounded(effects.contrast, CLIP_EFFECT_RANGES.contrast.min, CLIP_EFFECT_RANGES.contrast.max)) &&
    (effects.hue === undefined || isBounded(effects.hue, CLIP_EFFECT_RANGES.hue.min, CLIP_EFFECT_RANGES.hue.max)) &&
    (effects.blur === undefined || isBounded(effects.blur, CLIP_EFFECT_RANGES.blur.min, CLIP_EFFECT_RANGES.blur.max)) &&
    (effects.saturation === undefined ||
      isBounded(effects.saturation, CLIP_EFFECT_RANGES.saturation.min, CLIP_EFFECT_RANGES.saturation.max))
  );
}

export function normalizeClipEffects(effects: ClipEffects | undefined): ClipEffects | null {
  if (effects !== undefined && !hasOnlyClipEffectKeys(effects)) {
    return null;
  }
  const normalized = effects ?? DEFAULT_CLIP_EFFECTS;
  return isValidClipEffects(normalized) ? { ...normalized } : null;
}

export function clipEffectsEqual(left: ClipEffects, right: ClipEffects): boolean {
  return (
    left.opacity === right.opacity &&
    left.scale === right.scale &&
    left.positionX === right.positionX &&
    left.positionY === right.positionY &&
    left.rotation === right.rotation &&
    left.volume === right.volume &&
    (left.speed ?? 1) === (right.speed ?? 1) &&
    (left.fadeInMs ?? 0) === (right.fadeInMs ?? 0) &&
    (left.fadeOutMs ?? 0) === (right.fadeOutMs ?? 0) &&
    (left.easing ?? 'linear') === (right.easing ?? 'linear') &&
    (left.motionIn ?? 'none') === (right.motionIn ?? 'none') &&
    (left.motionInMs ?? 0) === (right.motionInMs ?? 0) &&
    (left.motionOut ?? 'none') === (right.motionOut ?? 'none') &&
    (left.motionOutMs ?? 0) === (right.motionOutMs ?? 0) &&
    (left.motionPreset ?? 'none') === (right.motionPreset ?? 'none') &&
    (left.brightness ?? 0) === (right.brightness ?? 0) &&
    (left.contrast ?? 1) === (right.contrast ?? 1) &&
    (left.hue ?? 0) === (right.hue ?? 0) &&
    (left.blur ?? 0) === (right.blur ?? 0) &&
    (left.saturation ?? 1) === (right.saturation ?? 1)
  );
}

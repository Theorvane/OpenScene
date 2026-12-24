import type { ReactElement } from 'react';
import { motionDurations, type ClipMotionInput } from '../../../shared/clipMotion';
import {
  CLIP_CONTINUOUS_MOTIONS,
  CLIP_EFFECT_EASINGS,
  CLIP_FADE_MAX_MS,
  CLIP_MOTION_DEFAULT_MS,
  CLIP_MOTION_PRESETS,
  type ClipContinuousMotion,
  type ClipEffects,
  type ClipMotionPreset,
  type EffectEasing
} from '../../../shared/timelineTypes';
import { Button } from '../../components/ui';
import { useI18n } from '../i18n';
import { TimingInput } from './InspectorControls';

export const EASING_LABELS: Readonly<Record<EffectEasing, string>> = {
  linear: 'Linear',
  easeIn: 'Ease in',
  easeOut: 'Ease out',
  easeInOut: 'Ease in-out'
};

export const MOTION_PRESET_LABELS: Readonly<Record<ClipMotionPreset, string>> = {
  none: 'None',
  slideLeft: 'Slide left',
  slideRight: 'Slide right',
  slideUp: 'Slide up',
  slideDown: 'Slide down',
  zoomIn: 'Zoom in',
  zoomOut: 'Zoom out',
  pop: 'Pop'
};

export const CONTINUOUS_MOTION_LABELS: Readonly<Record<ClipContinuousMotion, string>> = {
  none: 'None',
  kenBurnsIn: 'Ken Burns zoom in',
  kenBurnsOut: 'Ken Burns zoom out',
  panLeft: 'Pan left',
  panRight: 'Pan right'
};

export function ClipMotionControls({
  effects,
  durationMs,
  onChange,
  resetKey,
  disabled = false
}: {
  readonly effects: ClipMotionInput;
  readonly durationMs: number;
  readonly onChange: (effects: Partial<ClipEffects>) => void;
  readonly resetKey: string;
  readonly disabled?: boolean;
}): ReactElement {
  const { t } = useI18n();
  const easing = effects.easing ?? 'linear';
  const motionIn = effects.motionIn ?? 'none';
  const motionOut = effects.motionOut ?? 'none';
  const motionPreset = effects.motionPreset ?? 'none';
  const effective = motionDurations(durationMs, effects);

  const handleMotionInChange = (next: ClipMotionPreset): void => {
    if (next === 'none') {
      onChange({ motionIn: 'none', motionInMs: 0 });
      return;
    }
    const nextMs = (effects.motionInMs ?? 0) > 0 ? effects.motionInMs! : Math.min(CLIP_MOTION_DEFAULT_MS, Math.max(100, Math.round(durationMs / 2)));
    onChange({ motionIn: next, motionInMs: nextMs });
  };

  const handleMotionOutChange = (next: ClipMotionPreset): void => {
    if (next === 'none') {
      onChange({ motionOut: 'none', motionOutMs: 0 });
      return;
    }
    const nextMs = (effects.motionOutMs ?? 0) > 0 ? effects.motionOutMs! : Math.min(CLIP_MOTION_DEFAULT_MS, Math.max(100, Math.round(durationMs / 2)));
    onChange({ motionOut: next, motionOutMs: nextMs });
  };

  return (
    <section className="property-group clip-motion" aria-label={t('Motion & easing')}>
      <div className="property-group__heading">
        <strong>{t('Motion & easing')}</strong>
        <Button
          size="sm"
          variant="ghost"
          aria-label={t('Reset motion')}
          disabled={disabled}
          onClick={() =>
            onChange({
              easing: 'linear',
              motionIn: 'none',
              motionInMs: 0,
              motionOut: 'none',
              motionOutMs: 0,
              motionPreset: 'none'
            })
          }
        >
          {t('Reset')}
        </Button>
      </div>
      <div className="property-group__body">
        <div className="clip-motion-field">
          <span className="clip-motion-field__label">{t('Easing')}</span>
          <div className="clip-easing-group" role="group" aria-label={t('Easing curve')}>
            {CLIP_EFFECT_EASINGS.map((option) => (
              <button
                key={option}
                type="button"
                className="clip-easing-button"
                aria-pressed={easing === option}
                disabled={disabled}
                onClick={() => onChange({ easing: option })}
              >
                {t(EASING_LABELS[option])}
              </button>
            ))}
          </div>
        </div>

        <label className="clip-motion-field">
          <span className="clip-motion-field__label">{t('Entrance effect')}</span>
          <select
            className="os-ui-input"
            aria-label={t('Entrance effect')}
            disabled={disabled}
            value={motionIn}
            onChange={(event) => handleMotionInChange(event.currentTarget.value as ClipMotionPreset)}
          >
            {CLIP_MOTION_PRESETS.map((preset) => (
              <option key={preset} value={preset}>
                {t(MOTION_PRESET_LABELS[preset])}
              </option>
            ))}
          </select>
        </label>

        {motionIn !== 'none' && (
          <div className="clip-motion-field">
            <span className="clip-motion-field__label">{t('Entrance duration (s)')}</span>
            <TimingInput
              label={t('Entrance duration (s)')}
              valueMs={effects.motionInMs ?? 0}
              minMs={0}
              maxMs={CLIP_FADE_MAX_MS}
              disabled={disabled}
              resetKey={`${resetKey}/in`}
              onCommit={(motionInMs) => onChange({ motionInMs })}
            />
          </div>
        )}

        <label className="clip-motion-field">
          <span className="clip-motion-field__label">{t('Exit effect')}</span>
          <select
            className="os-ui-input"
            aria-label={t('Exit effect')}
            disabled={disabled}
            value={motionOut}
            onChange={(event) => handleMotionOutChange(event.currentTarget.value as ClipMotionPreset)}
          >
            {CLIP_MOTION_PRESETS.map((preset) => (
              <option key={preset} value={preset}>
                {t(MOTION_PRESET_LABELS[preset])}
              </option>
            ))}
          </select>
        </label>

        {motionOut !== 'none' && (
          <div className="clip-motion-field">
            <span className="clip-motion-field__label">{t('Exit duration (s)')}</span>
            <TimingInput
              label={t('Exit duration (s)')}
              valueMs={effects.motionOutMs ?? 0}
              minMs={0}
              maxMs={CLIP_FADE_MAX_MS}
              disabled={disabled}
              resetKey={`${resetKey}/out`}
              onCommit={(motionOutMs) => onChange({ motionOutMs })}
            />
          </div>
        )}

        <label className="clip-motion-field">
          <span className="clip-motion-field__label">{t('Camera motion')}</span>
          <select
            className="os-ui-input"
            aria-label={t('Camera motion')}
            disabled={disabled}
            value={motionPreset}
            onChange={(event) => onChange({ motionPreset: event.currentTarget.value as ClipContinuousMotion })}
          >
            {CLIP_CONTINUOUS_MOTIONS.map((preset) => (
              <option key={preset} value={preset}>
                {t(CONTINUOUS_MOTION_LABELS[preset])}
              </option>
            ))}
          </select>
        </label>

        {(effective.motionInMs > 0 || effective.motionOutMs > 0) && (
          <p className="inspector-help">
            {t('Applied motion: {in}s in · {out}s out', {
              in: (effective.motionInMs / 1000).toFixed(3),
              out: (effective.motionOutMs / 1000).toFixed(3)
            })}
          </p>
        )}
      </div>
    </section>
  );
}

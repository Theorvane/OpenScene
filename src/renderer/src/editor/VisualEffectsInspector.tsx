import { useI18n } from '../i18n';
import type { ReactElement } from 'react';
import { clipDurationMs } from '../../../shared/timelineClipGeometry';
import { selectedVisualEffect, VISUAL_EFFECT_PRESETS, visualEffectValues } from '../../../shared/visualEffectPresets';
import { CLIP_EFFECT_RANGES, type ClipEffects } from '../../../shared/timelineTypes';
import { NEUTRAL_COLOUR } from '../../../shared/clipColour';
import { ClipMotionControls } from './ClipMotionControls';
import { PropertyGroup, PropertyRow } from './InspectorControls';
import type { TimelineEditorController } from './useTimelineEditor';

const ADJUSTMENTS = [
  { key: 'brightness', label: 'Brightness', step: 0.01 },
  { key: 'contrast', label: 'Contrast', step: 0.01 },
  { key: 'saturation', label: 'Saturation', step: 0.01 },
  { key: 'hue', label: 'Hue', step: 1 },
  { key: 'blur', label: 'Gaussian blur', step: 1 }
] as const;

const NEUTRAL_ADJUSTMENTS = { ...NEUTRAL_COLOUR, blur: 0 };

export function VisualEffectsInspector({ editor }: { readonly editor: TimelineEditorController }): ReactElement {
  const { t } = useI18n();
  const selectedClip = editor.selectedClip;
  const effects: Partial<ClipEffects> = selectedClip?.clip.effects ?? {};
  const selected = selectedVisualEffect(effects);
  return <section aria-label="Visual effects">
    {selectedClip && (
      <ClipMotionControls
        effects={effects}
        durationMs={clipDurationMs(selectedClip.clip)}
        onChange={editor.updateSelectedClipEffects}
        resetKey={`${editor.project?.id}/${selectedClip.clip.id}`}
        disabled={editor.isBusy}
      />
    )}
    <PropertyGroup title={t("Filters")} onReset={() => editor.updateSelectedClipEffects(visualEffectValues('original'))}>
      <p className="inspector-help">{t("Choose a look and adjust its strength for this clip.")}</p>
      <div className="effect-preset-grid" role="group" aria-label="Visual effect presets">
        {VISUAL_EFFECT_PRESETS.map(preset => {
          const values = visualEffectValues(preset.id);
          return <button key={preset.id} type="button" className="effect-preset" aria-label={t(preset.label)}
            aria-pressed={selected?.id === preset.id} title={t(preset.description)}
            onClick={() => editor.updateSelectedClipEffects(values)}>
            <span className="effect-preset__scene" aria-hidden="true" style={{ filter: `brightness(${1 + values.brightness}) contrast(${values.contrast}) saturate(${values.saturation})` }}><i /><b /></span>
            <span>{t(preset.label)}</span>
          </button>;
        })}
      </div>
      <PropertyRow label={t("Strength")}>
        <input className="property-slider" type="range" aria-label={t("Strength")} min={1} max={100} step={1}
          disabled={!selected || selected.id === 'original'} value={selected ? Math.round(selected.amount * 100) : 100}
          onChange={event => { if (selected) editor.updateSelectedClipEffects(visualEffectValues(selected.id, Number(event.currentTarget.value) / 100)); }} />
        <span className="property-value-chip">{selected ? `${Math.round(selected.amount * 100)}%` : t("Custom")}</span>
      </PropertyRow>

    </PropertyGroup>
    <PropertyGroup title={t("Adjustments")} onReset={() => editor.updateSelectedClipEffects(NEUTRAL_ADJUSTMENTS)}>
      {ADJUSTMENTS.map(({ key, label, step }) => {
        const value = effects[key] ?? NEUTRAL_ADJUSTMENTS[key];
        const { min, max } = CLIP_EFFECT_RANGES[key];
        return <PropertyRow key={key} label={t(label)}>
          <input className="property-slider" type="range" aria-label={t(label)} min={min} max={max} step={step} value={value}
            onChange={event => editor.updateSelectedClipEffects({ [key]: Number(event.currentTarget.value) })} />
          <span className="property-value-chip">{value.toFixed(step === 1 ? 0 : 2)}</span>
        </PropertyRow>;
      })}
    </PropertyGroup>
  </section>;
}

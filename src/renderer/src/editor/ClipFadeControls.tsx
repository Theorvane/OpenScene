import {fadeDurations,type FadeDurations} from '../../../shared/clipFades';
import {CLIP_EFFECT_EASINGS,CLIP_FADE_MAX_MS,type ClipEffects,type EffectEasing} from '../../../shared/timelineTypes';
import {Button} from '../../components/ui';
import {useI18n} from '../i18n';
import {EASING_LABELS} from './ClipMotionControls';
import {TimingInput} from './InspectorControls';
export function ClipFadeControls({effects,durationMs,onChange,resetKey,disabled=false}:{readonly effects:FadeDurations;readonly durationMs:number;readonly onChange:(effects:Partial<ClipEffects>)=>void;readonly resetKey:string;readonly disabled?:boolean}){
  const {t}=useI18n();const effective=fadeDurations(durationMs,effects);
  const easing:EffectEasing=effects.easing??'linear';
  return <section className="property-group clip-fades" aria-label={t('Fade in / out')}>
    <div className="property-group__heading"><strong>{t('Fade in / out')}</strong><Button size="sm" variant="ghost" aria-label={t('Reset fades')} disabled={disabled} onClick={()=>onChange({fadeInMs:0,fadeOutMs:0})}>{t('Reset')}</Button></div>
    <div className="property-group__body">
      <div className="clip-fade-field">
        <span className="clip-fade-field__label">{t('Fade in (s)')}</span>
        <TimingInput label={t('Fade in (s)')} valueMs={effects.fadeInMs??0} minMs={0} maxMs={CLIP_FADE_MAX_MS} disabled={disabled} resetKey={resetKey} onCommit={fadeInMs=>onChange({fadeInMs})}/>
      </div>
      <div className="clip-fade-field">
        <span className="clip-fade-field__label">{t('Fade out (s)')}</span>
        <TimingInput label={t('Fade out (s)')} valueMs={effects.fadeOutMs??0} minMs={0} maxMs={CLIP_FADE_MAX_MS} disabled={disabled} resetKey={resetKey} onCommit={fadeOutMs=>onChange({fadeOutMs})}/>
      </div>
      <label className="clip-motion-field">
        <span className="clip-motion-field__label">{t('Fade easing')}</span>
        <select className="os-ui-input" aria-label={t('Fade easing')} disabled={disabled} value={easing} onChange={event=>onChange({easing:event.currentTarget.value as EffectEasing})}>
          {CLIP_EFFECT_EASINGS.map(option=><option key={option} value={option}>{t(EASING_LABELS[option])}</option>)}
        </select>
      </label>
      <p className="inspector-help">{t('Applied fades: {in}s in · {out}s out',{in:(effective.fadeInMs/1000).toFixed(3),out:(effective.fadeOutMs/1000).toFixed(3)})}</p>
      <p className="inspector-help">{t('Zero disables a fade. Long fade windows fit the current clip length automatically.')}</p>
    </div>
  </section>;
}

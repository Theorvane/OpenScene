import {CLIP_FADE_MAX_MS,type EffectEasing,type PersistedTimelineClip} from './timelineTypes';
import {clipDurationMs} from './timelineClipGeometry';
import {applyEasing} from './clipMotion';
export type FadeDurations={readonly fadeInMs?:number|undefined;readonly fadeOutMs?:number|undefined;readonly easing?:EffectEasing|undefined};
/** Fades follow played time. Retiming/short trims scale both windows together. */
export function fadeDurations(durationMs:number,effects:FadeDurations):{fadeInMs:number;fadeOutMs:number}{
  const safeDuration=Number.isFinite(durationMs)?Math.max(0,durationMs):0;
  const bounded=(value:number|undefined)=>typeof value==='number'&&Number.isFinite(value)?Math.max(0,Math.min(CLIP_FADE_MAX_MS,value)):0;
  const fadeInMs=bounded(effects.fadeInMs),fadeOutMs=bounded(effects.fadeOutMs),total=fadeInMs+fadeOutMs;
  const factor=total>0?Math.min(1,safeDuration/total):1;
  return {fadeInMs:fadeInMs*factor,fadeOutMs:fadeOutMs*factor};
}
export function fadeFactorAt(localMs:number,durationMs:number,effects:FadeDurations):number{
  const {fadeInMs,fadeOutMs}=fadeDurations(durationMs,effects);
  const easing=effects.easing??'linear';
  const inFactor=fadeInMs?applyEasing(localMs/fadeInMs,easing):1;
  const outFactor=fadeOutMs?applyEasing((durationMs-localMs)/fadeOutMs,easing):1;
  return Math.max(0,Math.min(1,inFactor,outFactor));
}
export function clipFadeFactor(clip:PersistedTimelineClip,playheadMs:number):number{
  return fadeFactorAt(playheadMs-clip.timelineStartMs,clipDurationMs(clip),clip.effects);
}

import {CLIP_FADE_MAX_MS,type PersistedTimelineClip} from './timelineTypes';
import {clipDurationMs} from './timelineClipGeometry';
export type FadeDurations={readonly fadeInMs?:number|undefined;readonly fadeOutMs?:number|undefined};
/** Fades follow played time. Retiming/short trims scale both windows together. */
export function fadeDurations(durationMs:number,effects:FadeDurations):{fadeInMs:number;fadeOutMs:number}{
  const bounded=(value:number|undefined)=>typeof value==='number'&&Number.isFinite(value)?Math.max(0,Math.min(CLIP_FADE_MAX_MS,value)):0;
  const fadeInMs=bounded(effects.fadeInMs),fadeOutMs=bounded(effects.fadeOutMs),total=fadeInMs+fadeOutMs;
  const factor=total>0?Math.min(1,Math.max(0,durationMs)/total):1;
  return {fadeInMs:fadeInMs*factor,fadeOutMs:fadeOutMs*factor};
}
export function fadeFactorAt(localMs:number,durationMs:number,effects:FadeDurations):number{
  const {fadeInMs,fadeOutMs}=fadeDurations(durationMs,effects);
  return Math.max(0,Math.min(1,fadeInMs?localMs/fadeInMs:1,fadeOutMs?(durationMs-localMs)/fadeOutMs:1));
}
export function clipFadeFactor(clip:PersistedTimelineClip,playheadMs:number):number{
  return fadeFactorAt(playheadMs-clip.timelineStartMs,clipDurationMs(clip),clip.effects);
}

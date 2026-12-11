import {expect,it} from 'vitest';
import {fadeDurations,clipFadeFactor} from '../src/shared/clipFades';
import {DEFAULT_CLIP_EFFECTS,type PersistedTimelineClip} from '../src/shared/timelineTypes';
import {isValidClipEffects,clipEffectsEqual} from '../src/shared/timelineEffects';
import {evaluateClipEffects} from '../src/renderer/src/editor/programMonitorPreview';
import {createInitialTimeline,updateClipEffects} from '../src/shared/timelineLogic';
import {parseTimelineDocument} from '../src/shared/timelineDocumentValidators';
import {compileFfmpegTimeline} from '../src/shared/ffmpegTimelineCompiler';
const clip:PersistedTimelineClip={id:'clip',assetId:'media',timelineStartMs:1000,sourceStartMs:2000,sourceEndMs:6000,sourceDurationMs:6000,effects:{...DEFAULT_CLIP_EFFECTS,fadeInMs:500,fadeOutMs:1000},keyframes:[]};
it('uses one timeline-relative envelope and proportionally fits windows after retiming',()=>{
  expect(fadeDurations(1000,{fadeInMs:2000,fadeOutMs:1000})).toEqual({fadeInMs:2000/3,fadeOutMs:1000/3});
  expect(clipFadeFactor(clip,1000)).toBe(0);expect(clipFadeFactor(clip,1250)).toBe(.5);expect(clipFadeFactor(clip,2000)).toBe(1);expect(clipFadeFactor(clip,4500)).toBe(.5);expect(clipFadeFactor(clip,5000)).toBe(0);
});
it('preserves neutral documents and validates fade durations',()=>{
  expect(clipEffectsEqual(DEFAULT_CLIP_EFFECTS,{...DEFAULT_CLIP_EFFECTS,fadeInMs:0,fadeOutMs:0})).toBe(true);
  for(const fadeInMs of [-1,Infinity,NaN,30001])expect(isValidClipEffects({...DEFAULT_CLIP_EFFECTS,fadeInMs})).toBe(false);
  const base=createInitialTimeline();const timeline={...base,tracks:base.tracks.map((track,index)=>index?track:{...track,clips:[clip]})};
  expect(parseTimelineDocument(timeline)).toEqual(timeline);
  expect(updateClipEffects(timeline,{clipId:'clip',effects:{fadeInMs:250}})?.tracks[0]?.clips[0]?.effects.fadeInMs).toBe(250);
});
it('multiplies preview opacity and volume after automation rather than replacing them',()=>{
  const effects=evaluateClipEffects({...clip,effects:{...clip.effects,opacity:.6,volume:.8}},1250);
  expect(effects.opacity).toBeCloseTo(.3);expect(effects.volume).toBeCloseTo(.4);
});
it('exports visual fades on absolute played timestamps and audio fades before delay after tempo',()=>{
  const base=createInitialTimeline();const fast={...clip,effects:{...clip.effects,speed:2}};
  const timeline={...base,tracks:base.tracks.map((track,index)=>index?track:{...track,clips:[fast]})};
  const compiled=compileFfmpegTimeline({timeline,assetPaths:new Map([['media','/tmp/input.mp4']]),audibleAssetIds:new Set(['media']),outputPath:'/tmp/output.mp4',width:64,height:48,frameRate:30});
  const graph=compiled.args[compiled.args.indexOf('-filter_complex')+1]!;
  expect(graph).toContain('fade=t=in:st=1:d=0.5:alpha=1');expect(graph).toContain('fade=t=out:st=2:d=1:alpha=1');
  expect(graph).toContain('afade=t=in:st=0:d=0.5');expect(graph).toContain('afade=t=out:st=1:d=1');expect(graph.indexOf('atempo=2')).toBeLessThan(graph.indexOf('afade='));
});
it('keeps neutral graphs unchanged and uses the same fades on a mixed audio track',()=>{
  const base=createInitialTimeline();
  const timeline={...base,tracks:base.tracks.map(track=>track.kind==='audio'?{...track,clips:[clip],mix:{gainDb:-6,pan:.25,muted:false}}:track)};
  const graphFor=(value:typeof timeline)=>{const result=compileFfmpegTimeline({timeline:value,assetPaths:new Map([['media','/tmp/audio.wav']]),outputPath:'/tmp/result.mp4',width:64,height:48,frameRate:30});return result.args[result.args.indexOf('-filter_complex')+1]!;};
  const graph=graphFor(timeline);expect(graph).toContain('afade=t=in:st=0:d=0.5');expect(graph).toContain('afade=t=out:st=3:d=1');expect(graph.indexOf('afade=')).toBeLessThan(graph.indexOf('adelay=1000'));
  const neutral={...timeline,tracks:timeline.tracks.map(track=>({...track,clips:track.clips.map(item=>({...item,effects:DEFAULT_CLIP_EFFECTS}))}))};
  expect(graphFor(neutral)).not.toContain('afade=');
});
it('advertises fades to the agent and validates the complete edit batch before returning a changed timeline',async()=>{
  const {applyEditorOperations,editingCapabilities}=await import('../src/shared/editorOperations');
  expect(editingCapabilities().clipEffectProperties).toEqual(expect.arrayContaining(['fadeInMs','fadeOutMs']));
  const base=createInitialTimeline();const timeline={...base,tracks:base.tracks.map((track,index)=>index?track:{...track,clips:[clip]})};const original=JSON.stringify(timeline);
  const accepted=applyEditorOperations(timeline,[{action:'clip.effects',clipId:'clip',effects:{fadeInMs:750,fadeOutMs:250}}]);expect(accepted.success).toBe(true);
  const refused=applyEditorOperations(timeline,[{action:'clip.effects',clipId:'clip',effects:{fadeInMs:750}},{action:'clip.effects',clipId:'clip',effects:{fadeOutMs:-1}}]);expect(refused.success).toBe(false);expect(JSON.stringify(timeline)).toBe(original);
});
it('multiplies an existing keyframe curve by the fade envelope in preview',()=>{
  const keys=[{timelineTimeMs:1000,property:'opacity' as const,value:0,interpolation:'linear' as const},{timelineTimeMs:5000,property:'opacity' as const,value:.8,interpolation:'linear' as const}];
  const effects=evaluateClipEffects({...clip,keyframes:keys},1250);expect(effects.opacity).toBeCloseTo(.025);
  expect(keys[0]?.value).toBe(0);expect(keys[1]?.value).toBe(.8);
});
it('preserves and composes adjacent transition opacity with clip fade opacity',async()=>{
  const {buildProgramMonitorPreview}=await import('../src/renderer/src/editor/programMonitorPreview');
  const first={...clip,effects:{...clip.effects,opacity:.6}};const second={...clip,id:'second',timelineStartMs:5000,sourceStartMs:0,sourceEndMs:2000,effects:DEFAULT_CLIP_EFFECTS};
  const base=createInitialTimeline();const timeline={...base,tracks:base.tracks.map((track,index)=>index?track:{...track,clips:[first,second]}),transitions:[{fromClipId:'clip',toClipId:'second',type:'fade' as const,durationMs:500}]};
  const preview=buildProgramMonitorPreview({timeline,assets:[],playheadMs:4875});expect(preview.primaryVisualLayer?.effects.opacity).toBeCloseTo(.6*.125*.5);expect(timeline.transitions).toHaveLength(1);
});

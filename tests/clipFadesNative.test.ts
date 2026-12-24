import {execFile} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {promisify} from 'node:util';
import {expect,it} from 'vitest';
import {discoverFfmpeg} from '../src/main/ffmpegDiscovery';
import {compileFfmpegTimeline} from '../src/shared/ffmpegTimelineCompiler';
import {createInitialTimeline} from '../src/shared/timelineLogic';
import {DEFAULT_CLIP_EFFECTS} from '../src/shared/timelineTypes';
const run=promisify(execFile);
it.each(['embedded','audio-track'] as const)('renders measured video/audio fade ramps after speed and timeline offset (%s)',async mode=>{
  const ffmpeg=await discoverFfmpeg();if(ffmpeg.kind==='unavailable')throw new Error(ffmpeg.reason);
  const directory=await mkdtemp(join(tmpdir(),'openscene-fade-'));
  try{
    const source=join(directory,'source.mkv'),output=join(directory,'output.mp4');
    await run(ffmpeg.executablePath,['-v','error','-nostdin','-f','lavfi','-i','color=c=white:s=64x48:r=30:d=4','-f','lavfi','-i','sine=frequency=440:sample_rate=48000:duration=4','-shortest','-c:v','ffv1','-c:a','pcm_s16le',source],{timeout:15000});
    const base=createInitialTimeline();const clip={id:'clip',assetId:'source',timelineStartMs:500,sourceStartMs:0,sourceEndMs:4000,sourceDurationMs:4000,effects:{...DEFAULT_CLIP_EFFECTS,opacity:.6,volume:.8,speed:2,fadeInMs:500,fadeOutMs:500},keyframes:[]};
    const timeline={...base,tracks:base.tracks.map(track=>track.kind==='video'?{...track,clips:[clip]}:mode==='audio-track'?{...track,clips:[{...clip,id:'audio-clip'}]}:track)};
    const compiled=compileFfmpegTimeline({timeline,assetPaths:new Map([['source',source]]),...(mode==='embedded'?{audibleAssetIds:new Set(['source'])}:{}),outputPath:output,width:64,height:48,frameRate:30});
    await run(ffmpeg.executablePath,compiled.args,{timeout:15000,maxBuffer:2*1024*1024});
    const luminance=async(time:string)=>{const {stdout}=await run(ffmpeg.executablePath,['-v','error','-ss',time,'-i',output,'-frames:v','1','-vf','scale=1:1','-pix_fmt','rgb24','-f','rawvideo','pipe:1'],{encoding:'buffer',timeout:15000});return stdout[0]!;};
    const middle=await luminance('1.5');expect(middle).toBeGreaterThan(120);expect(middle).toBeLessThan(180);expect(await luminance('0.55')).toBeLessThan(middle*.5);expect(await luminance('2.45')).toBeLessThan(middle*.5);
    const {stdout:audio}=await run(ffmpeg.executablePath,['-v','error','-i',output,'-vn','-ac','1','-ar','48000','-f','f32le','pipe:1'],{encoding:'buffer',timeout:15000,maxBuffer:2*1024*1024});
    const rms=(seconds:number)=>{const first=Math.round((seconds-.02)*48000),end=Math.min(first+1920,Math.floor(audio.length/4));let sum=0;for(let sample=first;sample<end;sample++)sum+=audio.readFloatLE(sample*4)**2;return Math.sqrt(sum/(end-first));};
    const steady=rms(1.5);expect(steady).toBeGreaterThan(.01);expect(rms(.6)).toBeLessThan(steady*.4);expect(rms(2.4)).toBeLessThan(steady*.4);expect(rms(.25)).toBeLessThan(.001);
  }finally{await rm(directory,{recursive:true,force:true});}
},60000);

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { expect,it } from 'vitest';
import { compileFfmpegTimeline } from '../src/shared/ffmpegTimelineCompiler';
import { createFontTextMeasurer } from '../src/shared/fontGlyphCoverage';
import { layoutCaptionText } from '../src/shared/captionTextLayout';
import { titlePreviewLayout } from '../src/shared/titlePreviewLayout';
import { DEFAULT_TITLE,DEFAULT_CLIP_EFFECTS,TIMELINE_SCHEMA_VERSION } from '../src/shared/timelineTypes';
import { applyCaptionPreset } from '../src/shared/captionStyle';
const ffmpeg=process.env.OPENSCENE_TEST_FFMPEG, font=process.env.OPENSCENE_TEST_FONT;
it.skipIf(!ffmpeg || !font).each(['clean', 'boxed'] as const)('exports %s multiline captions with ink inside frame margins and the same preview line breaks',preset=>{
 const bytes=readFileSync(font!); const fonts=new Map([['sans:bold' as const,bytes]]);
 const frame={width:1080,height:1920};
 const title=applyCaptionPreset({...DEFAULT_TITLE,id:'auto-caption-test',text:"It has its use cases, but it's often misused. We've eliminated this recurring problem.",timelineStartMs:0,timelineEndMs:1000},preset);
 const layout=layoutCaptionText(title,frame,createFontTextMeasurer(bytes)!);
 expect(layout.lines.length).toBeGreaterThan(1);
 const preview=titlePreviewLayout(title,{width:270,height:480},frame,fonts);
 expect(preview.text).toBe(layout.lines.join('\n'));
 expect(preview.fontSizePx).toBe(layout.fontSizePx/4);
 const compiled=compileFfmpegTimeline({timeline:{schemaVersion:TIMELINE_SCHEMA_VERSION,transitions:[],titles:[title],tracks:[{id:'v',name:'Video',kind:'video',clips:[{id:'c',assetId:'a',timelineStartMs:0,sourceStartMs:0,sourceEndMs:1000,sourceDurationMs:1000,effects:DEFAULT_CLIP_EFFECTS,keyframes:[]}]}]},assetPaths:new Map([['a','unused.mp4']]),titleFontPath:font!,titleFontBytes:fonts,outputPath:'unused.mp4',...frame,frameRate:30});
 const graph=compiled.args[compiled.args.indexOf('-filter_complex')+1]!;
 expect((graph.match(/drawtext=/g)??[]).length).toBe(layout.lines.length);
 if(preset==='boxed'){expect((graph.match(/drawbox=/g)??[]).length).toBe(1);expect(graph).not.toContain(':box=1:');expect(preview.blockWidthPx).toBe(layout.blockWidthPx/4);}
 const rendered=spawnSync(ffmpeg!,['-nostdin','-hide_banner','-loglevel','error','-f','lavfi','-i','color=black:s=64x64:r=30:d=1','-filter_complex',graph,'-map','[video-out]','-frames:v','1','-f','rawvideo','-pix_fmt','rgb24','-'],{maxBuffer:16*1024*1024});
 expect(rendered.stderr.toString()).toBe(''); expect(rendered.status).toBe(0);
 expect(rendered.stdout.length).toBe(frame.width*frame.height*3);
 let minX=frame.width,maxX=-1,minY=frame.height,maxY=-1;
 for(let y=0;y<frame.height;y++)for(let x=0;x<frame.width;x++){
  const at=(y*frame.width+x)*3;
  if(rendered.stdout[at]!>100){minX=Math.min(minX,x);maxX=Math.max(maxX,x);minY=Math.min(minY,y);maxY=Math.max(maxY,y);}
 }
 expect(minX).toBeGreaterThan(frame.width*0.06); expect(maxX).toBeLessThan(frame.width*0.94);
 expect(minY).toBeGreaterThan(0); expect(maxY).toBeLessThan(frame.height*0.96);
 expect(maxY-minY).toBeGreaterThan(title.sizePx);
});

import { describe,expect,it } from 'vitest';
import { layoutCaptionText } from '../src/shared/captionTextLayout';
import { DEFAULT_TITLE } from '../src/shared/timelineTypes';
const title = {...DEFAULT_TITLE,id:'auto-caption-1',text:"It has its use cases, but it's often misused.",sizePx:64,positionX:0,positionY:0,timelineStartMs:0,timelineEndMs:4000};
const measure = (text:string,size:number) => [...text].length * size * 0.6;
describe('caption text frame fitting',()=>{
 it('wraps complete words inside the portrait safe width without changing the source',()=>{
  const result=layoutCaptionText(title,{width:1080,height:1920},measure);
  expect(result.lines.length).toBeGreaterThan(1);
  expect(result.lines.join(' ')).toBe(title.text);
  for(const line of result.lines)expect(measure(line,result.fontSizePx)).toBeLessThanOrEqual(result.maxWidthPx);
  expect(title.text).not.toContain('\n');
 });
 it('keeps explicit line breaks and can break unspaced Unicode without dropping text',()=>{
  const text='긴자막을공백없이길게입력해도화면밖으로넘어가지않아야합니다';
  const result=layoutCaptionText({...title,text:'First line\n'+text},{width:320,height:640},measure);
  expect(result.lines[0]).toBe('First');
  expect(result.lines.join('').replace(/ /g,'')).toBe(('First line'+text).replace(/ /g,''));
  for(const line of result.lines)expect(measure(line,result.fontSizePx)).toBeLessThanOrEqual(result.maxWidthPx);
 });
 it('reduces size only if wrapped text also exceeds the vertical safe area',()=>{
  const result=layoutCaptionText({...title,text:'long '.repeat(80)},{width:1080,height:640},measure);
  expect(result.fontSizePx).toBeLessThan(title.sizePx);
  expect(result.lines.length*result.lineHeightPx).toBeLessThanOrEqual(result.maxHeightPx);
 });
 it('preserves manual title geometry and explicit line breaks',()=>{
  const result=layoutCaptionText({...title,id:'manual',text:'First\nSecond'},{width:320,height:640},measure);
  expect(result.lines).toEqual(['First','Second']); expect(result.fontSizePx).toBe(64);
 });
});

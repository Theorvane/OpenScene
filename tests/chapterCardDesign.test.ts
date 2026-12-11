// @vitest-environment jsdom
import {expect,it} from 'vitest';
import {motionTitleComposition,hyperframesTitleSchema} from '../src/main/hyperframesTool';
import {motionTitlePreview} from '../src/compositions/motionTitleComposition';
it('validates distinct chapter layout, number, accent and motion controls',()=>{
  const parsed=hyperframesTitleSchema.parse({title:'Code Is Memory',chapterNumber:1,design:'editorial',accentColor:'#ffbe68',motion:'subtle',durationSeconds:2});
  expect(parsed).toMatchObject({chapterNumber:1,design:'editorial',accentColor:'#ffbe68'});
  for(const value of [{chapterNumber:0},{chapterNumber:1.5},{accentColor:'red; background:url(https://x)'},{design:'arbitrary'},{motion:'script'}])expect(hyperframesTitleSchema.safeParse({title:'Title',...value}).success).toBe(false);
});
it('separates a real chapter label from subtitle, uses a flat black layout and reaches readability quickly',()=>{
  const html=motionTitleComposition({title:'Code Is Memory',subtitle:'A lasting mental model',chapterNumber:1,design:'editorial',durationSeconds:2,theme:'amber',format:'landscape'});
  expect(html).toContain('data-design="editorial"');expect(html).toContain('class="chapter-number">01</span>');expect(html).toContain('A lasting mental model');
  expect(html).not.toContain('radial-gradient');expect(html).toContain('data-duration="2"');expect(html).toContain('0.18');
});
it('keeps preview isolated, scriptless and generated from the same visual composition',()=>{
  const input={title:'<img src=x onerror=alert(1)>',chapterNumber:2,design:'minimal' as const,durationSeconds:2,format:'square' as const,theme:'amber' as const};
  const preview=motionTitlePreview(input);
  expect(preview).toContain('viewBox="0 0 1080 1080"');expect(preview).toContain('default-src');expect(preview).not.toContain('<script>');expect(preview).toContain('&lt;img src=x onerror=alert(1)&gt;');expect(preview).toContain('data-design="minimal"');
});
it('keeps short-card seeks deterministic and readable at both boundaries',async()=>{
  const html=motionTitleComposition({title:'Runtime Verification',chapterNumber:3,durationSeconds:2,theme:'amber',format:'landscape'});
  const {timeline,copy}=compositionState(html);
  expect(timeline.duration()).toBe(2);expect(Number(copy.style.opacity)).toBeGreaterThanOrEqual(.82);
  timeline.seek(.18);expect(copy.style.opacity).toBe('1');timeline.seek(1.99);expect(copy.style.opacity).toBe('1');
  timeline.seek(0);const zero=copy.style.cssText;timeline.seek(1);timeline.seek(0);expect(copy.style.cssText).toBe(zero);document.body.innerHTML='';
});
it('supports a genuinely still card and classic compatibility without injecting accent styles',async()=>{
  for(const design of ['editorial','minimal','classic'] as const){
    const html=motionTitleComposition({title:'Card',chapterNumber:2,motion:'none',design,accentColor:'#88aaff',durationSeconds:2,format:'landscape',theme:'amber'});
    expect(html).toContain('#88aaff');const {copy}=compositionState(html);expect(copy.style.opacity).toBe('1');expect(copy.style.translate).toBe('0 0px');document.body.innerHTML='';
  }
});

function compositionState(html:string){
  document.body.innerHTML=/<body>([\s\S]*?)<script>/u.exec(html)?.[1]??'';
  const target={__timelines:{} as Record<string,{seek:(seconds:number)=>unknown;duration:()=>number}>};
  const source=/<script>([\s\S]*?)<\/script>/u.exec(html)?.[1]??'';
  new Function('document','window',source)(document,target);
  return {timeline:target.__timelines['openscene-title']!,copy:document.querySelector<HTMLElement>('#copy')!};
}
it('keeps the clip bounds explicit when the video renderer isolates the timed element',()=>{
  const html=motionTitleComposition({title:'Chapter',chapterNumber:1,durationSeconds:2,format:'landscape',theme:'amber'});
  expect(html).toContain('#copy{width:1593.6px;height:896.4px;');
  expect(html).not.toContain('#copy{height:100%');
});
it('fades chapter copy independently from entrance movement without changing its duration',()=>{
  const html=motionTitleComposition({title:'Fade test',chapterNumber:1,motion:'none',fadeInMs:500,fadeOutMs:500,durationSeconds:2,format:'landscape',theme:'amber'});
  const {timeline,copy}=compositionState(html);expect(copy.style.opacity).toBe('0');timeline.seek(.25);expect(Number(copy.style.opacity)).toBe(.5);timeline.seek(1);expect(copy.style.opacity).toBe('1');timeline.seek(1.75);expect(Number(copy.style.opacity)).toBe(.5);timeline.seek(2);expect(copy.style.opacity).toBe('0');expect(timeline.duration()).toBe(2);
});
it.each(['editorial','minimal','classic'] as const)('keeps %s movement independent from explicit fade opacity',design=>{
  const input={title:'Independent',chapterNumber:1,motion:'subtle' as const,design,durationSeconds:2,format:'landscape' as const,theme:'amber' as const};
  const plain=compositionState(motionTitleComposition({...input,fadeInMs:0,fadeOutMs:0}));expect(plain.copy.style.opacity).toBe('1');plain.timeline.seek(.1);expect(plain.copy.style.opacity).toBe('1');
  const faded=compositionState(motionTitleComposition({...input,fadeInMs:500,fadeOutMs:500}));expect(faded.copy.style.opacity).toBe('0');faded.timeline.seek(.1);expect(Number(faded.copy.style.opacity)).toBeCloseTo(.2);faded.timeline.seek(1.9);expect(Number(faded.copy.style.opacity)).toBeCloseTo(.2);
});
it('retains the older website-cover entrance unless its caller explicitly sets fades',()=>{
  const input={title:'Website',durationSeconds:2,format:'landscape' as const,theme:'amber' as const};
  const legacy=compositionState(motionTitleComposition(input,{hostname:'example.com'}));expect(legacy.copy.style.opacity).toBe('0');legacy.timeline.seek(1);expect(legacy.copy.style.opacity).toBe('1');
  const explicit=compositionState(motionTitleComposition({...input,fadeInMs:0,fadeOutMs:0},{hostname:'example.com'}));expect(explicit.copy.style.opacity).toBe('1');
});

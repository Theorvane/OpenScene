import { fadeDurations } from '../shared/clipFades';
import type { HyperframesTitle } from '../shared/comfyShot';
const frames = { landscape: [1920, 1080], portrait: [1080, 1920], square: [1080, 1080] } as const;
const palettes = { indigo: ['#15132d', '#a89aff'], amber: ['#271811', '#ffc16e'], mono: ['#16191e', '#e5eaf0'] } as const;
const escapeText = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

export type WebsiteTitle = { readonly hostname: string; readonly coverFile?: 'cover.jpg' | 'cover.png' | 'cover.webp' };
function classicComposition<T extends HyperframesTitle>(input: T, website?: WebsiteTitle): string {
  const [width, height] = frames[input.format];
  const [background, themeAccent] = palettes[input.theme];
  const accent = input.accentColor && /^#[\da-fA-F]{6}$/u.test(input.accentColor) ? input.accentColor : themeAccent;
  const duration = input.durationSeconds;
  const cover = website?.coverFile ? `<img class="cover" src="${website.coverFile}" alt="">` : '';
  const domain = website ? `<small>${escapeText(website.hostname)}</small>` : '';
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>OpenScene Motion Title</title>
<style>
body{margin:0} #stage{width:${width}px;height:${height}px;overflow:hidden;box-sizing:border-box;display:grid;align-content:center;padding:10%;font-family:system-ui,sans-serif;color:#fff;background:radial-gradient(ellipse at 100% 0%,${background},#090a0e 75%)}
#copy{width:100%;overflow-wrap:anywhere} #stage[data-cover]{padding:6% 9%}
.cover{width:100%;height:${input.format === 'landscape' ? 360 : input.format === 'square' ? 370 : 670}px;object-fit:contain;object-position:left center;display:block;margin:0 0 4%}
small{display:block;color:${accent};font-size:${input.format === 'portrait' ? 32 : 36}px;margin:3% 0 0}
#stage[data-cover] h1{font-size:${input.format === 'landscape' ? 82 : 68}px} .accent{display:block;width:12%;height:7px;background:${accent};margin-bottom:4%}
h1{margin:0;font-size:${input.format === 'landscape' ? 114 : 80}px;letter-spacing:-.045em;line-height:1.07}
p{margin:3% 0 0;color:${accent};font-size:${input.format === 'landscape' ? 46 : 38}px;line-height:1.25}
</style></head><body>
<main id="stage"${cover ? ' data-cover' : ''} data-composition-id="openscene-title" data-start="0" data-duration="${duration}" data-width="${width}" data-height="${height}">
  <div id="copy" class="clip" data-start="0" data-duration="${duration}" data-track-index="0">${cover}${input.chapterNumber === undefined ? '' : `<small class="chapter-number">CHAPTER ${input.chapterNumber}</small>`}<i class="accent"></i><h1>${escapeText(input.title)}</h1>${input.subtitle ? `<p>${escapeText(input.subtitle)}</p>` : ''}${domain}</div>
</main>
${timelineScript({...input, design:'classic'}, website!==undefined && input.fadeInMs===undefined && input.fadeOutMs===undefined)}</body></html>`;
}

export const MOTION_TITLE_FRAMES=frames;
export const MOTION_TITLE_ACCENTS={indigo:'#a89aff',amber:'#f4bb73',mono:'#c9cdd3'} as const;
/** Conservative glyph estimates keep the same scriptless preview and export layout. */
function fittedFont(text:string,width:number,height:number,maximum:number,lineHeight:number):number{
  const weight=[...text].reduce((sum,char)=>sum+(/\s/u.test(char)?.4:/[\u0020-\u007e]/u.test(char)?.7:1.1),0);
  const min=16;
  for(let size=maximum;size>=min;size-=2){
    const lines=Math.max(text.split('\n').length,Math.ceil(weight*size/width)+1);
    if(lines*size*lineHeight<=height*.9)return size;
  }
  return min;
}
function titleMarkup(input:HyperframesTitle):{style:string;markup:string}{
  const [width,height]=frames[input.format];
  const minimal=input.design==='minimal';const landscape=input.format==='landscape';
  const accent=input.accentColor&&/^#[\da-fA-F]{6}$/u.test(input.accentColor)?input.accentColor:MOTION_TITLE_ACCENTS[input.theme];
  const titleSize=fittedFont(input.title,width*.82,height*.46,landscape?154:input.format==='portrait'?124:116,1.08);
  const subtitleSize=fittedFont(input.subtitle??'',width*.8,height*.18,landscape?36:30,1.4);
  const number=input.chapterNumber===undefined?'':String(input.chapterNumber).padStart(2,'0');
  const meta=number?`<div class="chapter-meta"><span class="chapter-label">CHAPTER</span><span class="chapter-number">${escapeText(number)}</span></div>`:'<div class="chapter-meta chapter-meta--empty" aria-hidden="true"><span class="chapter-mark"></span></div>';
  return {style:`
html,body{margin:0;width:100%;height:100%}*{box-sizing:border-box}
#stage{width:${width}px;height:${height}px;overflow:hidden;background:#08090b;color:#f5f5f3;font-family:Arial,"Noto Sans",system-ui,sans-serif;padding:${height*.085}px ${width*.085}px;--accent:${accent}}
#copy{width:${width*.83}px;height:${height*.83}px;display:grid;grid-template-rows:auto 1fr auto;min-width:0}
.chapter-meta{display:flex;align-items:center;gap:20px;min-height:64px}.chapter-label{font-size:${landscape?22:20}px;letter-spacing:.24em;font-weight:600;color:#afb1b5}.chapter-number{font-size:${landscape?48:44}px;line-height:1;letter-spacing:-.06em;color:var(--accent);font-weight:600}
.chapter-mark{display:block;width:48px;height:4px;background:var(--accent)}
.title-body{display:flex;flex-direction:column;justify-content:center;gap:${landscape?30:26}px;min-height:0}
h1{font-size:${titleSize}px;letter-spacing:-.055em;line-height:1.08;font-weight:700;margin:0;overflow-wrap:anywhere;word-break:keep-all;white-space:pre-line;text-wrap:balance}
p{font-size:${subtitleSize}px;line-height:1.4;letter-spacing:-.015em;color:#aaaeb5;margin:0;max-width:94%;overflow-wrap:anywhere;word-break:keep-all;white-space:pre-line}
.chapter-footer{height:24px;display:flex;align-items:center}.chapter-rule{height:3px;width:100%;background:#24262a;position:relative}.chapter-rule:before{content:"";display:block;width:120px;height:3px;background:var(--accent)}
#stage[data-design="minimal"] #copy{text-align:center}#stage[data-design="minimal"] .chapter-meta{justify-content:center}#stage[data-design="minimal"] .title-body{align-items:center}#stage[data-design="minimal"] h1{letter-spacing:-.045em}#stage[data-design="minimal"] .chapter-footer{justify-content:center}#stage[data-design="minimal"] .chapter-rule{width:64px;background:var(--accent)}#stage[data-design="minimal"] .chapter-rule:before{display:none}
`,markup:`<main id="stage" data-design="${minimal?'minimal':'editorial'}" data-composition-id="openscene-title" data-start="0" data-duration="${input.durationSeconds}" data-width="${width}" data-height="${height}"><div id="copy" class="clip" data-start="0" data-duration="${input.durationSeconds}" data-track-index="0">${meta}<div class="title-body"><h1>${escapeText(input.title)}</h1>${input.subtitle?`<p>${escapeText(input.subtitle)}</p>`:''}</div><div class="chapter-footer" aria-hidden="true"><span class="chapter-rule"></span></div></div></main>`};
}
function timelineScript(input:HyperframesTitle,legacyOpacity=false):string{
  const fades=fadeDurations(input.durationSeconds*1000,input);
  const classic=input.design==='classic';const entry=classic?.65:.18;const distance=classic?46:12;
  return `<script>
const copy=document.querySelector('#copy');
const applyFrame=(seconds)=>{const progress=Math.max(0,Math.min(1,seconds/${entry}));const ease=1-Math.pow(1-progress,3);const fade=Math.max(0,Math.min(1,${fades.fadeInMs?`seconds*1000/${fades.fadeInMs}`:'1'},${fades.fadeOutMs?`(${input.durationSeconds}-seconds)*1000/${fades.fadeOutMs}`:'1'}));copy.style.opacity=String(fade*(${legacyOpacity&&input.motion!=='none'?'ease':'1'}));copy.style.translate='0 '+(${input.motion==='none'?'0':`(1-ease)*${distance}`})+'px';};
const timeline={duration:()=>${input.durationSeconds},totalDuration:()=>${input.durationSeconds},pause:()=>timeline,seek:seconds=>{applyFrame(seconds);return timeline;},time:seconds=>{applyFrame(seconds);return timeline;},totalTime:seconds=>{applyFrame(seconds);return timeline;}};
window.__timelines={'openscene-title':timeline};applyFrame(0);
</script>`;
}
export function motionTitleComposition<T extends HyperframesTitle>(input:T,website?:WebsiteTitle):string{
  if(website||input.design==='classic')return classicComposition(input,website);
  const {style,markup}=titleMarkup(input);
  return `<!doctype html><html><head><meta charset="utf-8"><title>OpenScene Chapter Card</title><style>${style}</style></head><body>${markup}${timelineScript(input)}</body></html>`;
}
export function motionTitlePreview(input:HyperframesTitle):string{
  const [width,height]=frames[input.format];
  if(input.design==='classic'){
    const html=classicComposition(input).replace(/<script>[\s\S]*?<\/script>/u,'');
    const style=/<style>([\s\S]*?)<\/style>/u.exec(html)?.[1]??'';
    const markup=/<body>([\s\S]*?)<\/body>/u.exec(html)?.[1]??'';
    return previewDocument(width,height,style,markup);
  }
  const {style,markup}=titleMarkup(input);return previewDocument(width,height,style,markup);
}
function previewDocument(width:number,height:number,style:string,markup:string):string{
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><style>${style}html,body{overflow:hidden}svg{display:block;width:100%;height:100%}</style></head><body><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" preserveAspectRatio="xMidYMid meet"><foreignObject width="${width}" height="${height}"><div xmlns="http://www.w3.org/1999/xhtml">${markup}</div></foreignObject></svg></body></html>`;
}

// @vitest-environment jsdom
import {act,createElement} from 'react';
import {createRoot} from 'react-dom/client';
import {expect,it,vi} from 'vitest';
const modulePath='../src/renderer/src/HyperframesTitleDialog';
const i18nPath='../src/renderer/src/i18n';
it('previews and submits the same chapter design controls without rendering during editing',async()=>{
  Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});const {setLanguage}=await import(i18nPath);setLanguage('en');
  const {HyperframesTitleDialog}=await import(modulePath);const render=vi.fn(async()=>null);
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
  try{
    await act(async()=>root.render(createElement(HyperframesTitleDialog,{disabled:false,onRender:render})));
    await act(async()=>host.querySelector('button')!.click());
    const dialog=document.querySelector('[role=dialog]')!;
    async function field(name:string,value:string){const input=dialog.querySelector<HTMLInputElement>(`[name="${name}"]`)!;await act(async()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}));});}
    await field('title','Code Is Memory');await field('chapterNumber','3');await field('duration','2');
    const fade=dialog.querySelector<HTMLInputElement>('input[aria-label="Fade in (s)"]')!;
    await act(async()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(fade,'0.4');fade.dispatchEvent(new Event('input',{bubbles:true}));});
    await act(async()=>fade.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true})));
    const preview=dialog.querySelector('iframe')!;expect(preview.getAttribute('sandbox')).toBe('');expect(preview.title).toBe('Card preview');expect(preview.srcdoc).toContain('class="chapter-number">03</span>');
    expect(render).not.toHaveBeenCalled();
    await act(async()=>dialog.querySelector('form')!.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})));
    expect(render).toHaveBeenCalledWith(expect.objectContaining({title:'Code Is Memory',chapterNumber:3,design:'editorial',durationSeconds:2,motion:'subtle',fadeInMs:400}));
  }finally{await act(async()=>root.unmount());host.remove();}
});

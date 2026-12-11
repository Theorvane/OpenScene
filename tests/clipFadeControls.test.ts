// @vitest-environment jsdom
import {act,createElement} from 'react';
import {createRoot} from 'react-dom/client';
import {expect,it,vi} from 'vitest';
const componentPath='../src/renderer/src/editor/ClipFadeControls';const i18nPath='../src/renderer/src/i18n';
it('commits seconds as milliseconds, exposes fitted durations and resets both edges together',async()=>{
  Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});const {setLanguage}=await import(i18nPath);setLanguage('en');
  const {ClipFadeControls}=await import(componentPath);const change=vi.fn();const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
  try{
    await act(async()=>root.render(createElement(ClipFadeControls,{effects:{fadeInMs:500,fadeOutMs:500},durationMs:500,onChange:change,resetKey:'clip',disabled:false})));
    expect(host.textContent).toContain('0.250');
    expect(host.querySelectorAll('.clip-fade-field__label')).toHaveLength(2);
    expect(host.querySelector('.clip-fade-field__label')?.textContent).toBe('Fade in (s)');
    const field=host.querySelector<HTMLInputElement>('input[aria-label="Fade in (s)"]')!;
    await act(async()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(field,'0.75');field.dispatchEvent(new Event('input',{bubbles:true}));});
    await act(async()=>field.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true})));
    expect(change).toHaveBeenCalledWith({fadeInMs:750});
    await act(async()=>host.querySelector<HTMLButtonElement>('[aria-label="Reset fades"]')!.click());
    expect(change).toHaveBeenLastCalledWith({fadeInMs:0,fadeOutMs:0});
  }finally{await act(async()=>root.unmount());host.remove();}
});

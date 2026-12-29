// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
const modulePath = '../src/renderer/src/GenerateSpeechDialog';
const i18nPath = '../src/renderer/src/i18n';
const { setLanguage } = await import(i18nPath);
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let cleanup = async () => {};
afterEach(async () => cleanup());
async function mount(start?: () => Promise<unknown>) {
  const { GenerateSpeechDialog } = await import(modulePath); setLanguage('en');
  const api = { speechConnections: vi.fn(async () => ({ ok:true,value:[{provider:'openai_tts',id:'connection',label:'OpenAI'}] })),
    speechVoices: vi.fn(async () => ({ ok:true,value:[{id:'marin',name:'Marin'}] })),
    speechStart: vi.fn(start ?? (async () => ({ok:true,value:{jobId:'job',projectId:'project',provider:'openai_tts',status:'ready',previewUrl:'video-tool-asset://speech-preview/job',durationMs:1000}}))),
    speechCancel: vi.fn(async () => ({ok:true,value:{}})), speechImport: vi.fn(async () => ({ok:true,value:{projectId:'project',asset:{id:'audio',kind:'audio',displayName:'Voice.wav'}}})) };
  Object.assign(window,{videoTool:api});
  const editor = {project:{id:'project',assets:[]},isBusy:false,mergeAssetsIntoProject:vi.fn(),placeAssetOnTimeline:vi.fn()};
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
  cleanup=async()=>{await act(async()=>root.unmount());host.remove();};
  await act(async()=>root.render(createElement(GenerateSpeechDialog,{editor})));
  await act(async()=>host.querySelector('button')!.click());
  return {api,editor,host,changeProject:async()=>{await act(async()=>root.render(createElement(GenerateSpeechDialog,{editor:{...editor,project:{id:'other',assets:[]}}})));}};
}
async function text(value:string) {
  const field=document.querySelector('textarea')!;
  await act(async()=>{Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value')!.set!.call(field,value);field.dispatchEvent(new Event('input',{bubbles:true}));});
}
it('requires exact-request paid consent, previews without importing, and saves into the current editor without replacing its timeline',async()=>{
  const {api,editor}=await mount();await text('Hello world');
  const generate=()=>[...document.querySelectorAll<HTMLButtonElement>('[role=dialog] button')].find(b=>b.textContent==='Generate voice')!;
  expect(generate().disabled).toBe(true);expect(api.speechStart).not.toHaveBeenCalled();
  await act(async()=>document.querySelector<HTMLInputElement>('[type=checkbox]')!.click());
  await text('A changed script');expect(generate().disabled).toBe(true);
  await act(async()=>document.querySelector<HTMLInputElement>('[type=checkbox]')!.click());
  await act(async()=>generate().click());
  expect(api.speechStart).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({script:'A changed script',approved:true,connectionId:'connection',voiceId:'marin'}));
  expect(document.querySelector('audio')?.src).toContain('speech-preview');expect(api.speechImport).not.toHaveBeenCalled();
  await act(async()=>[...document.querySelectorAll<HTMLButtonElement>('[role=dialog] button')].find(b=>b.textContent==='Save voice to project')!.click());
  expect(editor.mergeAssetsIntoProject).toHaveBeenCalledWith('project',[expect.objectContaining({id:'audio'})]);expect(editor.placeAssetOnTimeline).not.toHaveBeenCalled();
});
it('cancels a start response that arrives after closing the dialog',async()=>{
  let finish!:(value:unknown)=>void;const {api}=await mount(()=>new Promise(resolve=>{finish=resolve;}));await text('Hello');
  await act(async()=>document.querySelector<HTMLInputElement>('[type=checkbox]')!.click());
  await act(async()=>[...document.querySelectorAll<HTMLButtonElement>('[role=dialog] button')].find(b=>b.textContent==='Generate voice')!.click());
  await act(async()=>document.querySelector<HTMLButtonElement>('[aria-label="Close dialog"]')!.click());
  await act(async()=>finish({ok:true,value:{jobId:'late',projectId:'project',status:'generating'}}));
  expect(api.speechCancel).toHaveBeenCalledWith({projectId:'project',jobId:'late'});expect(api.speechImport).not.toHaveBeenCalled();
});
it('clears API keys on provider changes and never exposes saved secrets in connection rows',async()=>{
  const settingsPath='../src/renderer/src/SpeechGenerationSettings';const {SpeechGenerationSettings}=await import(settingsPath);setLanguage('en');
  const configure=vi.fn(async()=>({ok:true,value:[{provider:'elevenlabs',id:'saved',label:'ElevenLabs'}]}));
  Object.assign(window,{videoTool:{speechConnections:async()=>({ok:true,value:[]}),speechConfigure:configure}});
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host);cleanup=async()=>{await act(async()=>root.unmount());host.remove();};
  await act(async()=>root.render(createElement(SpeechGenerationSettings,{visible:true})));
  const input=host.querySelector('input')!;
  async function key(value:string){await act(async()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}));});}
  await key('first-secret');expect(input.type).toBe('password');
  await act(async()=>{const select=host.querySelector('select')!;select.value='elevenlabs';select.dispatchEvent(new Event('change',{bubbles:true}));});
  expect(input.value).toBe('');await key('new-secret');
  await act(async()=>host.querySelector('form')!.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})));
  expect(configure).toHaveBeenCalledExactlyOnceWith({kind:'connect',provider:'elevenlabs',apiKey:'new-secret'});
  expect(input.value).toBe('');expect(host.textContent).not.toContain('new-secret');expect(host.textContent).toContain('Connected');
});

it('surfaces a main-process denial, resets consent, and does not import',async()=>{
  const {api,editor}=await mount(async()=>({ok:false,error:{code:'PERMISSION_DENIED',message:'Voice generation was cancelled or not approved. No provider request was sent.'}}));
  await text('Denied narration');
  await act(async()=>document.querySelector<HTMLInputElement>('[type=checkbox]')!.click());
  const generate=[...document.querySelectorAll<HTMLButtonElement>('[role=dialog] button')].find(b=>b.textContent==='Generate voice')!;
  await act(async()=>generate.click());
  expect(api.speechStart).toHaveBeenCalledOnce();
  expect(document.querySelector('[role=alert]')?.textContent).toContain('cancelled or not approved');
  expect(document.querySelector<HTMLInputElement>('[type=checkbox]')!.checked).toBe(false);
  expect(api.speechImport).not.toHaveBeenCalled();
  expect(editor.mergeAssetsIntoProject).not.toHaveBeenCalled();
});
it('cancels a late generation from the previous project without attaching it to the next edit',async()=>{
  let finish!:(value:unknown)=>void;const {api,editor,changeProject}=await mount(()=>new Promise(resolve=>{finish=resolve;}));await text('Old project script');
  await act(async()=>document.querySelector<HTMLInputElement>('[type=checkbox]')!.click());
  await act(async()=>[...document.querySelectorAll<HTMLButtonElement>('[role=dialog] button')].find(b=>b.textContent==='Generate voice')!.click());
  await changeProject();await act(async()=>finish({ok:true,value:{jobId:'old-job',projectId:'project',status:'generating'}}));
  expect(api.speechCancel).toHaveBeenCalledWith({projectId:'project',jobId:'old-job'});expect(api.speechImport).not.toHaveBeenCalled();expect(editor.mergeAssetsIntoProject).not.toHaveBeenCalled();expect(document.querySelector('textarea')!.value).toBe('');
});

import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { SpeechGenerationService, type SpeechGenerationApprovalRequest } from '../src/main/speechGenerationService';
import { ProjectStore } from '../src/main/projectStore';
import { AssetLibraryStore } from '../src/main/assetLibraryStore';
import { encodeSpeechWav } from '../src/main/speechGenerationProviders';
const directories: string[] = [];
afterEach(async () => { for (const path of directories.splice(0)) await rm(path, { recursive: true, force: true }); });
async function fixture(
  synthesize = vi.fn(async () => encodeSpeechWav(Buffer.alloc(48000))),
  confirmGeneration = vi.fn(async (_request: SpeechGenerationApprovalRequest) => true)
) {
  const directory = await mkdtemp(join(tmpdir(), 'openscene-speech-')); directories.push(directory);
  const projects = new ProjectStore(join(directory, 'projects')); const assets = new AssetLibraryStore(join(directory, 'projects'), projects); const project = await projects.create({ name: 'Talk' });
  const secrets = new Map<string, string>(); const credentials = { getCredentialValue: vi.fn(async (key: string) => secrets.get(key)), setCredential: vi.fn(async (key: string, value: string) => { secrets.set(key, value); }) };
  const notify = vi.fn(); const service = new SpeechGenerationService(join(directory, 'jobs'), projects, assets, credentials, notify, { synthesize, confirmGeneration });
  const response = await service.configure({ kind: 'connect', provider: 'openai_tts', apiKey: 'private-key' });
  if (!response.ok) throw new Error('connect failed');
  const input = { projectId: project.id, provider: 'openai_tts', connectionId: response.value[0]!.id, voiceId: 'marin', script: 'Hello!', delivery: 'neutral', speed: 1, approved: true };
  return { directory, projects, assets, project, service, input, synthesize, confirmGeneration, credentials, notify };
}
async function ready(service: SpeechGenerationService, request: { projectId: string; jobId: string }) {
  await vi.waitFor(() => { const job = service.get(request); expect(job.ok && job.value.status).toBe('ready'); });
}
it('pins encrypted connections, requires consent and keeps credentials out of public data', async () => {
  const { service, input, synthesize, confirmGeneration } = await fixture();
  expect(JSON.stringify(await service.connections())).not.toContain('private-key');
  expect((await service.start({ ...input, approved: false })).ok).toBe(false);
  await service.configure({ kind: 'connect', provider: 'openai_tts', apiKey: 'replacement' });
  expect((await service.start(input)).ok).toBe(false); expect(synthesize).not.toHaveBeenCalled(); expect(confirmGeneration).not.toHaveBeenCalled(); await service.shutdown();
});
it('previews a measured WAV and imports it once concurrently without replacing the timeline', async () => {
  const { service, input, projects, assets, project, notify, synthesize, confirmGeneration } = await fixture(); const original = project.timeline;
  const start = await service.start(input); if (!start.ok) throw new Error('start'); const request = { projectId: project.id, jobId: start.value.jobId }; await ready(service, request);
  const preview = await service.openPreview(request.jobId); expect(preview?.mimeType).toBe('audio/wav'); expect((await preview?.file.readFile())?.toString('ascii', 0, 4)).toBe('RIFF'); await preview?.file.close();
  const [first, second] = await Promise.all([service.import(request), service.import(request)]);
  expect(first).toEqual(second); if (!first.ok) throw new Error('import');
  expect(first.value.asset.kind).toBe('audio'); expect(first.value.asset.metadata?.durationMs).toBe(1000);
  expect((await projects.open(project.id))?.assets).toHaveLength(1); expect((await projects.open(project.id))?.timeline).toEqual(original);
  expect(notify).toHaveBeenCalledWith(project.id, first.value.asset);
  expect(confirmGeneration).toHaveBeenCalledOnce();
  expect(synthesize).toHaveBeenCalledOnce();
  await service.shutdown(); expect(await service.openPreview(request.jobId)).toBeNull();
  const source = await assets.openPlaybackSource(project.id, first.value.asset.id); expect(source).not.toBeNull(); await source?.file.close();
});
it('retries metadata after an import failure without duplicating an already committed asset', async () => {
  const { service, input, assets, project, projects } = await fixture();
  const update = vi.spyOn(assets, 'updateMetadata'); update.mockRejectedValueOnce(new Error('private/path'));
  const start = await service.start(input); if (!start.ok) throw new Error('start'); const request = { projectId: project.id, jobId: start.value.jobId }; await ready(service, request);
  expect((await service.import(request)).ok).toBe(false); expect((await projects.open(project.id))?.assets).toHaveLength(1);
  expect((await service.import(request)).ok).toBe(true); expect((await projects.open(project.id))?.assets).toHaveLength(1); await service.shutdown();
});
it('cancels generation, rejects a late response and cleans temporary bytes', async () => {
  let complete!: (value: ReturnType<typeof encodeSpeechWav>) => void;
  const synthesize = vi.fn(() => new Promise<ReturnType<typeof encodeSpeechWav>>(resolve => { complete = resolve; }));
  const { service, input, project, directory } = await fixture(synthesize);
  const start = await service.start(input); if (!start.ok) throw new Error('start'); const request = { projectId: project.id, jobId: start.value.jobId };
  await vi.waitFor(() => expect(synthesize).toHaveBeenCalledOnce());
  await service.cancel(request); complete(encodeSpeechWav(Buffer.alloc(48000))); await service.shutdown();
  expect(await readdir(join(directory, 'jobs')).catch(error => { if (error.code === 'ENOENT') return []; throw error; })).toEqual([]); expect(service.get(request)).toMatchObject({ ok: true, value: { status: 'cancelled' } });
});
it('does not generate for a missing project or allow a cancelled preview to import', async () => {
  const { service, input, synthesize, project } = await fixture(); expect((await service.start({ ...input, projectId: 'missing' })).ok).toBe(false); expect(synthesize).not.toHaveBeenCalled();
  const start = await service.start(input); if (!start.ok) throw new Error('start'); const request = { projectId: project.id, jobId: start.value.jobId }; await ready(service, request);
  await service.cancel(request); expect((await service.import(request)).ok).toBe(false); expect(await service.openPreview(request.jobId)).toBeNull(); await service.shutdown();
});
it('bounds concurrent starts before filesystem checks and invalidates active jobs on reconnect',async()=>{
  const completions:((audio:ReturnType<typeof encodeSpeechWav>)=>void)[]=[];
  const synthesize=vi.fn(()=>new Promise<ReturnType<typeof encodeSpeechWav>>(resolve=>completions.push(resolve)));
  const {service,input}=await fixture(synthesize);
  const results=await Promise.all([service.start(input),service.start(input),service.start(input)]);
  expect(results.filter(r=>r.ok)).toHaveLength(2);await vi.waitFor(()=>expect(synthesize).toHaveBeenCalledTimes(2));
  await service.configure({kind:'connect',provider:'openai_tts',apiKey:'new-key'});
  for(const result of results)if(result.ok)expect(service.get({projectId:input.projectId,jobId:result.value.jobId})).toMatchObject({ok:true,value:{status:'cancelled'}});
  for(const complete of completions)complete(encodeSpeechWav(Buffer.alloc(48000)));await service.shutdown();
});
it('preserves an import once persistence begins even if cancellation or shutdown arrives',async()=>{
  const {service,input,assets,project,projects}=await fixture();
  const started=await service.start(input);if(!started.ok)throw new Error('start');const request={projectId:project.id,jobId:started.value.jobId};await ready(service,request);
  const original=assets.import.bind(assets);let enter!:()=>void;const entered=new Promise<void>(resolve=>{enter=resolve;});let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;});
  vi.spyOn(assets,'import').mockImplementation(async input=>{enter();await gate;return original(input);});
  const saving=service.import(request);await entered;
  const cancelling=service.cancel(request);const stopping=service.shutdown();release();
  const saved=await saving;expect((await cancelling).ok).toBe(true);await stopping;expect(saved.ok).toBe(true);expect((await projects.open(project.id))?.assets).toHaveLength(1);expect(await service.openPreview(request.jobId)).toBeNull();
});
it('blocks old-connection starts while credential replacement is pending',async()=>{
  const {service,input,credentials,synthesize}=await fixture();const original=credentials.setCredential.getMockImplementation()!;
  let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;});
  credentials.setCredential.mockImplementation(async(key,value)=>{await gate;return original(key,value);});
  const replacing=service.configure({kind:'disconnect',provider:'openai_tts'});
  expect((await service.start(input)).ok).toBe(false);expect(synthesize).not.toHaveBeenCalled();
  release();await replacing;await service.shutdown();
});
it('rechecks the saved project after paid approval and before asset import',async()=>{
  const {service,input,projects,project,assets}=await fixture();const start=await service.start(input);if(!start.ok)throw new Error('start');
  const request={projectId:project.id,jobId:start.value.jobId};await ready(service,request);await projects.delete(project.id);
  const importing=vi.spyOn(assets,'import');expect((await service.import(request)).ok).toBe(false);expect(importing).not.toHaveBeenCalled();await service.shutdown();
});
it('cleans the abandoned preview after an in-flight save settles without requiring app shutdown',async()=>{
  const {service,input,assets,project,projects,directory}=await fixture();const started=await service.start(input);if(!started.ok)throw new Error('start');
  const request={projectId:project.id,jobId:started.value.jobId};await ready(service,request);
  const original=assets.updateMetadata.bind(assets);let enter!:()=>void;const entered=new Promise<void>(resolve=>{enter=resolve;});let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;});
  vi.spyOn(assets,'updateMetadata').mockImplementation(async input=>{enter();await gate;return original(input);});
  const saving=service.import(request);await entered;const closing=service.cancel(request);release();
  expect((await saving).ok).toBe(true);expect((await closing).ok).toBe(true);
  expect(await service.openPreview(request.jobId)).toBeNull();expect(await readdir(join(directory,'jobs'))).toEqual([]);
  expect((await projects.open(project.id))?.assets).toHaveLength(1);await service.shutdown();
});
it('requires main-owned confirmation for direct starts and blocks provider work on deny',async()=>{
  const confirmGeneration=vi.fn(async (_request:SpeechGenerationApprovalRequest)=>false);
  const {service,input,synthesize,project}=await fixture(undefined,confirmGeneration);
  const result=await service.start(input);
  expect(result).toMatchObject({ok:false,error:{code:'PERMISSION_DENIED'}});
  expect(confirmGeneration).toHaveBeenCalledExactlyOnceWith({
    projectId:project.id,provider:'OpenAI',model:'gpt-realtime-2.1-mini',input:'Hello!',
    transmission:expect.stringMatching(/OpenAI/),cost:expect.stringMatching(/Unknown/i)
  });
  expect(synthesize).not.toHaveBeenCalled();
  await service.shutdown();
});
it('skips the confirmation dialog only for the main-process agent-graph path and never rebills saving',async()=>{
  const confirmGeneration=vi.fn(async ()=>false);
  const {service,input,synthesize,project}=await fixture(undefined,confirmGeneration);
  const started=await service.start(input,undefined,'agent-graph');if(!started.ok)throw new Error('start');
  const request={projectId:project.id,jobId:started.value.jobId};await ready(service,request);
  const [first,second]=await Promise.all([service.import(request),service.import(request)]);
  expect(first.ok).toBe(true);expect(second).toEqual(first);
  expect(confirmGeneration).not.toHaveBeenCalled();
  expect(synthesize).toHaveBeenCalledOnce();
  await service.shutdown();
});
it('rejects a connection change while direct confirmation is pending without synthesis',async()=>{
  let release!:(value:boolean)=>void;const pending=new Promise<boolean>(resolve=>{release=resolve;});
  const confirmGeneration=vi.fn(async ()=>pending);
  const {service,input,synthesize}=await fixture(undefined,confirmGeneration);
  const starting=service.start(input);
  await vi.waitFor(()=>expect(confirmGeneration).toHaveBeenCalledOnce());
  await service.configure({kind:'connect',provider:'openai_tts',apiKey:'rotated-key'});
  release(true);
  expect(await starting).toMatchObject({ok:false,error:{code:'INVALID_INPUT',message:expect.stringMatching(/connection changed/i)}});
  expect(synthesize).not.toHaveBeenCalled();
  await service.shutdown();
});
it('rejects cancellation while direct confirmation is pending without synthesis',async()=>{
  let release!:(value:boolean)=>void;const pending=new Promise<boolean>(resolve=>{release=resolve;});
  const confirmGeneration=vi.fn(async ()=>pending);
  const {service,input,synthesize}=await fixture(undefined,confirmGeneration);
  const controller=new AbortController();
  const starting=service.start(input,controller.signal);
  await vi.waitFor(()=>expect(confirmGeneration).toHaveBeenCalledOnce());
  controller.abort();
  release(true);
  expect(await starting).toMatchObject({ok:false,error:{code:'INVALID_INPUT',message:expect.stringMatching(/cancelled before sending/i)}});
  expect(synthesize).not.toHaveBeenCalled();
  await service.shutdown();
});

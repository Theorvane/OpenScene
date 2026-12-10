import {expect,it,vi} from 'vitest';
import {parseClaudeQuota,readClaudeSubscriptionUsage,usageAccountKey} from '../src/main/localSubscriptionUsage';
it('normalizes actual Claude windows including zero and rejects malformed values',()=>{
  expect(parseClaudeQuota({five_hour:{utilization:0,resets_at:'2026-12-11T00:00:00Z'},seven_day:{utilization:42},seven_day_opus:{utilization:12}})).toEqual([{usedPercent:0,windowSeconds:18000,resetsAt:Date.parse('2026-12-11T00:00:00Z')},{usedPercent:42,windowSeconds:604800}]);
  expect(parseClaudeQuota({five_hour:{utilization:101},seven_day:{utilization:'2'}})).toEqual([]);
});
it('reads only fixed quota metadata with pinned credentials, never returns secrets, and rejects changed accounts',async()=>{
  const credential={accessToken:'private',accountId:'owned',expiresAt:Date.now()+600000};
  const read=vi.fn(async()=>credential);const fetcher=vi.fn(async(_url:string|URL|Request,_options?:RequestInit)=>new Response(JSON.stringify({five_hour:{utilization:25}})));
  const result=await readClaudeSubscriptionUsage(read,fetcher);
  expect(result).toMatchObject({windows:[{usedPercent:25}],accountKey:usageAccountKey('claude','owned')});expect(JSON.stringify(result)).not.toContain('private');
  expect(fetcher.mock.calls[0]?.[0]).toBe('https://api.anthropic.com/api/oauth/usage');expect(fetcher.mock.calls[0]?.[1]?.redirect).toBe('error');
  read.mockResolvedValueOnce(credential).mockResolvedValueOnce({...credential,accessToken:'replaced'});
  expect((await readClaudeSubscriptionUsage(read,fetcher))?.windows).toEqual([]);
});
it('does not fetch for absent or expired credentials and sanitizes errors',async()=>{
  const fetcher=vi.fn(async()=>{throw new Error('private token');});
  expect(await readClaudeSubscriptionUsage(async()=>null,fetcher)).toBeNull();
  expect((await readClaudeSubscriptionUsage(async()=>({accessToken:'private',expiresAt:1}),fetcher))?.windows).toEqual([]);expect(fetcher).not.toHaveBeenCalled();
  const result=await readClaudeSubscriptionUsage(async()=>({accessToken:'private'}),fetcher);expect(result?.windows).toEqual([]);expect(JSON.stringify(result)).not.toContain('private');
});
it.each(['darwin','win32','linux'] as const)('reads Claude credentials on %s through the platform store without invoking inference',async platform=>{
  const {readClaudeUsageCredential}=await import('../src/main/localSubscriptionUsage');
  const value={claudeAiOauth:{accessToken:'private',expiresAt:Date.now()+600000}};
  const readJson=vi.fn(async()=>value),keychain=vi.fn(async()=>JSON.stringify(value));
  expect(await readClaudeUsageCredential({platform,directory:'/owned/claude',customDirectory:false,readJson,keychain})).toMatchObject({accessToken:'private'});
  if(platform==='darwin'){expect(keychain).toHaveBeenCalledWith('Claude Code-credentials');expect(readJson).not.toHaveBeenCalled();}
  else{expect(keychain).not.toHaveBeenCalled();expect(readJson).toHaveBeenCalledWith(expect.stringContaining('.credentials.json'));}
});
it('falls back from missing Keychain to the configured file and bounds provider bodies',async()=>{
  const {readClaudeUsageCredential}=await import('../src/main/localSubscriptionUsage');
  const readJson=vi.fn(async()=>({claudeAiOauth:{accessToken:'private'}}));
  expect(await readClaudeUsageCredential({platform:'darwin',directory:'/configured',customDirectory:true,keychain:async()=>{throw new Error('locked');},readJson})).toMatchObject({accessToken:'private'});
  const result=await readClaudeSubscriptionUsage(async()=>({accessToken:'private'}),async()=>new Response('x'.repeat(300000)));
  expect(result?.windows).toEqual([]);
});
it('reads only a bounded synthetic Codex auth file and rejects API-key mode identity',async()=>{
  const {mkdtemp,writeFile,rm}=await import('node:fs/promises');const {tmpdir}=await import('node:os');const {join}=await import('node:path');
  const {readCodexCliAccountKey,readUsageJson}=await import('../src/main/localSubscriptionUsage');
  const directory=await mkdtemp(join(tmpdir(),'openscene-usage-test-'));vi.stubEnv('CODEX_HOME',directory);
  try{
    await writeFile(join(directory,'auth.json'),JSON.stringify({auth_mode:'chatgpt',tokens:{account_id:'owned',access_token:'private'}}));
    expect(await readCodexCliAccountKey()).toBe(usageAccountKey('codex','owned'));
    await writeFile(join(directory,'auth.json'),JSON.stringify({auth_mode:'apikey',tokens:{account_id:'owned'}}));expect(await readCodexCliAccountKey()).toBeUndefined();
    await writeFile(join(directory,'huge.json'),'x'.repeat(300000));await expect(readUsageJson(join(directory,'huge.json'))).rejects.toThrow();
  }finally{vi.unstubAllEnvs();await rm(directory,{recursive:true,force:true});}
});
it('never caches account B quota under the account A credential captured before a switch',async()=>{
  const {createClaudeUsageReader}=await import('../src/main/localSubscriptionUsage');
  const a={accessToken:'token-a',accountId:'A'},b={accessToken:'token-b',accountId:'B'};let current=a,calls=0;
  const read=async()=>{if(++calls===2)current=b;return current;};
  const fetcher=vi.fn(async(_url:string|URL|Request,options?:RequestInit)=>new Response(JSON.stringify({five_hour:{utilization:(options?.headers as Record<string,string>).Authorization==='Bearer token-a'?10:73}})));
  const reader=createClaudeUsageReader(read,fetcher);await reader();current=a;const again=await reader();
  expect(fetcher.mock.calls[0]?.[1]?.headers).toMatchObject({Authorization:'Bearer token-a'});expect(again?.windows).not.toContainEqual(expect.objectContaining({usedPercent:73}));
});

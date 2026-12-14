import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {expect,it,vi} from 'vitest';
const mocks=vi.hoisted(()=>({spawn:vi.fn(),terminate:vi.fn(async()=>{}),account:vi.fn(async()=>'file-key')}));
vi.mock('../src/main/windowsProcessTree',()=>({spawnProcessTree:mocks.spawn}));
vi.mock('../src/main/localProcesses',()=>({localProcesses:{launch:(fn:()=>unknown)=>fn(),terminate:mocks.terminate}}));
vi.mock('../src/main/localCliChat',()=>({localChatExecutable:()=> 'fixture-codex'}));
vi.mock('../src/main/localSubscriptionUsage',()=>({readCodexCliAccountKey:mocks.account,readCachedClaudeSubscriptionUsage:vi.fn(),usageAccountKey:(_p:string,id:string)=>`hashed-${id}`}));
import {readCodexSubscriptionUsage} from '../src/main/localCliUsage';
it.each([false,true])('reads identity/limits/identity on one owned CLI process and rejects a changed workspace (%s)',async changed=>{
  const child=Object.assign(new EventEmitter(),{stdin:new PassThrough(),stdout:new PassThrough()});mocks.spawn.mockReturnValue(child);mocks.terminate.mockClear();
  const methods:string[]=[];let accounts=0;
  child.stdin.on('data',bytes=>{const request=JSON.parse(bytes.toString());methods.push(request.method);if(request.id===undefined)return;
    const result=request.method==='account/read'?{account:{type:'chatgpt'},workspaceRouting:{chatgptAccountId:changed&&accounts++?'other':'owned'}}:request.method==='account/rateLimits/read'?{rateLimits:{primary:{usedPercent:13}}}:{};
    queueMicrotask(()=>child.stdout.write(JSON.stringify({id:request.id,result})+'\n'));
  });
  const result=await readCodexSubscriptionUsage();
  expect(methods).toEqual(['initialize','initialized','account/read','account/rateLimits/read','account/read']);expect(mocks.terminate).toHaveBeenCalledWith(child);
  expect(result).toEqual(changed?{windows:[]}:{windows:[{usedPercent:13}],accountKey:'hashed-owned'});child.stdin.destroy();child.stdout.destroy();
});
it.each(['success','oversize','error'] as const)('owns metadata probes through completion and cleanup: %s',async mode=>{
  const {readUsageCommand}=await import('../src/main/usageProcess');
  const child=Object.assign(new EventEmitter(),{stdout:new PassThrough()});mocks.spawn.mockReturnValue(child);mocks.terminate.mockClear();
  const pending=readUsageCommand('fixture-cli',['--version'],2000,32);const rejected=mode==='success'?undefined:expect(pending).rejects.toThrow('Usage command unavailable.');
  if(mode==='error')child.emit('error',new Error('private process text'));else{child.stdout.write(mode==='oversize'?'x'.repeat(33):'version');child.emit('close',0);}
  if(rejected)await rejected;else expect(await pending).toBe('version');expect(mocks.terminate).toHaveBeenCalledWith(child);child.stdout.destroy();
});

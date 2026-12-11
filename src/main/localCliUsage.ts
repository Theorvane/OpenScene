import { readUsageCommand } from './usageProcess';
import { readCodexCliAccountKey, readCachedClaudeSubscriptionUsage, usageAccountKey } from './localSubscriptionUsage';
import { spawnProcessTree } from './windowsProcessTree';
import { execFile } from 'node:child_process';
import { tmpdir } from 'node:os';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import type { ProviderQuotaWindow, ProviderUsageSnapshot } from '../shared/providerUsage';
import { localChatExecutable } from './localCliChat';
import { localProcesses } from './localProcesses';

const run = promisify(execFile);
type AgyQuota = { command?: { data?: { groups?: { name?: string; buckets?: {
  name?: string; window?: string; remaining_fraction?: number; reset_time?: string;
}[] }[] } } };
type CodexWindow = { usedPercent?: number; windowDurationMins?: number; resetsAt?: number };
type CodexRateLimits = { rateLimits?: { primary?: CodexWindow; secondary?: CodexWindow } };

export function parseAgyQuota(value: unknown): ProviderQuotaWindow[] {
  const groups = (value as AgyQuota | null)?.command?.data?.groups;
  if (!Array.isArray(groups)) return [];
  return groups.slice(0, 12).flatMap(group => Array.isArray(group?.buckets) ? group.buckets.slice(0, 8).flatMap(bucket => {
    const fraction = bucket?.remaining_fraction;
    if (typeof fraction !== 'number' || !Number.isFinite(fraction) || fraction < 0 || fraction > 1) return [];
    const labels = [group.name, bucket.window ?? bucket.name].filter(label => typeof label === 'string');
    const reset = typeof bucket.reset_time === 'string' ? Date.parse(bucket.reset_time) : NaN;
    return [{ usedPercent: (1 - fraction) * 100, label: labels.join(' · ').slice(0, 140),
      ...(Number.isFinite(reset) && reset > 0 ? { resetsAt: reset } : {}) }];
  }) : []);
}

export function parseCodexCliQuota(value: unknown): ProviderQuotaWindow[] {
  const limits = (value as CodexRateLimits | null)?.rateLimits;
  return [limits?.primary, limits?.secondary].flatMap(window => {
    const percent = window?.usedPercent;
    if (typeof percent !== 'number' || !Number.isFinite(percent) || percent < 0 || percent > 100) return [];
    const duration = window?.windowDurationMins;
    const reset = window?.resetsAt;
    return [{ usedPercent: percent,
      ...(typeof duration === 'number' && Number.isFinite(duration) && duration > 0 ? { windowSeconds: duration * 60 } : {}),
      ...(typeof reset === 'number' && reset > 0 && reset < 8_640_000_000_000 ? { resetsAt: reset * 1000 } : {}) }];
  });
}

async function readAgyQuota(): Promise<ProviderQuotaWindow[]> {
  try {
    const { stdout } = await run(localChatExecutable('agy'), ['usage', '--json'], {
      cwd: tmpdir(), timeout: 10_000, windowsHide: true, maxBuffer: 256 * 1024
    });
    return parseAgyQuota(JSON.parse(stdout));
  } catch { return []; }
}

type CodexRequest={method:'account/rateLimits/read'|'account/read'|'model/list';params?:Record<string,unknown>};
export async function requestCodexAppServer(method:CodexRequest['method'],params?:Record<string,unknown>):Promise<unknown>{
  return (await requestCodexRequests([{method,...(params?{params}:{})}]))?.[0];
}
async function requestCodexRequests(requests:readonly CodexRequest[]):Promise<unknown[]|undefined>{
  try {
    const child=localProcesses.launch(()=>spawnProcessTree(localChatExecutable('codex'),['app-server','--listen','stdio://'],{
      cwd:tmpdir(),windowsHide:true,detached:process.platform!=='win32',stdio:['pipe','pipe','ignore']
    }),true);
    try{return await new Promise<unknown[]|undefined>(resolve=>{
      let settled=false,initialized=false,current=1,bytes=0;const results:unknown[]=[];
      let lines: ReturnType<typeof createInterface> | undefined;
      const finish=(result?:unknown[]):void=>{if(settled)return;settled=true;clearTimeout(timer);lines?.close();resolve(result);};
      const timer=setTimeout(finish,10000);
      const send=(value:unknown):void=>{if(!settled)child.stdin.write(`${JSON.stringify(value)}\n`);};
      const next=():void=>{const request=requests[current-1];if(!request){finish(results);return;}send({id:current,...request});};
      child.stdin.on('error',()=>finish());child.once('error',()=>finish());child.once('close',()=>finish());
      child.stdout.on('data',chunk=>{bytes+=Buffer.byteLength(chunk);if(bytes>512*1024)finish();});
      lines=createInterface({input:child.stdout});
      lines.on('line',line=>{
        if(settled||Buffer.byteLength(line)>512*1024){if(Buffer.byteLength(line)>512*1024)finish();return;}
        try{const message=JSON.parse(line) as {id?:number;error?:unknown;result?:unknown};
          if(message.id===0&&!initialized){if(message.error){finish();return;}initialized=true;send({method:'initialized',params:{}});next();}
          else if(initialized&&message.id===current){if(message.error){finish();return;}results.push(message.result);current++;next();}
        }catch{/* Ignore unrelated output. */}
      });
      send({method:'initialize',id:0,params:{clientInfo:{name:'openscene',title:'OpenScene',version:'1.0'}}});
    });}finally{await localProcesses.terminate(child);}
  }catch{return undefined;}
}
function isChatGptCodexAccount(value:unknown):boolean{
  return Boolean(value&&typeof value==='object'&&(value as {account?:{type?:string}}).account?.type==='chatgpt');
}
export function codexUsageIdentity(value:unknown,fallback?:string):string|undefined{
  if(!isChatGptCodexAccount(value))return undefined;
  const data=value as {workspaceRouting?:{chatgptAccountId?:unknown}};
  const id=data.workspaceRouting?.chatgptAccountId;
  return typeof id==='string'&&id.trim().length>0&&id.length<512?usageAccountKey('codex',id):fallback;
}

export async function readCodexSubscriptionUsage():Promise<{windows:readonly ProviderQuotaWindow[];accountKey?:string}>{
  const before=await readCodexCliAccountKey();
  const results=await requestCodexRequests([{method:'account/read',params:{refreshToken:false}},{method:'account/rateLimits/read'},{method:'account/read',params:{refreshToken:false}}]);
  const after=await readCodexCliAccountKey();
  const first=codexUsageIdentity(results?.[0],before),last=codexUsageIdentity(results?.[2],after);
  if(!isChatGptCodexAccount(results?.[0])||!isChatGptCodexAccount(results?.[2])||first!==last||before!==after)return {windows:[]};
  const windows=parseCodexCliQuota(results?.[1]);
  return {windows,...(first?{accountKey:first}:{})};
}

async function readClaudeUsage() {
  const usage = await readCachedClaudeSubscriptionUsage();
  if (usage !== null) return usage;
  try { await readUsageCommand(localChatExecutable('claude-code'), ['--version'], 2000, 16*1024); return {windows:[]}; }
  catch { return null; }
}

type CliUsage = Pick<ProviderUsageSnapshot, 'cliQuotas' | 'cliAccountKeys'>;
let pending: Promise<CliUsage> | undefined;
export function readLocalCliUsage(): Promise<CliUsage> {
  pending ??= (async () => {
    const [codex, agy, claude] = await Promise.all([readCodexSubscriptionUsage(), readAgyQuota(), readClaudeUsage()]);
    return { cliQuotas: { ...(codex.windows.length ? { codex:codex.windows } : {}), ...(agy.length ? { agy } : {}), ...(claude ? { 'claude-code': claude.windows } : {}) },
      cliAccountKeys: { ...(codex.accountKey ? {codex: codex.accountKey} : {}), ...(claude?.accountKey ? {'claude-code':claude.accountKey} : {}) } };
  })().finally(() => { pending = undefined; });
  return pending;
}
export async function readLocalCliQuotas(): Promise<NonNullable<ProviderUsageSnapshot['cliQuotas']>> { return (await readLocalCliUsage()).cliQuotas ?? {}; }

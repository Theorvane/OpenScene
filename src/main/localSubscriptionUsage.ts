import { createHash } from 'node:crypto';
import { readUsageCommand } from './usageProcess';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { ProviderQuotaWindow } from '../shared/providerUsage';
const object=(value:unknown):Record<string,unknown>=>value!==null&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{};
export const usageAccountKey=(provider:string,id:string):string=>createHash('sha256').update(`${provider}:${id}`).digest('hex');
/** Bounded reads only; never write, refresh or return local credentials over IPC. */
export async function readUsageJson(path:string):Promise<unknown>{
  const file=await open(path,constants.O_RDONLY|(constants.O_NONBLOCK??0));try{const stat=await file.stat();if(!stat.isFile()||stat.size>256*1024)throw new Error('Invalid credential data');
    const bytes=Buffer.alloc(256*1024+1);const {bytesRead}=await file.read(bytes,0,bytes.length,0);if(bytesRead>256*1024)throw new Error('Oversized credential data');return JSON.parse(bytes.subarray(0,bytesRead).toString('utf8'));
  }finally{await file.close();}
}
export async function readCodexCliAccountKey():Promise<string|undefined>{
  try{const data=object(await readUsageJson(join(process.env.CODEX_HOME||join(homedir(),'.codex'),'auth.json')));if(data.auth_mode==='apikey')return undefined;const id=object(data.tokens).account_id;
    return typeof id==='string'&&id.trim().length>0&&id.length<512?usageAccountKey('codex',id):undefined;
  }catch{return undefined;}
}
export type ClaudeUsageCredential={accessToken:string;accountId?:string;expiresAt?:number};
export function parseClaudeUsageCredential(value:unknown):ClaudeUsageCredential|null{
  const data=object(value),oauth=object(data.claudeAiOauth);const token=oauth.accessToken;
  if(typeof token!=='string'||!token.trim()||token.length>16384)return null;
  const profile=object(data.oauthAccount);const id=profile.accountUuid??oauth.accountUuid;
  return {accessToken:token,...(typeof id==='string'&&id.length<512?{accountId:id}:{}),...(typeof oauth.expiresAt==='number'&&Number.isFinite(oauth.expiresAt)?{expiresAt:oauth.expiresAt}:{})};
}
type CredentialReadOptions={platform?:NodeJS.Platform;directory?:string;customDirectory?:boolean;readJson?:(path:string)=>Promise<unknown>;keychain?:(service:string)=>Promise<string>};
export async function readClaudeUsageCredential(options:CredentialReadOptions={}):Promise<ClaudeUsageCredential|null>{
  const directory=options.directory||process.env.CLAUDE_CONFIG_DIR||join(homedir(),'.claude');
  if((options.platform??process.platform)==='darwin'){
    try{const service='Claude Code-credentials'+((options.customDirectory??!!process.env.CLAUDE_CONFIG_DIR)?`-${createHash('sha256').update(directory).digest('hex').slice(0,8)}`:'');
      const stdout=options.keychain?await options.keychain(service):await readUsageCommand('/usr/bin/security',['find-generic-password','-s',service,'-w'],5000,256*1024);
      const parsed=parseClaudeUsageCredential(JSON.parse(stdout));if(parsed)return parsed;
    }catch{/* Locked/missing Keychain is unavailable; try the CLI's credential file. */}
  }
  try{return parseClaudeUsageCredential(await (options.readJson??readUsageJson)(join(directory,'.credentials.json')));}catch{return null;}
}
export function parseClaudeQuota(value:unknown):ProviderQuotaWindow[]{
  const data=object(value);return ([['five_hour',18000],['seven_day',604800]] as const).flatMap(([key,seconds])=>{
    const window=object(data[key]),percent=window.utilization;
    if(typeof percent!=='number'||!Number.isFinite(percent)||percent<0||percent>100)return [];
    const resets=typeof window.resets_at==='string'?Date.parse(window.resets_at):NaN;
    return [{usedPercent:percent,windowSeconds:seconds as number,...(Number.isFinite(resets)&&resets>0?{resetsAt:resets}:{})}];
  });
}
export async function readUsageResponse(response:Response):Promise<unknown>{
  if(!response.body)throw new Error('Empty usage');
  const reader=response.body.getReader();const chunks:Uint8Array[]=[];let size=0;
  try{for(;;){const next=await reader.read();if(next.done)break;size+=next.value.length;if(size>256*1024)throw new Error('Oversized usage');chunks.push(next.value);}}
  finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
export type ClaudeSubscriptionUsage={windows:readonly ProviderQuotaWindow[];accountKey?:string};
export async function readClaudeSubscriptionUsage(read:()=>Promise<ClaudeUsageCredential|null>=readClaudeUsageCredential,fetcher:typeof fetch=fetch):Promise<ClaudeSubscriptionUsage|null>{
  try{
    const credential=await read();if(!credential)return null;
    const unavailable={windows:[],...(credential.accountId?{accountKey:usageAccountKey('claude',credential.accountId)}:{})};
    if(credential.expiresAt!==undefined&&credential.expiresAt<=Date.now())return unavailable;
    const response=await fetcher('https://api.anthropic.com/api/oauth/usage',{redirect:'error',signal:AbortSignal.timeout(10000),headers:{Authorization:`Bearer ${credential.accessToken}`,'anthropic-beta':'oauth-2025-04-20',Accept:'application/json'}});
    if(!response.ok||!response.body){await response.body?.cancel();return unavailable;}
    const windows=parseClaudeQuota(await readUsageResponse(response));const current=await read();
    if(!current||current.accessToken!==credential.accessToken||current.accountId!==credential.accountId)return {windows:[]};
    return {...unavailable,windows};
  }catch{return {windows:[]};}
}

export function createClaudeUsageReader(read:()=>Promise<ClaudeUsageCredential|null>=readClaudeUsageCredential,fetcher:typeof fetch=fetch){
  let cache:{credentialExpiresAt?:number;expires:number;value:ClaudeSubscriptionUsage}|undefined;
  let pending:Promise<ClaudeSubscriptionUsage|null>|undefined;
  return ():Promise<ClaudeSubscriptionUsage|null>=>{
    pending??=(async()=>{
      const now=Date.now();
      if(cache&&cache.expires>now&&(cache.credentialExpiresAt===undefined||cache.credentialExpiresAt>now))return cache.value;
      const credential=await read();
      if(!credential)return null;
      let initial=true;
      const result=await readClaudeSubscriptionUsage(async()=>{if(initial){initial=false;return credential;}return read();},fetcher);
      if(result!==null&&result.windows.length>0){
        cache={...(credential.expiresAt===undefined?{}:{credentialExpiresAt:credential.expiresAt}),expires:Date.now()+60000,value:result};
      }
      return result;
    })().finally(()=>{pending=undefined;});return pending;
  };
}
export const readCachedClaudeSubscriptionUsage=createClaudeUsageReader();

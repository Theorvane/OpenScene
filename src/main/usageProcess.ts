import { tmpdir } from 'node:os';
import { spawnProcessTree } from './windowsProcessTree';
import { localProcesses } from './localProcesses';
/** Bounded metadata commands only. Never log captured credentials or provider output. */
export async function readUsageCommand(executable:string,args:readonly string[],timeout:number,limit:number):Promise<string>{
  const child=localProcesses.launch(()=>spawnProcessTree(executable,[...args],{cwd:tmpdir(),windowsHide:true,detached:process.platform!=='win32',stdio:['ignore','pipe','ignore']}),true);
  try{return await new Promise<string>((resolve,reject)=>{
    let settled=false,size=0;const chunks:Buffer[]=[];
    const finish=(success:boolean):void=>{if(settled)return;settled=true;clearTimeout(timer);if(success)resolve(Buffer.concat(chunks).toString('utf8'));else reject(new Error('Usage command unavailable.'));};
    const timer=setTimeout(()=>finish(false),timeout);
    child.stdout.on('data',chunk=>{if(settled)return;size+=Buffer.byteLength(chunk);if(size>limit){finish(false);return;}chunks.push(Buffer.from(chunk));});
    child.once('error',()=>finish(false));child.once('close',code=>finish(code===0));
  });}finally{await localProcesses.terminate(child);}
}

import path from 'node:path';
import os from 'node:os';
import {mkdtempSync,rmSync} from 'node:fs';
import {launch} from '../adapters/execute';
import {canonical,Fault,type Store} from '../storage';
import {z} from 'zod';
export const CheckGrant=z.object({id:z.string().uuid(),sourceId:z.string().min(1),name:z.string().min(1).max(100),executable:z.string().min(1).max(4096),args:z.array(z.string().max(4096)).max(32)}).strict();
export function* projectChecks(store:Store,sourceId:string){
 const current=()=>store.setting<z.infer<typeof CheckGrant>[]>('check-grants',[]);
 // Each check may take long enough for the user to revoke the next one.
 for(const grant of current()){
  if(grant.sourceId!==sourceId)continue;
  if(!current().some(g=>g.id===grant.id&&canonical(g)===canonical(grant))){
   throw new Fault('CHECK_REVOKED','Project check approval changed. Review the remaining checks before running them.');
  }
  yield grant;
 }
}
export async function approvedCheck(grant:z.infer<typeof CheckGrant>,cwd:string,signal:AbortSignal){
 if(!path.isAbsolute(grant.executable))throw new Fault('POLICY_DENIED','Check grants require an absolute executable.');
 const home=mkdtempSync(path.join(os.tmpdir(),'workbench-check-'));
 const child=launch(grant.executable,grant.args,cwd,{HOME:home,TMPDIR:home});const cancel=()=>{if(child.proc.connected)child.proc.disconnect()};
 let output='',truncated=false;child.proc.stdout!.on('data',b=>{if(output.length<32000)output+=b.toString().slice(0,32000-output.length);else truncated=true});
 const timer=setTimeout(cancel,60000);signal.addEventListener('abort',cancel,{once:true});
 try{await child.pid;if(signal.aborted)cancel();child.proc.stdin!.end();const code=await child.done;signal.throwIfAborted();return {name:grant.name,executable:grant.executable,args:grant.args,code,output,stderr:child.diagnostic(),truncated}}
 finally{clearTimeout(timer);signal.removeEventListener('abort',cancel);cancel();await child.done;rmSync(home,{recursive:true,force:true})}
}

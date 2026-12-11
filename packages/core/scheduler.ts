import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import os from 'node:os';
import {setTimeout as wait} from 'node:timers/promises';
import {Fault,Store} from '../storage';
export const command=promisify(execFile);
export const GiB=2**30;
export type Snapshot={total:number;available:number;pressure:string;swap:number|null};
export type MemoryPolicy={managedFraction:number;headroomGiB:number};
export function defaultHeadroom(totalBytes:number){
  return Math.max(1,Math.min(8,Math.round(totalBytes/GiB/8)));
}
export function memoryBudget(totalBytes:number,policy:MemoryPolicy){
  return Math.max(0,Math.floor(Math.min(totalBytes*policy.managedFraction,totalBytes-policy.headroomGiB*GiB)));
}
const contextTokenBytes=128*1024;
export function stageEstimate(bytes:number,contextTokens:number,image:boolean,cold:boolean){
  const working=Math.max(256*2**20,bytes*.14,contextTokens*contextTokenBytes);
  return Math.ceil(working+(cold?bytes*1.3:0)+(image?4:1)*GiB);
}
export type Claim={peak:number;observed:number};
export function fits(s:Snapshot,claims:Claim[],resident:number,increment:number,fraction:number,headroom:number){
  if(!Number.isFinite(increment)||increment<=0||['Critical','Swap growing'].includes(s.pressure))return false;
  const reserved=claims.reduce((sum,c)=>sum+Math.max(0,c.peak-c.observed),0);
  const observed=claims.reduce((sum,c)=>sum+c.observed,0);
  return resident+observed+reserved+increment<=s.total*fraction && reserved+increment+headroom<=s.available;
}
export async function memory():Promise<Snapshot>{
  const base={total:os.totalmem(),available:os.freemem(),pressure:'Unavailable',swap:null};
  if(process.platform!=='darwin')return base;
  try{
    const [{stdout:vm},{stdout:p},{stdout:swap},{stdout:report}]=await Promise.all([command('/usr/bin/vm_stat'),command('/usr/sbin/sysctl',['-n','kern.memorystatus_vm_pressure_level']),command('/usr/sbin/sysctl',['-n','vm.swapusage']),command('/usr/bin/memory_pressure',['-Q'])]);
    const pages=(key:string)=>Number(vm.match(new RegExp(key+':\\s+(\\d+)'))?.[1]||0);
    const page=Number(vm.match(/page size of (\d+)/)?.[1]||0);
    if(!page)return base;
    const used=swap.match(/used =\s*([\d.]+)([KMG])/);
    const reclaimable=page*(pages('Pages free')+Math.min(pages('Pages inactive'),pages('File-backed pages'))+pages('Pages speculative'));
    const percent=Number(report.match(/free percentage:\s*(\d+)%/)?.[1]||0);
    const available=Math.min(base.total-pages('Pages wired down')*page,Math.max(reclaimable,Math.floor(base.total*percent/100*.80)));
    return {total:base.total,available,pressure:({1:'Normal',2:'Warning',4:'Critical'} as Record<string,string>)[p.trim()]||'Unavailable',swap:used?Number(used[1])*({K:1024,M:2**20,G:GiB}[used[2]]||1):null};
  }catch{return base}
}
export type Lease={materialized:(bytes:number)=>void;resident:(bytes:number)=>void;owned:(identity:string)=>void;external:(identity:string,instance?:string)=>void;uncertain:()=>void};
export class Scheduler{
 suspended=false;paused=false;private busy=false;private queue:{id:string}[]=[];private lastSwap:number|null=null;
 snapshot:Snapshot={total:os.totalmem(),available:os.freemem(),pressure:'Checking',swap:null};
 constructor(private store:Store,private settings:()=>{managedFraction:number;headroomGiB:number},private resident:()=>number,private releaseIdle?:()=>Promise<void>){
  this.paused=store.setting('admission-paused',false);
 }
 // Invert the text stage estimate against the same limits used for admission.
 // The subsequent fits() check remains authoritative, including reservations.
 chatContextBudget(bytes:number,cold:boolean){
  const cfg=this.settings(),{total,available}=this.snapshot;
  const budget=Math.min(total*cfg.managedFraction-this.resident(),available-cfg.headroomGiB*GiB);
  const space=budget-GiB-(cold?bytes*1.3:0);
  return Math.max(0,Math.floor(space/contextTokenBytes/256)*256);
 }
 get waitingIds(){return this.queue.map(item=>item.id)}
 get queued(){return this.queue.length}get active(){return this.busy?1:0}
 setPaused(value:boolean){this.paused=value;this.store.set('admission-paused',value)}
 async run<T>(id:string,binding:string,peak:()=>number,signal:AbortSignal,work:(lease:Lease)=>Promise<T>){
  if(this.queue.length>=64)throw new Fault('QUEUE_FULL','The queue holds 64 stages. Wait for a run to finish.');
  const ticket={id};this.queue.push(ticket);let held=false,unknown=false;
  try{
    while(true){
      signal.throwIfAborted();
      if(!this.suspended && !this.paused && !this.busy && this.queue[0]===ticket){
        this.busy=true;
        try{
          this.snapshot=await memory();signal.throwIfAborted();const size=peak();const cfg=this.settings();
          if(size>memoryBudget(this.snapshot.total,cfg))throw new Fault('MODEL_TOO_LARGE',
            'This stage needs an estimated '+(size/GiB).toFixed(1)+' GiB and the Workbench budget is '+(memoryBudget(this.snapshot.total,cfg)/GiB).toFixed(1)+' GiB. Choose a smaller model or review the memory settings.');
          const claims=this.store.db.prepare('SELECT peak,observed FROM reservations').all() as Claim[];
          if(this.snapshot.swap!==null && this.lastSwap!==null && this.snapshot.swap-this.lastSwap>256*2**20)this.snapshot.pressure='Swap growing';
          this.lastSwap=this.snapshot.swap;
          if(!this.suspended && !this.paused && !claims.length && fits(this.snapshot,claims,this.resident(),size,cfg.managedFraction,cfg.headroomGiB*GiB)){
            this.store.db.prepare('INSERT INTO reservations(job,binding,peak,external) VALUES (?,?,?,0)').run(id,binding,size);
            held=true;this.queue.shift();break;
          }
          
          const gib=(bytes:number)=>(bytes/GiB).toFixed(1)+' GiB';
          const resident=this.resident();
          let phase='Waiting for memory';
          if(claims.length)phase='Waiting for the previous runtime to release its reservation';
          else if(this.paused)phase='Queue paused';
          else if(['Critical','Swap growing'].includes(this.snapshot.pressure))phase+=' · system pressure: '+this.snapshot.pressure;
          else if(resident+size>this.snapshot.total*cfg.managedFraction)phase+=' · '+gib(resident)+' resident + '+gib(size)+' for this stage exceeds the '+gib(this.snapshot.total*cfg.managedFraction)+' Workbench budget';
          else phase+=' · '+gib(size)+' for this stage + '+cfg.headroomGiB+' GiB headroom, '+gib(this.snapshot.available)+' available';
          if(!signal.aborted && this.store.get(id).phase!==phase)this.store.change(id,'queued',phase);
          if(!claims.length&&this.releaseIdle)await this.releaseIdle();
        }finally{if(!held)this.busy=false}
      }
      await wait(600,undefined,{signal});
    }
    const lease:Lease={
      owned:identity=>this.store.db.prepare('UPDATE reservations SET identity=? WHERE job=?').run(identity,id),
      resident:bytes=>this.store.db.prepare('UPDATE reservations SET peak=MAX(0,peak-?) WHERE job=?').run(bytes,id),
      materialized:bytes=>this.store.db.prepare('UPDATE reservations SET observed=?,peak=MAX(peak,?) WHERE job=?').run(bytes,bytes,id),
      external:(identity,instance)=>this.store.db.prepare('UPDATE reservations SET identity=?,instance=?,external=1 WHERE job=?').run(identity,instance||null,id),
      uncertain:()=>{unknown=true}
    };
    return await work(lease);
  }finally{
    this.queue=this.queue.filter(x=>x!==ticket);
    if(held){if(!unknown)this.store.db.prepare('DELETE FROM reservations WHERE job=?').run(id);this.busy=false}
  }
 }
}

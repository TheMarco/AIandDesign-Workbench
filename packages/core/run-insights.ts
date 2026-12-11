import os from 'node:os';
import {randomUUID} from 'node:crypto';
import type {Store} from '../storage';
import type {Task, Job} from '../contracts';
import type {ExtraModel} from '../adapters/inventory';
import type {Snapshot} from './scheduler';

type Fields=Record<string,unknown>;
const optionKeys=new Set('expandPrompt seed width height steps guidance shift frames duration maxTokens voice language method x y'.split(' '));
function options(data:Fields){
 return Object.fromEntries(Object.entries(data).filter(([k,v])=>optionKeys.has(k)&&['string','number','boolean'].includes(typeof v)));
}

export class RunInsights{
 private active=new Map<string,{stageId:string;peak:number|null}>();
 constructor(private store:Store){
  store.db.exec("CREATE INDEX IF NOT EXISTS routing_feedback ON events(job,seq) WHERE type='routing.feedback'");
  store.db.exec("CREATE INDEX IF NOT EXISTS benchmark_events ON events(at DESC) WHERE type='insight.performance'");
 }
 request(id:string,t:Task){this.store.event(id,'insight.request',{model:t.model??'Auto',options:options(t.options)})}
 begin(j:Job,t:Task,m:ExtraModel,role:string){
  const stageId=randomUUID();
  const row=this.store.db.prepare("SELECT data FROM events WHERE job=? AND type='insight.request' LIMIT 1").get(j.id) as {data:string}|undefined;
  const request=row?JSON.parse(row.data):this.store.originalRequest(j.id);
  this.active.set(j.id,{stageId,peak:null});
  this.store.event(j.id,'insight.stage',{stageId,role,model:m.id,name:m.name,runtime:m.runtime,
   requestedModel:j.operation==='evaluation'?t.model:role==='Rewrite image prompt'?'Auto':request.model??'Auto',requestedOptions:options(request.options),effectiveOptions:t.operation==='chat'||t.operation==='vision'?options({maxTokens:t.options.maxTokens}):options(t.options)});
  return stageId;
 }
 sample(snapshot:Snapshot,headroomBytes:number){
  if(!this.active.size)return;
  const {reserved}=this.store.db.prepare('SELECT COALESCE(SUM(MAX(0,peak-observed)),0) AS reserved FROM reservations').get() as {reserved:number};
  for(const [id,stage] of this.active){
   if(snapshot.pressure==='Checking')continue;
   const used=os.totalmem()-os.freemem();
   stage.peak=Math.max(used,stage.peak??0);
   this.store.event(id,'insight.memory',{stageId:stage.stageId,availableBytes:snapshot.available,reservedBytes:reserved,headroomBytes,pressure:snapshot.pressure,swapBytes:snapshot.swap});
  }
 }
 admitted(id:string){const stage=this.active.get(id);if(stage)stage.peak=null}
 peak(id:string){return this.active.get(id)?.peak??null}
 end(id:string){this.active.delete(id)}
 settings(id:string,stageId:string,effectiveOptions:Fields){this.store.event(id,'insight.settings',{stageId,effectiveOptions})}
 read(id:string){
  this.store.get(id);
  const stages=new Map<string,Fields>(),memory:Fields[]=[],performance:Fields[]=[];
  const rows=this.store.db.prepare("SELECT type,at,data FROM events WHERE job=? AND type GLOB 'insight.*' ORDER BY seq").all(id) as {type:string;at:string;data:string}[];
  for(const row of rows){
   const data=JSON.parse(row.data);
   if(row.type==='insight.stage')stages.set(data.stageId,{...data,at:row.at});
   if(row.type==='insight.settings'){
    const stage=stages.get(data.stageId);
    if(stage)stage.effectiveOptions={...stage.effectiveOptions as Fields,...data.effectiveOptions};
   }
   if(row.type==='insight.memory')memory.push({...data,at:row.at});
   if(row.type==='insight.performance')performance.push({...data,at:row.at});
  }
  return {stages:[...stages.values()],memory,performance};
 }
 benchmarks(){
  const rows=this.store.db.prepare("SELECT job,at,data FROM events WHERE type='insight.performance' ORDER BY at DESC,rowid DESC LIMIT 1000").all() as {job:string;at:string;data:string}[];
  return {rows:rows.map(r=>({...JSON.parse(r.data),jobId:r.job,at:r.at}))};
 }
}

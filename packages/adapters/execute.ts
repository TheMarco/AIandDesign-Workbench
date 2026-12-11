import type {RouteDecision} from '../contracts/routing';
import {fork, type ChildProcess} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {createServer} from 'node:net';
import {existsSync,readFileSync} from 'node:fs';
import path from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {createInterface} from 'node:readline';
import {Fault} from '../storage';
import {chatContextSize,type OutputLimit} from '../contracts/output-limit';
import {canDraft,rejectedMtp,requestStudioDraft} from './mtp';
import {command,GiB,type Lease} from '../core/scheduler';
import {Inventory,listener,localFetch,llamaBinary,lms,resourceDir,workerPython,type ExtraModel,processIdentity} from './inventory';
export type Message={role:'system'|'user'|'assistant'|'tool';content:unknown;tool_calls?:unknown;tool_call_id?:string};
export type RuntimeContext={routing?:RouteDecision;signal:AbortSignal;phase:(text:string)=>void;delta:(text:string)=>void;lease:Lease;
 settings?:(options:Record<string,unknown>)=>void;timings?:(data:{promptTokensPerSecond:number|null;generationTokensPerSecond:number|null})=>void;firstToken?:()=>void};
export type ChatResult={text:string;finish:string;tools:unknown[];usage:unknown;maxTokens?:number};
type Owned={proc:ChildProcess;done:Promise<number|null>;pid:Promise<number>;diagnostic:()=>string};
class ServerExited extends Error {}
export function launch(file:string,args:string[],cwd:string,extra:Record<string,string>={}):Owned{
 const env:Record<string,string>={PATH:'/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin',HOME:process.env.HOME||'',TMPDIR:process.env.TMPDIR||'/tmp',LANG:'en_US.UTF-8',HF_HUB_OFFLINE:'1',TRANSFORMERS_OFFLINE:'1',HF_HUB_DISABLE_TELEMETRY:'1',DO_NOT_TRACK:'1',...extra};
 const script=process.env.WB_RESOURCES?path.join(resourceDir(),'guardian.cjs'):path.resolve('apps/service/guardian.cjs');
 const proc=fork(script,[],{silent:true,execArgv:[],env});
 let log='';proc.stderr!.on('data',b=>{log=(log+b).slice(-1200)});
 const done=new Promise<number|null>(resolve=>{proc.once('exit',resolve);proc.once('error',()=>resolve(-1))});
 const pid=Promise.race([new Promise<number>(resolve=>proc.once('message',(m:any)=>resolve(m.pid))),done.then(()=>{throw Error('Local worker failed to start. '+log)})]);pid.catch(()=>{});
 proc.send({file,args,cwd,env});return {proc,done,pid,diagnostic:()=>log};
}
async function stop(child:Owned){
 if(child.proc.connected)child.proc.disconnect();
 await child.done;
}
async function portNumber(){
 const sock=createServer();await new Promise<void>((resolve,reject)=>{sock.once('error',reject);sock.listen(0,'127.0.0.1',resolve)});
 const port=(sock.address() as {port:number}).port;await new Promise<void>(resolve=>sock.close(()=>resolve()));return port;
}
export function contextBound(messages:Message[],max:number,context:number|null,extra:unknown={}){
 const bytes=Buffer.byteLength(JSON.stringify(messages))+Buffer.byteLength(JSON.stringify(extra));
 // UTF-8 byte upper estimate plus template overhead. Multimodal expansion is budgeted separately.
 const upper=bytes+messages.length*32+128+max;
 if(upper>(context??8192))throw new Fault('CONTEXT_TOO_LARGE','Conversation and output need up to '+upper+' tokens by the conservative byte estimate. Reduce the input or select a larger loaded context.');
 return upper;
}
export function estimateChatInput(messages:Message[],extra:unknown={}){
 const checked=messages.map(msg=>({...msg,content:Array.isArray(msg.content)?msg.content.map((c:any)=>c.type==='image_url'?{type:'image',tokens:' '.repeat(8192)}:c):msg.content}));
 return contextBound(checked,0,Number.MAX_SAFE_INTEGER,extra);
}
export function outputForContext(requested:OutputLimit,capacity:number,input:number){
 if(input>=capacity)throw new Fault('CONTEXT_TOO_LARGE','No room remains for a reply. Start a new chat, shorten the input, or load a larger context.');
 return requested==='max'?capacity-input:Math.min(requested,capacity-input);
}

// Ask the owned server to count its own chat template when the byte estimate
// would shorten a reply. Older builds and multimodal prompts use the estimate.
async function llamaInput(port:number,key:string|undefined,messages:Message[],signal:AbortSignal){
 const post=async(route:string,body:unknown)=>(await localFetch(port,route,{
  method:'POST',body:JSON.stringify(body),signal:AbortSignal.any([signal,AbortSignal.timeout(10000)])
 },key)).json();
 try{
  const {prompt}=await post('/apply-template',{messages});
  if(typeof prompt!=='string')return;
  const {tokens}=await post('/tokenize',{content:prompt,add_special:true,parse_special:true});
  if(Array.isArray(tokens)&&tokens.length)return tokens.length;
 }catch{signal.throwIfAborted()}
}
export async function streamChat(res:Response,ctx:RuntimeContext,textLimit=2**20):Promise<ChatResult>{
 if(!res.body)throw Error('Missing runtime stream.');
 const reader=res.body.getReader(),decoder=new TextDecoder();
 let buf='',text='',finish='',usage:unknown=null,terminal=false;
 const calls:{id:string;type:string;function:{name:string;arguments:string}}[]=[];
 function line(l:string){
  if(!l.startsWith('data:'))return;const s=l.slice(5).trim();if(s==='[DONE]'){terminal=true;return}if(!s)return;
  const data=JSON.parse(s);if(data.error)throw Error('Runtime reported a stream error.');
  if(data.timings){
   const speed=(value:unknown)=>typeof value==='number'&&Number.isFinite(value)&&value>=0?value:null;
   ctx.timings?.({promptTokensPerSecond:speed(data.timings.prompt_per_second),generationTokensPerSecond:speed(data.timings.predicted_per_second)});
  }
  const c=data.choices?.[0];if(data.usage)usage=data.usage;if(!c)return;
  if(c.delta?.content||c.delta?.reasoning_content||c.delta?.tool_calls?.length)ctx.firstToken?.();
  if(c.finish_reason)finish=c.finish_reason;
  if(typeof c.delta?.content==='string'){text+=c.delta.content;if(text.length>textLimit)throw Error('Response exceeded the size limit for this request.');if(!ctx.signal.aborted)ctx.delta(c.delta.content)}
  for(const t of c.delta?.tool_calls||[]){
    if(!Number.isInteger(t.index)||t.index<0||t.index>31)throw Error('Invalid tool index.');
    const a=calls[t.index]??={id:'',type:'function',function:{name:'',arguments:''}};a.id+=t.id||'';a.function.name+=t.function?.name||'';a.function.arguments+=t.function?.arguments||'';
    if(a.function.arguments.length>65536)throw Error('Tool arguments exceed the limit.');
  }
 }
 try{while(true){const {done,value}=await reader.read();if(done)break;buf+=decoder.decode(value,{stream:true});const lines=buf.split(/\r?\n/);buf=lines.pop()||'';if(buf.length>2**20)throw Error('Oversized runtime event.');for(const l of lines)line(l)}if(buf)line(buf)}
 finally{reader.releaseLock()}
 if(!terminal&&!finish)throw new Fault('OPERATION_OUTCOME_UNKNOWN','Runtime stream ended before terminal acknowledgement.',502);
 return {text,finish,tools:calls,usage};
}
export class Execution{
 private warm?:{model:ExtraModel;port:number;key:string;child:Owned;timer?:NodeJS.Timeout;active:boolean;mtp:boolean};
 private rejectedDrafts=new Set<string>();
 constructor(private inv:Inventory){}
 ownedInstance(){const w=this.warm;return w?{binding:w.model.id,id:'workbench',instance:'workbench',owner:'workbench',state:w.active?'active':'warm',context:w.model.context,bytes:w.model.bytes,profile:w.model.launchProfile?.name,build:w.model.launchProfile?.build,fingerprint:w.model.fingerprint}:null}
 get resident(){return this.warm?.model.bytes||0}
 warmContext(m:ExtraModel){
  const w=this.warm?.model;
  if(!w||w.id!==m.id||w.fingerprint!==m.fingerprint)return;
  if(w.context===m.context||(!m.launchProfile?.id&&m.context&&w.context&&w.context>=m.context))return w.context;
 }
 hasWarm(m:ExtraModel){return this.warmContext(m)!==undefined}
 async releaseIdle(){const w=this.warm;if(w&&!w.active){clearTimeout(w.timer);await stop(w.child);if(this.warm===w)this.warm=undefined}}
 async shutdown(){if(this.warm){this.warm.active=false;await this.releaseIdle()}}
 private async direct(m:ExtraModel,ctx:RuntimeContext){
  if(this.warm&&this.hasWarm(m)){clearTimeout(this.warm.timer);this.warm.active=true;return this.warm}
  await this.releaseIdle();const bin=m.binary??llamaBinary();if(!bin||!existsSync(m.path))throw new Fault('MODEL_MISSING','Reconnect the model volume and install llama-server.');
  const mtp=!m.launchProfile?.id&&this.inv.settings().autoMtp&&!this.rejectedDrafts.has(m.fingerprint)&&await canDraft(bin,m.path);
  if(mtp){
   ctx.phase('Loading model with MTP');
   try{return await this.startDirect(m,ctx,bin,true)}
   catch(e){
    // startDirect reaps the owned server before returning a failure. No
    // prompt has been sent. Do not retry cancellations or load timeouts.
    ctx.signal.throwIfAborted();
    if(!(e instanceof ServerExited))throw e;
    this.rejectedDrafts.add(m.fingerprint);
    ctx.phase('MTP load failed · Loading normally');
   }
  }
  return this.startDirect(m,ctx,bin,false);
 }
 private async startDirect(m:ExtraModel,ctx:RuntimeContext,bin:string,mtp:boolean){
  ctx.signal.throwIfAborted();
  const port=await portNumber(),key=randomBytes(32).toString('hex');
  const args=['--model',m.path,'--host','127.0.0.1','--port',String(port),'--alias','workbench','--offline','--parallel','1','--jinja',...(m.launchProfile?.id?m.launchProfile.launchArgs:['--ctx-size',String(m.context??8192)])];
  if(mtp)args.push('--spec-type','draft-mtp');
  if(m.projector)args.push('--mmproj',m.projector);
  const child=launch(bin,args,path.dirname(bin),{LLAMA_API_KEY:key});
  child.proc.stdout!.resume();
  const item={model:m,port,key,child,active:true,mtp,timer:undefined as NodeJS.Timeout|undefined};
  try{
   const pid=await child.pid,until=Date.now()+180000;ctx.lease.owned(await processIdentity(pid));
   for(;;){
    ctx.signal.throwIfAborted();if(child.proc.exitCode!==null||!child.proc.connected)throw new ServerExited('llama-server exited. '+child.diagnostic());
    if(Date.now()>=until)throw Error('llama-server timed out while loading.');
    try{
      const listeners=await command('/usr/sbin/lsof',['-nP','-a','-p',String(pid),'-iTCP:'+port,'-sTCP:LISTEN','-Fp'],{timeout:2000});
      if(listeners.stdout.includes('p'+pid) && (await localFetch(port,'/health',{signal:AbortSignal.timeout(1200)},key)).ok)break;
    }catch{}await wait(180);
   }
   this.warm=item;ctx.lease.resident(m.bytes);void child.done.then(()=>{if(this.warm===item)this.warm=undefined});return item;
  }catch(e){
   // A rejected argument can terminate the server before its PID lookup.
   const exited=child.proc.exitCode!==null||!child.proc.connected;
   await stop(child);
   if(exited)throw new ServerExited('llama-server exited. '+child.diagnostic());
   throw e;
  }
 }
 private async loadStudio(live:ExtraModel,context:number,ctx:RuntimeContext):Promise<string>{
  const cli=lms();
  if(cli&&live.studioArtifact&&live.loadKey===live.family&&this.inv.settings().autoMtp&&!this.rejectedDrafts.has(live.fingerprint)
      &&await canDraft(cli,live.studioArtifact,live.format)){
   ctx.signal.throwIfAborted();
   ctx.phase('Requesting MTP from LM Studio');
   try{
    const id=await requestStudioDraft(cli,live.family,context,ctx.signal);
    if(id)return id;
    ctx.signal.throwIfAborted();
    ctx.settings?.({speculativeDecoding:'Standard · MTP preflight unavailable'});
    ctx.phase('MTP load could not be verified · Loading normally');
   }catch(error){
    if(ctx.signal.aborted&&error===ctx.signal.reason)throw error;
    if(!rejectedMtp(error)){
     ctx.lease.uncertain();
     throw new Fault('OPERATION_OUTCOME_UNKNOWN','LM Studio did not confirm the MTP load. Inspect runtimes before retrying.');
    }
    this.rejectedDrafts.add(live.fingerprint);
    ctx.signal.throwIfAborted();
    const current=(await this.inv.refreshAfterChange()).find(v=>v.id===live.id&&v.available&&v.identity===live.identity);
    if(!current||current.fingerprint!==live.fingerprint||current.instances.length){
     ctx.lease.uncertain();
     throw new Fault('OPERATION_OUTCOME_UNKNOWN','LM Studio changed during the MTP load. Inspect runtimes before retrying.');
    }
    ctx.phase('MTP unavailable · Loading normally');
   }
  }
  ctx.signal.throwIfAborted();
  try{
   const body=JSON.stringify({model:live.loadKey||live.providerKey,context_length:context,echo_load_config:true});
   const loaded=await (await localFetch(this.inv.port,'/api/v1/models/load',{method:'POST',body,signal:AbortSignal.timeout(240000)},this.inv.token())).json();
   return loaded.instance_id;
  }catch(e){if(!(e instanceof Fault))ctx.lease.uncertain();throw e}
 }
 async endpoint<T>(m:ExtraModel,ctx:RuntimeContext,use:(port:number,key:string|undefined,instance:string,context:number|null,external:boolean)=>Promise<T>,loadContext?:number){
  ctx.phase('Preparing model');
  if(m.runtime==='llama.cpp'){
   const w=await this.direct(m,ctx);const abort=()=>{if(w.child.proc.connected)w.child.proc.disconnect()};
   ctx.signal.addEventListener('abort',abort,{once:true});
   try{
    ctx.signal.throwIfAborted();
    if(w.mtp)ctx.settings?.({speculativeDecoding:'MTP requested at load'});
    else if(this.rejectedDrafts.has(m.fingerprint))ctx.settings?.({speculativeDecoding:'Standard after MTP fallback'});
    return await use(w.port,w.key,'workbench',w.model.context,false)
   }
   finally{ctx.signal.removeEventListener('abort',abort);w.active=false;if(ctx.signal.aborted)await stop(w.child);else w.timer=setTimeout(()=>this.releaseIdle().catch(()=>{}),600000).unref()}
  }
  if(m.runtime!=='LM Studio')throw Error('This runtime has no HTTP inference endpoint.');
  const identity=await listener(this.inv.port);if(identity!==m.identity)throw new Fault('LOCALITY_UNVERIFIED','Runtime identity changed. Refresh the inventory.');
  const live=(await this.inv.refresh()).find(v=>v.id===m.id&&v.available&&v.identity===identity);
  if(!live)throw new Fault('MODEL_MISSING','The verified local binding disappeared.');
  let instance=live.instances[0];ctx.signal.throwIfAborted();
  if(!instance){
   ctx.lease.external(identity);
   const id=await this.loadStudio(live,Math.min(loadContext??chatContextSize(live),live.context??Infinity),ctx);
   const after=(await this.inv.refreshAfterChange()).find(v=>v.id===m.id&&v.identity===identity&&v.available);
   const actual=after?.instances.find(i=>i.id===id);
   if(!actual){ctx.lease.uncertain();throw new Fault('OPERATION_OUTCOME_UNKNOWN','Loaded instance could not be reconciled against live inventory.')}
   instance=actual;ctx.lease.resident(m.bytes);
  }
  const ps=JSON.parse((await command(lms()!,['ps','--json'],{timeout:8000})).stdout) as any[];
  if(!ps.some(p=>p.identifier===instance.id&&p.deviceIdentifier===null&&(p.modelKey===m.family||p.modelKey===m.providerKey)))throw new Fault('LOCALITY_UNVERIFIED','Loaded instance lacks matching local process evidence.');
  ctx.signal.throwIfAborted();ctx.lease.external(identity,instance.id);
  if(/^workbench-mtp-[0-9a-f]{24}$/.test(instance.id))ctx.settings?.({speculativeDecoding:'MTP requested at load'});
  else if(this.rejectedDrafts.has(live.fingerprint))ctx.settings?.({speculativeDecoding:'Standard after MTP fallback'});
  try{return await use(this.inv.port,this.inv.token(),instance.id,instance.context,true)}
  catch(e){if(!(e instanceof Fault)||e.code==='OPERATION_OUTCOME_UNKNOWN')ctx.lease.uncertain();throw e}
 }
 async chat(m:ExtraModel,messages:Message[],ctx:RuntimeContext,extra:Record<string,unknown>={},requested:OutputLimit=512,interactive=false){
  return this.endpoint(m,ctx,async(port,key,instance,context,external)=>{
   const capacity=context??8192;
   let input=estimateChatInput(messages,extra);
   let max:number;
   if(interactive){
    if(!external&&(requested==='max'||input+requested>capacity)&&messages.every(msg=>typeof msg.content==='string')){
     input=await llamaInput(port,key,messages,ctx.signal)??input;
    }
    max=outputForContext(requested,capacity,input);
   }else{
    if(requested==='max'||input+requested>capacity)throw new Fault('CONTEXT_TOO_LARGE','Conversation and output exceed the loaded context. Reduce the input or select a larger loaded context.');
    max=requested;
   }
   ctx.phase('Generating');
   // Drain external streams through their terminal event after a stop request. An aborted fetch cannot certify GPU cancellation.
   const sampling=m.runtime==='llama.cpp'?m.launchProfile?.sampling??{}:{};
   const params={...sampling,max_tokens:max,...extra};
   ctx.settings?.({instance,context,...sampling,max_tokens:max,...(m.projector?{projector:path.basename(m.projector)}:{}),...(m.launchProfile?{profile:m.launchProfile.name,build:m.launchProfile.build,launchArgs:m.launchProfile.launchArgs}:{})});
   const timeout=new AbortController();
   const timer=setTimeout(()=>timeout.abort(),600000).unref();
   try{
    const streamContext=interactive?{...ctx,firstToken:()=>{
     ctx.firstToken?.();
     if(!ctx.signal.aborted)timer.refresh();
    }}:ctx;
    const signal=external?timeout.signal:AbortSignal.any([ctx.signal,timeout.signal]);
    const res=await localFetch(port,'/v1/chat/completions',{method:'POST',body:JSON.stringify({model:instance,messages,stream:true,stream_options:{include_usage:true},...params}),signal},key);
    const textLimit=interactive?Math.max(2**20,max*16):2**20;
    return {...await streamChat(res,streamContext,textLimit),maxTokens:max};
   }finally{clearTimeout(timer)}
  },interactive?m.context??undefined:undefined);
 }
}

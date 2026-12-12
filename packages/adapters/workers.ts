import {mkdtempSync,readFileSync,rmSync,existsSync,realpathSync,statSync,readdirSync} from 'node:fs';
import path from 'node:path';
import {createInterface} from 'node:readline';
import {randomUUID} from 'node:crypto';
import {Fault,Store,digest} from '../storage';
import {type ExtraModel,resourceDir,workerPython,processIdentity} from './inventory';
import {launch,type RuntimeContext,type Message} from './execute';
export type Recipe={id:string;name:string;operation:string;source:{repo:string;weights?:string};validation_status:string};
export function catalog():Recipe[]{
 const p=path.join(resourceDir(),'recipes/catalog.json');if(!existsSync(p))return [];
 const data=JSON.parse(readFileSync(p,'utf8'));return Array.isArray(data)?data:data.recipes;
}
export const operationFor=(r:Recipe)=>r.operation==='text.generate'?'chat':r.operation==='audio.generate'?(r.id.includes('sfx')?'audio.sfx':'audio.music'):r.operation;
export async function invokeWorker(m:ExtraModel,operation:string,prompt:string,messages:Message[],assets:string[],options:Record<string,unknown>,ctx:RuntimeContext,store:Store,validationOnly=false,inputIds:string[]=[]){
 const python=m.python??workerPython(operation,m.recipe);
 if(!existsSync(python))throw new Fault('PIPELINE_INCOMPLETE','Install the pinned worker environment at '+path.dirname(path.dirname(python)));
 // MLX sends the complete reply again in its final result event.
 const eventLimit=operation==='chat'&&options.fit_to_context?Math.max(2**20,Math.min(
  m.context??8192,typeof options.max_tokens==='number'?options.max_tokens:Infinity)*16):2**20;
 const tmp=mkdtempSync(path.join(store.dir,'worker-'));const run=path.join(resourceDir(),'workers/run.py');
 const managedCache=m.python?path.join(path.dirname(m.path),'.workbench-cache'):undefined;
 const env:Record<string,string>=managedCache?{XDG_CACHE_HOME:managedCache,HF_HOME:path.join(managedCache,'huggingface'),TORCH_HOME:path.join(managedCache,'torch'),MPLCONFIGDIR:path.join(managedCache,'matplotlib'),NUMBA_CACHE_DIR:path.join(managedCache,'numba'),TMPDIR:path.join(managedCache,'tmp'),PATH:path.dirname(python)+':/usr/bin:/bin:/usr/sbin:/sbin'}:{};
 const child=launch(python,['-I','-B',run],path.dirname(run),env);const lines=createInterface({input:child.proc.stdout!});
 let pending:{id:string;resolve:(v:any)=>void;reject:(e:Error)=>void}|undefined;
 function send(op:string,params:Record<string,unknown>={}){
  const id=randomUUID();
  return new Promise<any>((resolve,reject)=>{pending={id,resolve,reject};child.proc.stdin!.write(JSON.stringify({v:1,id,op,...params})+'\n',e=>{if(e)reject(e)})});
 }
 lines.on('line',line=>{
  try{
   if(line.length>eventLimit)throw Error('Worker event exceeds limit.');
   const e=JSON.parse(line);if(!pending||e.id!==pending.id||e.v!==1)return;
   if(e.type==='phase')ctx.phase(typeof e.text==='string' && e.text.trim()?e.text.slice(0,240):e.phase);else if(e.type==='delta')ctx.delta(e.text);
   else if(e.type==='error')pending.reject(new Fault('WORKER_ERROR',String(e.message).slice(0,1000)));else if(e.type==='result')pending.resolve(e.data);
  }catch(e){pending?.reject(e as Error)}
 });
 child.done.then(()=>pending?.reject(new Error('Worker exited. '+child.diagnostic())));
 const abort=()=>{if(child.proc.connected)child.proc.disconnect()};
 ctx.signal.addEventListener('abort',abort,{once:true});
 try{
  ctx.lease.owned(await processIdentity(await child.pid));ctx.signal.throwIfAborted();
  const op=operation==='candidate'?'decision.score':operation==='chat'?'text.generate':['audio.music','audio.sfx'].includes(operation)?'audio.generate':operation;
  const hello=await send('hello');if(hello.protocol!==1||!hello.operations.includes(op))throw Error('Incompatible worker handshake.');
  const params={operation:op,modelPath:m.path,prompt,messages,assets,outputDir:tmp,options:{...options,num_steps:options.steps,duration_s:options.duration,lyrics:(typeof options.lyrics==='string'&&options.lyrics.trim()?options.lyrics:'[instrumental]'),recipe:m.recipe,variant:m.recipe?.includes('sfx')?'stable-audio-sfx':m.recipe?.includes('acestep')?'acestep':m.recipe?.includes('minimax')?'minimax-music3':m.recipe}};
  const prepared=await send('prepare',{...params,componentCheck:validationOnly});if(!prepared.ready)throw new Fault('PIPELINE_INCOMPLETE','Missing local pipeline components or runtime: '+JSON.stringify(prepared).slice(0,900));
  if(validationOnly)return prepared;
  const data=await send('execute',params);ctx.signal.throwIfAborted();
  const inputs=inputIds.map(id=>{const a=store.asset(id);return {id,hash:a.hash,name:a.name}});
  if(data&&'sources' in data)data.sources=inputs;
  if(operation==='audio.understand'&&!data.text?.trim())throw new Fault('INVALID_MODEL_OUTPUT','The waveform model produced an empty answer.');
  if(m.recipe){const previous=store.setting<string[]>('verified-recipes',[]);if(!previous.includes(m.fingerprint))store.set('verified-recipes',[...previous,m.fingerprint])}
  if(data?.text && ['chat','audio.transcribe','audio.understand'].includes(operation)){const {path:_,source:__,...answer}=data;return answer}
  if(data?.path){
   const file=realpathSync(data.path);if(!file.startsWith(realpathSync(tmp)+path.sep)||statSync(file).size>64*2**20)throw Error('Invalid worker output path or size.');
   const buf=readFileSync(file),mime=sniff(buf);if(!['audio/wav','image/png','audio/flac'].includes(mime))throw Error('Worker returned an unsupported output container.');
   const {path:_,...metadata}=data;
   const a=store.put(path.basename(file),mime,buf,{model:m.id,fingerprint:m.fingerprint,operation,prompt,options,inputs,metadata,final:true});
   return {assetId:a.id,...metadata};
  }
  return data;
 }finally{ctx.signal.removeEventListener('abort',abort);abort();await child.done;lines.close();rmSync(tmp,{recursive:true,force:true})}
}
export function sniff(buf:Buffer){
 if(buf.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return 'image/png';
 if(buf[0]===255&&buf[1]===216&&buf[2]===255)return 'image/jpeg';
 if(buf.toString('ascii',0,4)==='RIFF'&&buf.toString('ascii',8,12)==='WAVE')return 'audio/wav';
 if(buf.toString('ascii',0,4)==='fLaC')return 'audio/flac';
 if(buf.toString('ascii',0,5)==='%PDF-')return 'application/pdf';
 if(buf.toString('ascii',0,4)==='MThd')return 'audio/midi';
 if(buf.length>=12&&buf.toString('ascii',0,4)==='glTF')return 'model/gltf-binary';
 if(buf.toString('ascii',4,8)==='ftyp'){const brand=buf.length>=12?buf.toString('ascii',8,12):'';if(/m4a|M4A|mp4a/i.test(brand))return 'audio/mp4';return 'video/mp4'}
 if(buf.toString('hex',0,4)==='1a45dfa3')return 'audio/webm';
 if(buf.toString('ascii',0,3)==='ID3')return 'audio/mpeg';
 return 'application/octet-stream';
}

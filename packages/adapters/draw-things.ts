import path from 'node:path';
import {createInterface} from 'node:readline';
import {createHash,randomInt} from 'node:crypto';
import {createReadStream,readFileSync,writeFileSync,statSync,mkdtempSync,rmSync,symlinkSync,realpathSync} from 'node:fs';
import {Fault,Store,digest,canonical} from '../storage';
import {launch,type RuntimeContext} from './execute';
import {resourceDir,processIdentity,type ExtraModel} from './inventory';
type Component={name:string;bytes:number;sha256?:string};
type Engine={version:string;cli:{url:string;sha256:string};files:Component[];specification:{file:string;name:string};settings:{steps:number;guidance:number;shift:number}};
export const drawManifest=():Engine=>JSON.parse(readFileSync(path.join(resourceDir(),'recipes/draw-things.json'),'utf8'));
async function hashFile(file:string){const hasher=createHash('sha256');for await(const part of createReadStream(file))hasher.update(part);return hasher.digest('hex')}
export async function registerDraw(store:Store,executable:string,modelDirectory:string){
 const engine=drawManifest(),bin=realpathSync(executable),dir=realpathSync(modelDirectory);
 if(await hashFile(bin)!==engine.cli.sha256)throw new Fault('RUNTIME_MISMATCH','Select the official Draw Things CLI '+engine.version+'.');
 const components=[];
 for(const component of engine.files){
  const file=path.join(dir,component.name),s=statSync(file,{throwIfNoEntry:false});
  if(!s?.isFile()||s.size!==component.bytes)throw new Fault('PIPELINE_INCOMPLETE','Missing or incomplete Draw Things component: '+component.name);
  const sha256=await hashFile(file);if(component.sha256&&sha256!==component.sha256)throw new Fault('MANIFEST_MISMATCH','Draw Things checksum mismatch: '+component.name);
  components.push({...component,sha256,mtime:s.mtimeMs});
 }
 const bytes=components.reduce((a,c)=>a+c.bytes,0),key=digest(canonical([engine.version,components.map(c=>c.sha256)]));
 const models:ExtraModel[]=['image.generate','image.edit'].map(op=>({id:'drawthings:flux3-klein-distilled:'+op,name:'FLUX 3 Image Klein · distilled · Draw Things',runtime:'Draw Things',format:'Native Q8P',family:'FLUX 3 Image Klein',bytes,providerKey:engine.specification.file,operations:[op],context:null,instances:[],available:true,path:dir,recipe:'drawthings:flux3-klein-distilled:'+op,fingerprint:digest(key+op)}));
 store.set('draw-things',{bin,dir,components,cliModified:statSync(bin).mtimeMs,models});return models;
}
export function drawModels(store:Store){
 const state=store.setting<{bin:string;dir:string;cliModified:number;components:(Component&{mtime:number})[];models:ExtraModel[]}|null>('draw-things',null);
 if(!state)return [];
 const ok=statSync(state.bin,{throwIfNoEntry:false})?.mtimeMs===state.cliModified&&state.components.every(c=>{const f=statSync(path.join(state.dir,c.name),{throwIfNoEntry:false});return f?.size===c.bytes&&f.mtimeMs===c.mtime});
 return state.models.map(m=>({...m,available:ok,reason:ok?undefined:'Reconnect the model drive or verify the changed native components.'}));
}
export async function drawImage(store:Store,m:ExtraModel,original:string,caption:string,ids:string[],options:Record<string,unknown>,ctx:RuntimeContext){
 if(!drawModels(store).some(v=>v.id===m.id&&v.available))throw new Fault('PIPELINE_INCOMPLETE','Verify the Draw Things runtime and components.');
 const core=drawManifest(),bound=store.setting<{bin:string;dir:string}>('draw-things',{bin:'',dir:''});
 const width=Number(options.width??1024),height=Number(options.height??1024),seed=Number(options.seed??randomInt(0,2**32)),steps=Number(options.steps??core.settings.steps);
 ctx.settings?.({width,height,seed,steps,guidance:1,shift:16});
 if(width%64||height%64)throw new Fault('INVALID_DIMENSIONS','Draw Things image dimensions must be multiples of 64.');
 const tmp=mkdtempSync(path.join(store.dir,'worker-'));
 try{
  const input=path.join(tmp,'caption.txt'),out=path.join(tmp,'result.png');
  writeFileSync(input,caption,{mode:0o600});
  writeFileSync(path.join(tmp,'custom.json'),JSON.stringify([core.specification]),{mode:0o600});
  for(const c of core.files)symlinkSync(path.join(bound.dir,c.name),path.join(tmp,c.name));
  const args=['generate','--offline','--no-download-missing','--models-dir',tmp,'--model',core.specification.file,'--prompt-file',input,'--output',out,'--width',String(width),'--height',String(height),'--steps',String(steps),'--seed',String(seed),'--cfg','1','--config-json',JSON.stringify({shift:16})];
  const inputs=ids.map((id,i)=>{const a=store.asset(id);if(!['image/png','image/jpeg'].includes(a.mime))throw new Fault('INPUT_TYPE','Select PNG or JPEG reference images.');const f=path.join(tmp,'reference-'+i+(a.mime==='image/png'?'.png':'.jpg'));symlinkSync(store.file(a),f);args.push('--image',f);return {id,hash:a.hash}});
  ctx.phase(ids.length?'Editing references in Draw Things':'Generating in Draw Things');
  const child=launch(bound.bin,args,tmp);
  let lastPhase='';
  const progress=(line:string)=>{
   const sample=/Sampling\.\.\.\s+(\d+)\s*\/\s*(\d+)/.exec(line);
   const phase=sample?'Rendering in Draw Things · step '+sample[1]+' of '+sample[2]
    :line.includes('Processing...')?'Encoding inputs in Draw Things'
    :line.includes('Finishing...')?'Finishing image in Draw Things'
    :line.includes('Starting...')?'Loading image model in Draw Things':'';
   if(phase&&phase!==lastPhase){lastPhase=phase;ctx.phase(phase)}
  };
  for(const input of [child.proc.stdout!,child.proc.stderr!])createInterface({input,crlfDelay:Infinity}).on('line',progress);
  const cancel=()=>{if(child.proc.connected)child.proc.disconnect()};ctx.signal.addEventListener('abort',cancel,{once:true});
  try{ctx.lease.owned(await processIdentity(await child.pid));if(ctx.signal.aborted)cancel();const result=await child.done;ctx.signal.throwIfAborted();if(result!==0)throw new Fault('WORKER_ERROR','Draw Things exited: '+child.diagnostic())}
  finally{ctx.signal.removeEventListener('abort',cancel);cancel();await child.done}
  ctx.phase('Saving image to the library');
  const data=readFileSync(out);if(data.toString('hex',0,8)!=='89504e470d0a1a0a'||data.readUInt32BE(16)!==width||data.readUInt32BE(20)!==height)throw Error('Draw Things returned an invalid image.');
  const manifest={model:m.id,fingerprint:m.fingerprint,runtime:'Draw Things '+core.version,prompt:original,caption,seed,steps,width,height,guidance:1,shift:16,inputs,operation:m.operations[0],final:true};
  const asset=store.put(ids.length?'FLUX 3 edit.png':'FLUX 3 image.png','image/png',data,manifest);
  const prev=store.setting<string[]>('verified-recipes',[]);if(!prev.includes(m.fingerprint))store.set('verified-recipes',[...prev,m.fingerprint]);
  return {...manifest,assetId:asset.id};
 }finally{rmSync(tmp,{force:true,recursive:true})}
}

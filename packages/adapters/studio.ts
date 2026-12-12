import path from 'node:path';
import {constants,existsSync,readFileSync,statSync,lstatSync,readdirSync,mkdirSync,mkdtempSync,rmSync,symlinkSync} from 'node:fs';
import {copyFile} from 'node:fs/promises';
import {randomInt} from 'node:crypto';
import {createInterface} from 'node:readline';
import {Fault,Store,digest} from '../storage';
import {type ExtraModel,resourceDir,processIdentity} from './inventory';
import {type Publisher,publishers,verifyPublisher} from './acquire';
import {defaultModelDirectory} from './catalog-fit';
import {launch,type RuntimeContext} from './execute';
import type {Task} from '../contracts';
import {command,GiB} from '../core/scheduler';

export type StudioTool={id:string;name:string;description?:string;input:string;repos?:string[];family?:string;worker?:string;draw?:string;output:string;extension:string;budgetGiB?:number};
export const studioTools=():StudioTool[]=>JSON.parse(readFileSync(path.join(resourceDir(),'recipes/studio-tools.json'),'utf8'));
export type DrawPackageFile={name:string;bytes:number;sha256:string};
export const drawPackages=():Record<string,DrawPackageFile[]>=>JSON.parse(readFileSync(path.join(resourceDir(),'recipes/draw-packages.json'),'utf8'));
export const studioLibrary=(store:Store)=>store.setting('studio-library',defaultModelDirectory());
export const componentDir=(library:string,p:Publisher)=>path.join(library,p.repo.replaceAll('/','--')+'-'+p.revision.slice(0,12));
// Inventory is a presence check. Setup still verifies every publisher hash before registration.
export function componentFilesPresent(library:string,p:Publisher){
 const dir=componentDir(library,p);
 try{
   return p.files.length>0 && p.files.every(f=>{
     const file=lstatSync(path.join(dir,f.name),{throwIfNoEntry:false});
     return file?.isFile() && file.size===f.bytes;
   });
 }catch{return false} // A removable drive can disappear during a refresh.
}
export function drawLocation(store:Store,library:string){
 const bound=store.setting<{bin:string;dir:string}|null>('draw-things',null);
 const local=path.join(library,'.workbench-envs','draw-things-cli');
 // Reuse the existing binding only when it belongs to the selected model library.
 const dir=path.join(library,'draw-things');
 return {dir,bin:existsSync(local)?local:bound?.dir===dir?bound.bin:local};
}
export function studioStatus(store:Store,tool:StudioTool,library=studioLibrary(store),entries=publishers()){
 const repos=tool.repos??[],parts=repos.map(id=>entries[id]);
 const bytes=parts.reduce((sum,p)=>sum+p.bytes,0);
 const draw=drawLocation(store,library);
 const missing=parts.filter(p=>!existsSync(path.join(componentDir(library,p),'workbench-manifest.json'))).map(p=>p.repo);
 const env=tool.family?path.join(library,'.workbench-envs',tool.family):null;
 const runtimeReady=env?existsSync(path.join(env,'bin/python'))&&existsSync(path.join(env,'.workbench-ready')):existsSync(draw.bin);
 const weightsReady=tool.draw?existsSync(path.join(draw.dir,tool.draw))&&existsSync(path.join(draw.dir,'.workbench-'+tool.id+'-ready')):!missing.length;
 return {id:tool.id,name:tool.name,input:tool.input,family:tool.family,library,bytes:tool.draw?drawPackages()[tool.id].reduce((sum,f)=>sum+f.bytes,0):bytes,
   runtimeReady,weightsReady,ready:runtimeReady&&weightsReady,missing,repos,
   gates:parts.filter(p=>p.gated).map(p=>'https://huggingface.co/'+p.repo),
   licenses:parts.map(p=>({repo:p.repo,license:p.license})),draw:!!tool.draw};
}
export function studioModels(store:Store):ExtraModel[]{
 const entries=publishers();
 return studioTools().map(tool=>{
   const library=store.setting('task-library:studio:'+tool.id,'');
   const s=studioStatus(store,tool,library,entries);
   return {id:'studio:'+tool.id,name:tool.name,runtime:'Studio tools',format:tool.extension,family:tool.family??'Draw Things',
     providerKey:tool.id,bytes:s.bytes,workingBytes:tool.budgetGiB?tool.budgetGiB*2**30:undefined,path:library,fingerprint:digest(JSON.stringify([tool.id,...s.repos.map(r=>entries[r].revision),tool.draw])),
     instances:[],operations:['studio.tool'],available:!!library&&s.ready,context:null,reason:s.ready?undefined:'Set up this tool in Media → Studio tools.'};
 });
}
export function studioWorkingBytes(task:Task, model:Pick<ExtraModel,'id'|'bytes'|'workingBytes'>){
 if(model.id!=='studio:h3'||!model.workingBytes)return model.workingBytes;
 // Reserve the full checkpoint set and process overhead even for the shortest clip.
 // Latent activations grow with the number of frames and pixels being rendered.
 const fixed=model.bytes+2*GiB;
 const pixels=Number(task.options.width??1344)*Number(task.options.height??768)*Number(task.options.frames??124);
 return Math.ceil(fixed+Math.max(0,model.workingBytes-fixed)*pixels/(1344*768*124));
}
export function validateStudio(t:Task){
 const tool=studioTools().find(x=>'studio:'+x.id===t.model);
 if(!tool)throw new Fault('MODEL_REQUIRED','Choose a Studio tool.');
 const count=t.assets.length;
 if(tool.draw){
   for(const key of ['width','height']){
     if(t.options[key]!==undefined)t.options[key]=Math.max(64,Math.min(2048,Math.round(Number(t.options[key])/64)*64));
   }
   if(tool.id==='h3'){
     const requested=Number(t.options.frames??124);
     t.options.frames=5+17*Math.max(0,Math.round((requested-5)/17));
     t.options.width??=1344;t.options.height??=768;t.options.steps??=50;
   }else if(tool.extension==='mp4'&&t.options.frames!==undefined){
     const stride=tool.id==='ltx'?8:4;
     t.options.frames=1+stride*Math.min(120/stride,Math.max(1,Math.round((Number(t.options.frames)-1)/stride)));
   }
 }
 if(tool.id==='ideogram'){
   if(!count||t.options.width!==undefined||t.options.height!==undefined){
     for(const key of ['width','height'])t.options[key]=Math.max(256,Math.round(Number(t.options[key]??1024)/16)*16);
     const w=Number(t.options.width),h=Number(t.options.height);
     if(w>6*h)t.options.height=Math.ceil(w/96)*16;
     if(h>6*w)t.options.width=Math.ceil(h/96)*16;
   }
   t.options.steps??=12;
 }
 if(tool.input==='prompt-image'?count>1:['source','prompt'].includes(tool.input)?count!==0:count!==1)
   throw new Fault('INPUT_REQUIRED','Choose the required input for '+tool.name+'.');
 if(tool.input==='source'&&!t.options.sourceId)throw new Fault('INPUT_REQUIRED','Select a Knowledge project.');
 if(tool.input==='point-image'&&(t.options.x===undefined||t.options.y===undefined))throw new Fault('INPUT_REQUIRED','Select a point on the subject.');
 return tool;
}
async function supervise(file:string,args:string[],cwd:string,env:Record<string,string>,ctx:RuntimeContext){
 ctx.signal.throwIfAborted();
 const child=launch(file,args,cwd,env);
 const stop=()=>{if(child.proc.connected)child.proc.disconnect()};
 ctx.signal.addEventListener('abort',stop,{once:true});
 for(const stream of [child.proc.stdout!,child.proc.stderr!])createInterface({input:stream}).on('line',line=>{
   const step=line.match(/Sampling\.\.\.\s+(\d+)\s*\/\s*(\d+)/);
   if(step)ctx.phase('Rendering · step '+step[1]+' of '+step[2]);
 });
 try{const pid=await child.pid;ctx.lease.owned(await processIdentity(pid));if(ctx.signal.aborted)stop();const code=await child.done;
   ctx.signal.throwIfAborted();if(code!==0)throw new Fault('STUDIO_WORKER_FAILED',child.diagnostic().trim()||'The local worker stopped before producing a file.');
 }finally{ctx.signal.removeEventListener('abort',stop);stop();await child.done}
}
export async function runStudio(store:Store,t:Task,ctx:RuntimeContext,source?:string){
 const tool=validateStudio(t),library=store.setting('task-library:studio:'+tool.id,studioLibrary(store)),entries=publishers(),parts=(tool.repos??[]).map(id=>entries[id]);
 if(!existsSync(library))throw new Fault('DRIVE_MISSING','Reconnect the drive for this tool.');
 const scratch=path.join(library,'.workbench-cache','jobs');mkdirSync(scratch,{recursive:true,mode:0o700});
 const temp=mkdtempSync(path.join(scratch,'run-')),out=path.join(temp,'result.'+tool.extension);
 try{
   const a=t.assets.length?store.asset(t.assets[0]):null;
   let input='';
   if(a){
     const ext=path.extname(a.name).toLowerCase();
     const allowed=tool.input==='audio'?a.mime.startsWith('audio/'):/^image\/(png|jpeg)$/.test(a.mime)||(tool.input==='document'&&a.mime==='application/pdf');
     if(!allowed)throw new Fault('INPUT_TYPE','Select a supported '+tool.input+' file.');
     input=path.join(temp,'input'+(ext.match(/^\.[a-z0-9]{1,7}$/)?ext:''));symlinkSync(store.file(a),input);
   }
   const cache=path.join(library,'.workbench-cache');
   const env={TMPDIR:temp,XDG_CACHE_HOME:cache,HF_HOME:path.join(cache,'huggingface'),TORCH_HOME:path.join(cache,'torch'),MPLCONFIGDIR:path.join(cache,'matplotlib'),NUMBA_CACHE_DIR:path.join(cache,'numba'),PYTORCH_ENABLE_MPS_FALLBACK:'1',PYANNOTE_METRICS_ENABLED:'0'};
   ctx.phase(tool.name);
   if(tool.draw){
     const draw=drawLocation(store,library);
     let modelDir=draw.dir;
     const withSound=tool.id==='ltx'||tool.id==='h3';
     if(withSound){
       // Draw Things can rewrite a checkpoint as a SQLite index plus external tensors.
       // Render against same-volume clones so Setup can keep verifying the publisher files.
       modelDir=path.join(temp,'models');mkdirSync(modelDir);
       ctx.phase('Preparing video and audio components');
       for(const file of drawPackages()[tool.id]){
         ctx.signal.throwIfAborted();
         await copyFile(path.join(draw.dir,file.name),path.join(modelDir,file.name),constants.COPYFILE_FICLONE);
       }
       ctx.phase(tool.name);
     }
     const args=['generate','--offline','--no-download-missing','--models-dir',modelDir,'--model',tool.draw,'--prompt',t.prompt,'--output',out,
       '--width',String(t.options.width??512),'--height',String(t.options.height??512),'--steps',String(t.options.steps??(tool.id==='wan'?20:8))];
     ctx.settings?.({width:t.options.width??512,height:t.options.height??512,steps:t.options.steps??(tool.id==='wan'?20:8),...(tool.extension==='mp4'?{frames:t.options.frames??17}:{})});
     if(t.options.seed!==undefined)args.push('--seed',String(t.options.seed));
     if(tool.extension==='mp4')args.push('--frames',String(t.options.frames??17));
     if(withSound)args.push('--cfg','1');
     if(input)args.push('--image',input,'--crop');
     await supervise(draw.bin,args,temp,env,ctx);
     if(withSound){
       ctx.phase('Checking the video soundtrack');
       const info=await command('/usr/bin/afinfo',[out],{signal:ctx.signal}).catch(()=>null);
       ctx.signal.throwIfAborted();
       if(!info||!/^audio bytes:\s*[1-9]\d*/m.test(info.stdout))
         throw new Fault('OUTPUT_INVALID','Draw Things returned a video without a readable soundtrack.');
     }
   }else{
     for(const p of parts)await verifyPublisher(componentDir(library,p),p);
     const dirs=parts.map(p=>componentDir(library,p)),python=path.join(library,'.workbench-envs',tool.family!,'bin/python');
     const args=['-I','-B',path.join(resourceDir(),'workers',tool.worker!)];
     if(tool.id!=='search')args.push(tool.id);
     args.push('--model',dirs[0],'--input',source??input,'--output',out);
     if(tool.id==='ideogram'){
       t.options.seed??=randomInt(2**32);ctx.settings?.({...t.options});
       args.push('--prompt',t.prompt);
       for(const key of ['width','height','steps','seed'])if(t.options[key]!==undefined)args.push('--'+key,String(t.options[key]));
     }
     if(tool.id==='search')args.push('--reranker',dirs[1],'--query',t.prompt);
     if(tool.id==='mask')args.push('--point',t.options.x+','+t.options.y);
     if(tool.id==='mesh')args.push('--background',dirs[1],'--source',path.join(library,'.workbench-envs','sf3d-src'));
     await supervise(python,args,temp,{...env,PATH:path.dirname(python)+':/usr/bin:/bin:/usr/sbin:/sbin'},ctx);
   }
   ctx.signal.throwIfAborted();
   const files=tool.id==='stems'?readdirSync(out).filter(n=>n.endsWith('.wav')).sort().map(n=>path.join(out,n)):[out];
   if(!files.length)throw new Fault('NO_OUTPUT','The worker returned no output.');
   const metadata={tool:tool.id,prompt:t.prompt,options:t.options,inputs:t.assets,revisions:parts.map(p=>p.revision),final:true};
   const result=files.map(f=>{
     const stat=lstatSync(f);if(!stat.isFile()||stat.size===0||stat.size>128*2**20)throw new Fault('OUTPUT_INVALID','Missing or oversized worker output.');
     const buf=readFileSync(f);
     const valid=tool.extension==='png'?buf.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')):
       tool.extension==='wav'?buf.toString('ascii',0,4)==='RIFF'&&buf.toString('ascii',8,12)==='WAVE':
       tool.extension==='mp4'?buf.toString('ascii',4,8)==='ftyp':
       tool.extension==='mid'?buf.toString('ascii',0,4)==='MThd':
       tool.extension==='glb'?buf.toString('ascii',0,4)==='glTF':true;
     if(!valid)throw new Fault('OUTPUT_INVALID','The worker returned an invalid '+tool.extension.toUpperCase()+' file.');
     if(tool.extension==='json')JSON.parse(buf.toString('utf8'));
     return {name:(tool.id==='stems'?path.basename(f):tool.id+'.'+tool.extension),buf};
   });
   const outputs=result.map(({name,buf})=>store.put(name,tool.output,buf,metadata));
   const text=tool.output==='text/markdown'||tool.output==='application/json'?result[0].buf.toString('utf8').slice(0,64000):'Created '+outputs.map(a=>a.name).join(', ')+'.';
   return {text,assetId:outputs[0].id,outputs:outputs.map(a=>({id:a.id,name:a.name,mime:a.mime})),...metadata};
 }finally{rmSync(temp,{recursive:true,force:true})}
}

import path from 'node:path';
import os from 'node:os';
import {randomUUID} from 'node:crypto';
import {chmodSync,copyFileSync,existsSync,lstatSync,mkdirSync,readFileSync,realpathSync,renameSync,rmSync,statfsSync,statSync,writeFileSync} from 'node:fs';
import {createInterface} from 'node:readline';
import {z} from 'zod';
import type {FastifyInstance} from 'fastify';
import type {Jobs} from '../../packages/core/jobs';
import {Fault,sqlite,digest} from '../../packages/storage';
import {GiB} from '../../packages/core/scheduler';
import {acquire,verifyFile,type Publisher} from '../../packages/adapters/acquire';
import {defaultModelDirectory} from '../../packages/adapters/catalog-fit';
import {componentDir,studioLibrary,studioTools} from '../../packages/adapters/studio';
import {registerVerifiedProjector,verifiedProjector} from '../../packages/adapters/gguf-vision';
import {drawManifest,registerDraw,drawModels} from '../../packages/adapters/draw-things';
import {resourceDir,Settings} from '../../packages/adapters/inventory';
import {launch} from '../../packages/adapters/execute';
import {taskPlans,type TaskPlan} from '../../packages/adapters/task-plans';

type Install={id:string;task:string;directory:string;state:'installing'|'access'|'ready'|'cancelled'|'failed';phase:string;file:string;received:number;total:number;error:string};
type Register=(id:string,dir:string,python?:string)=>Promise<unknown>;
const base='/api/v1/task-setup';
const physicalDir=(file:string)=>lstatSync(file,{throwIfNoEntry:false})?.isDirectory()===true;
function ownedDir(parent:string,leaf:string){
 const file=path.join(parent,leaf);
 if(!existsSync(file))mkdirSync(file,{mode:0o700});
 if(!physicalDir(file))throw Error('Choose a library with physical Workbench folders. Reconnect the drive and retry.');
 return file;
}
export function libraryDestination(selected:string){
 if(!path.isAbsolute(selected)||!physicalDir(selected))throw Error('Choose an existing folder on a connected drive.');
 const dir=realpathSync(selected);
 if(dir==='/Volumes')throw Error('Select a drive inside Volumes.');
 if(dir==='/'||dir===os.homedir())return defaultModelDirectory();
 if(path.dirname(dir)==='/Volumes')return path.join(dir,'AIandDesign-Workbench');
 return dir;
}
function preparedLibrary(dir:string){
 if(!existsSync(dir)){
   if(dir===defaultModelDirectory())mkdirSync(dir,{recursive:true,mode:0o700});
   else if(physicalDir(path.dirname(dir))&&path.basename(dir)==='AIandDesign-Workbench')mkdirSync(dir,{mode:0o700});
 }
 if(!physicalDir(dir))throw new Fault('DRIVE_MISSING','Reconnect the selected drive or choose another folder.');
 return realpathSync(dir);
}
async function command(file:string,args:string[],library:string,signal:AbortSignal,onLine:(s:string)=>void){
 signal.throwIfAborted();
 const cache=ownedDir(library,'.workbench-cache'),tmp=ownedDir(cache,'tmp');
 const child=launch(file,args,library,{TMPDIR:tmp,XDG_CACHE_HOME:cache,HF_HOME:path.join(cache,'huggingface'),UV_NO_PROGRESS:'1'});
 const abort=()=>{if(child.proc.connected)child.proc.disconnect()};
 signal.addEventListener('abort',abort,{once:true});
 try{
   for(const stream of [child.proc.stdout!,child.proc.stderr!])createInterface({input:stream}).on('line',line=>onLine(line.trim().slice(-280)));
   await child.pid;if(signal.aborted)abort();
   const result=await child.done;signal.throwIfAborted();
   if(result!==0)throw Error(child.diagnostic().trim()||'The runtime installer stopped. Retry on the same drive.');
 }finally{signal.removeEventListener('abort',abort);abort();await child.done}
}
type Archive={repo:string;version:string;url:string;file:string;sha256:string;bytes:number;strip:number;entry:string};
async function runtimeArchive(key:'uv'|'llama'|'openmp',library:string,signal:AbortSignal,progress:(s:string)=>void){
 const archives=JSON.parse(readFileSync(path.join(resourceDir(),'recipes/setup-runtimes.json'),'utf8')) as Record<string,Archive>;
 const a=archives[key],envs=ownedDir(library,'.workbench-envs'),dest=path.join(envs,key+'-'+a.version);
 if(physicalDir(dest)&&existsSync(path.join(dest,a.entry)))return dest;
 const pkg:Publisher={repo:a.repo,revision:a.sha256,license:null,gated:false,bytes:a.bytes,files:[{name:a.file,url:a.url,bytes:a.bytes,sha256:a.sha256}]};
 const archive=await acquire(pkg,envs,(file,n)=>progress(file+' · '+Math.round(100*n/a.bytes)+'%'),signal);
 const stage=ownedDir(envs,'.unpack-'+randomUUID());
 try{
   await command('/usr/bin/tar',['-xf',path.join(archive,a.file),'-C',stage,'--strip-components',String(a.strip)],library,signal,progress);
   if(!existsSync(path.join(stage,a.entry)))throw Error('The verified runtime archive is missing '+a.entry);
   renameSync(stage,dest);return dest;
 }finally{rmSync(stage,{recursive:true,force:true})}
}
export async function checkPublisherAccess(url:string,token:string|undefined,signal:AbortSignal){
 const repo=new URL(url).pathname;
 if(!token)throw new Fault('PUBLISHER_ACCESS','Open the publisher page, request access, then enter a Hugging Face read token for that account.',403);
 const result=await fetch('https://huggingface.co/api/models'+repo+'/auth-check',{headers:{Authorization:'Bearer '+token},redirect:'error',signal});
 if(result.status===401||result.status===403)throw new Fault('PUBLISHER_ACCESS','Hugging Face has not authorized this token for '+repo.slice(1)+'. Check approval and read access for gated models, then retry.',403);
 if(!result.ok)throw Error('Hugging Face access check returned HTTP '+result.status+'. Retry once the publisher is available.');
 await result.body?.cancel();
}
function remaining(p:Publisher,dir:string){
 const target=componentDir(dir,p),partial=target+'.partial';
 return p.files.reduce((sum,f)=>{
   const present=Math.max(...[path.join(target,f.name),path.join(partial,f.name),path.join(partial,f.name+'.part')].map(n=>lstatSync(n,{throwIfNoEntry:false})?.size??0));
   return sum+Math.max(0,f.bytes-present);
 },0);
}
function runtimeSpace(plan:TaskPlan){
 if(plan.id==='studio:ltx'||plan.id==='studio:h3')return plan.bytes+300*2**20;
 if(plan.id==='studio:ideogram')return 8*GiB;
 if(plan.kind==='gguf')return 256*2**20;
 if(plan.native)return 300*2**20;
 return (plan.family==='studio-mesh'?10:plan.family==='audio'||plan.family==='studio-vision'?8:4)*GiB;
}
export function taskSetupRoutes(app:FastifyInstance,jobs:Pick<Jobs,'store'|'inv'> & {scheduler:Pick<Jobs['scheduler'],'snapshot'>},register:Register){
 const {store,inv}=jobs;
 let install=store.setting<Install|null>('task-setup-install',null);
 let controller:AbortController|undefined,starting=false,running:Promise<void>|undefined;
 const revisions=new Map<string,string>();
 function revision(p:TaskPlan){
   if(!revisions.has(p.id)){
     const lock=p.family?readFileSync(path.join(resourceDir(),'environments',p.family+'.lock'),'utf8'):'';
     revisions.set(p.id,digest(JSON.stringify([p.id,p.parts.map(part=>part.revision),p.native,p.licenses,lock,readFileSync(path.join(resourceDir(),'recipes/setup-runtimes.json'),'utf8')])));
   }
   return revisions.get(p.id)!;
 }
 const save=()=>{if(store.db.open)store.set('task-setup-install',install)};
 if(install?.state==='installing'){install.state='failed';install.error='Workbench closed during setup. Retry on this drive to reuse downloaded files.';save()}
 app.addHook('onClose',async()=>{controller?.abort();await running});
 function plans(){return taskPlans({total:os.totalmem(),available:jobs.scheduler.snapshot.available},inv.settings())}
 function ready(p:TaskPlan,dir:string){
   if(store.setting('task-library:'+p.id,'')!==dir||!physicalDir(dir)||store.setting('task-revision:'+p.id,'')!==revision(p))return false;
   if(p.native){
     const receipt=store.setting<{name:string;size:number;mtime:number}[]>('task-files:'+p.id,[]);
     if(!receipt.length||!receipt.every(f=>{const stat=statSync(path.join(dir,'draw-things',f.name),{throwIfNoEntry:false});return stat?.size===f.size&&stat.mtimeMs===f.mtime}))return false;
     if(p.kind==='draw')return drawModels(store).some(m=>m.available);
     return existsSync(path.join(dir,'.workbench-envs','draw-things-cli'));
   }
   if(!p.parts.every(part=>part.files.every(f=>statSync(path.join(componentDir(dir,part),f.name),{throwIfNoEntry:false})?.size===f.bytes)))return false;
   if(p.kind==='gguf'&&p.parts[0].visionPair&&!verifiedProjector(store,path.join(componentDir(dir,p.parts[0]),p.parts[0].visionPair.model)))return false;
   if(p.kind==='gguf')return existsSync(store.setting<Record<string,string>>('task-llama-servers',{})[componentDir(dir,p.parts[0])]??'')&&inv.settings().modelRoots.includes(componentDir(dir,p.parts[0]));
   if(!existsSync(path.join(dir,'.workbench-envs',p.family!,'bin/python'))||!existsSync(path.join(dir,'.workbench-envs',p.family!,'.workbench-ready')))return false;
   return p.kind!=='recipe'||p.recipes!.every(id=>store.setting<{id:string;path:string}[]>('installed-recipes',[]).some(m=>m.id===id&&m.path===componentDir(dir,p.parts[0])));
 }
 async function snapshot(){
   const directory=studioLibrary(store);
   return {directory,install,tasks:(await plans()).map(p=>({id:p.id,name:p.name,group:p.group,description:p.description,bytes:p.bytes,runtime:p.runtime,
     runtimeSpace:runtimeSpace(p),ramBytes:p.ramBytes,budgetBytes:p.budgetBytes,fits:p.fits,licenses:p.licenses,destination:directory,ready:ready(p,directory),
     installed:ready(p,store.setting('task-library:'+p.id,directory)),
     vision:!!p.parts[0]?.visionPair,
     binding:p.kind==='gguf'?inv.models.find(m=>m.available&&m.path.startsWith(componentDir(directory,p.parts[0])+path.sep))?.id:p.id==='draw:flux3'?'drawthings:flux3-klein-distilled:image.generate':p.id}))};
 }
 async function provision(p:TaskPlan,job:Install,token:string|undefined,signal:AbortSignal){
   const phase=(s:string)=>{signal.throwIfAborted();job.phase=s;job.file='';save()};
   const library=job.directory;
   phase('Checking publisher access');
   for(const gate of p.licenses.filter(l=>l.gated))await checkPublisherAccess(gate.url,token,signal);
   preparedLibrary(library);
   const lockpath=path.join(library,'.workbench-setup.sqlite');
   if(lstatSync(lockpath,{throwIfNoEntry:false})?.isSymbolicLink())throw Error('Choose a library with a physical setup lock.');
   const lock=sqlite(lockpath);
   try{
   lock.pragma('busy_timeout=0');
   try{lock.exec('BEGIN EXCLUSIVE')}catch{throw new Fault('INSTALL_BUSY','Another Workbench is setting up this library. Retry when it finishes.',409)}
   const disk=statfsSync(library);
   const needed=p.native?p.native.reduce((s,f)=>s+(statSync(path.join(library,'draw-things',f.name),{throwIfNoEntry:false})?.size===f.bytes?0:f.bytes),0):p.parts.reduce((s,part)=>s+remaining(part,library),0);
   const estimate=needed+runtimeSpace(p)+128*2**20;
   if(estimate>disk.bavail*disk.bsize)throw new Fault('DISK_UNAVAILABLE','Allow about '+(estimate/GiB).toFixed(1)+' GiB on the selected drive for the remaining files and runtime.');
   const envs=ownedDir(library,'.workbench-envs');
   if(p.native){
     const manifest=drawManifest();
     const cli:Publisher={repo:'drawthingsai/draw-things-cli',revision:manifest.cli.sha256,gated:false,license:null,bytes:294499360,
       files:[{name:'draw-things-cli',bytes:294499360,...manifest.cli}]};
     const binary=path.join(envs,'draw-things-cli');
     phase('Installing Draw Things');
     if(!await verifyFile(binary,cli.files[0])){
       const folder=await acquire(cli,envs,(name,n)=>{job.file=name+' · '+Math.round(n/2**20)+' MiB'},signal);
       const tmp=path.join(envs,'.draw-'+job.id);copyFileSync(path.join(folder,'draw-things-cli'),tmp);chmodSync(tmp,0o755);renameSync(tmp,binary);
     }
     const dir=ownedDir(library,'draw-things');
     phase('Downloading Draw Things components');
     if(!p.native.every(f=>lstatSync(path.join(dir,f.name),{throwIfNoEntry:false})?.size===f.bytes)){
       const prior=new Map<string,number>();
       await command(binary,['models','ensure','--models-dir',dir,'--model',p.native[0].name,'--include-dependencies'],library,signal,line=>{
         const update=line.match(/\[\d+\/\d+\]\s+(\S+)\s+\[[^\]]*\]\s+(\d+)%/);
         if(update){const f=p.native!.find(f=>f.name===update[1]);if(f){prior.set(f.name,Math.floor(f.bytes*Number(update[2])/100));job.received=[...prior.values()].reduce((a,b)=>a+b,0);job.file=f.name}}
         else if(line)job.file=line;
       });
     }
     phase('Verifying native weights');
     for(const f of p.native){signal.throwIfAborted();job.file=f.name;if(!await verifyFile(path.join(dir,f.name),f,signal))throw Error('Native component failed verification: '+f.name+'. Check the file on the selected drive.')}
     phase('Connecting Draw Things');
     if(p.kind==='draw')await registerDraw(store,binary,dir);
     else writeFileSync(path.join(dir,'.workbench-'+p.id.slice(7)+'-ready'),manifest.version,{mode:0o600});
     store.set('task-files:'+p.id,p.native.map(f=>({name:f.name,size:f.bytes,mtime:statSync(path.join(dir,f.name)).mtimeMs})));
   }else{
     const dirs:string[]=[];let received=0;
     for(const part of p.parts){
       phase('Downloading and verifying '+part.repo);dirs.push(await acquire(part,library,(file,n)=>{job.file=file;job.received=received+n},signal,token));
       received+=part.bytes;job.received=received;
     }
     if(p.kind==='gguf'){
       phase('Installing the local chat runtime');
       const dest=await runtimeArchive('llama',library,signal,line=>{job.file=line});
       const bin=path.join(dest,'llama-server');await command(bin,['--version'],library,signal,()=>{});
       phase('Registering the chat model');
       const cfg=inv.settings(),modelRoots=[...new Set([...cfg.modelRoots,dirs[0]])];
       const settings=Settings.parse({...cfg,modelRoots});store.set('config',settings);
       store.set('task-llama-servers',{...store.setting<Record<string,string>>('task-llama-servers',{}),[dirs[0]]:bin});
       registerVerifiedProjector(store,dirs[0],p.parts[0]);
     }else{
       phase('Installing '+p.runtime+' and its dependencies');
       const uv=await runtimeArchive('uv',library,signal,line=>{job.file=line});
       const omp=p.family==='studio-mesh'?await runtimeArchive('openmp',library,signal,line=>{job.file=line}):'';
       await command('/bin/sh',[path.join(resourceDir(),'scripts/setup-studio-worker.sh'),p.family!,library,path.join(uv,'uv'),omp],library,signal,line=>{if(line)job.file=line});
       phase('Checking the runtime and registering the task');
       const python=path.join(envs,p.family!,'bin/python');
       if(p.family==='kokoro')await command(python,['-I',path.join(resourceDir(),'workers/check_studio.py'),'kokoro',dirs[0],library],library,signal,()=>{});
       if(p.kind==='recipe')for(const id of p.recipes!){signal.throwIfAborted();await register(id,dirs[0],python)}
       else{
         const tool=studioTools().find(t=>'studio:'+t.id===p.id)!;
         await command(python,['-I',path.join(resourceDir(),'workers/check_studio.py'),tool.id,dirs[0],library],library,signal,()=>{});
       }
     }
   }
   signal.throwIfAborted();store.set('task-library:'+p.id,library);store.set('task-revision:'+p.id,revision(p));
   await inv.refreshAfterChange();
   if(!ready(p,library))throw Error('Setup finished but the installed components could not be reopened. Reconnect the drive and retry.');
   job.state='ready';job.phase='Ready to use';job.file='';job.received=job.total;
   }finally{lock.close()}
 }
 app.get(base,snapshot);
 app.post(base+'/directory',async r=>{
   const q=z.object({directory:z.string().min(1).max(8192)}).strict().parse(r.body);
   if(controller||starting)throw new Fault('INSTALL_BUSY','Finish or cancel the current setup before changing drive.',409);
   const dir=libraryDestination(q.directory);store.set('studio-library',dir);return snapshot();
 });
 app.post(base+'/start',async r=>{
   if(store.setting<{state:string}|null>('offline-library-scan',null)?.state==='scanning')throw new Fault('INSTALL_BUSY','Finish or cancel the active library verification before setup.',409);
   const q=z.object({task:z.string().max(256),accepted:z.boolean(),token:z.string().trim().min(1).max(16384).regex(/^[^\s]+$/).optional()}).strict().parse(r.body);
   if(controller||starting)throw new Fault('INSTALL_BUSY','A task is already being installed. Its progress is shown in setup.',409);
   starting=true;
   try{
     const p=(await plans()).find(t=>t.id===q.task);
     if(!p)throw new Fault('UNKNOWN_TASK','Choose a task listed in setup.');
     if(!p.fits)throw new Fault('MODEL_TOO_LARGE','This task exceeds the memory budget on this Mac. Choose a smaller model.',409);
     if(p.licenses.length&&!q.accepted)throw new Fault('LICENSE_REQUIRED','Review the publisher terms before starting.');
     const directory=studioLibrary(store);
     const job:Install={id:randomUUID(),task:p.id,directory,state:'installing',phase:'Starting setup',file:'',received:0,total:p.bytes,error:''};
     install=job;save();const ctrl=new AbortController();controller=ctrl;
     running=provision(p,job,q.token,ctrl.signal).catch(e=>{
       job.state=ctrl.signal.aborted?'cancelled':e instanceof Fault&&e.code==='PUBLISHER_ACCESS'?'access':'failed';
       job.error=ctrl.signal.aborted?'Setup cancelled. Retry in this folder to reuse downloaded files.':String(e.message??e).slice(-1400);
       job.phase=job.state==='access'?'Publisher approval needed':job.state==='cancelled'?'Cancelled':'Setup failed';
     }).finally(()=>{controller=undefined;running=undefined;save()});
     return job;
   }finally{starting=false}
 });
 app.post(base+'/cancel',r=>{const {id}=z.object({id:z.string().uuid()}).strict().parse(r.body);
   if(install?.id!==id)throw new Fault('INSTALL_MISSING','This install is no longer active.',404);
   controller?.abort();return {requested:true};
 });
}

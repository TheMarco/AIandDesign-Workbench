import os from 'node:os';
import path from 'node:path';
import {existsSync,mkdirSync,realpathSync} from 'node:fs';
import {z} from 'zod';
import type {FastifyInstance} from 'fastify';
import {Fault} from '../../packages/storage';
import type {Jobs} from '../../packages/core/jobs';
import {memoryBudget,memory} from '../../packages/core/scheduler';
import {acquire,publishers,verifyPublisher} from '../../packages/adapters/acquire';
import {registerVerifiedProjector} from '../../packages/adapters/gguf-vision';
import {studioLibrary} from '../../packages/adapters/studio';
import {taskPlans} from '../../packages/adapters/task-plans';
import {catalogFit,defaultModelDirectory,requireCatalogFit,directChatModels,visionGGUF} from '../../packages/adapters/catalog-fit';
import {Settings,llamaBinary,workerFamily,workerPython} from '../../packages/adapters/inventory';
import {catalog,operationFor} from '../../packages/adapters/workers';

const taskNames:Record<string,string>={
  'image.generate':'Create images','image.edit':'Edit images','audio.transcribe':'Transcribe speech',
  'audio.synthesize':'Speak text','audio.understand':'Understand audio','audio.music':'Make music','audio.sfx':'Make sound effects',
};
type Download={id:string;repo:string;state:'downloading'|'complete'|'cancelled'|'failed';path:string;file:string;bytes:number;error:string};
type RegisterRecipe=(id:string,directory:string)=>Promise<unknown>;

export function catalogRoutes(app:FastifyInstance,jobs:Jobs,registerRecipe:RegisterRecipe){
  const {store,inv,scheduler}=jobs;
  const base='/api/v1';

  const entries=publishers();
  const recipes=catalog().filter(r=>r.validation_status!=='unavailable');
  const downloads=new Map<string,Download>();
  const controllers=new Map<string,AbortController>();
  for(const saved of store.setting<Download[]>('catalog-downloads',[])){
    if(saved.state==='downloading'){
      saved.state='failed';
      saved.error='Workbench closed during the download. Retry in the same folder to resume.';
    }
    downloads.set(saved.id,saved);
  }
  function save(){store.set('catalog-downloads',[...downloads.values()])}
  function entry(repo:string){
    if(!Object.hasOwn(entries,repo))throw new Fault('UNKNOWN_PUBLISHER','Choose a model from the catalog.');
    return entries[repo];
  }
  function getDownload(id:string){
    const item=downloads.get(id);
    if(!item)throw new Fault('INSTALL_MISSING','This download is unavailable. Choose the same folder to resume.',404);
    return item;
  }
  app.get(base+'/setup',async()=>{
    if(!inv.models.length)await inv.refresh();
    const host=await memory();
    return {chip:os.cpus()[0]?.model,totalBytes:host.total,availableBytes:host.available,budgetBytes:memoryBudget(host.total,inv.settings()),
      modelDirectory:studioLibrary(store),lmConnected:inv.connected,llamaInstalled:!!llamaBinary()||inv.models.some(m=>m.runtime==='llama.cpp'&&m.available),
      chatReady:inv.models.some(m=>m.available&&m.operations.includes('chat')),
      voiceReady:inv.models.some(m=>m.available&&m.runtime==='macOS Speech')};
  });
  app.get(base+'/catalog',async()=>{
    const host=await memory(),settings=inv.settings();
    const tasks=taskPlans(host,settings);
    const checks=store.setting<Record<string,string>>('local-binding-checks',{});
    const verified=store.setting<string[]>('verified-recipes',[]);
    return Object.values(entries).map(({files,...p})=>{
      const matches=recipes.filter(r=>r.source.weights===p.repo);
      const directGGUF=Object.hasOwn(directChatModels,p.repo);
      const task=tasks.find(t=>t.parts.some(part=>part.repo===p.repo));
      const purpose=task?.name??(directGGUF?'Chat without LM Studio':matches.length?matches.map(r=>taskNames[operationFor(r)]||r.name).join(' / '):'Manual runtime setup');
      const bindings=inv.models.filter(m=>matches.some(r=>r.id===m.recipe)||m.id===task?.id||
        (m.runtime==='llama.cpp'&&files.some(f=>f.name===path.basename(m.path))&&path.basename(path.dirname(m.path))===p.repo.replaceAll('/','--')+'-'+p.revision.slice(0,12)));
      const observed=bindings.flatMap(m=>m.operations.flatMap(op=>checks[m.fingerprint+'@'+op]?[op+' · '+checks[m.fingerprint+'@'+op]]:[]));
      const formats=[...new Set(files.map(f=>path.extname(f.name).toLowerCase()).filter(ext=>['.gguf','.safetensors','.onnx','.pth','.pt','.bin','.ckpt','.npz','.tflite','.mlmodelc'].includes(ext)))];
      const source=task?.licenses.find(l=>l.name.startsWith(p.repo))?.url??'https://huggingface.co/'+p.repo;
      const evidence={format:p.visionPair?'Sharded GGUF + vision projector':formats.map(f=>f.slice(1)).join(' + ')||'Runtime components',
        runtime:task?.runtime??'Manual runtime',source,validation:observed.length?'Ran on this Mac':bindings.some(m=>verified.includes(m.fingerprint))?'Ran on this Mac':'Publisher manifest pinned',
        detail:observed.join(' / ')||(bindings.some(m=>verified.includes(m.fingerprint))?'A registered recipe produced output with the current fingerprint.':'Run a task to record evidence for this Mac and runtime.')};
      if(!observed.length&&p.repo===visionGGUF&&p.revision==='a13293c9b6e09d4a3d767b3f5cad8e0b8491eb11'){
        evidence.validation='Tested on a reference Mac';
        evidence.detail='M3 Max, 128 GiB · llama.cpp b13146 · text and two-color image checks passed offline, December 11, 2026.';
      }
      return {...p,evidence,components:files.length,name:directGGUF?directChatModels[p.repo]:matches[0]?.name||p.repo.split('/').pop(),
        purpose,taskId:task?.id,fit:catalogFit({...p,files},host,settings),modelDirectory:studioLibrary(store),directGGUF,
        recipes:matches.map(r=>({id:r.id,name:r.name,worker:workerFamily(operationFor(r),r.id),workerReady:existsSync(workerPython(operationFor(r),r.id))}))};
    });
  });
  app.post(base+'/models/:id/verify-projector',async r=>{
    const model=inv.models.find(m=>m.id===(r.params as {id:string}).id&&m.runtime==='llama.cpp');
    const entry=model&&Object.values(entries).find(e=>e.visionPair?.model===path.basename(model.path));
    if(!model||!entry)throw new Fault('UNSUPPORTED_PROJECTOR','No pinned projector matches this GGUF.');
    const dir=path.dirname(model.path);
    await verifyPublisher(dir,{...entry,files:entry.files.filter(f=>f.name.endsWith('.gguf'))});
    registerVerifiedProjector(store,dir,entry);await inv.refreshAfterChange();
    return {model:model.id,projector:entry.visionPair!.projector};
  });
  app.get(base+'/catalog/downloads',()=>[...downloads.values()].reverse());
  app.post(base+'/catalog/download',async r=>{
    const q=z.object({repo:z.string(),directory:z.string().min(1).optional(),idempotencyKey:z.string().uuid()}).strict().parse(r.body);
    const library=studioLibrary(store),p=entry(q.repo),destination=q.directory??library;
    const old=downloads.get(q.idempotencyKey);
    if(old){
      if(old.repo!==q.repo||old.path!==destination)throw new Fault('IDEMPOTENCY_CONFLICT','Download key belongs to another request.',409);
      return {id:old.id,state:old.state};
    }
    // Reject impossible cold loads before creating a folder, a download record or opening the network.
    requireCatalogFit(catalogFit(p,{total:os.totalmem(),available:scheduler.snapshot.available},inv.settings()));
    if(destination===defaultModelDirectory())mkdirSync(destination,{recursive:true,mode:0o700});
    if(!existsSync(destination))throw new Fault('DRIVE_MISSING','Reconnect the selected drive or choose another folder.');
    const item:Download={id:q.idempotencyKey,repo:q.repo,state:'downloading',path:destination,bytes:0,file:'',error:''};
    const ctrl=new AbortController();downloads.set(item.id,item);controllers.set(item.id,ctrl);save();
    void acquire(p,destination,(file,bytes)=>{item.file=file;item.bytes=bytes},ctrl.signal).then(dest=>{
      item.state='complete';item.file=dest;item.bytes=p.bytes;
    }).catch(e=>{item.state=ctrl.signal.aborted?'cancelled':'failed';item.error=e.message}).finally(()=>{controllers.delete(item.id);if(store.db.open)save()});
    return {id:item.id,state:item.state};
  });
  app.get(base+'/catalog/download/:id',r=>getDownload((r.params as {id:string}).id));
  app.post(base+'/catalog/download/:id/cancel',r=>{
    const item=getDownload((r.params as {id:string}).id);controllers.get(item.id)?.abort();return {requested:true};
  });
  app.post(base+'/catalog/use',async r=>{
    const q=z.discriminatedUnion('kind',[
      z.object({downloadId:z.string().uuid(),kind:z.literal('gguf')}).strict(),
      z.object({downloadId:z.string().uuid(),kind:z.literal('recipe'),recipeId:z.string()}).strict()
    ]).parse(r.body);
    const item=getDownload(q.downloadId);
    if(item.state!=='complete'||!existsSync(item.file))throw new Fault('MODEL_MISSING','Finish the download or reconnect its folder first.');
    const p=entry(item.repo);
    if(q.kind==='recipe'){
      if(!recipes.some(r=>r.id===q.recipeId&&r.source.weights===p.repo))throw new Fault('RECIPE_MISMATCH','Choose one of the recipes for this download.');
      return registerRecipe(q.recipeId,item.file);
    }
    if(!Object.hasOwn(directChatModels,p.repo))throw new Fault('RECIPE_MISMATCH','Choose a supported standalone chat model.');
    const servers=store.setting<Record<string,string>>('task-llama-servers',{});
    const managed=Object.values(servers).find(bin=>existsSync(bin));
    if(!llamaBinary()&&!managed)throw new Fault('MISSING_RUNTIME','Open Set up a task and choose this model to install the llama.cpp runtime.');
    await verifyPublisher(item.file,p);
    if(scheduler.active)throw new Fault('SERVICE_BUSY','Finish the active inference before adding a model folder.',409);
    const directory=realpathSync(item.file),settings=inv.settings();
    if(!settings.modelRoots.includes(directory)){
      const config=Settings.safeParse({...settings,modelRoots:[...settings.modelRoots,directory]});
      if(!config.success)throw new Fault('INVALID_ROOT','Review model roots in Settings before adding another folder. Up to 32 roots are supported.');
      store.set('config',config.data);
    }
    if(!llamaBinary()&&managed)store.set('task-llama-servers',{...servers,[directory]:managed});
    registerVerifiedProjector(store,directory,p);
    await inv.refreshAfterChange();return {directory};
  });
}

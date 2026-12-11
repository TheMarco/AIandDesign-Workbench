import os from 'node:os';
import {existsSync,mkdirSync,realpathSync} from 'node:fs';
import {z} from 'zod';
import type {FastifyInstance} from 'fastify';
import {Fault} from '../../packages/storage';
import type {Jobs} from '../../packages/core/jobs';
import {memoryBudget,memory} from '../../packages/core/scheduler';
import {acquire,publishers,verifyPublisher} from '../../packages/adapters/acquire';
import {studioLibrary} from '../../packages/adapters/studio';
import {taskPlans} from '../../packages/adapters/task-plans';
import {catalogFit,defaultModelDirectory,requireCatalogFit,directChatModels} from '../../packages/adapters/catalog-fit';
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
    return {totalBytes:host.total,availableBytes:host.available,budgetBytes:memoryBudget(host.total,inv.settings()),
      modelDirectory:studioLibrary(store),lmConnected:inv.connected,llamaInstalled:!!llamaBinary()||inv.models.some(m=>m.runtime==='llama.cpp'&&m.available),
      chatReady:inv.models.some(m=>m.available&&m.operations.includes('chat')),
      voiceReady:inv.models.some(m=>m.available&&m.runtime==='macOS Speech')};
  });
  app.get(base+'/catalog',async()=>{
    const host=await memory(),settings=inv.settings();
    const tasks=taskPlans(host,settings);
    return Object.values(entries).map(({files,...p})=>{
      const matches=recipes.filter(r=>r.source.weights===p.repo);
      const directGGUF=Object.hasOwn(directChatModels,p.repo);
      const task=tasks.find(t=>t.parts.some(part=>part.repo===p.repo));
      const purpose=task?.name??(directGGUF?'Chat without LM Studio':matches.length?matches.map(r=>taskNames[operationFor(r)]||r.name).join(' / '):'Manual runtime setup');
      return {...p,components:files.length,name:directGGUF?directChatModels[p.repo]:matches[0]?.name||p.repo.split('/').pop(),
        purpose,taskId:task?.id,fit:catalogFit({...p,files},host,settings),modelDirectory:studioLibrary(store),directGGUF,
        recipes:matches.map(r=>({id:r.id,name:r.name,worker:workerFamily(operationFor(r),r.id),workerReady:existsSync(workerPython(operationFor(r),r.id))}))};
    });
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
    if(!llamaBinary())throw new Fault('MISSING_RUNTIME','Install llama.cpp with brew install llama.cpp, then use the downloaded model.');
    await verifyPublisher(item.file,p);
    if(scheduler.active)throw new Fault('SERVICE_BUSY','Finish the active inference before adding a model folder.',409);
    const directory=realpathSync(item.file),settings=inv.settings();
    if(!settings.modelRoots.includes(directory)){
      const config=Settings.safeParse({...settings,modelRoots:[...settings.modelRoots,directory]});
      if(!config.success)throw new Fault('INVALID_ROOT','Review model roots in Settings before adding another folder. Up to 32 roots are supported.');
      store.set('config',config.data);
    }
    await inv.refreshAfterChange();return {directory};
  });
}

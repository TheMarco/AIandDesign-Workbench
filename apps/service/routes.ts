import {categories} from '../../packages/contracts/routing';
import {profiles,rateAnswer,saveRatings} from '../../packages/core/model-routing';
import {registerOptional} from '../../packages/adapters/optional-media';
import {type FastifyInstance} from 'fastify';
import {z} from 'zod';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {readFileSync,writeFileSync,rmSync,existsSync,realpathSync,readdirSync,statSync,mkdirSync,createReadStream} from 'node:fs';
import {setTimeout as wait} from 'node:timers/promises';
import {OutputTokens,Task} from '../../packages/contracts';
import {Store,Fault,digest} from '../../packages/storage';
import {Jobs,validate} from '../../packages/core/jobs';
import {Settings,type ExtraModel,workerPython} from '../../packages/adapters/inventory';
import {sniff,catalog,operationFor,invokeWorker} from '../../packages/adapters/workers';
import {command} from '../../packages/core/scheduler';
import {readReceipt,reconcileReceipt} from '../../packages/tools';
import {CheckGrant} from '../../packages/tools/checks';
import {fit} from '../../packages/core/calibration';
import {registerDraw} from '../../packages/adapters/draw-things';
import {taskSetupRoutes} from './task-setup';
import {offlineLibraryRoutes} from './offline-library';
import {runtimeProfileRoutes} from './runtime-profiles';
import {catalogRoutes} from './catalog';
import {publishers,verifyPublisher} from '../../packages/adapters/acquire';
import {componentDir,componentFilesPresent,studioLibrary} from '../../packages/adapters/studio';
import {taskPlans} from '../../packages/adapters/task-plans';
const param=(r:any,k='id')=>String(r.params[k]);
export function routes(app:FastifyInstance,store:Store){
 const jobs=new Jobs(store),{inv,scheduler,knowledge}=jobs;const base='/api/v1';
 store.retireHistory(store.setting('retention-days',0));
 const refresh=inv.refresh();refresh.catch(()=>{});
 const tmp=path.join(store.dir,'capture');mkdirSync(tmp,{recursive:true,mode:0o700});
 for(const f of readdirSync(tmp))if(/^[a-f0-9-]+\.audio$/.test(f))rmSync(path.join(tmp,f),{force:true});
 for(const f of readdirSync(store.dir))if(/^worker-[a-zA-Z0-9]{6}$/.test(f))rmSync(path.join(store.dir,f),{recursive:true,force:true});
 app.addContentTypeParser('application/octet-stream',{parseAs:'buffer'},(_r,b,done)=>done(null,b));
 app.get(base+'/status',()=>({runtime:inv.connected?'LM Studio connected':'Local coordinator',pressure:scheduler.snapshot.pressure,...store.jobCounts(),waitingIds:scheduler.waitingIds,memoryBytes:os.totalmem(),availableBytes:scheduler.snapshot.available,arch:os.arch(),platform:os.platform(),paused:scheduler.paused,diagnostic:inv.diagnostic}));
 app.get(base+'/instances',()=>[...inv.models.flatMap(m=>m.instances.map(i=>({...i,binding:m.id}))),...(jobs.exec.ownedInstance()?[jobs.exec.ownedInstance()]:[])]);
 app.post(base+'/instances/release-idle',async()=>{await jobs.exec.releaseIdle();return {released:!jobs.exec.ownedInstance()}});
 app.get(base+'/models',async()=>{await refresh;return inv.models});
 app.post(base+'/runtimes/inspect',async()=>({models:await inv.refresh(),diagnostic:inv.diagnostic}));
 app.post(base+'/runtimes/credential',async r=>{const {enabled}=z.object({enabled:z.boolean()}).strict().parse(r.body);store.set('keychain-enabled',enabled);await inv.reloadCredential();await inv.refreshAfterChange();return {connected:inv.connected}});
 app.get(base+'/settings',()=>inv.settings());
 app.post(base+'/settings/output-limit',r=>{
  const {maxOutputTokens}=z.object({maxOutputTokens:OutputTokens}).strict().parse(r.body);
  store.set('config',{...inv.settings(),maxOutputTokens});
  return {maxOutputTokens};
 });
 app.post(base+'/settings',async r=>{const cfg=Settings.parse(r.body);
   if(!Object.hasOwn(r.body as object,'maxOutputTokens'))cfg.maxOutputTokens=inv.settings().maxOutputTokens;
   if(!Object.hasOwn(r.body as object,'autoMtp'))cfg.autoMtp=inv.settings().autoMtp;
   if(cfg.modelRoots.some(v=>!path.isAbsolute(v)||v===path.parse(v).root||v===os.homedir()))throw new Fault('INVALID_ROOT','Choose specific, absolute model directories.');if(scheduler.active)throw new Fault('SERVICE_BUSY','Finish the active inference before changing runtime settings.',409);
   store.set('config',cfg);await inv.refreshAfterChange();return cfg});
 app.post(base+'/scheduler/pause',r=>{scheduler.setPaused(z.object({paused:z.boolean()}).strict().parse(r.body).paused);return {paused:scheduler.paused}});
 app.post(base+'/scheduler/stop',()=>{scheduler.setPaused(true);for(const j of store.jobs())if(['running','preparing','queued'].includes(j.state))jobs.cancel(j.id);return {paused:true}});
 app.get(base+'/routing/profiles',async()=>{await refresh;return profiles(store,inv.models)});
 app.post(base+'/routing/profiles',async r=>{
  const {model,ratings}=z.object({model:z.string().min(1).max(512),ratings:z.partialRecord(z.enum(categories),z.enum(['strong','weak','neutral']))}).strict().parse(r.body);
  await refresh;saveRatings(store,inv.models,model,ratings);return {model,ratings};
 });
 app.post(base+'/jobs/:id/feedback',r=>{
  const {vote}=z.object({vote:z.union([z.literal(1),z.literal(-1),z.literal(0)])}).strict().parse(r.body);
  return rateAnswer(store,param(r),vote);
 });
 app.post(base+'/jobs/:id/regenerate',async r=>{
  const {model,sessionId,idempotencyKey}=z.object({model:Task.shape.model.unwrap().min(1),sessionId:z.string().uuid(),idempotencyKey:Task.shape.idempotencyKey}).strict().parse(r.body);
  await refresh;return jobs.regenerate(param(r),sessionId,model,idempotencyKey);
 });
 app.post(base+'/route/preview',async r=>{await refresh;return jobs.preview(validate(r.body))});
 app.get(base+'/jobs',r=>{const {before}=z.object({before:z.string().uuid().optional()}).parse(r.query);return before?store.olderJobs(before):store.jobs()});app.post(base+'/jobs',r=>jobs.submit(r.body));
 app.post(base+'/activity/delete',r=>{
  const {ids}=z.object({ids:z.array(z.string().uuid()).min(1)}).strict().parse(r.body);
  return store.deleteActivity(ids);
 });
 app.post(base+'/models/probe',r=>{const {model,idempotencyKey}=z.object({model:z.string(),idempotencyKey:z.string().min(1)}).strict().parse(r.body);return jobs.submit({idempotencyKey,operation:'evaluation',prompt:'Return only the word READY.',options:{models:[model],expected:'READY'}})});
 app.post(base+'/jobs/:id/clone',r=>{
  const {sessionId:_,...original}=store.originalRequest(param(r));
  return jobs.submit({...original,idempotencyKey:crypto.randomUUID()});
 });
 app.get(base+'/jobs/:id',r=>store.get(param(r)));app.post(base+'/jobs/:id/cancel',r=>jobs.cancel(param(r)));
 app.get(base+'/jobs/:id/timeline',r=>{store.get(param(r));return store.events(param(r),Number((r.query as any).after)||0)});
 app.get(base+'/jobs/:id/events',async(r,reply)=>{
  const id=param(r);store.get(id);let seq=z.coerce.number().int().nonnegative().parse((r.query as any).after||r.headers['last-event-id']||0);
  reply.hijack();const res=reply.raw;res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store',...Object.fromEntries(Object.entries(reply.getHeaders()).filter(([,v])=>v!==undefined))} as Record<string,string>);
  while(!res.destroyed){const rows=store.events(id,seq);for(const e of rows){const payload=JSON.stringify({schemaVersion:1,jobId:id,...e});const writable=res.write('id: '+e.seq+'\nevent: '+e.type+'\ndata: '+payload+'\n\n');seq=e.seq;if(!writable){await new Promise<void>(resolve=>{const end=()=>{res.off('close',end);res.off('drain',end);resolve()};res.once('close',end);res.once('drain',end)});if(res.destroyed)return}}
   if(rows.length<128&&['completed','failed','cancelled','interrupted'].includes(store.get(id).state)){res.end();return}await wait(160)}
 });
 app.post(base+'/sessions/:id/branch',r=>store.branch(param(r),z.object({throughJob:z.string().uuid()}).strict().parse(r.body).throughJob));
 app.post(base+'/jobs/:id/speak',r=>{
  const job=store.get(param(r));if(!['chat','vision'].includes(job.operation)||job.state!=='completed'||!(job.result as any)?.finish)throw new Fault('UNSPEAKABLE','Select a completed assistant reply.');
  const {idempotencyKey}=z.object({idempotencyKey:z.string().uuid()}).strict().parse(r.body);
  return jobs.submit({operation:'audio.synthesize',prompt:job.output,idempotencyKey},'read-aloud:'+job.id);
 });
 app.get(base+'/sessions',()=>store.sessions());
 app.get(base+'/sessions/:id',r=>{const id=param(r),s=store.session(id);if(!s)throw new Fault('SESSION_MISSING','Unknown session.',404);return {...s,jobs:store.history(id)}});
 app.get(base+'/assets',()=>store.assets());app.get(base+'/artifacts/:id',r=>{const a=store.asset(param(r));return {...a,manifest:JSON.parse(a.manifest)}});
 app.post(base+'/assets/import',r=>{if(!Buffer.isBuffer(r.body)||r.body.length===0)throw Error('Upload a nonempty file.');const name=z.string().min(1).max(255).parse((r.query as any).name);return store.put(name,sniff(r.body),r.body,{kind:'import',original:true})});
 app.get(base+'/artifacts/:id/content',(r,reply)=>{
  const a=store.asset(param(r));const file=store.file(a);let end=a.bytes-1,start=0;
  if(r.headers.range){const m=/^bytes=(\d+)-(\d*)$/.exec(r.headers.range);if(!m)throw new Fault('RANGE_INVALID','Unsupported byte range.',416);start=Number(m[1]);end=m[2]?Math.min(end,Number(m[2])):end;if(start>end)throw new Fault('RANGE_INVALID','Range outside file.',416);reply.code(206).header('Content-Range','bytes '+start+'-'+end+'/'+a.bytes)}
  return reply.type(a.mime).header('Content-Disposition','attachment').header('Accept-Ranges','bytes').header('Content-Length',end-start+1).send(createReadStream(file,{start,end}));
 });
 app.get(base+'/knowledge',()=>knowledge.list());
 app.post(base+'/knowledge/add',r=>{const {path:dir}=z.object({path:z.string().min(1)}).strict().parse(r.body);if(!path.isAbsolute(dir)||[os.homedir(),'/'].includes(realpathSync(dir)))throw Error('Select a specific project or document folder.');return knowledge.add(dir)});
 app.post(base+'/knowledge/search',r=>{const q=z.object({query:z.string().min(1),sourceId:z.string().optional()}).strict().parse(r.body);return knowledge.search(q.query,q.sourceId)});
 app.post(base+'/knowledge/remove',r=>{knowledge.remove(z.object({id:z.string()}).parse(r.body).id);return {removed:true}});
 app.post(base+'/runtimes/comfy',async r=>{const v=z.object({directory:z.string(),checkpoint:z.string()}).strict().parse(r.body);const m=await registerOptional(store,'comfy',v.directory,v.checkpoint);await inv.refreshAfterChange();return m});
 app.post(base+'/runtimes/whisper-cpp',async r=>{const v=z.object({executable:z.string(),model:z.string()}).strict().parse(r.body);const m=await registerOptional(store,'whisper-cpp',v.executable,v.model);await inv.refreshAfterChange();return m});
 app.post(base+'/runtimes/draw-things',async r=>{const d=z.object({executable:z.string(),modelDirectory:z.string()}).strict().parse(r.body);const models=await registerDraw(store,d.executable,d.modelDirectory);await inv.refreshAfterChange();return models});
 app.get(base+'/recipes',async()=>{
  await refresh;
  const library=studioLibrary(store),entries=publishers();
  let plans:ReturnType<typeof taskPlans> | undefined;
  const verified=new Set(store.setting<string[]>('verified-recipes',[]));
  const recipes=catalog().map(r=>{
    const model=inv.models.find(m=>m.recipe===r.id);
    const info={id:r.id,name:r.name,operation:operationFor(r),source:r.source.repo,details:r};
    if(model?.available){
      const tested=verified.has(model.fingerprint);
      return {...info,status:tested?'verified':'registered',reason:tested?'Produced output with this model and runtime.':'Ready to try. This setup has not produced output in this profile yet.'};
    }
    const part=r.source.weights && entries[r.source.weights];
    if(part && componentFilesPresent(library,part)){
      plans??=taskPlans({total:os.totalmem(),available:scheduler.snapshot.available},inv.settings());
      const task=plans.find(p=>p.recipes?.includes(r.id));
      return {...info,status:'on disk',taskId:task?.id,reason:task
        ?'Model files found in the selected library. Finish setup to verify the files and connect the runtime.'
        :'Model files found in the selected library. Register the folder with its required runtime.'};
    }
    if(model)return {...info,status:'blocked',reason:model.reason||'The registered model folder or runtime is unavailable. Check the drive and inspect runtimes.'};
    return {...info,status:'not installed',reason:'Optional recipe. Requires local model files and a compatible runtime.'};
  });
  return [
  ...['image.generate','image.edit'].map(operation=>{const m=inv.models.find(m=>m.runtime==='Draw Things'&&m.operations.includes(operation));return {id:'drawthings:flux3-klein-distilled:'+operation,name:'FLUX 3 Image Klein · Draw Things',operation,status:m?.available?(verified.has(m.fingerprint)?'verified':'registered'):'not installed',reason:m?.reason||'Native Q8P distilled pipeline with 16-step sampling.',source:'Draw Things / Black Forest Labs'}}),
  ...inv.models.filter(m=>['macOS Speech','faster-whisper','ComfyUI','whisper.cpp'].includes(m.runtime)).map(m=>({id:m.id,name:m.name,operation:m.operations[0],status:m.available?'ready':'blocked',reason:m.reason||'Installed locally',source:m.path})),
  ...recipes];
 });
 async function registerRecipe(id:string,dir:string,python?:string){
  const recipe=catalog().find(v=>v.id===id);if(!recipe||recipe.validation_status==='unavailable')throw Error('Unsupported recipe.');
  if(!path.isAbsolute(dir)||!statSync(dir).isDirectory())throw Error('Select a local model directory.');const actual=realpathSync(dir);
  const operation=operationFor(recipe);if(!existsSync(python??workerPython(operation,recipe.id)))throw new Fault('PIPELINE_INCOMPLETE','Install the recipe’s pinned environment first.');
  // The automatic choices for these two recipes still allow a manually chosen checkpoint.
  const candidate=recipe.source.weights&&publishers()[recipe.source.weights];
  const manual=!python&&['text.mlx-lm','audio.minimax-music3'].includes(id)&&candidate&&actual!==componentDir(path.dirname(actual),candidate);
  const pinned=manual?undefined:candidate;
  if(pinned)await verifyPublisher(actual,pinned);
  const manifest:{path:string;bytes:number;mtime:number}[]=[];
  function inspect(folder:string,depth=0){if(depth>8||manifest.length>5000)throw Error('Component manifest exceeds limits.');for(const e of readdirSync(folder,{withFileTypes:true})){const p=path.join(folder,e.name);if(e.name.startsWith('.'))continue;if(e.isSymbolicLink())throw new Fault('PIPELINE_INCOMPLETE','Managed pipeline registration requires physical component files: '+e.name);if(e.isDirectory())inspect(p,depth+1);else if(statSync(p).isFile()){const s=statSync(p);manifest.push({path:path.relative(actual,p),bytes:s.size,mtime:s.mtimeMs})}}}
  inspect(actual);if(!manifest.some(f=>/\.(safetensors|npz|bin)$/.test(f.path)))throw new Fault('PIPELINE_INCOMPLETE','No local model weights found.');
  const fingerprint=digest(JSON.stringify([id,pinned?pinned.revision:actual,recipe,manifest.sort((a,b)=>a.path.localeCompare(b.path))])),model:ExtraModel={id:recipe.id,name:recipe.name,family:recipe.id,runtime:operation==='chat'?'MLX':'Python worker',format:'Local pipeline',bytes:manifest.reduce((s,f)=>s+f.bytes,0),providerKey:id,path:actual,fingerprint,operations:[operation],instances:[],context:operation==='chat'?8192:null,available:true,recipe:id,python};
  const readOnlyLease={owned(){},resident(){},external(){},materialized(){},uncertain(){}};
  await invokeWorker(model,operation,'Component preflight',[],[],{}, {signal:AbortSignal.timeout(30000),lease:readOnlyLease,phase(){},delta(){}},store,true);
  const installed=store.setting<ExtraModel[]>('installed-recipes',[]).filter(m=>m.id!==model.id);store.set('installed-recipes',[...installed,model]);await inv.refreshAfterChange();return model;
 }
 app.get(base+'/jobs/:id/insights',r=>jobs.insights.read(param(r)));
 app.get(base+'/benchmarks',()=>jobs.insights.benchmarks());
 const checkOutput=offlineLibraryRoutes(app,jobs);
 runtimeProfileRoutes(app,jobs);
 catalogRoutes(app,jobs,registerRecipe);
 taskSetupRoutes(app,jobs,registerRecipe,checkOutput);
 app.post(base+'/recipes/install',r=>{
  const q=z.object({id:z.string(),path:z.string()}).strict().parse(r.body);
  return registerRecipe(q.id,q.path);
 });
 app.post(base+'/voice/transcribe',r=>{if(!Buffer.isBuffer(r.body)||!r.body.length||r.body.length>16*2**20)throw Error('Record a nonempty utterance under 16 MiB.');
   const file=path.join(tmp,randomUUID()+'.audio');writeFileSync(file,r.body,{mode:0o600});try{return jobs.submit({idempotencyKey:randomUUID(),operation:'audio.transcribe',prompt:'Transcribe this unsaved utterance.'},'voice',file)}catch(e){rmSync(file,{force:true});throw e}});
 app.get(base+'/storage',()=>({directory:store.dir,retentionDays:store.setting('retention-days',0)}));
 app.post(base+'/storage/retention',r=>{const {days}=z.object({days:z.number().int().min(0).max(3650)}).strict().parse(r.body);store.set('retention-days',days);return {retired:store.retireHistory(days)}});
 app.post(base+'/storage/cache',()=>{if(jobs.controllers.size||store.db.prepare('SELECT 1 FROM reservations').get())throw new Fault('SERVICE_BUSY','Wait for work to finish before cleaning temporary files.');return {removed:store.clearCache()}});
 app.get(base+'/diagnostics',()=>({os:os.release(),arch:os.arch(),runtime:inv.diagnostic,memory:scheduler.snapshot,...store.jobCounts(),waitingIds:scheduler.waitingIds,bindings:inv.models.map(m=>({runtime:m.runtime,format:m.format,available:m.available,fingerprint:m.fingerprint})),jobs:store.db.prepare('SELECT operation,state,COUNT(*) AS count FROM jobs GROUP BY operation,state').all()}));
 app.post(base+'/backup',async r=>{const {path:dest}=z.object({path:z.string().min(1)}).strict().parse(r.body);if(!path.isAbsolute(dest))throw Error('Choose a new absolute backup directory.');await store.backup(dest);return {path:dest}});
 for(const [route,operation] of [['decisions/evaluate','decision'],['workflows/run','workflow'],['evaluations/run','evaluation']])app.post(base+'/'+route,r=>jobs.submit({...r.body as object,operation}));
 app.get(base+'/capabilities',()=>({version:1,operations:Task.shape.operation.options,localOnly:true,modelCount:inv.models.length}));
 app.get(base+'/openapi',()=>({openapi:'3.1.0',info:{title:'Local AI Workbench',version:'1'},paths:{'/api/v1/jobs':{post:{requestBody:{required:true,content:{'application/json':{schema:z.toJSONSchema(Task,{io:'input'})}}},responses:{'200':{description:'Durable job'}}}}}}));
 app.post(base+'/calibrations',r=>{const report=fit(r.body);const reports=store.setting<ReturnType<typeof fit>[]>('calibrations',[]);store.set('calibrations',[report,...reports.filter(x=>x.id!==report.id)].slice(0,100));return report});
 app.get(base+'/recommendations',()=>{const rows=store.db.prepare('SELECT model,fingerprint,COUNT(*) samples,AVG(matched) accuracy,AVG(elapsed) meanMs FROM evaluations GROUP BY model,fingerprint ORDER BY accuracy DESC,meanMs ASC').all() as {model:string;fingerprint:string}[];return {current:inv.settings().defaultModel,previous:store.setting('profile-history',[]),models:rows.filter(r=>inv.models.some(m=>m.id===r.model&&m.fingerprint===r.fingerprint))}});
 app.post(base+'/recommendations/apply',r=>{
  const {model,fingerprint}=z.object({model:z.string(),fingerprint:z.string()}).strict().parse(r.body);
  if(!inv.models.some(m=>m.id===model&&m.fingerprint===fingerprint&&m.available)||!store.db.prepare('SELECT 1 FROM evaluations WHERE model=? AND fingerprint=?').get(model,fingerprint))throw new Fault('EVIDENCE_STALE','Run an evaluation for the current model and runtime.');
  const cfg=inv.settings();store.db.transaction(()=>{store.set('profile-history',[cfg.defaultModel,...store.setting<string[]>('profile-history',[])].slice(0,20));store.set('config',{...cfg,defaultModel:model})})();return {model};
 });
 app.post(base+'/recommendations/rollback',()=>{const history=store.setting<string[]>('profile-history',[]);if(!history.length)throw new Fault('NO_HISTORY','There is no previous selection.');const [model,...rest]=history;store.db.transaction(()=>{store.set('profile-history',rest);store.set('config',{...inv.settings(),defaultModel:model})})();return {model}});
 app.post(base+'/evaluations/preference',r=>{const {jobId,resultId}=z.object({jobId:z.string().uuid(),resultId:z.string().uuid()}).strict().parse(r.body);const job=store.get(jobId);if(job.operation!=='evaluation'||!(job.result as any)?.results?.some((v:any)=>v.id===resultId))throw Error('Unknown comparison result.');store.set('preference:'+jobId,resultId);return {resultId}});
 app.get(base+'/calibrations',()=>store.setting('calibrations',[]));
 app.get(base+'/checks',()=>store.setting('check-grants',[]));
 app.post(base+'/checks',r=>{const grants=z.array(CheckGrant).max(32).parse(r.body);for(const g of grants){knowledge.getRoot(g.sourceId);if(!path.isAbsolute(g.executable)||!statSync(g.executable).isFile())throw Error('Select an installed executable.')}store.set('check-grants',grants);return grants});
 app.get(base+'/memory',()=>store.setting('user-memory',[]));
 app.post(base+'/memory',r=>{const values=z.array(z.object({id:z.string().uuid(),text:z.string().min(1).max(2000),source:z.string().min(1).max(512),enabled:z.boolean()}).strict()).max(100).parse(r.body);store.set('user-memory',values);return values});
 app.get(base+'/receipts/:id',r=>{const id=z.string().uuid().parse(param(r));const record=readReceipt(path.join(store.dir,'receipts'),id);return {record,outcome:reconcileReceipt(record)}});
 return jobs;
}

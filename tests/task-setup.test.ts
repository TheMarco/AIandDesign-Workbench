import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash,randomUUID} from 'node:crypto';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Fastify from 'fastify';
import {Store} from '../packages/storage';
import {acquire,type Publisher} from '../packages/adapters/acquire';
import {taskPlans} from '../packages/adapters/task-plans';
import {studioWorkingBytes} from '../packages/adapters/studio';
import {checkPublisherAccess,taskSetupRoutes} from '../apps/service/task-setup';
import {runBatch} from '../apps/service/setup-batch';
import {essentials,estimateSetup,type InstallBatch,type SetupResponse} from '../packages/contracts/library-setup';
import {defaults,Inventory} from '../packages/adapters/inventory';
import {GiB} from '../packages/core/scheduler';
import {validate} from '../packages/core/jobs';

test('lyrics select a vocal model and video uses a supported frame count',()=>{
 const song={idempotencyKey:'song',operation:'audio.music',prompt:'Folk song',options:{lyrics:'Follow the river'}};
 assert.equal(validate(song).model,'audio.acestep-1.5');
 assert.throws(()=>validate({...song,model:'audio.stable-audio-music'}),/ACE-Step/);
 const video={idempotencyKey:'video',operation:'studio.tool',prompt:'Drum solo',options:{frames:13}};
 assert.equal(validate({...video,model:'studio:ltx'}).options.frames,17);
 assert.equal(validate({...video,model:'studio:wan'}).options.frames,13);
});

test('H3 snaps clip length to the native frame grid and Ideogram preserves reference size',()=>{
 const task={idempotencyKey:'render',operation:'studio.tool',prompt:'A blue vase'};
 const h3={...task,model:'studio:h3'};
 assert.deepEqual(validate(h3).options,{width:1344,height:768,steps:50,frames:124});
 const model={id:h3.model,bytes:66430210816,workingBytes:86*GiB};
 assert.equal(studioWorkingBytes(validate(h3),model),model.workingBytes);
 const short=studioWorkingBytes(validate({...h3,options:{width:704,height:448,frames:39}}),model)!;
 assert.ok(short>model.bytes&&short<model.workingBytes);
 assert.ok(studioWorkingBytes(validate({...h3,options:{frames:362}}),model)!>model.workingBytes);
 for(const [requested,frames] of [[1,5],[17,22],[121,124],[362,362]]){
   assert.equal(validate({...h3,options:{frames:requested}}).options.frames,frames);
 }
 const image={...task,model:'studio:ideogram'};
 assert.deepEqual(validate(image).options,{width:1024,height:1024,steps:12});
 assert.deepEqual(validate({...image,assets:[randomUUID()]}).options,{steps:12});
 assert.equal(validate({...image,options:{width:1019,height:721}}).options.height,720);
 assert.throws(()=>validate({...image,assets:[randomUUID(),randomUUID()]}),/required input/);
});

test('curated tasks include the full pipeline and enforce an installed-memory fit',()=>{
 const plans=taskPlans({total:16*GiB,available:12*GiB},defaults);
 for(const id of [...essentials,'text.mlx-lm','audio.minimax-music3'])assert.ok(plans.some(plan=>plan.id===id),id);
 assert.equal(new Set(plans.map(p=>p.id)).size,plans.length);
 assert.equal(plans.find(p=>p.id.includes('Coder-Next'))?.fits,false);
 assert.equal(plans.find(p=>p.id==='studio:midi')?.fits,true);
 assert.equal(plans.find(p=>p.id==='studio:search')?.parts.length,2);
 assert.equal(plans.find(p=>p.id==='draw:flux3')?.native?.length,3);
 assert.deepEqual(plans.find(p=>p.id==='audio.acestep-1.5')?.recipes,['audio.acestep-1.5']);
 const ltx=plans.find(p=>p.id==='studio:ltx')!;
 assert.equal(ltx.fits,false);
 assert.ok(ltx.native?.some(file=>file.name.includes('audio_video_vae')));
 const h3=plans.find(p=>p.id==='studio:h3')!;
 const ideogram=plans.find(p=>p.id==='studio:ideogram')!;
 assert.equal(h3.fits,false);assert.equal(ideogram.fits,false);
 assert.equal(h3.native?.length,3);assert.equal(h3.bytes,66430210816);
 assert.match(h3.licenses[0].name,/South Korea/);assert.equal(h3.licenses[0].gated,false);
 assert.equal(ideogram.parts[0].revision,'3293483fef40536b15b2edbb9696ecb870432493');
 assert.equal(ideogram.licenses[0].gated,true);assert.equal(ideogram.bytes,35032679503);
 assert.ok(taskPlans({total:128*GiB,available:100*GiB},defaults).filter(p=>[h3.id,ideogram.id].includes(p.id)).every(p=>p.fits));
 for(const id of ['studio:upscale','studio:denoise'])assert.equal(plans.find(plan=>plan.id===id)?.fits,true);
 assert.deepEqual(plans.find(p=>p.id==='image.flux2-klein4.generate')?.recipes,['image.flux2-klein4.generate','image.flux2-klein4.edit']);
});

test('quick install restores interrupted work, checks the reviewed drive and terms, and never saves credentials',async t=>{
 const root=mkdtempSync(path.join(os.tmpdir(),'quick-install-')),store=new Store(root),app=Fastify();
 const jobs={store,inv:new Inventory(store),scheduler:{snapshot:{total:os.totalmem(),available:os.freemem(),pressure:'Normal',swap:null}}};
 const route='/api/v1/task-setup';
 const fetch=t.mock.method(globalThis,'fetch',async()=>new Response(null,{status:403}));
 const post=(changes:Record<string,unknown>)=>app.inject({method:'POST',url:route+'/batch',
   payload:{tasks:['studio:diarize','studio:diarize'],accepted:true,directory:root,...changes}});
 try{
   store.set('studio-library',root);
   store.set('task-setup-batch',{id:'old',state:'installing',items:[{id:'studio:midi',state:'installing'},{id:'studio:search',state:'checking'}],directory:root,verify:true});
   taskSetupRoutes(app,jobs,async()=>{throw Error('Unexpected registration')});
   const data=(await app.inject(route)).json<SetupResponse>();
   assert.equal(data.batch?.state,'interrupted');
   assert.deepEqual(data.batch?.items.map(i=>i.state),['waiting','ready']);
   assert.equal(data.batch?.items[1].check?.state,'skipped');
   const task=data.tasks.find(t=>t.id==='studio:midi')!;
   assert.ok(estimateSetup([task]).download>0);
   assert.deepEqual(estimateSetup([task,task]),estimateSetup([task]));
   assert.equal(estimateSetup([{...task,ready:true},{...task,fits:false}]).required,0);
   assert.equal((await post({directory:root+'/elsewhere'})).statusCode,409);
   assert.equal((await post({accepted:false})).statusCode,400);
   assert.equal((await post({tasks:['not-a-task']})).statusCode,400);
   const skipped=(await post({})).json().batch;
   assert.equal(skipped.state,'finished');
   assert.deepEqual(skipped.items.map((i:{state:string})=>i.state),['access']);
   assert.equal(fetch.mock.callCount(),0);
   const token='temporary-test-credential';
   const started=await post({token});
   assert.equal(started.statusCode,200);
   await new Promise(resolve=>setImmediate(resolve));
   const status=await app.inject(route+'/batch');
   assert.equal(status.json().batch.items[0].state,'access');
   assert.equal(fetch.mock.callCount(),1);
   assert.ok(!status.body.includes(token));
   assert.ok(!JSON.stringify(store.setting('task-setup-batch',null)).includes(token));
   assert.equal(existsSync(path.join(root,'.workbench-envs')),false);
 }finally{await app.close();store.close();rmSync(root,{recursive:true,force:true})}
});

test('a failed install or output check leaves later tasks runnable, and stopping preserves the remainder',async()=>{
 const makeBatch=():InstallBatch=>({id:randomUUID(),state:'installing',directory:'/test',verify:true,
   items:['one','two','three'].map(id=>({id,state:'waiting'}))});
 const batch=makeBatch(),order:string[]=[];
 await runBatch(batch,new AbortController().signal,()=>{},async item=>{
   order.push(item.id);
   if(item.id==='one')throw Error('download failed');
 },async id=>{
   order.push('check '+id);
   if(id==='two')throw Error('sample failed');
   return {state:'passed',detail:'ok'};
 });
 assert.deepEqual(order,['one','two','check two','three','check three']);
 assert.deepEqual(batch.items.map(i=>i.state),['failed','ready','ready']);
 assert.deepEqual(batch.items.map(i=>i.check?.state),[undefined,'failed','passed']);
 assert.equal(batch.state,'finished');
 const stopped=makeBatch(),controller=new AbortController();
 await runBatch(stopped,controller.signal,()=>{},async item=>{
   if(item.id==='two'){controller.abort();controller.signal.throwIfAborted()}
 });
 assert.equal(stopped.state,'cancelled');
 assert.deepEqual(stopped.items.map(i=>i.state),['ready','waiting','waiting']);
});

test('restart resumes approved work only on the same library and never replays a token',async t=>{
 const root=mkdtempSync(path.join(os.tmpdir(),'quick-resume-')),store=new Store(root);
 const directory=path.join(root,'library');
 mkdirSync(directory);
 store.set('studio-library',directory);
 const jobs={store,inv:new Inventory(store),scheduler:{snapshot:{total:os.totalmem(),available:os.freemem(),pressure:'Normal',swap:null}}};
 const route='/api/v1/task-setup';
 function server(){
   const app=Fastify();
   taskSetupRoutes(app,jobs,async()=>{throw Error('Unexpected registration')});
   return app;
 }
 let app=server();
 let calls=0,auth:string|null=null;
 t.mock.method(globalThis,'fetch',async(_url:string,init:RequestInit)=>{
   calls++;
   auth=new Headers(init.headers).get('authorization');
   if(calls===1)await new Promise((_,reject)=>init.signal!.addEventListener('abort',()=>reject(Error('test interruption')),{once:true}));
   return new Response(null,{status:404});
 });
 try{
   const setup=(await app.inject(route)).json<SetupResponse>();
   const plan=setup.tasks.find(t=>t.id===essentials[0])!;
   if(!plan.fits || (setup.freeBytes??0)<estimateSetup([plan]).required){t.skip('Insufficient local disk or memory for the starter preflight');return}
   const post=await app.inject({method:'POST',url:route+'/batch',payload:{directory,tasks:[plan.id],accepted:true,
     token:'discard-this',autoResume:true,reuse:false}});
   assert.equal(post.statusCode,200);
   assert.equal(calls,1);
   await app.close();
   const saved=store.setting<InstallBatch|null>('task-setup-batch',null)!;
   assert.equal(saved.state,'interrupted');
   assert.equal(saved.items[0].state,'waiting');
   assert.ok(!JSON.stringify(saved).includes('discard-this'));
   store.set('studio-library',root);
   app=server();
   await app.listen({port:0,host:'127.0.0.1'});
   await new Promise(resolve=>setImmediate(resolve));
   assert.equal(calls,1);
   await app.close();
   store.set('studio-library',directory);
   app=server();
   await app.listen({port:0,host:'127.0.0.1'});
   await new Promise(resolve=>setImmediate(resolve));
   assert.equal(calls,2);
   assert.equal(auth,null);
   const last=(await app.inject(route+'/batch')).json().batch;
   assert.equal(last.items[0].state,'failed');
   assert.match(last.items[0].detail,/404/);
 }finally{await app.close();store.close();rmSync(root,{recursive:true,force:true})}
});

test('publisher approval uses the official account check and handles pending access',async t=>{
 const fn=t.mock.method(globalThis,'fetch',async (url:string,init:RequestInit)=>{
   assert.equal(url,'https://huggingface.co/api/models/publisher/test/auth-check');
   assert.equal(new Headers(init.headers).get('authorization'),'Bearer sample');
   assert.equal(init.redirect,'error');return new Response(null,{status:403});
 });
 await assert.rejects(checkPublisherAccess('https://huggingface.co/publisher/test',undefined,new AbortController().signal),/request access/);
 assert.equal(fn.mock.callCount(),0);
 await assert.rejects(checkPublisherAccess('https://huggingface.co/publisher/test','sample',new AbortController().signal),/not authorized/);
});

test('a resumed transfer checks bytes and keeps a publisher token off custom URLs',async t=>{
 const root=mkdtempSync(path.join(os.tmpdir(),'task-weights-')),bytes=Buffer.from('workbench');
 const p:Publisher={repo:'test/sample',revision:'1234567890123456',gated:true,license:'MIT',bytes:bytes.length,
   files:[{name:'model.bin',url:'https://example.org/model.bin',bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')}]};
 const partial=path.join(root,'test--sample-123456789012.partial');mkdirSync(partial);writeFileSync(path.join(partial,'model.bin.part'),bytes.subarray(0,4));
 t.mock.method(globalThis,'fetch',async (_url:string,init:RequestInit)=>{
   const headers=new Headers(init.headers);
   assert.equal(headers.get('range'),'bytes=4-');assert.equal(headers.get('authorization'),null);
   return new Response(bytes.subarray(4),{status:206,headers:{'content-range':'bytes 4-8/9'}});
 });
 try{const dest=await acquire(p,root,()=>{},new AbortController().signal,'sample');assert.deepEqual(readFileSync(path.join(dest,'model.bin')),bytes);}
 finally{rmSync(root,{recursive:true,force:true})}
});

test('setup restores an interrupted install, requires terms and records access errors without a token',async()=>{
 const root=mkdtempSync(path.join(os.tmpdir(),'task-profile-')),store=new Store(root),app=Fastify();
 const jobs={store,inv:new Inventory(store),scheduler:{snapshot:{total:os.totalmem(),available:os.freemem(),pressure:'Normal',swap:null}}};
 try{
   store.set('task-setup-install',{id:'old',task:'studio:midi',directory:root,state:'installing',phase:'Downloading',file:'',received:4,total:10,error:''});
   taskSetupRoutes(app,jobs,async()=>{throw Error('Unexpected registration')});
   const route='/api/v1/task-setup';
   assert.match((await app.inject(route)).json().install.error,/Retry/);
   await app.inject({method:'POST',url:route+'/directory',payload:{directory:root}});
   const refused=await app.inject({method:'POST',url:route+'/start',payload:{task:'studio:midi',accepted:false}});
   assert.equal(refused.statusCode,400);assert.equal(existsSync(path.join(root,'.workbench-envs')),false);
   await app.inject({method:'POST',url:route+'/start',payload:{task:'studio:diarize',accepted:true}});
   const state=(await app.inject(route)).json().install;
   assert.equal(state.state,'access');assert.equal(Object.hasOwn(state,'token'),false);
   assert.equal(existsSync(path.join(root,'.workbench-envs')),false);
 }finally{await app.close();store.close();rmSync(root,{recursive:true,force:true})}
});

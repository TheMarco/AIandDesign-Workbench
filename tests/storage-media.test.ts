import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,mkdirSync,writeFileSync,readFileSync} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {randomUUID} from 'node:crypto';
import {Store,canonical,ensureArtifactSpace,restore} from '../packages/storage';
import {Task} from '../packages/contracts';
import {imageSize} from '../packages/contracts/image-size';
import {validate} from '../packages/core/jobs';
test('image submissions round to the selected runtime grid once per axis',()=>{
 for(const operation of ['image.generate','image.edit']){
  const options={width:735,height:720};
  const request=validate({operation,prompt:'landscape',idempotencyKey:'size-test',options,
   assets:operation==='image.edit'?[randomUUID()]:[]});
  assert.deepEqual(request.options,options);
  assert.deepEqual(imageSize('Draw Things',options.width,options.height),{width:704,height:704});
 }
 assert.deepEqual(imageSize('Draw Things',1024,736),{width:1024,height:768});
 assert.deepEqual(imageSize('Draw Things',24,2400),{width:128,height:1536});
 assert.deepEqual(imageSize('ComfyUI',1024,720),{width:1024,height:720});
});
test('low disk admission preserves the reserve',()=>{
 assert.throws(()=>ensureArtifactSpace(1024,48*2**20),{code:'DISK_UNAVAILABLE'});
 ensureArtifactSpace(1024,64*2**20+1024);
});
test('clones round-trip and old undefined fields are recovered without changing quoted text',()=>{
 const root=mkdtempSync(path.join(os.tmpdir(),'workbench-clone-'));
 const store=new Store(root);
 try{
  const prompt='Explain ,"sessionId":undefined and ,"model":undefined, literally.';
  const req=Task.parse({operation:'chat',prompt,idempotencyKey:randomUUID(),sessionId:undefined,model:undefined});
  const expected=JSON.parse(JSON.stringify(req));
  const {job}=store.submit(req);
  store.complete(job.id,{},'answer');
  const saved=store.db.prepare('SELECT request FROM jobs WHERE id=?').get(job.id) as {request:string};
  assert.deepEqual(JSON.parse(saved.request),expected);
  const legacy=canonical(expected).replace(',"operation":',',"model":undefined,"operation":').slice(0,-1)+',"sessionId":undefined}';
  store.db.prepare('UPDATE jobs SET request=? WHERE id=?').run(legacy,job.id);
  assert.deepEqual(store.originalRequest(job.id),expected);
  assert.deepEqual(JSON.parse(store.conversation(job.sessionId)[0].request),expected);
  assert.equal(store.submit(expected).job.id,job.id);
  const clone=store.submit({...store.originalRequest(job.id),idempotencyKey:randomUUID()}).job;
  assert.notEqual(clone.sessionId,job.sessionId);
  assert.equal(store.originalRequest(clone.id).prompt,prompt);
 }finally{store.close();rmSync(root,{recursive:true,force:true})}
});
test('deleting Activity entries is atomic, survives restart and preserves shared turns and files',()=>{
 const root=mkdtempSync(path.join(os.tmpdir(),'workbench-activity-'));
 let store=new Store(root);
 try{
  const request=Task.parse({operation:'chat',prompt:'Summarize this image',idempotencyKey:randomUUID()});
  const {job}=store.submit(request);
  const asset=store.put('notes.txt','text/plain',Buffer.from('original'),{});
  store.complete(job.id,{assetId:asset.id},'Answer');
  const branch=store.branch(job.sessionId,job.id);
  const other=store.submit({...request,idempotencyKey:randomUUID()}).job;
  for(const state of ['queued','running','cancelling']){
   store.change(other.id,state,state);
   assert.throws(()=>store.deleteActivity([job.id,other.id]),{code:'JOB_ACTIVE'});
   assert.equal(store.jobs().length,2);
  }
  store.change(other.id,'failed','Failed');
  assert.throws(()=>store.deleteActivity([job.id,randomUUID()]),{code:'JOB_MISSING'});
  assert.deepEqual(store.deleteActivity([job.id,other.id]),{deleted:2});
  assert.deepEqual(store.deleteActivity([job.id]),{deleted:0});
  store.close();
  store=new Store(root);
  assert.deepEqual(store.jobs(),[]);
  assert.equal(store.conversation(job.sessionId)[0].output,'Answer');
  assert.equal(store.history(branch.id)[0].id,job.id);
  assert.equal(store.submit(request).job.id,job.id);
  assert.equal(readFileSync(store.file(store.asset(asset.id)),'utf8'),'original');
 }finally{store.close();rmSync(root,{recursive:true,force:true})}
});
test('activity deletion excludes entries before paging and keeps cursors valid',()=>{
 const root=mkdtempSync(path.join(os.tmpdir(),'workbench-activity-pages-'));
 const store=new Store(root);
 try{
  const ids=store.db.transaction(()=>Array.from({length:204},(_,i)=>{
   const {job}=store.submit(Task.parse({operation:'chat',prompt:String(i),idempotencyKey:randomUUID()}));
   store.complete(job.id,{},'Done');
   return job.id;
  }))();
  const cursor=store.jobs().at(-1)!.id;
  store.deleteActivity([cursor,ids[1]]);
  assert.equal(store.jobs().length,200);
  assert.equal(store.jobs().at(-1)!.id,ids[3]);
  assert.deepEqual(store.olderJobs(cursor).map(j=>j.id),[ids[3],ids[2],ids[0]]);
 }finally{store.close();rmSync(root,{recursive:true,force:true})}
});
test('expired history keeps idempotency and verified backup carries mutation receipts',async()=>{
 const root=mkdtempSync(path.join(os.tmpdir(),'workbench-retention-'));
 const store=new Store(path.join(root,'data'));
 try{
  const req=Task.parse({operation:'chat',prompt:'Recoverable message',idempotencyKey:randomUUID()});
  const {job}=store.submit(req);store.complete(job.id,{},'Answer');
  store.db.prepare("UPDATE sessions SET updated='2000-01-01'").run();
  assert.equal(store.retireHistory(30),1);assert.equal(store.conversation(job.sessionId).length,0);
  assert.equal(store.submit(req).job.id,job.id);assert.throws(()=>store.submit({...req,prompt:'other'}));
  const name=randomUUID()+'.json';mkdirSync(path.join(store.dir,'receipts'));
  writeFileSync(path.join(store.dir,'receipts',name),'{}');
  await store.backup(path.join(root,'backup'));restore(path.join(root,'backup'),path.join(root,'restore'));
  assert.equal(readFileSync(path.join(root,'restore/receipts',name),'utf8'),'{}');
 }finally{store.close();rmSync(root,{recursive:true,force:true})}
});

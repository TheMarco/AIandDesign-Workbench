import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,mkdirSync,writeFileSync,readFileSync} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {randomUUID} from 'node:crypto';
import {Store,ensureArtifactSpace,restore} from '../packages/storage';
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

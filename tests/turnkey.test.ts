import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash} from 'node:crypto';
import {realpathSync,mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync,readdirSync,symlinkSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {acquire,type Publisher} from '../packages/adapters/acquire';
import {discoverCopies} from '../packages/adapters/local-copies';
import {defaults} from '../packages/adapters/inventory';
import {defaultHeadroom,GiB} from '../packages/core/scheduler';
import {estimateSetup,type SetupTask} from '../packages/contracts/library-setup';
import {chatModels,downloadTime,recommendTasks} from '../packages/contracts/recommendations';
import {taskPlans} from '../packages/adapters/task-plans';

test('starter choices adapt to available model memory, storage, and reuse',()=>{
  for(const [gb,index] of [[8,3],[16,2],[24,1],[32,1],[64,0],[128,0]]){
    const total=gb*GiB;
    const plans=taskPlans({total,available:total},{...defaults,headroomGiB:defaultHeadroom(total)});
    const tasks=plans.map(p=>({...p,ready:false,installed:false,onDisk:false,destination:'/sample',
      runtimeKey:p.family??p.runtime,runtimeSpace:GiB,components:[{key:p.id,remaining:p.bytes}]})) as SetupTask[];
    const selection=recommendTasks(tasks,total,500*GiB);
    assert.equal(selection[0].id,chatModels[index]);
    assert.ok(selection.every(t=>t.fits && !t.licenses.some(l=>l.gated) && t.id!=='studio:h3'));
    assert.equal(new Set(selection.map(t=>t.id)).size,selection.length);
    const limited=recommendTasks(tasks,total,3*GiB);
    assert.equal(limited[0].id,chatModels[3]);
    assert.ok(estimateSetup(limited).required<=3*GiB);
    assert.equal(recommendTasks(tasks,total,0).length,0);
    const small=tasks.find(t=>t.id===chatModels[3])!;
    small.ready=true;
    assert.equal(recommendTasks(tasks,total,0)[0].id,small.id);
  }
  assert.equal(downloadTime(1_500_000_000,100),'About 2 min');
});

test('reuse pinned files from a cache, reject unrelated links, and repair only changed data',async t=>{
  const root=mkdtempSync(path.join(os.tmpdir(),'turnkey-'));
  try{
    const cache=path.join(root,'.cache/huggingface/hub/models--test--model');
    const snapshot=path.join(cache,'snapshots','main'),dest=path.join(root,'external drive');
    const bytes=Buffer.from('known-good');
    const sha256=createHash('sha256').update(bytes).digest('hex');
    const model:Publisher={repo:'test/model',revision:'123456789abcdef',bytes:bytes.length,gated:false,license:null,
      files:[{name:'model.bin',bytes:bytes.length,sha256}]};
    for(const dir of [snapshot,path.join(cache,'blobs'),dest])mkdirSync(dir,{recursive:true});
    const blob=path.join(cache,'blobs',sha256);
    writeFileSync(blob,bytes);
    symlinkSync(blob,path.join(snapshot,'model.bin'));
    const copies=discoverCopies([model],dest,[],root).get(model.repo)!;
    assert.equal(copies.get('model.bin'),realpathSync(blob));
    const fetch=t.mock.method(globalThis,'fetch',async()=>new Response(bytes));
    const get=(repair=false)=>acquire(model,dest,()=>{},new AbortController().signal,undefined,{copies,repair});
    const installed=await get();
    assert.equal(fetch.mock.callCount(),0);
    const local=path.join(installed,'model.bin');
    writeFileSync(path.join(installed,'notes.txt'),'keep');
    writeFileSync(local,'wrong-size');
    assert.deepEqual(readFileSync(blob),bytes);
    await assert.rejects(get(),/differs from publisher/);
    await get(true);
    assert.deepEqual(readFileSync(local),bytes);
    assert.equal(readFileSync(path.join(installed,'notes.txt'),'utf8'),'keep');
    const backup=readdirSync(installed).find(n=>n.startsWith('model.bin.replaced-'))!;
    assert.equal(readFileSync(path.join(installed,backup),'utf8'),'wrong-size');
    assert.equal(fetch.mock.callCount(),0);
    rmSync(path.join(snapshot,'model.bin'));
    symlinkSync(local,path.join(snapshot,'model.bin'));
    assert.equal(discoverCopies([model],dest,[],root).get(model.repo),undefined);
    writeFileSync(local,'wrong-size');
    writeFileSync(blob,'bad-source');
    await get(true);
    assert.deepEqual(readFileSync(local),bytes);
    assert.equal(fetch.mock.callCount(),1);
  }finally{rmSync(root,{recursive:true,force:true})}
});

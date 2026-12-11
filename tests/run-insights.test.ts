import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {Store} from '../packages/storage';
import {Task} from '../packages/contracts';
import type {ExtraModel} from '../packages/adapters/inventory';
import {RunInsights} from '../packages/core/run-insights';
import {registerVerifiedProjector,verifiedProjector} from '../packages/adapters/gguf-vision';
import type {Publisher} from '../packages/adapters/acquire';

test('stage settings, requests and samples survive reopen without inventing measurements for old runs',()=>{
 const dir=mkdtempSync(path.join(os.tmpdir(),'stage-evidence-'));let store=new Store(dir);
 try{
  const r=Task.parse({operation:'image.generate',prompt:'river',options:{height:720},idempotencyKey:'test'});
  const j=store.submit(r,'test').job,insights=new RunInsights(store);
  assert.deepEqual(insights.read(j.id),{stages:[],memory:[],performance:[]});
  insights.request(j.id,r);
  const id=insights.begin(j,{...r,options:{height:704}},{id:'image',name:'Test',runtime:'Draw Things'} as ExtraModel,'Render image');
  insights.settings(j.id,id,{seed:123});
  const snap={total:16*2**30,available:6*2**30,pressure:'Normal',swap:null};
  insights.sample(snap,2**30);insights.end(j.id);insights.sample(snap,2**30);
  store.event(j.id,'insight.performance',{stageId:id,elapsedMs:97,firstTokenMs:null,matched:null});
  store.close();store=new Store(dir);const saved=new RunInsights(store);
  const result=saved.read(j.id);assert.deepEqual(result.stages[0].requestedOptions,{height:720});
  assert.deepEqual(result.stages[0].effectiveOptions,{height:704,seed:123});
  assert.equal(result.memory.length,1);assert.equal(result.memory[0].swapBytes,null);
  assert.equal(saved.benchmarks().rows[0].jobId,j.id);assert.equal(saved.benchmarks().rows[0].firstTokenMs,null);
 }finally{store.close();rmSync(dir,{recursive:true,force:true})}
});

test('GGUF vision requires an unchanged matched projector and every pinned shard',()=>{
 const dir=mkdtempSync(path.join(os.tmpdir(),'projector-check-')),store=new Store(dir);
 try{
  const names=['model-00001-of-00002.gguf','model-00002-of-00002.gguf','mmproj.gguf'];
  for(const name of names)writeFileSync(path.join(dir,name),'gguf');
  const p={repo:'test/model',revision:'pinned',visionPair:{model:names[0],projector:names[2]},files:names.map(name=>({name,bytes:4}))} as Publisher;
  const model=path.join(dir,names[0]);
  assert.equal(verifiedProjector(store,model),undefined);registerVerifiedProjector(store,dir,p);
  assert.equal(verifiedProjector(store,model)?.path,path.join(dir,names[2]));
  rmSync(path.join(dir,names[2]));writeFileSync(path.join(dir,names[2]),'oops');
  assert.equal(verifiedProjector(store,model),undefined);
  registerVerifiedProjector(store,dir,p);rmSync(path.join(dir,names[1]));
  assert.equal(verifiedProjector(store,model),undefined);
 }finally{store.close();rmSync(dir,{recursive:true,force:true})}
});

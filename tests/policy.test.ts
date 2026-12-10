import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync,writeFileSync,mkdirSync,symlinkSync} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {Store,restore} from '../packages/storage';
import {Task} from '../packages/contracts';
import {Decision,distribution,nativeResult,parseChoice} from '../packages/core/decisions';
import {fit,calibrated} from '../packages/core/calibration';
import {defaultHeadroom,fits,GiB} from '../packages/core/scheduler';
import {catalogFit,requireCatalogFit,starterGGUF} from '../packages/adapters/catalog-fit';
import {publishers} from '../packages/adapters/acquire';
import {contextBound} from '../packages/adapters/execute';
import {validateWire} from '../apps/service/clients';
import {resolveWithin} from '../packages/tools';
import {speakable} from '../packages/adapters/native-media';

test('admission transfers materialized bytes and preserves all future growth',()=>{
 const snap={total:128,available:40,pressure:'Normal',swap:0};
 assert.equal(fits(snap,[{peak:20,observed:0}],45,16,.75,8),false);
 assert.equal(fits({...snap,available:30},[{peak:20,observed:10}],45,16,.75,8),false);
 assert.equal(fits({...snap,available:42},[{peak:20,observed:10}],45,16,.75,8),true);
 assert.equal(fits({...snap,pressure:'Critical'},[],0,1,.75,8),false);
 assert.equal(fits(snap,[],90,8,.75,8),false);
});
test('catalog checks installed RAM, headroom and temporary pressure separately',()=>{
 const entries=publishers();
 function fitOn(repo:string,installed:number,free=installed,headroom=defaultHeadroom(installed*GiB)){
  return catalogFit(entries[repo],{total:installed*GiB,available:free*GiB},{managedFraction:.75,headroomGiB:headroom});
 }
 const small=fitOn(starterGGUF,8);
 assert.equal(small.status,'fits');
 assert.equal(small.budgetBytes,6*GiB);
 assert.equal(defaultHeadroom(8*GiB),1);
 assert.equal(defaultHeadroom(128*GiB),8);
 const busy=fitOn(starterGGUF,8,2);
 assert.equal(busy.currentlyLimited,true);
 assert.doesNotThrow(()=>requireCatalogFit(busy));
 const image='black-forest-labs/FLUX.2-klein-4B';
 assert.throws(()=>requireCatalogFit(fitOn(image,16)),{code:'MODEL_TOO_LARGE'});
 assert.equal(fitOn(image,64).status,'fits');
 assert.equal(fitOn(starterGGUF,16,16,14).status,'too-large');
 const adapter=fitOn('jaredpalmer/kev-4b',8);
 assert.equal(adapter.status,'unknown');
 assert.equal(adapter.estimatedBytes,null);
});
test('choice, ordinal and boolean outputs retain provenance and reject missing probability mass',()=>{
 const d=Decision.parse({question:'Pick',choices:['a','b'],method:'native'});
 assert.equal(nativeResult(d,{answers:{judgment:{type:'choice',choice:'o0',probabilities:{o0:.7,o1:.3}}}}).value,'a');
 assert.throws(()=>distribution({o0:1},['o0','o1']));
 assert.throws(()=>nativeResult(d,{answers:{judgment:{type:'choice',choice:'o1',probabilities:{o0:.9,o1:.1}}}}));
 assert.throws(()=>nativeResult({...d,type:'boolean'},{answers:{judgment:{type:'noul',noul:1.1}}}));
 assert.equal(nativeResult({...d,type:'ordinal'},{answers:{judgment:{type:'score',score:.4,probabilities:{0:.6,1:.4}}}}).value,'a');
 assert.equal(parseChoice({...d,method:'structured'},'{"value":"b"}').distribution,null);
 assert.throws(()=>parseChoice(d,'{"value":"c"}'));
});
test('calibration keeps source groups disjoint and cannot be applied twice or to changed evidence',()=>{
 const sample={modelFingerprint:'m',rubricFingerprint:'r',inputDomain:'native',probabilities:{a:.8,b:.2}};
 const report=fit({modelFingerprint:'m',rubricFingerprint:'r',inputDomain:'native',method:'native',labels:['a','b'],examples:['x','x','y','z','q','t'].map(source=>({source,actual:'a',probabilities:sample.probabilities}))});
 const applied=calibrated(report,sample);assert.deepEqual(applied.original,sample.probabilities);
 assert.throws(()=>calibrated(report,applied));assert.throws(()=>calibrated(report,{...sample,modelFingerprint:'other'}));assert.equal(Object.keys(report.sourceSplits).length,5);
});
test('durable submission, event order, recovery, consistent backup and isolated restore',async()=>{
 const root=mkdtempSync(path.join(os.tmpdir(),'workbench-store-'));const dir=path.join(root,'data');
 let store=new Store(dir);try{
  const task=Task.parse({idempotencyKey:'retry',operation:'chat',prompt:'hello'}),first=store.submit(task);
  assert.equal(store.submit(task).job.id,first.job.id);assert.throws(()=>store.submit({...task,prompt:'changed'}));
  assert.throws(()=>new Store(dir));store.append(first.job.id,'Partial');
  const a=store.put('hello.txt','text/plain',Buffer.from('hello'),{kind:'test'});
  assert.deepEqual(store.events(first.job.id,0).map(e=>e.seq),[1,2]);store.close();store=new Store(dir);
  assert.equal(store.get(first.job.id).state,'interrupted');assert.equal(store.get(first.job.id).output,'Partial');
  const backup=path.join(root,'backup');await store.backup(backup);const target=path.join(root,'restored');restore(backup,target);
  const copy=new Store(target);try{assert.equal(readFileSync(copy.file(copy.asset(a.id)),'utf8'),'hello');assert.equal(copy.sessions().length,1)}finally{copy.close()}
  writeFileSync(path.join(backup,'artifacts',a.hash),'tampered');assert.throws(()=>restore(backup,path.join(root,'bad')));
 }finally{store.close();rmSync(root,{recursive:true,force:true})}
});
test('root traversal, oversize chat, web tools, remote input and internal speech are rejected',()=>{
 const root=mkdtempSync(path.join(os.tmpdir(),'workbench-path-'));
 try{mkdirSync(path.join(root,'grant'));symlinkSync(os.tmpdir(),path.join(root,'grant/link'));
  assert.throws(()=>resolveWithin(path.join(root,'grant'),'link/new.txt'));assert.throws(()=>resolveWithin(root,'../outside'));
 }finally{rmSync(root,{recursive:true,force:true})}
 assert.throws(()=>contextBound([{role:'user',content:'x'.repeat(1000)}],256,1024));
 assert.throws(()=>validateWire({tools:[{type:'web_search'}]},true));
 assert.throws(()=>validateWire({input:[{type:'input_image',image_url:'https://example.com/x'}]},true));
 assert.throws(()=>speakable('<think>private</think>'));assert.throws(()=>speakable('{"tool":"read"}'));
});

import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import test,{type TestContext} from 'node:test';
import {type ExtraModel} from '../packages/adapters/inventory';
import {Task} from '../packages/contracts';
import type {RouteDecision} from '../packages/contracts/routing';
import {Jobs} from '../packages/core/jobs';
import {chooseTextModel,metadata,profiles,rateAnswer,saveRatings} from '../packages/core/model-routing';
import {classify,parseClassification} from '../packages/core/task-classification';
import {GiB} from '../packages/core/scheduler';
import {Store} from '../packages/storage';

function model(id:string,gib:number,ops=['chat','decision']):ExtraModel {
  return {id,name:id,providerKey:id,runtime:'llama.cpp',format:'GGUF',family:id,bytes:gib*GiB,
    context:16384,path:'',fingerprint:id,operations:ops,instances:[],available:true};
}
const tiny=model('Tiny 0.8B',1),small=model('Standard 8B',5),large=model('General 35B',21),huge=model('Large 72B',40);
const math='Explain the Riemann Hypothesis in layman’s terms.';
const task=(prompt:string)=>Task.parse({idempotencyKey:randomUUID(),prompt,operation:'chat'});
const snapshot={total:128*GiB,available:87*GiB,pressure:'Normal',swap:null};

function fixture(t:TestContext){
  const dir=mkdtempSync(join(tmpdir(),'wb-routing-'));
  const store=new Store(dir);
  const jobs=new Jobs(store);
  jobs.inv.models=[tiny,small,large,huge];
  jobs.scheduler.snapshot=snapshot;
  t.after(async()=>{await jobs.shutdown();store.close();rmSync(dir,{recursive:true,force:true})});
  return {jobs,store};
}

test('task labels distinguish intent, difficulty, uncertain results and publisher names',()=>{
  for(const [prompt,category,difficulty] of [
    ['A train goes 60 miles in two hours. How many miles per hour is that?', 'math','everyday'],
    ['Hello','conversation','trivial'],['Summarize this email','summarization','everyday'],
    ['Write a short story','writing','moderate'],[math,'math','complex'],
    ['Debug this Swift concurrency issue','programming','complex'],
    ['Design a distributed database','architecture','expert'],['Translate this to French','translation','everyday'],
  ]){
    const a=classify(task(prompt));
    assert.deepEqual([a.category,a.difficulty],[category,difficulty],prompt);
  }
  assert.equal(classify(task('Explain that further'),classify(task(math))).category,'math');
  assert.equal(parseClassification('math complex')?.source,'local model');
  assert.equal(parseClassification('math complex use model X'),undefined);
  assert.equal(parseClassification('vision expert'),undefined);
  const p=metadata({...small,name:'Inkling 2 Mini',providerKey:'thinkingmachines/inkling-2-mini@q8_0',family:'thinkingmachines/inkling-2-mini'});
  assert.deepEqual(p.strengths,[]);
  assert.equal(p.quantization,'q8_0');
  assert.equal(metadata(model('Qwen4-35B-A3B-Q4_K_M-00001-of-00003.gguf',31)).parameters,35);
});

test('ranking honors pins, memory, specialty and measured speed while distinguishing profiles',t=>{
  const {store,jobs}=fixture(t);
  const automatic=(prompt:string,profile:Task['profile']='auto')=>jobs.preview({...task(prompt),profile}).chosen?.id;
  assert.equal(automatic('Hello'),tiny.id);
  assert.equal(automatic(math),large.id);
  assert.equal(automatic('Hello','best'),huge.id);
  assert.equal(automatic('Hello','fast'),tiny.id);
  assert.notEqual(automatic('Hello','balanced'),tiny.id);
  assert.equal(jobs.preview({...task(math),model:tiny.id}).chosen?.id,tiny.id);
  assert.equal(jobs.preview({...task(math),model:'missing'}).chosen,null);
  const code=model('Devstral 24B',15);
  jobs.inv.models.push(code);
  assert.equal(automatic('Debug this Swift concurrency issue'),code.id);
  assert.equal(jobs.preview({...task('Fix the project'),operation:'code'}).chosen?.id,code.id);
  const restricted=chooseTextModel(store,[large,small],task(math),'chat',jobs.inv.settings(),
    {snapshot:{...snapshot,available:19*GiB},interactive:true});
  assert.equal(restricted.chosen?.id,small.id);
  const {id}=store.submit(task('timing')).job;
  store.event(id,'insight.performance',{fingerprint:large.fingerprint,generationTokensPerSecond:100,finish:'stop'});
  assert.equal(automatic('Hello','fast'),large.id);
  assert.deepEqual(profiles(store,[large])[0].evidence,{});
});

test('successful chat is not evidence, feedback is replaceable, and checks stay scoped to category and fingerprint',t=>{
  const {store,jobs}=fixture(t);
  const alt=model('Other 35B',22);
  jobs.inv.models=[large,alt];
  const route=jobs.preview(task(math));
  assert.equal(route.chosen?.id,large.id);
  const j=store.submit(task(math)).job;
  store.complete(j.id,{routing:route.decision},'answer');
  assert.deepEqual(profiles(store,[large])[0].evidence,{});
  rateAnswer(store,j.id,-1);
  assert.equal(jobs.preview(task(math)).chosen?.id,alt.id);
  rateAnswer(store,j.id,1);rateAnswer(store,j.id,1);
  assert.deepEqual(profiles(store,[large])[0].evidence.math,{samples:0,matches:0,positive:1,negative:0});
  assert.equal(jobs.preview(task(math)).chosen?.id,large.id);
  rateAnswer(store,j.id,0);
  assert.deepEqual(profiles(store,[large])[0].evidence,{});
  store.db.prepare('INSERT INTO evaluations VALUES (?,?,?,?,?,?,?,?)').run(randomUUID(),j.id,alt.id,alt.fingerprint,'math',1,1,j.created);
  assert.equal(jobs.preview(task(math)).chosen?.id,alt.id);
  assert.equal(jobs.preview(task('Write a short story')).chosen?.id,large.id);
  assert.deepEqual(profiles(store,[{...alt,fingerprint:'new-build'}])[0].evidence,{});
  saveRatings(store,jobs.inv.models,alt.id,{writing:'strong'});
  assert.equal(jobs.preview(task('Write a short story')).chosen?.id,alt.id);
  assert.equal(jobs.preview({...task(math),model:large.id}).chosen?.id,large.id);
});

test('a harder turn changes model with history intact, regeneration branches before it and preserves the original', async t=>{
  const {jobs,store}=fixture(t);
  const captured:{model:string;messages:unknown[];limit:number|string|undefined}[]=[];
  t.mock.method(jobs.scheduler,'run',async (...a:Parameters<typeof jobs.scheduler.run>)=>a[4]({} as Parameters<typeof a[4]>[0]));
  t.mock.method(jobs.exec,'chat',async (...a:Parameters<typeof jobs.exec.chat>)=>{
    captured.push({model:a[0].id,messages:a[1].map(m=>m.content),limit:a[4]});
    return {text:'Answer '+captured.length,finish:'stop',tools:[],maxTokens:500,usage:null};
  });
  const first=jobs.submit(task('Hello'));
  await jobs.tasks.get(first.id);
  // The completed stage samples the live host. Keep this conversation on
  // the same simulated 128 GiB Mac for both turns, including on small runners.
  jobs.scheduler.snapshot=snapshot;
  const next={...task(math),sessionId:first.sessionId,options:{maxTokens:500}};
  assert.equal(jobs.preview(next).chosen?.id,large.id);
  const second=jobs.submit(next);await jobs.tasks.get(second.id);
  assert.deepEqual(captured[1],{model:large.id,messages:['Hello','Answer 1',math],limit:500});
  const result=store.get(second.id).result as {routing:RouteDecision};
  assert.equal(result.routing.category,'math');
  assert.equal(result.routing.mode,'auto');
  const retry=jobs.regenerate(second.id,first.sessionId,small.id,'again');
  await jobs.tasks.get(retry.id);
  assert.notEqual(retry.sessionId,first.sessionId);
  assert.equal(jobs.regenerate(second.id,first.sessionId,small.id,'again').id,retry.id);
  assert.deepEqual(captured[2],{...captured[1],model:small.id});
  assert.deepEqual(store.history(first.sessionId).map(j=>j.output),['Answer 1','Answer 2']);
  assert.deepEqual(store.history(retry.sessionId).map(j=>j.output),['Answer 1','Answer 3']);
  assert.throws(()=>jobs.regenerate(second.id,first.sessionId,'missing','bad'));
  assert.equal(store.sessions().length,2);
  const evaluation=jobs.submit({...task('Test'),operation:'evaluation',options:{models:[small.id],category:'math',expected:'Answer 4'}});
  await jobs.tasks.get(evaluation.id);
  assert.equal(profiles(store,[small])[0].evidence.math?.matches,1);
});

import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test, {type TestContext} from 'node:test';
import {estimateChatInput, outputForContext} from '../packages/adapters/execute';
import {Settings, type ExtraModel} from '../packages/adapters/inventory';
import {ggufContext, ggufMtp, mlxContext} from '../packages/adapters/model-context';
import {chatContextSize} from '../packages/contracts/output-limit';
import {GiB, Scheduler, stageEstimate} from '../packages/core/scheduler';
import {Jobs, validate} from '../packages/core/jobs';
import {Store} from '../packages/storage';

function temporaryFolder(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'wb-output-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  return dir;
}

const legacy = {lmPort:1234, modelRoots:[], defaultModel:'', managedFraction:.75, headroomGiB:8};
const model: ExtraModel = {
  id:'test', name:'Test', runtime:'llama.cpp', format:'GGUF', providerKey:'test', family:'test',
  fingerprint:'test', bytes:100, path:'', instances:[], operations:['chat'], available:true,
  context:8192, maxContext:262144,
};

test('legacy settings and chat and vision validation allow model maximum and large custom limits', () => {
  assert.equal(Settings.parse(legacy).maxOutputTokens, 4096);
  assert.equal(Settings.parse(legacy).autoMtp, true);
  assert.equal(Settings.parse({...legacy,autoMtp:false}).autoMtp, false);
  for (const operation of ['chat', 'vision']) {
    const task = {operation, prompt:'Hi', idempotencyKey:'1', assets:operation === 'vision' ? [randomUUID()] : []};
    for (const maxTokens of [1, 4096, 999999, 'max']) {
      assert.equal(validate({...task, options:{maxTokens}}).options.maxTokens, maxTokens);
      assert.equal(Settings.parse({...legacy, maxOutputTokens:maxTokens}).maxOutputTokens, maxTokens);
    }
    for (const maxTokens of [0, -1, 0.5, 2 ** 53, '1024', 'unlimited', null]) {
      assert.throws(() => validate({...task, options:{maxTokens}}));
    }
  }
});

test('automatic loads grow for large requests while explicit profiles and loaded instances stay fixed', () => {
  assert.equal(chatContextSize(model, 4096, 512), 8192);
  assert.equal(chatContextSize(model, 'max'), 262144);
  assert.equal(chatContextSize({...model, maxContext:undefined}, 'max'), 8192);
  const studio = {...model, runtime:'LM Studio', context:262144, maxContext:undefined};
  assert.ok(chatContextSize(studio, 220000, 32) >= 220032);
  assert.equal(chatContextSize(studio, 'max'), 262144);
  const loaded = {...studio, instances:[{id:'1', owner:'external', context:16384}]};
  assert.equal(chatContextSize(loaded, 'max'), 16384);
  const input = estimateChatInput([{role:'user', content:[{type:'image_url', image_url:{url:'x'.repeat(90000)}}]}]);
  assert.ok(input >= 8192 && input < 16384);
  assert.equal(outputForContext('max', 16384, input), 16384 - input);
  assert.equal(outputForContext(1, 16384, input), 1);
  assert.throws(() => outputForContext('max', 8192, input), {code:'CONTEXT_TOO_LARGE'});
});

test('auto context respects the available memory after headroom, weights and resident models', t => {
  const dir = mkdtempSync(join(tmpdir(), 'wb-output-memory-'));
  const store = new Store(join(dir,'data'));
  t.after(() => {store.close();rmSync(dir,{recursive:true,force:true});});
  const scheduler = new Scheduler(store, () => legacy, () => 12*GiB);
  scheduler.snapshot = {total:128*GiB,available:80*GiB,pressure:'Normal',swap:null};
  const tokens = scheduler.chatContextBudget(24*GiB,true);
  assert.ok(tokens > 131072 && tokens < 1048576);
  assert.ok(stageEstimate(24*GiB,tokens,false,true) <= 72*GiB);
  assert.ok(stageEstimate(24*GiB,tokens+256,false,true) > 72*GiB);
  scheduler.snapshot.available = 120*GiB;
  assert.ok(stageEstimate(24*GiB,scheduler.chatContextBudget(24*GiB,true),false,true) <= 84*GiB);
});

test('local metadata supplies GGUF and MLX context sizes, with a fallback for incomplete files', t => {
  const dir = temporaryFolder(t);
  writeFileSync(join(dir,'config.json'), JSON.stringify({text_config:{max_position_embeddings:524288}}));
  assert.equal(mlxContext(dir), 524288);
  const u32 = (n:number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
  const u64 = (n:number) => Buffer.concat([u32(n), u32(0)]);
  const str = (s:string) => Buffer.concat([u64(Buffer.byteLength(s)), Buffer.from(s)]);
  const header = Buffer.concat([Buffer.from('GGUF'),u32(3),u64(0),u64(3),
    str('general.architecture'),u32(8),str('llama'),
    str('general.tags'),u32(9),u32(8),u64(1),str('example'),
    str('llama.context_length'),u32(4),u32(262144)]);
  const file = join(dir,'test.gguf');
  writeFileSync(file,header);
  assert.equal(ggufContext(file),262144);
  assert.equal(ggufMtp(file), false);
  for (const [arch,layers,expected] of [['other',1,false],['llama',0,false],['llama',1,true]] as const) {
    const next = Buffer.concat([header,str(arch+'.nextn_predict_layers'),u32(4),u32(layers)]);
    next.writeUInt32LE(4,16);
    writeFileSync(file,next);
    assert.equal(ggufMtp(file),expected);
    assert.equal(ggufContext(file),262144);
  }
  writeFileSync(file,header.subarray(0,header.length-1));
  assert.equal(ggufContext(file),undefined);
});

test('jobs freeze defaults and send the remaining template-aware budget, including history, to chat completions', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'wb-output-chat-'));
  const store = new Store(join(dir,'data'));
  const jobs = new Jobs(store);
  t.after(async () => { await jobs.shutdown(); store.close(); rmSync(dir,{recursive:true,force:true}); });
  jobs.inv.models = [model];
  t.mock.method(jobs.scheduler, 'chatContextBudget', () => 524288);
  store.set('config', legacy);
  const sent:number[] = [];
  let count = 0;
  t.mock.method(jobs.scheduler,'run',async (...args:Parameters<typeof jobs.scheduler.run>) => {
    assert.ok(Number.isFinite(args[2]()));
    return args[4]({} as Parameters<typeof args[4]>[0]);
  });
  t.mock.method(jobs.exec,'endpoint',async (...args:Parameters<typeof jobs.exec.endpoint>) =>
    args[2](1234, undefined, 'workbench', args[0].context, false));
  t.mock.method(globalThis, 'fetch', async (url:string, init:RequestInit) => {
    const body = JSON.parse(String(init.body));
    switch (new URL(url).pathname) {
      case '/apply-template':
        count = body.messages.length * 10;
        return Response.json({prompt:'formatted conversation'});
      case '/tokenize':
        assert.equal(body.content,'formatted conversation');
        return Response.json({tokens:Array(count).fill(1)});
      case '/v1/chat/completions': {
        sent.push(body.max_tokens);
        const choice = body.max_tokens === 1
          ? {delta:{reasoning_content:'thinking'},finish_reason:'length'}
          : {delta:{content:'Done'},finish_reason:'stop'};
        return new Response('data: '+JSON.stringify({choices:[choice]})+'\n\ndata: [DONE]\n\n');
      }
      default: throw Error('Unexpected network request');
    }
  });
  const task = {operation:'chat', prompt:'hello', idempotencyKey:randomUUID()};
  const first = jobs.submit(task);
  store.set('config', {...legacy,maxOutputTokens:'max'});
  await jobs.tasks.get(first.id);
  assert.equal(store.get(first.id).state,'completed',store.get(first.id).error ?? '');
  assert.equal(jobs.submit(task).id,first.id);
  const next = jobs.submit({...task,sessionId:first.sessionId,idempotencyKey:randomUUID()});
  await jobs.tasks.get(next.id);
  assert.equal((store.get(next.id).result as {maxTokens:number}).maxTokens,262144-30);
  for (const maxTokens of [220000,1]) {
    const job = jobs.submit({...task,options:{maxTokens},idempotencyKey:randomUUID()});
    await jobs.tasks.get(job.id);
    if (maxTokens === 1) assert.match(store.get(job.id).error ?? '',/1-token limit.*Max output tokens/);
  }
  assert.deepEqual(sent,[4096,262144-30,220000,1]);
});

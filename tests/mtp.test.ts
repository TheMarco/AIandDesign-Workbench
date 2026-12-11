import assert from 'node:assert/strict';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test, {type TestContext} from 'node:test';
import {Execution} from '../packages/adapters/execute';
import type {ExtraModel, Inventory} from '../packages/adapters/inventory';
import {canDraft, rejectedMtp, requestStudioDraft, studioMtpWeights} from '../packages/adapters/mtp';
import {autoResolved} from '../packages/adapters/runtime-profiles';

function folder(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(),'wb-mtp-'));
  t.after(() => rmSync(root,{recursive:true,force:true}));
  return root;
}

test('MLX requires indexed local MTP weights and an MTP-aware Studio executable', async t => {
  const root = folder(t), library = join(root,'weights'), model = join(library,'test-mtp');
  mkdirSync(model,{recursive:true});
  mkdirSync(join(root,'bin'));
  const cli = join(root,'bin','lms');
  writeFileSync(join(root,'settings.json'),JSON.stringify({downloadsFolder:library}));
  writeFileSync(join(model,'config.json'),JSON.stringify({text_config:{mtp_num_hidden_layers:1}}));
  const eligible = () => studioMtpWeights(library,'test-mtp','safetensors');
  assert.equal(eligible(),false);
  writeFileSync(join(model,'model.safetensors.index.json'),JSON.stringify({weight_map:{'mtp.fc.weight':'01.safetensors'}}));
  assert.equal(eligible(),false);
  writeFileSync(join(model,'01.safetensors'),'fixture');
  assert.equal(eligible(),true);
  symlinkSync(root,join(library,'outside'));
  assert.equal(studioMtpWeights(library,'outside','safetensors'),false);
  assert.equal(studioMtpWeights(library,'../weights/test-mtp','safetensors'),false);
  writeFileSync(cli,'#!/bin/sh\necho --identifier --speculative-draft-mtp\n',{mode:0o755});
  assert.equal(await canDraft(cli,'test-mtp','safetensors'),true);
  writeFileSync(cli+'-old','#!/bin/sh\necho --identifier\n',{mode:0o755});
  assert.equal(await canDraft(cli+'-old','test-mtp','safetensors'),false);
});

test('Studio preflight must resolve one exact key before requesting MTP and the selected context', async t => {
  const dir = folder(t), cli = join(dir,'lms'), log = join(dir,'loads');
  writeFileSync(cli,`#!/bin/sh
case "$*" in
  *--estimate-only)
    if [ "$2" = "group" ]; then echo "Model: group" >&2; else echo "Model: different"; fi ;;
  *) printf '%s\\n' "$@" >> "$(dirname "$0")/loads" ;;
esac
`,{mode:0o755});
  const signal = new AbortController().signal;
  assert.equal(await requestStudioDraft(cli,'ambiguous',8192,signal),undefined);
  assert.equal(existsSync(log),false);
  const id = await requestStudioDraft(cli,'group',131072,signal);
  assert.match(id!,/^workbench-mtp-[0-9a-f]{24}$/);
  assert.deepEqual(readFileSync(log,'utf8').trim().split('\n'),
    ['load','group','--identifier',id,'--context-length','131072','--speculative-draft-mtp']);
});

test('only explicit MTP rejection permits a normal load retry', () => {
  const rejection = {code:1,stderr:'This model does not support MTP'};
  assert.equal(rejectedMtp(rejection),true);
  assert.equal(rejectedMtp({...rejection,killed:true}),false);
  assert.equal(rejectedMtp({...rejection,signal:'SIGTERM'}),false);
  assert.equal(rejectedMtp({code:1,stderr:'Connection lost during MTP load'}),false);
  assert.equal(rejectedMtp({code:1,stderr:'unsupported model format'}),false);
});

test('a larger warm Auto window is reusable only for a compatible model and profile', () => {
  const exec = new Execution({} as Inventory);
  const model = {id:'test',fingerprint:'build',context:32768,launchProfile:autoResolved()} as ExtraModel;
  Object.assign(exec,{warm:{model}});
  assert.equal(exec.warmContext({...model,context:8192}),32768);
  assert.equal(exec.hasWarm({...model,context:65536}),false);
  assert.equal(exec.hasWarm({...model,fingerprint:'other'}),false);
  assert.equal(exec.hasWarm({...model,context:8192,launchProfile:{...autoResolved(),id:'explicit'}}),false);
});

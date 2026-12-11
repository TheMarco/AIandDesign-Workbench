import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync, chmodSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {Store} from '../packages/storage';
import {
  autoResolved,
  deleteRuntimeProfile,
  exportRuntimeProfiles,
  importRuntimeProfiles,
  listKnownBuilds,
  resolveRuntimeProfile,
  saveRuntimeProfile,
  selectRuntimeProfile,
  selectionFor,
} from '../packages/adapters/runtime-profiles';

function withStore(fn: (store: Store, dir: string) => void): void {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'rp-'));
  const store = new Store(dir);
  try {
    fn(store, dir);
  } finally {
    store.close();
    rmSync(dir, {recursive: true, force: true});
  }
}

function profile(over: Record<string, unknown> = {}) {
  return {
    name: 'Long context',
    modelId: null,
    build: 'default',
    context: 16384,
    nBatch: 512,
    nUbatch: 256,
    cacheTypeK: 'q8_0' as const,
    cacheTypeV: 'q8_0' as const,
    flashAttn: true,
    sampling: {temperature: 0.7, seed: 42},
    ...over,
  };
}

test('auto default is 8192 ctx with default binary and no extra flags', () => withStore((store) => {
  const r = resolveRuntimeProfile(store, 'GGUF:abc', '/bins/llama-server');
  assert.equal(r.id, null);
  assert.equal(r.name, 'Auto');
  assert.equal(r.context, 8192);
  assert.equal(r.binary, '/bins/llama-server');
  assert.equal(r.build, 'default');
  assert.deepEqual(r.launchArgs, []);
  assert.deepEqual(r.sampling, {});
  assert.match(r.signature, /^[a-f0-9]{64}$/);
  assert.deepEqual(autoResolved('/bins/llama-server').signature, r.signature);
}));

test('validation rejects bad context, batch, kv and sampling', () => withStore((store) => {
  assert.throws(() => saveRuntimeProfile(store, profile({context: 0}) as never));
  assert.equal(saveRuntimeProfile(store, profile({context: 999999})).context, 999999);
  assert.throws(() => saveRuntimeProfile(store, profile({context: 2 ** 31}) as never));
  assert.throws(() => saveRuntimeProfile(store, profile({nBatch: 0}) as never));
  assert.throws(() => saveRuntimeProfile(store, profile({cacheTypeK: 'int4'}) as never));
  assert.throws(() => saveRuntimeProfile(store, profile({sampling: {temperature: 9}}) as never));
  assert.throws(() => saveRuntimeProfile(store, profile({build: '/tmp/evil/llama-server'}) as never));
  assert.throws(() => saveRuntimeProfile(store, profile({build: '../../bin/x'}) as never));
}));

test('missing build resolves without binary and never falls back', () => withStore((store) => {
  const saved = saveRuntimeProfile(store, profile({build: 'managed:llama-9.9.9'}));
  selectRuntimeProfile(store, 'GGUF:model-a', saved.id);
  const r = resolveRuntimeProfile(store, 'GGUF:model-a', '/bins/llama-server');
  assert.equal(r.id, saved.id);
  assert.equal(r.binary, undefined);
  assert.equal(r.build, 'managed:llama-9.9.9');
  assert.equal(r.context, 16384);
  assert.deepEqual(r.launchArgs.slice(0, 2), ['--ctx-size', '16384']);
  assert.ok(r.launchArgs.includes('--flash-attn'));
  assert.deepEqual(r.sampling, {temperature: 0.7, seed: 42});
}));

test('managed build resolves to the verified binary only', () => withStore((store, dir) => {
  const bin = path.join(dir, '.workbench-envs', 'llama-2.86.1', 'llama-server');
  mkdirSync(path.dirname(bin), {recursive: true});
  writeFileSync(bin, '#!/bin/sh\n', {mode: 0o755});
  chmodSync(bin, 0o755);
  store.set('task-llama-servers', {[path.join(dir, 'lib')]: bin});
  const builds = listKnownBuilds(store);
  const managed = builds.find((b) => b.id.startsWith('managed:'));
  assert.ok(managed?.present);
  const saved = saveRuntimeProfile(store, profile({build: managed!.id, name: 'Pinned'}));
  selectRuntimeProfile(store, 'GGUF:model-a', saved.id);
  const r = resolveRuntimeProfile(store, 'GGUF:model-a');
  assert.equal(r.binary, bin);
  assert.ok(r.signature.length === 64);
}));

test('crud and per-model selection with revert and delete', () => withStore((store) => {
  const a = saveRuntimeProfile(store, profile({name: 'A'}));
  const b = saveRuntimeProfile(store, profile({name: 'B', context: 32768}));
  selectRuntimeProfile(store, 'GGUF:m1', a.id);
  selectRuntimeProfile(store, 'GGUF:m2', b.id);
  assert.equal(selectionFor(store, 'GGUF:m1'), a.id);
  assert.equal(resolveRuntimeProfile(store, 'GGUF:m1', '/bin/x').id, a.id);
  assert.equal(resolveRuntimeProfile(store, 'GGUF:m2', '/bin/x').context, 32768);
  assert.equal(resolveRuntimeProfile(store, 'GGUF:m3', '/bin/x').id, null);
  selectRuntimeProfile(store, 'GGUF:m1', null);
  assert.equal(selectionFor(store, 'GGUF:m1'), null);
  assert.equal(resolveRuntimeProfile(store, 'GGUF:m1', '/bin/x').id, null);
  assert.throws(() => selectRuntimeProfile(store, 'GGUF:m1', 'rp_missing'));
  assert.equal(deleteRuntimeProfile(store, b.id), true);
  assert.equal(selectionFor(store, 'GGUF:m2'), null);
  assert.equal(deleteRuntimeProfile(store, b.id), false);
}));

test('export strips absolute paths and import round-trips portable data', () => withStore((store) => {
  const a = saveRuntimeProfile(store, profile({name: 'A'}));
  selectRuntimeProfile(store, 'GGUF:m1', a.id);
  const exported = exportRuntimeProfiles(store);
  const raw = JSON.stringify(exported);
  assert.ok(!raw.includes('/bin/') && !raw.includes('/tmp/'));
  assert.equal(exported.version, 1);
  withStore((other) => {
    const result = importRuntimeProfiles(other, JSON.parse(raw));
    assert.equal(result.profiles.length, 1);
    assert.equal(result.selection['GGUF:m1'], a.id);
    assert.equal(resolveRuntimeProfile(other, 'GGUF:m1', '/bin/y').context, 16384);
  });
  assert.throws(() => importRuntimeProfiles(store, {version: 2, profiles: [], selection: {}}));
  assert.throws(() => importRuntimeProfiles(store, {
    version: 1,
    profiles: [{...profile(), id: 'rp_x', build: '/abs/path'}],
    selection: {},
  }));
}));

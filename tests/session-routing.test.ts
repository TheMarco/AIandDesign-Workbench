import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdirSync, mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test, {type TestContext} from 'node:test';
import {type ExtraModel} from '../packages/adapters/inventory';
import {Task} from '../packages/contracts';
import {Jobs} from '../packages/core/jobs';
import {Store} from '../packages/storage';
import {projectChecks} from '../packages/tools/checks';

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'workbench-session-'));
  const store = new Store(join(root, 'data'));
  store.set('check-grants', [{sourceId: 'previously-removed'}]);
  const jobs = new Jobs(store);
  t.after(async () => {
    await jobs.shutdown();
    store.close();
    rmSync(root, {recursive: true, force: true});
  });
  return {jobs, store, root};
}

test('removing a source atomically revokes all its checks, including across re-add', async t => {
  const {jobs, store, root} = fixture(t);
  const checks = () => store.setting('check-grants', []);
  assert.deepEqual(checks(), []);
  const dir = join(root, 'one'), other = join(root, 'two');
  mkdirSync(dir);
  mkdirSync(other);
  const a = await jobs.knowledge.add(dir), b = await jobs.knowledge.add(other);
  const grant = (sourceId: string) => ({id: randomUUID(), sourceId, name: 'check', executable: '/usr/bin/true', args: []});
  const keep = grant(b.id);
  const all = [grant(a.id), keep, grant(a.id)];
  store.set('check-grants', all);
  store.db.exec("CREATE TRIGGER unavailable BEFORE INSERT ON settings BEGIN SELECT RAISE(ABORT,'write failed'); END");
  assert.throws(() => jobs.knowledge.remove(a.id), /write failed/);
  assert.equal(jobs.knowledge.getRoot(a.id), a.path);
  assert.deepEqual(checks(), all);
  store.db.exec('DROP TRIGGER unavailable');
  const pending = projectChecks(store, a.id);
  assert.deepEqual(pending.next().value, all[0]);
  jobs.knowledge.remove(a.id);
  assert.throws(() => pending.next(), {code: 'CHECK_REVOKED'});
  assert.deepEqual(checks(), [keep]);
  assert.equal((await jobs.knowledge.add(dir)).id, a.id);
  assert.deepEqual(checks(), [keep]);
});

test('preview and execution use the same session, branch, vision and explicit model preferences', async t => {
  const {jobs, store} = fixture(t);
  const model = (id: string, operations: string[]): ExtraModel => ({
    id, name: id, runtime: 'llama.cpp', family: id, path: '', format: 'GGUF', bytes: 1,
    providerKey: id, fingerprint: id, instances: [], context: 16384, available: true, operations,
  });
  jobs.inv.models = [model('default', ['chat']), model('prior', ['chat', 'decision']), model('vision', ['chat', 'vision'])];
  store.set('config', {...jobs.inv.settings(), defaultModel: 'default'});
  const chat = Task.parse({operation: 'chat', prompt: 'hello', idempotencyKey: randomUUID()});
  const first = store.submit(chat).job;
  store.db.prepare('UPDATE jobs SET model=? WHERE id=?').run('prior', first.id);
  store.complete(first.id, {}, 'answer');
  const branch = store.branch(first.sessionId, first.id);
  const next = {...chat, sessionId: branch.id, idempotencyKey: randomUUID()};
  assert.equal(jobs.preview(chat).chosen?.id, 'default');
  assert.equal(jobs.preview(next).chosen?.id, 'prior');
  assert.equal(jobs.preview({...next, model: 'default'}).chosen?.id, 'default');
  assert.equal(jobs.preview({...chat, operation: 'code'}).chosen?.id, 'prior');
  // Capture the actual admission request without launching a model.
  const admission = t.mock.method(jobs.scheduler, 'run', () => { throw new Error('stop before inference'); });
  const submitted = jobs.submit(next);
  await jobs.tasks.get(submitted.id);
  assert.equal(admission.mock.calls[0].arguments[1], jobs.preview(next).chosen?.id);
  const image = store.submit({...next, operation: 'vision', idempotencyKey: randomUUID()}).job;
  store.complete(image.id, {}, 'description');
  assert.equal(jobs.preview(next).chosen?.id, 'vision');
});

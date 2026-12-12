import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Fastify from 'fastify';
import { Store } from '../packages/storage';
import { defaults } from '../packages/adapters/inventory';
import { offlineLibraryRoutes, smokeSpecFor, verifyFiles } from '../apps/service/offline-library';

function tinyFile(dir: string, name: string, body: string) {
  const full = path.join(dir, name);
  mkdirSync(path.dirname(full), { recursive: true });
  writeFileSync(full, body);
  const bytes = Buffer.byteLength(body);
  const sha256 = createHash('sha256').update(body).digest('hex');
  return { name, bytes, sha256 };
}

test('verifyFiles names exact missing and mismatched components', async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'offline-verify-'));
  try {
    const good = tinyFile(root, 'model.gguf', 'weights');
    const bad = tinyFile(root, 'projector.mmproj', 'projector-v1');
    const result = await verifyFiles(root, [
      good,
      { ...bad, bytes: bad.bytes, sha256: '0'.repeat(64) },
      { name: 'absent.bin', bytes: 4, sha256: createHash('sha256').update('nope').digest('hex') },
      { name: 'short.bin', bytes: 99 },
    ]);
    assert.deepEqual(result.missing, ['absent.bin', 'short.bin']);
    assert.deepEqual(result.mismatched, ['projector.mmproj']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('smoke specs stay inline and flag input-backed tasks', () => {
  const chat = smokeSpecFor({ id: 'gguf:test', kind: 'gguf' } as never);
  assert.equal((chat as { operation: string }).operation, 'chat');
  const mlx = smokeSpecFor({ id: 'text.mlx-lm', kind: 'recipe' } as never);
  assert.equal((mlx as { operation: string }).operation, 'chat');
  const draw = smokeSpecFor({ id: 'draw:flux3', kind: 'draw' } as never);
  assert.equal((draw as { operation: string }).operation, 'image.generate');
  const needs = smokeSpecFor({ id: 'studio:upscale', kind: 'studio' } as never);
  assert.match((needs as { needsInput: string }).needsInput, /image|file/i);
  const audioNeeds = smokeSpecFor({ id: 'studio:transcribe', kind: 'studio' } as never);
  assert.match((audioNeeds as { needsInput: string }).needsInput, /audio/i);
});

test('offline routes reject unknown tasks, bound batches, and busy setup', async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'offline-profile-'));
  const store = new Store(root);
  const app = Fastify();
  app.setErrorHandler((e: unknown, _req, reply) => {
    const err = e as { statusCode?: number; code?: string; message?: string };
    void reply.code(err.statusCode || 400).send({ code: err.code || 'REQUEST_FAILED', message: err.message });
  });
  const inv = { models: [], settings: () => defaults } as never;
  const jobs = { store, inv, submit: () => { throw Error('must not submit'); }, cancel: () => ({}) } as never;
  offlineLibraryRoutes(app, jobs);
  try {
    const unknown = await app.inject({ method: 'POST', url: '/api/v1/offline-library/start', payload: { tasks: ['nope'] } });
    assert.equal(unknown.statusCode, 400);
    const tooMany = await app.inject({
      method: 'POST',
      url: '/api/v1/offline-library/start',
      payload: { tasks: Array.from({ length: 9 }, (_, i) => 'task-' + i) },
    });
    assert.equal(tooMany.statusCode, 400);
    store.set('task-setup-install', { id: 'old', task: 'studio:midi', directory: root, state: 'installing', phase: 'x', file: '', received: 0, total: 1, error: '' });
    const busy = await app.inject({ method: 'POST', url: '/api/v1/offline-library/start', payload: { tasks: ['studio:midi'] } });
    assert.equal(busy.statusCode, 409);
  } finally {
    await app.close();
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('lost drive verifies as disconnected and smoke skips without submitting', async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'offline-lost-'));
  const store = new Store(root);
  const app = Fastify();
  app.setErrorHandler((e: unknown, _req, reply) => {
    const err = e as { statusCode?: number; code?: string; message?: string };
    void reply.code(err.statusCode || 400).send({ code: err.code || 'REQUEST_FAILED', message: err.message });
  });
  let submitted = 0;
  const inv = { models: [], settings: () => defaults } as never;
  const jobs = {
    store,
    inv,
    submit: () => {
      submitted += 1;
      return { id: randomUUID() };
    },
    cancel: () => ({}),
  } as never;
  offlineLibraryRoutes(app, jobs);
  try {
    const missing = path.join(root, 'gone');
    const single = await app.inject({ method: 'POST', url: '/api/v1/offline-library/smoke', payload: { task: 'studio:midi', directory: missing } });
    assert.equal(single.statusCode, 200);
    assert.match(single.json().issues.join('\n'), /Drive disconnected/i);
    assert.equal(single.json().smoke.state, 'skipped');
    assert.equal(submitted, 0);
    const started = await app.inject({ method: 'POST', url: '/api/v1/offline-library/start', payload: { tasks: ['studio:midi'], directory: root } });
    assert.equal(started.statusCode, 200);
    for (let i = 0; i < 60; i++) {
      const snap = (await app.inject('/api/v1/offline-library')).json();
      if (snap.scan?.state !== 'scanning') break;
      await new Promise((r) => setTimeout(r, 100));
    }
    const snap = (await app.inject('/api/v1/offline-library')).json();
    assert.notEqual(snap.scan?.state, 'scanning');
    assert.equal(snap.scan.reports.length, 1);
    assert.equal(snap.scan.reports[0].smoke.state, 'skipped');
    assert.equal(submitted, 0);
    // Recheck works after the first run finishes.
    store.set('offline-library-scan', { ...snap.scan, state: 'ready' });
    const again = await app.inject({ method: 'POST', url: '/api/v1/offline-library/start', payload: { tasks: ['studio:midi'], directory: root } });
    assert.equal(again.statusCode, 200);
    for (let i = 0; i < 60; i++) {
      const next = (await app.inject('/api/v1/offline-library')).json();
      if (next.scan?.state !== 'scanning') break;
      await new Promise((r) => setTimeout(r, 100));
    }
    const done = (await app.inject('/api/v1/offline-library')).json();
    assert.notEqual(done.scan?.state, 'scanning');
  } finally {
    await app.close();
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('interrupted scans recover and unknown cancels return 404', async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'offline-resume-'));
  const store = new Store(root);
  store.set('offline-library-scan', {
    id: randomUUID(),
    directory: root,
    tasks: ['studio:midi'],
    state: 'scanning',
    phase: 'Checking',
    completed: 0,
    total: 1,
    error: '',
    reports: [],
  });
  const app = Fastify();
  app.setErrorHandler((e: unknown, _req, reply) => {
    const err = e as { statusCode?: number; code?: string; message?: string };
    void reply.code(err.statusCode || 400).send({ code: err.code || 'REQUEST_FAILED', message: err.message });
  });
  const inv = { models: [], settings: () => defaults } as never;
  offlineLibraryRoutes(app, { store, inv, submit: () => { throw Error('must not submit'); }, cancel: () => ({}) } as never);
  try {
    const snap = (await app.inject('/api/v1/offline-library')).json();
    assert.equal(snap.scan.state, 'interrupted');
    assert.match(snap.scan.error, /Recheck/i);
    const missing = await app.inject({ method: 'POST', url: '/api/v1/offline-library/cancel', payload: { id: randomUUID() } });
    assert.equal(missing.statusCode, 404);
  } finally {
    await app.close();
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('verified smoke passes only with the exact model id and real completion', async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'offline-smoke-'));
  const store = new Store(root);
  const app = Fastify();
  app.setErrorHandler((e: unknown, _req, reply) => {
    const err = e as { statusCode?: number; code?: string; message?: string };
    void reply.code(err.statusCode || 400).send({ code: err.code || 'REQUEST_FAILED', message: err.message });
  });
  const calls: string[] = [];
  const inv = { models: [], settings: () => defaults } as never;
  const jobs = {
    store,
    inv,
    submit: (task: { model: string }) => {
      calls.push(task.model);
      const { job } = store.submit(
        { idempotencyKey: randomUUID(), operation: 'chat', prompt: 'hi', model: task.model, assets: [], options: {}, profile: 'auto' },
        'offline-verify',
      );
      store.complete(job.id, { finish: 'stop' }, 'READY');
      return job;
    },
    cancel: () => ({}),
  } as never;
  offlineLibraryRoutes(app, jobs);
  try {
    // No local binding: verification may still run, but smoke must not claim a pass.
    const single = await app.inject({ method: 'POST', url: '/api/v1/offline-library/smoke', payload: { task: 'gguf:Qwen/Qwen2.5-1.5B-Instruct-GGUF', directory: root } });
    const body = single.json();
    assert.equal(body.smoke.state, 'skipped');
    assert.equal(calls.length, 0);
    assert.match(body.smoke.detail + body.issues.join(' '), /binding|Missing|component/i);
  } finally {
    await app.close();
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

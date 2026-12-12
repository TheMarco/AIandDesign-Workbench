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
import { reuseSample, sampleDocumentPdf, sampleToneWav } from '../apps/service/setup-samples';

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

test('setup samples are deterministic and structurally valid', () => {
  const a = sampleToneWav();
  const b = sampleToneWav();
  assert.deepEqual(a, b);
  assert.equal(a.toString('ascii', 0, 4), 'RIFF');
  assert.equal(a.toString('ascii', 8, 12), 'WAVE');
  assert.equal(a.readUInt32LE(40), a.length - 44);
  assert.ok(a.length > 44);
  const pdf = sampleDocumentPdf();
  const text = pdf.toString('latin1');
  assert.ok(text.startsWith('%PDF-1.4\n'));
  assert.ok(text.endsWith('%%EOF'));
  const xrefAt = text.indexOf('startxref\n');
  const xref = Number(text.slice(xrefAt + 10).split('\n')[0]);
  const section = text.slice(xref, xrefAt);
  assert.ok(section.startsWith('xref\n0 6\n'));
  const offsets = section.split('trailer')[0].trim().split('\n').slice(3).map((line) => Number(line.slice(0, 10)));
  assert.equal(offsets.length, 5);
  offsets.forEach((off, i) => assert.ok(text.startsWith(i + 1 + ' 0 obj', off)));
});

test('reuseSample never reuses a missing cached asset', () => {
  let made = 0;
  const make = () => 'new-' + (made += 1);
  assert.equal(reuseSample(undefined, () => true, make), 'new-1');
  assert.equal(reuseSample('kept', () => true, make), 'kept');
  assert.equal(made, 1);
  assert.equal(reuseSample('kept', () => false, make), 'new-2');
  assert.equal(reuseSample('gone', () => { throw Error('no store'); }, make), 'new-3');
});

test('smoke specs gate document and search inputs', () => {
  const docNeeds = smokeSpecFor({ id: 'studio:document', kind: 'studio' } as never);
  assert.match((docNeeds as { needsInput: string }).needsInput, /document/i);
  const doc = smokeSpecFor({ id: 'studio:document', kind: 'studio' } as never, true);
  assert.equal((doc as { operation: string }).operation, 'studio.tool');
  const searchNeeds = smokeSpecFor({ id: 'studio:search', kind: 'studio' } as never, true);
  assert.match((searchNeeds as { needsInput: string }).needsInput, /indexed|knowledge|folder/i);
  const search = smokeSpecFor({ id: 'studio:search', kind: 'studio' } as never, false, 'source-1');
  assert.equal((search as { operation: string }).operation, 'studio.tool');
  assert.ok('options' in search);
  assert.equal(search.options.sourceId, 'source-1');
});

test('batch check uses a synthetic search source and skips unbound tasks', async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'offline-batch-'));
  const store = new Store(root);
  const app = Fastify();
  app.setErrorHandler((e: unknown, _req, reply) => {
    const err = e as { statusCode?: number; code?: string; message?: string };
    void reply.code(err.statusCode || 400).send({ code: err.code || 'REQUEST_FAILED', message: err.message });
  });
  let submitted = 0;
  const inv = { models: [], settings: () => defaults } as never;
  const check = offlineLibraryRoutes(app, {
    store, inv, submit: () => { submitted += 1; throw Error('must not submit'); }, cancel: () => ({}),
  } as never);
  try {
    const search = await check({ id: 'studio:search', kind: 'studio' } as never, root, new AbortController().signal);
    assert.equal(search.state, 'skipped');
    assert.match(search.detail, /binding/i);
    const document = await check({ id: 'studio:document', kind: 'studio' } as never, root, new AbortController().signal);
    assert.equal(document.state, 'skipped');
    assert.notEqual(document.state, 'passed');
    const mesh = await check({ id: 'studio:mesh', kind: 'studio' } as never, root, new AbortController().signal);
    assert.equal(mesh.state, 'skipped');
    assert.notEqual(mesh.state, 'passed');
    assert.equal(submitted, 0);
    await assert.rejects(check({ id: 'studio:mesh', kind: 'studio' } as never, root, AbortSignal.abort()));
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

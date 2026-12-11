/**
 * Scoped local retrieval + safe repo patch/receipt scenario (design 12, 15).
 *
 * Covers one end-to-end loop per area: grant a fixture folder, retrieve with
 * line anchors/hashes, refresh on change, drop on deletion; then read/search
 * inside a scope, apply a preconditioned patch with a durable receipt, and
 * reconcile it — including the conflict path that must write nothing.
 */
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import Database from 'better-sqlite3';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, unlinkSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Knowledge, type KnowledgeDatabase } from '../packages/retrieval/index.js';
import {
  PatchConflictError,
  createScope,
  readReceipt,
  reconcileReceipt,
  writeReceipt,
} from '../packages/tools/index.js';

function gitOk(): boolean {
  try {
    execFileSync('git', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

describe('scoped local retrieval', () => {
  let dir = '';
  let db: InstanceType<typeof Database> | null = null;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'kb-'));
    mkdirSync(join(dir, 'docs'), { recursive: true });
    writeFileSync(join(dir, 'docs', 'guide.md'), '# Guide\n\nThe flux capacitor needs calibration.\n');
    writeFileSync(join(dir, 'main.ts'), 'export function calibrate() {\n  return "flux";\n}\n');
    writeFileSync(join(dir, 'notes.env'), 'SECRET=topsecret\n');
    db = new Database(':memory:');
  });

  afterEach(() => {
    db?.close();
    db = null;
    rmSync(dir, { recursive: true, force: true });
  });

  it('indexes granted files, skips secrets, returns anchored hits', async () => {
    const kb = new Knowledge(db as KnowledgeDatabase);
    const src = await kb.add(dir);
    assert.equal(src.files, 2);
    assert.match(src.id, /^src_[0-9a-f]{16}$/);
    assert.deepEqual(kb.list(), [src]);
    assert.equal(kb.getRoot(src.id), src.path);

    const hits = kb.search('flux capacitor', src.id);
    assert.equal(hits.length, 1);
    assert.equal(hits[0]?.path, 'docs/guide.md');
    assert.equal(hits[0]?.line, 3);
    assert.match(hits[0]?.hash ?? '', /^[0-9a-f]{64}$/);

    const skipped = kb.sourceDetail(src.id).skipped.map((s) => s.path);
    assert.ok(skipped.includes('notes.env'), `expected notes.env skipped, got ${skipped}`);
  });

  it('reindexes on change and drops deleted files', async () => {
    const kb = new Knowledge(db as KnowledgeDatabase);
    const a = await kb.add(dir);
    writeFileSync(join(dir, 'main.ts'), 'export function calibrate() {\n  return "quantum";\n}\n');
    const b = await kb.add(dir);
    assert.equal(a.id, b.id);
    assert.equal(kb.search('quantum', b.id).length, 1);
    assert.equal(kb.search('flux', b.id).length, 1); // guide.md still matches

    unlinkSync(join(dir, 'docs', 'guide.md'));
    await kb.add(dir);
    assert.equal(kb.search('capacitor').length, 0);
  });

  it('removes sources and rejects unknown ids', async () => {
    const kb = new Knowledge(db as KnowledgeDatabase);
    const src = await kb.add(dir);
    kb.remove(src.id);
    assert.deepEqual(kb.list(), []);
    assert.equal(kb.search('flux').length, 0);
    assert.throws(() => kb.getRoot(src.id), /unknown knowledge source/);
    assert.throws(() => kb.search('x', 'src_nope'), /unknown knowledge source/);
  });

  it('honors nested .gitignore with negation and never follows links', async () => {
    writeFileSync(join(dir, '.gitignore'), '*.log\nbuild/\n');
    writeFileSync(join(dir, 'keep.txt'), 'lighthouse beam\n');
    writeFileSync(join(dir, 'skip.log'), 'xyzzy should stay out\n');
    mkdirSync(join(dir, 'sub'), { recursive: true });
    writeFileSync(join(dir, 'sub', '.gitignore'), '!keep.log\n');
    writeFileSync(join(dir, 'sub', 'keep.log'), 'rescued entry\n');
    writeFileSync(join(dir, 'sub', 'drop.log'), 'dropped entry\n');
    mkdirSync(join(dir, 'build'), { recursive: true });
    writeFileSync(join(dir, 'build', 'out.txt'), 'build artifact\n');
    symlinkSync(join(dir, 'keep.txt'), join(dir, 'link.txt'));

    const kb = new Knowledge(db as KnowledgeDatabase);
    const src = await kb.add(dir);
    assert.equal(kb.search('lighthouse', src.id).length, 1);
    assert.equal(kb.search('xyzzy', src.id).length, 0);
    const rescued = kb.search('rescued', src.id);
    assert.equal(rescued.length, 1);
    assert.equal(rescued[0]?.path, 'sub/keep.log');
    assert.equal(kb.search('dropped', src.id).length, 0);
    assert.equal(kb.search('artifact', src.id).length, 0);

    const detail = kb.sourceDetail(src.id);
    const skippedPaths = detail.skipped.map((s) => s.path);
    for (const hidden of ['skip.log', 'sub/drop.log', 'build/out.txt']) {
      assert.ok(!skippedPaths.includes(hidden), `ignored path revealed: ${hidden}`);
    }
    assert.ok(
      skippedPaths.includes('build'),
      'built-in build-output ignore still applies before gitignore',
    );
    assert.ok(detail.ignoredCount >= 2, `expected ignored count, got ${detail.ignoredCount}`);
    const link = detail.skipped.find((s) => s.path === 'link.txt');
    assert.equal(link?.reason, 'symlink-not-followed');
  });

  it('honors .gitignore via git ls-files inside a work tree', async (t) => {
    if (!gitOk()) {
      t.skip('git unavailable');
      return;
    }
    execFileSync('git', ['init', '-q'], { cwd: dir, stdio: 'ignore' });
    writeFileSync(join(dir, '.gitignore'), '*.log\n');
    writeFileSync(join(dir, 'keep.txt'), 'lighthouse beam\n');
    writeFileSync(join(dir, 'skip.log'), 'xyzzy should stay out\n');

    const kb = new Knowledge(db as KnowledgeDatabase);
    const src = await kb.add(dir);
    assert.equal(kb.search('lighthouse', src.id).length, 1);
    assert.equal(kb.search('xyzzy', src.id).length, 0);
    const detail = kb.sourceDetail(src.id);
    assert.ok(!detail.skipped.map((s) => s.path).includes('skip.log'));
    assert.ok(detail.ignoredCount >= 1);
  });

  it('refreshes changed files instead of citing stale content', async () => {
    writeFileSync(join(dir, 'doc.txt'), 'alpha version notes\n');
    const kb = new Knowledge(db as KnowledgeDatabase);
    const src = await kb.add(dir);
    assert.equal(kb.search('alpha', src.id).length, 1);

    writeFileSync(join(dir, 'doc.txt'), 'beta version notes\n');
    const hits = kb.search('beta', src.id);
    assert.equal(hits.length, 1);
    assert.ok(hits[0]?.text.includes('beta'));
    assert.equal(kb.search('alpha', src.id).length, 0);

    unlinkSync(join(dir, 'doc.txt'));
    assert.equal(kb.search('beta', src.id).length, 0);
  });

  it('skip-stale drops changed files without reindexing', async () => {
    writeFileSync(join(dir, 'doc.txt'), 'alpha notes\n');
    const kb = new Knowledge(db as KnowledgeDatabase);
    const src = await kb.add(dir);
    assert.equal(kb.search('alpha', src.id).length, 1);

    writeFileSync(join(dir, 'doc.txt'), 'gamma notes\n');
    const staleOpts = { freshness: 'skip-stale' as const };
    assert.equal(kb.search('gamma', src.id, undefined, staleOpts).length, 0);
    assert.equal(kb.search('alpha', src.id, undefined, staleOpts).length, 0);
    assert.equal(kb.search('gamma', src.id).length, 1);
  });
});

describe('safe repo tools: patch + receipt scenario', () => {
  let dir = '';

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'tools-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('reads, searches, patches with receipt, reconciles; conflicts write nothing', () => {
    const scope = createScope(dir);
    writeFileSync(join(dir, 'app.ts'), 'export const v = 1;\n');

    const read = scope.readFile('app.ts');
    assert.equal(read.totalLines, 2);
    assert.equal(read.truncated, false);
    assert.match(read.hash, /^[0-9a-f]{64}$/);
    assert.throws(() => scope.readFile('../escape.ts'), /granted root|BAD_PATH|PATH_ESCAPE/);

    const found = scope.searchText('const v');
    assert.equal(found.matches.length, 1);
    assert.deepEqual(found.matches[0], {
      path: 'app.ts',
      line: 1,
      text: 'export const v = 1;',
    });

    const intent = scope.planPatch('.', [
      { path: 'app.ts', kind: 'write', content: 'export const v = 2;\n', expectedHash: read.hash },
      { path: 'new.txt', kind: 'write', content: 'hello\n', expectedHash: 'absent' },
    ]);
    const receiptsDir = join(dir, 'receipts');
    writeReceipt(receiptsDir, intent);
    assert.equal(reconcileReceipt(intent).status, 'unknown');

    const receipt = scope.applyPatch(intent, { receiptsDir });
    assert.equal(receipt.status, 'completed');
    assert.equal(receipt.outputs.length, 2);
    assert.equal(reconcileReceipt(receipt).status, 'applied');
    assert.deepEqual(readReceipt(receiptsDir, receipt.operationId), receipt);

    // Stale precondition: someone changed the file after the intent.
    const stale = scope.planPatch('.', [
      { path: 'app.ts', kind: 'write', content: 'export const v = 3;\n', expectedHash: read.hash },
    ]);
    assert.throws(() => scope.applyPatch(stale), PatchConflictError);
    assert.equal(scope.readFile('app.ts').text, 'export const v = 2;\n');
  });

  it('creates an isolated worktree and reports bounded git state', async (t) => {
    if (!gitOk()) {
      t.skip('git unavailable');
      return;
    }
    execFileSync('git', ['init', '-b', 'main', 'repo'], { cwd: dir, stdio: 'ignore' });
    const repo = join(dir, 'repo');
    execFileSync('git', ['config', 'user.email', 't@t'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 't'], { cwd: repo, stdio: 'ignore' });
    writeFileSync(join(repo, 'a.txt'), 'one\n');
    execFileSync('git', ['add', '.'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: repo, stdio: 'ignore' });

    const subfolder = join(repo, 'docs');
    mkdirSync(subfolder);
    const docsOnly = createScope(subfolder);
    assert.throws(() => docsOnly.createWorktree('.', 'HEAD', 'nested'), { code: 'NOT_REPO_ROOT' });
    assert.deepEqual(docsOnly.listFiles().entries, []);

    const scope = createScope(dir);
    const wt = scope.createWorktree('repo', 'main', 'wt-1');
    assert.ok(wt.path.includes('.workbench-worktrees'));
    assert.match(wt.base, /^[0-9a-f]{40}$/);

    const wtScope = createScope(wt.path);
    const before = wtScope.gitStatus('.');
    assert.equal(before.clean, true);

    const aHash = wtScope.readFile('a.txt').hash;
    const intent = wtScope.planPatch('.', [
      { path: 'a.txt', kind: 'write', content: 'one+more\n', expectedHash: aHash },
      { path: 'b.txt', kind: 'write', content: 'two\n', expectedHash: 'absent' },
    ]);
    const receipt = wtScope.applyPatch(intent);
    assert.equal(reconcileReceipt(receipt).status, 'applied');

    const after = wtScope.gitStatus('.');
    assert.equal(after.clean, false);
    assert.ok(after.untracked.includes('b.txt'));
    const diff = wtScope.gitDiff('.');
    assert.ok(diff.diff.includes('one+more'));
    assert.ok(diff.stat.includes('a.txt'));
  });
});

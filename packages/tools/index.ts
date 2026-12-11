/**
 * Scoped repository tools for the coordinator (design sections 12.5, 12.6, 13.2).
 *
 * The model never executes anything here: it proposes typed tool calls and
 * the coordinator executes them through {@link createScope}, which confines
 * every path to one granted root. There is deliberately NO shell/command
 * runner and NO network access in this library — arbitrary project commands
 * require the coordinator's separately approved execution profile (12.7),
 * and downloads never receive task content.
 *
 * Coverage:
 * - bounded read/search/list with truncation indicators (12.5);
 * - git status/diff with bounded output (12.6);
 * - isolated `git worktree` creation from an explicitly selected base (12.6);
 * - preconditioned structured patch: intent recorded before execution,
 *   all preconditions verified before any write, durable receipt after
 *   (13.2), plus `reconcileReceipt()` so a crash/retry never silently
 *   double-applies an uncertain mutation.
 *
 * All git/process access uses argv arrays (execFileSync, no shell).
 */

import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
  renameSync,
} from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';

/** Tool description contract versioned for the model's parser (12.5). */
export const TOOLS_VERSION = '1.0.0';

export const LIMITS = {
  READ_MAX_BYTES: 64 * 1024,
  READ_MAX_LINES: 200,
  READ_HARD_MAX_BYTES: 1024 * 1024,
  SEARCH_MAX_MATCHES: 100,
  SEARCH_MAX_FILE_BYTES: 256 * 1024,
  SEARCH_MAX_FILES: 5000,
  LIST_MAX_ENTRIES: 2000,
  PATTERN_MAX_CHARS: 300,
  DIFF_MAX_BYTES: 256 * 1024,
  STATUS_MAX_ENTRIES: 500,
  EDIT_MAX_BYTES: 256 * 1024,
  EDITS_PER_PATCH: 100,
  GIT_TIMEOUT_MS: 15000,
  WORKTREE_NAME_PATTERN: /^[A-Za-z0-9][A-Za-z0-9-_]{0,63}$/,
} as const;

export class ToolError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'ToolError';
    this.code = code;
  }
}

export class PatchConflictError extends ToolError {
  readonly conflicts: { path: string; expected: string; actual: string }[];
  constructor(conflicts: { path: string; expected: string; actual: string }[]) {
    super(
      'PATCH_CONFLICT',
      `patch preconditions failed for ${conflicts.length} file(s); nothing was written`,
    );
    this.name = 'PatchConflictError';
    this.conflicts = conflicts;
  }
}

export function sha256Hex(data: string | Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

function toPosix(p: string): string {
  return p.split(sep).join('/');
}

/** Canonicalize a granted root once; every scope call re-checks containment. */
export function canonicalRoot(rootPath: string): string {
  const abs = resolve(rootPath);
  let real: string;
  try {
    real = realpathSync(abs);
  } catch {
    throw new ToolError('UNKNOWN_ROOT', `workspace root not found: ${rootPath}`);
  }
  if (!statSync(real).isDirectory()) {
    throw new ToolError('UNKNOWN_ROOT', `workspace root is not a directory: ${rootPath}`);
  }
  return real;
}

/**
 * Resolve a coordinator-supplied relative path inside a granted root.
 * Absolute paths are rejected; existing symlinks must resolve inside the
 * root; missing files are checked lexically (creation targets stay inside).
 */
export function resolveWithin(rootReal: string, rel: string): string {
  if (typeof rel !== 'string' || rel.length === 0 || rel.length > 1024) {
    throw new ToolError('BAD_PATH', 'path must be a non-empty string under 1024 characters');
  }
  if (rel.includes('\0')) throw new ToolError('BAD_PATH', 'path contains a NUL byte');
  // `resolve` handles `..` lexically; absolute `rel` is rejected below.
  const joined = resolve(rootReal, rel);
  if (/^[A-Za-z]:[\\/]/.test(rel) || rel.startsWith('/')) {
    throw new ToolError('BAD_PATH', `absolute paths are not accepted: ${rel}`);
  }
  if (joined !== rootReal && !joined.startsWith(rootReal + sep)) {
    throw new ToolError('PATH_ESCAPE', `path escapes the granted root: ${rel}`);
  }
  const parts = relative(rootReal, joined).split(sep).filter(Boolean);
  let cursor = rootReal;
  for (const part of parts) {
    if (/^(?:\.git|\.hg|\.svn|\.env(?:\..*)?|\.ssh|\.aws|\.npmrc)$/i.test(part)) throw new ToolError('PROTECTED_PATH', 'Protected workspace path.');
    cursor = join(cursor, part);
    const info = lstatSync(cursor, { throwIfNoEntry: false });
    if (info?.isSymbolicLink()) throw new ToolError('PATH_ESCAPE', 'Symlink traversal is disabled.');
  }
  return joined;
}

function runGit(args: string[], cwd: string): string {
  try {
    return execFileSync('/usr/bin/git', ['-c','core.hooksPath=/dev/null','-c','core.fsmonitor=false',...args], {
      env:{PATH:'/usr/bin:/bin',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',GIT_TERMINAL_PROMPT:'0'},
      cwd,
      timeout: LIMITS.GIT_TIMEOUT_MS,
      maxBuffer: 4 * 1024 * 1024,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (err) {
    const e = err as { stderr?: unknown; message?: string };
    const tail = String(e.stderr ?? e.message ?? err).slice(-500);
    throw new ToolError('GIT_FAILED', `git ${args[0] ?? ''} failed: ${tail}`);
  }
}

/** Current HEAD commit, or null when `dir` is not inside a git work tree. */
export function gitHead(dir: string): string | null {
  try {
    return runGit(['rev-parse', 'HEAD'], dir).trim() || null;
  } catch {
    return null;
  }
}

export interface ReadFileResult {
  path: string;
  text: string;
  offset: number;
  totalLines: number;
  truncated: boolean;
  hash: string;
}

export interface TextMatch {
  path: string;
  line: number;
  text: string;
}

export interface SearchTextResult {
  matches: TextMatch[];
  truncated: boolean;
  filesScanned: number;
  filesSkipped: number;
}

export interface FileEntry {
  path: string;
  size: number;
  mtimeMs: number;
}

export interface GitStatus {
  branch: string;
  head: string | null;
  clean: boolean;
  staged: string[];
  unstaged: string[];
  untracked: string[];
  truncated: boolean;
}

export interface GitDiff {
  head: string | null;
  stat: string;
  diff: string;
  truncated: boolean;
}

export interface WorktreeInfo {
  /** Absolute path of the new isolated worktree (inside the granted root). */
  path: string;
  base: string;
  head: string | null;
}

export interface PatchEdit {
  /** Path relative to the workdir. */
  path: string;
  kind: 'write' | 'delete';
  /** Required for `write`; must be a string (may be empty). */
  content?: string;
  /**
   * sha256 of the current file content, or the literal `'absent'` for a
   * file that must not exist. Omit to skip the precondition for that file.
   */
  expectedHash?: string;
}

interface PatchRecordBase {
  operationId: string;
  createdAt: string;
  /** Absolute workdir path. */
  workdir: string;
  baseCommit: string | null;
  inputs: { path: string; expectedHash: string | null }[];
  edits: PatchEdit[];
}

/** Intent record: written BEFORE any mutation (13.2). */
export interface PatchIntent extends PatchRecordBase {
  kind: 'patch-intent';
}

/** Durable receipt: intent + observed outcome, written AFTER execution. */
export interface PatchReceipt extends PatchRecordBase {
  kind: 'patch-receipt';
  status: 'completed';
  completedAt: string;
  outputs: { path: string; hash: string | 'absent' }[];
  headAfter: string | null;
}

export type ReceiptRecord = PatchIntent | PatchReceipt;

export type ReconcileStatus = 'applied' | 'not-applied' | 'diverged' | 'unknown';

export interface ReconcileResult {
  status: ReconcileStatus;
  detail: string;
}

function currentHash(abs: string): string | 'absent' {
  if (!existsSync(abs)) return 'absent';
  if (!statSync(abs).isFile()) throw new ToolError('BAD_TARGET', `not a regular file: ${abs}`);
  return sha256Hex(readFileSync(abs));
}

function ensureWorkdir(scopeRoot: string, workdirRel: string): { abs: string; rel: string } {
  const abs = resolveWithin(scopeRoot, workdirRel);
  if (!existsSync(abs) || !statSync(abs).isDirectory()) {
    throw new ToolError('BAD_WORKDIR', `workdir is not a directory: ${workdirRel}`);
  }
  const rel = toPosix(relative(scopeRoot, abs)) || '.';
  return { abs, rel };
}

export interface Scope {
  readonly root: string;
  readFile(rel: string, opts?: { offset?: number; limit?: number }): ReadFileResult;
  listFiles(opts?: { prefix?: string; limit?: number }): { entries: FileEntry[]; truncated: boolean };
  searchText(
    pattern: string,
    opts?: { literal?: boolean; maxMatches?: number; prefix?: string },
  ): SearchTextResult;
  gitStatus(workdirRel?: string): GitStatus;
  gitDiff(workdirRel?: string, opts?: { ref?: string; paths?: string[] }): GitDiff;
  createWorktree(repoRel: string, base: string, name: string): WorktreeInfo;
  /** Record intent (persist with writeReceipt) before mutating. */
  planPatch(
    workdirRel: string,
    edits: PatchEdit[],
    opts?: { baseCommit?: string | null; operationId?: string },
  ): PatchIntent;
  /** Verify every precondition, then apply atomically-or-nothing per intent. */
  applyPatch(intent: PatchIntent, opts?: { receiptsDir?: string }): PatchReceipt;
}

/**
 * Bind every repository tool to one granted root. Paths are always
 * coordinator-supplied relative paths; nothing here reads host config.
 */
export function createScope(rootPath: string): Scope {
  const root = canonicalRoot(rootPath);

  function readFile(rel: string, opts?: { offset?: number; limit?: number }): ReadFileResult {
    const abs = resolveWithin(root, rel);
    if (!existsSync(abs)) throw new ToolError('NOT_FOUND', `file not found: ${rel}`);
    const st = statSync(abs);
    if (!st.isFile()) throw new ToolError('BAD_TARGET', `not a regular file: ${rel}`);
    if (st.size > LIMITS.READ_HARD_MAX_BYTES) {
      throw new ToolError(
        'TOO_LARGE',
        `file exceeds ${LIMITS.READ_HARD_MAX_BYTES} bytes: ${rel} (${st.size}); ` +
          `use gitDiff --stat or searchText for a bounded view`,
      );
    }
    const buf = readFileSync(abs);
    if (buf.subarray(0, 8192).includes(0)) {
      throw new ToolError('BINARY', `binary file is not readable as text: ${rel}`);
    }
    const text = buf.toString('utf8');
    const lines = text.split(/\r?\n/);
    const offset = Math.max(1, opts?.offset ?? 1);
    const limit = Math.max(1, Math.min(opts?.limit ?? LIMITS.READ_MAX_LINES, LIMITS.READ_MAX_LINES));
    const slice = lines.slice(offset - 1, offset - 1 + limit);
    let out = slice.join('\n');
    let truncated = offset - 1 + limit < lines.length;
    if (Buffer.byteLength(out, 'utf8') > LIMITS.READ_MAX_BYTES) {
      let cut = out.slice(0, LIMITS.READ_MAX_BYTES);
      cut = cut.slice(0, cut.lastIndexOf('\n') > 0 ? cut.lastIndexOf('\n') : cut.length);
      out = cut;
      truncated = true;
    }
    return {
      path: toPosix(relative(root, abs)) || basename(abs),
      text: out,
      offset,
      totalLines: lines.length,
      truncated,
      hash: sha256Hex(buf),
    };
  }

  function walkFiles(prefixAbs: string): { abs: string[]; skippedDirs: number } {
    const out: string[] = [];
    const stack = [prefixAbs];
    while (stack.length > 0) {
      const dir = stack.pop() as string;
      let entries;
      try {
        entries = readdirSync(dir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const e of entries) {
        const full = join(dir, e.name);
        if (e.isDirectory()) {
          if (e.name.startsWith('.') || e.name === 'node_modules') continue;
          stack.push(full);
        } else if (e.isFile() && !e.isSymbolicLink()) {
          out.push(full);
        }
      }
    }
    return { abs: out, skippedDirs: 0 };
  }

  function listFiles(opts?: { prefix?: string; limit?: number }): {
    entries: FileEntry[];
    truncated: boolean;
  } {
    const base = opts?.prefix ? resolveWithin(root, opts.prefix) : root;
    if (!existsSync(base) || !statSync(base).isDirectory()) {
      throw new ToolError('BAD_TARGET', `list prefix is not a directory: ${opts?.prefix}`);
    }
    const limit = Math.max(1, Math.min(opts?.limit ?? LIMITS.LIST_MAX_ENTRIES, LIMITS.LIST_MAX_ENTRIES));
    const { abs } = walkFiles(realpathSync(base));
    abs.sort();
    const truncated = abs.length > limit;
    return {
      entries: abs.slice(0, limit).map((f) => {
        const st = statSync(f);
        return { path: toPosix(relative(root, f)), size: st.size, mtimeMs: st.mtimeMs };
      }),
      truncated,
    };
  }

  function searchText(
    pattern: string,
    opts?: { literal?: boolean; maxMatches?: number; prefix?: string },
  ): SearchTextResult {
    if (typeof pattern !== 'string' || pattern.length === 0) {
      throw new ToolError('BAD_PATTERN', 'search pattern must be a non-empty string');
    }
    if (pattern.length > LIMITS.PATTERN_MAX_CHARS) {
      throw new ToolError('BAD_PATTERN', `pattern exceeds ${LIMITS.PATTERN_MAX_CHARS} characters`);
    }
    const literal = opts?.literal ?? true;
    let re: RegExp | null = null;
    if (!literal) {
      try {
        re = new RegExp(pattern);
      } catch {
        throw new ToolError('BAD_PATTERN', `invalid regular expression: ${pattern}`);
      }
    }
    const maxMatches = Math.max(
      1,
      Math.min(opts?.maxMatches ?? LIMITS.SEARCH_MAX_MATCHES, LIMITS.SEARCH_MAX_MATCHES),
    );
    const base = opts?.prefix ? resolveWithin(root, opts.prefix) : root;
    if (!existsSync(base) || !statSync(base).isDirectory()) {
      throw new ToolError('BAD_TARGET', `search prefix is not a directory: ${opts?.prefix}`);
    }
    const { abs } = walkFiles(realpathSync(base));
    abs.sort();
    const matches: TextMatch[] = [];
    let filesScanned = 0;
    let filesSkipped = 0;
    let truncated = false;
    for (const f of abs) {
      if (filesScanned >= LIMITS.SEARCH_MAX_FILES || matches.length >= maxMatches) {
        truncated = true;
        break;
      }
      const st = statSync(f);
      if (st.size > LIMITS.SEARCH_MAX_FILE_BYTES) {
        filesSkipped += 1;
        continue;
      }
      const buf = readFileSync(f);
      if (buf.subarray(0, 8192).includes(0)) {
        filesSkipped += 1;
        continue;
      }
      filesScanned += 1;
      const lines = buf.toString('utf8').split(/\r?\n/);
      const rel = toPosix(relative(root, f));
      for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i] as string;
        const hit = literal ? line.includes(pattern) : (re as RegExp).test(line);
        if (hit) {
          matches.push({
            path: rel,
            line: i + 1,
            text:
              line.length > LIMITS.READ_MAX_BYTES
                ? `${line.slice(0, LIMITS.READ_MAX_BYTES)}…[truncated]`
                : line,
          });
          if (matches.length >= maxMatches) {
            truncated = true;
            break;
          }
        }
      }
    }
    return { matches, truncated, filesScanned, filesSkipped };
  }

  function gitStatus(workdirRel = '.'): GitStatus {
    const { abs } = ensureWorkdir(root, workdirRel);
    try {
      runGit(['rev-parse', '--show-toplevel'], abs);
    } catch {
      throw new ToolError('NOT_A_REPO', `not inside a git repository: ${workdirRel}`);
    }
    const branch = runGit(['rev-parse', '--abbrev-ref', 'HEAD'], abs).trim();
    const head = gitHead(abs);
    const porcelain = runGit(['status', '--porcelain=v1', '-b'], abs);
    const staged: string[] = [];
    const unstaged: string[] = [];
    const untracked: string[] = [];
    for (const line of porcelain.split('\n').slice(1)) {
      if (!line) continue;
      const x = line[0];
      const y = line[1];
      const p = line.slice(3).trim();
      if (x === '?' && y === '?') untracked.push(p);
      else {
        if (x !== ' ' && x !== undefined) staged.push(p);
        if (y !== ' ' && y !== undefined) unstaged.push(p);
      }
    }
    const total = staged.length + unstaged.length + untracked.length;
    const truncated = total > LIMITS.STATUS_MAX_ENTRIES;
    return {
      branch,
      head,
      clean: total === 0,
      staged: staged.slice(0, LIMITS.STATUS_MAX_ENTRIES),
      unstaged: unstaged.slice(0, LIMITS.STATUS_MAX_ENTRIES),
      untracked: untracked.slice(0, LIMITS.STATUS_MAX_ENTRIES),
      truncated,
    };
  }

  function gitDiff(workdirRel = '.', opts?: { ref?: string; paths?: string[] }): GitDiff {
    const { abs } = ensureWorkdir(root, workdirRel);
    const base = ['diff'];
    if (opts?.ref) {
      if (!/^[A-Za-z0-9][A-Za-z0-9._\-/]{0,127}$/.test(opts.ref)) {
        throw new ToolError('BAD_REF', `unsafe git ref: ${opts.ref}`);
      }
      base.push(opts.ref);
    }
    const paths = (opts?.paths ?? []).map((p) => resolveWithin(root, p));
    const stat = runGit([...base, '--stat', '--', ...paths], abs);
    let diff = runGit([...base, '--', ...paths], abs);
    const head = gitHead(abs);
    let truncated = false;
    if (Buffer.byteLength(diff, 'utf8') > LIMITS.DIFF_MAX_BYTES) {
      diff = `${diff.slice(0, LIMITS.DIFF_MAX_BYTES)}\n…[truncated at ${LIMITS.DIFF_MAX_BYTES} bytes]`;
      truncated = true;
    }
    return { head, stat, diff, truncated };
  }

  function createWorktree(repoRel: string, base: string, name: string): WorktreeInfo {
    if (!LIMITS.WORKTREE_NAME_PATTERN.test(name)) {
      throw new ToolError(
        'BAD_NAME',
        'worktree name must match [A-Za-z0-9][A-Za-z0-9-_]{0,63}',
      );
    }
    if (typeof base !== 'string' || base.length === 0 || base.length > 128) {
      throw new ToolError('BAD_REF', 'an explicit base commit/branch is required');
    }
    const { abs: repoAbs } = ensureWorkdir(root, repoRel);
    let top: string;
    try {
      top = realpathSync(runGit(['rev-parse', '--show-toplevel'], repoAbs).replace(/\n$/, ''));
    } catch {
      throw new ToolError('NOT_A_REPO', 'Select a Git repository root for a code task. Use a folder question for other directories.');
    }
    // Git discovers ancestor repositories even when only a subfolder was granted.
    if (top !== repoAbs) {
      throw new ToolError('NOT_REPO_ROOT', 'Code tasks require the repository root. Add and select it explicitly, or ask a question about this folder.');
    }
    let resolvedBase: string;
    try {
      resolvedBase = runGit(['rev-parse', '--verify', `${base}^{commit}`], repoAbs).trim();
    } catch {
      throw new ToolError('BAD_REF', `base does not resolve to a commit: ${base}`);
    }
    const dest = resolveWithin(root, join('.workbench-worktrees', name));
    if (existsSync(dest)) {
      throw new ToolError('EXISTS', `worktree destination already exists: ${dest}`);
    }
    mkdirSync(dirname(dest), { recursive: true });
    runGit(['worktree', 'add', '--detach', dest, resolvedBase], repoAbs);
    return { path: dest, base: resolvedBase, head: gitHead(dest) };
  }

  function planPatch(
    workdirRel: string,
    edits: PatchEdit[],
    opts?: { baseCommit?: string | null; operationId?: string },
  ): PatchIntent {
    const { abs: workdir } = ensureWorkdir(root, workdirRel);
    if (!Array.isArray(edits) || edits.length === 0) {
      throw new ToolError('BAD_PATCH', 'patch must contain at least one edit');
    }
    if (edits.length > LIMITS.EDITS_PER_PATCH) {
      throw new ToolError('BAD_PATCH', `patch exceeds ${LIMITS.EDITS_PER_PATCH} edits`);
    }
    const operationId = opts?.operationId ?? randomUUID();
    if (!/^[A-Za-z0-9-]{1,64}$/.test(operationId)) {
      throw new ToolError('BAD_ID', 'operationId must match [A-Za-z0-9-]{1,64}');
    }
    const baseCommit = opts?.baseCommit ?? gitHead(workdir);
    const seen = new Set<string>();
    const inputs: PatchIntent['inputs'] = [];
    const normEdits: PatchEdit[] = [];
    for (const e of edits) {
      if (!e || typeof e.path !== 'string') throw new ToolError('BAD_PATCH', 'edit needs a path');
      const abs = resolveWithin(root, toPosix(relative(root, resolve(workdir, e.path))));
      const rel = toPosix(relative(workdir, abs));
      if (rel.startsWith('..') || rel.length === 0) {
        throw new ToolError('PATH_ESCAPE', `edit escapes the workdir: ${e.path}`);
      }
      if (seen.has(rel)) throw new ToolError('BAD_PATCH', `duplicate edit for: ${rel}`);
      seen.add(rel);
      if (e.kind !== 'write' && e.kind !== 'delete') {
        throw new ToolError('BAD_PATCH', `unknown edit kind for ${rel}`);
      }
      if (e.kind === 'write') {
        if (typeof e.content !== 'string') {
          throw new ToolError('BAD_PATCH', `write edit needs string content: ${rel}`);
        }
        if (Buffer.byteLength(e.content, 'utf8') > LIMITS.EDIT_MAX_BYTES) {
          throw new ToolError('TOO_LARGE', `edit content exceeds budget: ${rel}`);
        }
      }
      const expected = e.expectedHash ?? null;
      if (expected !== null && expected !== 'absent' && !/^[0-9a-f]{64}$/.test(expected)) {
        throw new ToolError('BAD_PATCH', `expectedHash must be sha256 hex or 'absent': ${rel}`);
      }
      // Pin the live hash when the caller omits it, so apply/reconcile
      // enforce the world as observed at intent time.
      const pinned = expected ?? currentHash(abs);
      inputs.push({ path: rel, expectedHash: pinned });
      normEdits.push({
        path: rel,
        kind: e.kind,
        content: e.content,
        expectedHash: expected ?? undefined,
      });
    }
    return {
      kind: 'patch-intent',
      operationId,
      createdAt: new Date().toISOString(),
      workdir,
      baseCommit,
      inputs,
      edits: normEdits,
    };
  }

  function applyPatch(intent: PatchIntent, opts?: { receiptsDir?: string }): PatchReceipt {
    if (!intent || intent.kind !== 'patch-intent') {
      throw new ToolError('BAD_INTENT', 'applyPatch requires a patch-intent from planPatch');
    }
    if (!intent.workdir.startsWith(root + sep) && intent.workdir !== root) {
      throw new ToolError('PATH_ESCAPE', 'intent workdir is outside this scope');
    }
    if (!existsSync(intent.workdir) || !statSync(intent.workdir).isDirectory()) {
      throw new ToolError('BAD_WORKDIR', 'intent workdir no longer exists');
    }
    if (intent.baseCommit) {
      const current = gitHead(intent.workdir);
      if (current !== intent.baseCommit) {
        throw new PatchConflictError([
          { path: '<HEAD>', expected: intent.baseCommit, actual: current ?? 'no-git-repo' },
        ]);
      }
    }
    const conflicts: { path: string; expected: string; actual: string }[] = [];
    for (const e of intent.edits) {
      const abs = resolveWithin(intent.workdir, e.path);
      const actual = currentHash(abs);
      const expected = e.expectedHash ?? (intent.inputs.find((i) => i.path === e.path)?.expectedHash ?? null);
      if (expected !== null && expected !== undefined && actual !== expected) {
        conflicts.push({ path: e.path, expected, actual: String(actual) });
      }
    }
    if (conflicts.length > 0) throw new PatchConflictError(conflicts);

    const outputs: PatchReceipt['outputs'] = [];
    for (const e of intent.edits) {
      const abs = resolveWithin(intent.workdir, e.path);
      if (e.kind === 'delete') {
        if (existsSync(abs)) rmSync(abs);
        outputs.push({ path: e.path, hash: 'absent' });
      } else {
        mkdirSync(dirname(abs), { recursive: true });
        const temp = join(dirname(abs), '.workbench-' + randomUUID());
        writeFileSync(temp, e.content ?? '', {flag:'wx',mode:existsSync(abs)?statSync(abs).mode:0o644});
        renameSync(temp, abs);
        outputs.push({ path: e.path, hash: sha256Hex(e.content ?? '') });
      }
    }
    const receipt: PatchReceipt = {
      ...intent,
      kind: 'patch-receipt',
      status: 'completed',
      completedAt: new Date().toISOString(),
      outputs,
      headAfter: gitHead(intent.workdir),
    };
    if (opts?.receiptsDir) writeReceipt(opts.receiptsDir, receipt);
    return receipt;
  }

  return {
    root,
    readFile,
    listFiles,
    searchText,
    gitStatus,
    gitDiff,
    createWorktree,
    planPatch,
    applyPatch,
  };
}

/** Persist an intent or receipt durably (coordinator storage). */
export function writeReceipt(dir: string, record: ReceiptRecord): string {
  if (!/^[A-Za-z0-9-]{1,64}$/.test(record.operationId)) {
    throw new ToolError('BAD_ID', 'operationId must match [A-Za-z0-9-]{1,64}');
  }
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${record.operationId}.json`);
  writeFileSync(file, JSON.stringify(record, null, 2), 'utf8');
  return file;
}

export function readReceipt(dir: string, operationId: string): ReceiptRecord {
  const file = resolve(dir, `${operationId}.json`);
  if (!file.startsWith(resolve(dir) + sep) && file !== resolve(dir, `${operationId}.json`)) {
    throw new ToolError('BAD_ID', 'invalid operationId');
  }
  if (!existsSync(file)) throw new ToolError('NOT_FOUND', `no receipt: ${operationId}`);
  return JSON.parse(readFileSync(file, 'utf8')) as ReceiptRecord;
}

/**
 * Reconcile a persisted intent/receipt against live filesystem state so a
 * retry after a crash never blindly repeats a mutation (13.2).
 */
export function reconcileReceipt(record: ReceiptRecord): ReconcileResult {
  if (!existsSync(record.workdir) || !statSync(record.workdir).isDirectory()) {
    return { status: 'unknown', detail: 'workdir is gone; outcome cannot be established' };
  }
  if (record.kind === 'patch-intent') {
    const current = record.edits.map((e) => {
      const abs = resolve(record.workdir, e.path);
      return { path: e.path, hash: safeHash(abs) };
    });
    const anyChanged = current.some(
      (c, i) =>
        c.hash !==
        (record.inputs[i] as { expectedHash: string | null } | undefined)?.expectedHash,
    );
    return {
      status: 'unknown',
      detail: anyChanged
        ? 'intent was recorded but completion is unobserved and files changed; inspect before retrying'
        : 'intent was recorded but never completed; preconditions still hold, safe to apply once',
    };
  }
  const results = record.outputs.map((o) => {
    const abs = resolve(record.workdir, o.path);
    return { path: o.path, expected: o.hash, actual: safeHash(abs) };
  });
  const matched = results.filter((r) => r.expected === r.actual).length;
  if (matched === results.length) {
    return { status: 'applied', detail: 'all output hashes match the receipt' };
  }
  const inputsHold = record.inputs.every((inp) => {
    const abs = resolve(record.workdir, inp.path);
    return safeHash(abs) === inp.expectedHash;
  });
  if (matched === 0 && inputsHold) {
    return { status: 'not-applied', detail: 'no output present and preconditions still hold' };
  }
  return {
    status: 'diverged',
    detail: `${matched}/${results.length} outputs match; inputs hold: ${inputsHold}`,
  };
}

function safeHash(abs: string): string | 'absent' {
  try {
    return currentHash(abs);
  } catch {
    return 'absent';
  }
}

/** Versioned tool catalogue for the coordinator/model parser (12.5). */
export interface ToolSpec {
  name: string;
  version: string;
  description: string;
  inputSchema: Record<string, unknown>;
  limits: Record<string, number | string>;
}

export const TOOL_SPECS: ToolSpec[] = [
  {
    name: 'repo.readFile',
    version: TOOLS_VERSION,
    description: 'Bounded text read of one file inside the granted root with hash and truncation flag.',
    inputSchema: {
      type: 'object',
      required: ['path'],
      properties: {
        path: { type: 'string', description: 'Relative path inside the granted root' },
        offset: { type: 'integer', minimum: 1, default: 1 },
        limit: { type: 'integer', minimum: 1, maximum: LIMITS.READ_MAX_LINES },
      },
    },
    limits: { maxBytes: LIMITS.READ_MAX_BYTES, maxLines: LIMITS.READ_MAX_LINES },
  },
  {
    name: 'repo.listFiles',
    version: TOOLS_VERSION,
    description: 'Bounded recursive file listing inside the granted root or prefix.',
    inputSchema: {
      type: 'object',
      properties: {
        prefix: { type: 'string' },
        limit: { type: 'integer', minimum: 1, maximum: LIMITS.LIST_MAX_ENTRIES },
      },
    },
    limits: { maxEntries: LIMITS.LIST_MAX_ENTRIES },
  },
  {
    name: 'repo.searchText',
    version: TOOLS_VERSION,
    description: 'Bounded literal (default) or regex line search with file/line anchors.',
    inputSchema: {
      type: 'object',
      required: ['pattern'],
      properties: {
        pattern: { type: 'string', maxLength: LIMITS.PATTERN_MAX_CHARS },
        literal: { type: 'boolean', default: true },
        maxMatches: { type: 'integer', minimum: 1, maximum: LIMITS.SEARCH_MAX_MATCHES },
        prefix: { type: 'string' },
      },
    },
    limits: { maxMatches: LIMITS.SEARCH_MAX_MATCHES, maxFiles: LIMITS.SEARCH_MAX_FILES },
  },
  {
    name: 'repo.gitStatus',
    version: TOOLS_VERSION,
    description: 'Bounded git status (branch, HEAD, staged/unstaged/untracked) for a workdir.',
    inputSchema: {
      type: 'object',
      properties: { workdir: { type: 'string', default: '.' } },
    },
    limits: { maxEntries: LIMITS.STATUS_MAX_ENTRIES },
  },
  {
    name: 'repo.gitDiff',
    version: TOOLS_VERSION,
    description: 'Bounded git diff plus --stat for a workdir; never returns unbounded output.',
    inputSchema: {
      type: 'object',
      properties: {
        workdir: { type: 'string', default: '.' },
        ref: { type: 'string' },
        paths: { type: 'array', items: { type: 'string' } },
      },
    },
    limits: { maxBytes: LIMITS.DIFF_MAX_BYTES },
  },
  {
    name: 'repo.createWorktree',
    version: TOOLS_VERSION,
    description:
      'Create an isolated detached git worktree under .workbench-worktrees/ from an explicit base commit/branch. Never touches a dirty checkout.',
    inputSchema: {
      type: 'object',
      required: ['repo', 'base', 'name'],
      properties: {
        repo: { type: 'string', description: 'Relative path of the repo checkout' },
        base: { type: 'string', description: 'Explicit base branch, tag, or commit' },
        name: { type: 'string', pattern: '^[A-Za-z0-9][A-Za-z0-9-_]{0,63}$' },
      },
    },
    limits: { timeoutMs: LIMITS.GIT_TIMEOUT_MS },
  },
  {
    name: 'repo.planPatch',
    version: TOOLS_VERSION,
    description:
      'Record a patch intent with live input hashes without writing. Persist the intent, then call repo.applyPatch exactly once.',
    inputSchema: {
      type: 'object',
      required: ['workdir', 'edits'],
      properties: {
        workdir: { type: 'string' },
        edits: {
          type: 'array',
          maxItems: LIMITS.EDITS_PER_PATCH,
          items: {
            type: 'object',
            required: ['path', 'kind'],
            properties: {
              path: { type: 'string' },
              kind: { enum: ['write', 'delete'] },
              content: { type: 'string', maxLength: LIMITS.EDIT_MAX_BYTES },
              expectedHash: { type: 'string', description: "sha256 hex or 'absent'" },
            },
          },
        },
        baseCommit: { type: 'string' },
        operationId: { type: 'string' },
      },
    },
    limits: { maxEdits: LIMITS.EDITS_PER_PATCH, maxEditBytes: LIMITS.EDIT_MAX_BYTES },
  },
  {
    name: 'repo.applyPatch',
    version: TOOLS_VERSION,
    description:
      'Verify every precondition (base commit + input hashes) and apply the intent, returning a durable receipt. Throws PatchConflictError with zero writes on mismatch; reconcile the persisted receipt before any retry.',
    inputSchema: {
      type: 'object',
      required: ['intent'],
      properties: { intent: { type: 'object', description: 'Intent from repo.planPatch' } },
    },
    limits: { atomicity: 'all-preconditions-first-then-write' },
  },
];

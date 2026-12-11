/**
 * Scoped local knowledge retrieval (design section 15).
 *
 * Coordinator-owned library: the caller constructs one {@link Knowledge} with
 * an open better-sqlite3 `Database` and grants explicit source roots via
 * `add()`. Nothing is scanned implicitly: only paths passed to `add()` are
 * indexed, and every indexed row carries a line anchor, a content hash, and
 * source identity so grounded answers can cite the exact version used.
 *
 * Retrieval is SQLite FTS5/BM25 over line-granularity chunks (lexical-only
 * mode; see LIMITS and README notes for the embedding upgrade path). The
 * model never touches this module directly: the coordinator calls `search()`
 * and validates citations against the returned rows.
 *
 * Safety rules applied during indexing:
 * - project ignore files: inside a git work tree the file list comes from
 *   `git ls-files --exclude-standard` (nested .gitignore files with `!`
 *   negations honored exactly, read-only plumbing with hooks disabled);
 *   non-git roots use a manual walker with built-in ignores plus stacked
 *   .gitignore parsing; ignored paths are counted, never stored or returned;
 * - hidden directories, build output, dependency caches, model-weight and
 *   binary extensions (see IGNORED_DIRS/IGNORED_EXTENSIONS);
 * - symlinks are never followed (the granted root itself is canonicalized
 *   with realpath, inner links are recorded as skipped);
 * - secret-suspect files (private keys, token files, high-confidence token
 *   patterns) are skipped, never indexed;
 * - explicit size limits (MAX_FILE_BYTES, MAX_FILES_PER_SOURCE,
 *   MAX_INDEXED_BYTES, MAX_LINE_CHARS); oversize items fail with an
 *   actionable error instead of silently disappearing.
 *
 * Freshness: `search()` defaults to re-indexing files that changed on disk
 * before answering, so citations never point at stale content
 * (`freshness: 'skip-stale'` drops those hits instead).
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, lstatSync, realpathSync, statSync } from 'node:fs';
import { extname, join, relative, resolve, sep } from 'node:path';

/**
 * Minimal structural surface of better-sqlite3 used here, so this library
 * needs no type-level dependency on the driver; the coordinator passes its
 * own `Database` instance, which satisfies this contract.
 */
export interface StatementLike {
  get(...params: unknown[]): unknown;
  all(...params: unknown[]): unknown[];
  run(...params: unknown[]): { changes: number; lastInsertRowid: number | bigint };
}

export interface KnowledgeDatabase {
  exec(sql: string): unknown;
  prepare(sql: string): StatementLike;
}

export const EXTRACTION_VERSION = 1;

/** Hard indexing budgets. Oversize input raises an actionable error. */
export const LIMITS = {
  MAX_FILE_BYTES: 512 * 1024,
  MAX_LINE_CHARS: 2000,
  MAX_FILES_PER_SOURCE: 20000,
  MAX_INDEXED_BYTES: 50 * 1024 * 1024,
  MAX_QUERY_CHARS: 500,
  MAX_QUERY_TERMS: 10,
  DEFAULT_SEARCH_LIMIT: 20,
  MAX_SEARCH_LIMIT: 50,
  GIT_TIMEOUT_MS: 15000,
  GITIGNORE_MAX_BYTES: 64 * 1024,
} as const;

const IGNORED_DIRS = new Set([
  '.git', '.hg', '.sl', '.svn',
  'node_modules', 'dist', 'build', 'out', 'target', '__pycache__',
  '.venv', 'venv', '.next', '.turbo', 'coverage', 'vendor', '.gradle',
]);

const IGNORED_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.ico', '.bmp', '.tiff',
  '.mp3', '.wav', '.ogg', '.flac', '.aac', '.mp4', '.mov', '.webm', '.mkv',
  '.zip', '.tar', '.gz', '.bz2', '.xz', '.7z', '.rar',
  '.pdf', '.docx', '.xlsx', '.pptx',
  '.bin', '.exe', '.dll', '.so', '.dylib', '.o', '.a', '.class', '.pyc', '.pyo',
  '.gguf', '.safetensors', '.pt', '.pth', '.onnx', '.h5', '.npy', '.npz',
  '.sqlite', '.db', '.onnx_data',
]);

const SECRET_FILENAMES = [
  /^\.env(\.|$)/i, /\.env$/i, /\.pem$/i, /\.key$/i, /\.(p12|pfx)$/i,
  /^id_(rsa|ed25519|dsa|ecdsa)/i, /^(credentials|secrets)[.-].*\.json$/i,
  /^\.npmrc$/i, /^\.pypirc$/i,
];

/** High-confidence token patterns only; generic `password=` text is kept. */
const SECRET_CONTENT = [
  /-----BEGIN (?:RSA |OPENSSH |EC |DSA )?PRIVATE KEY-----/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bghp_[A-Za-z0-9]{36}\b/,
  /\bxox[abps]-[A-Za-z0-9-]{10,}\b/,
];

export interface SourceInfo {
  id: string;
  /** Canonical (realpath) granted root. */
  path: string;
  files: number;
  /** ISO timestamp of the last successful index/reindex. */
  updated: string;
}

export interface SearchHit {
  /** Path relative to the source root, POSIX separators. */
  path: string;
  /** 1-based file line number (anchor for citations). */
  line: number;
  text: string;
  /** sha256(fileHash + line + text); identifies the exact indexed version. */
  hash: string;
}

export interface SourceDetail extends SourceInfo {
  extractionVersion: number;
  skipped: { path: string; reason: string }[];
  /**
   * Files excluded by project ignore files. Count only: ignored paths are
   * never stored or returned, so untracked ignored files are not revealed.
   */
  ignoredCount: number;
}

/** Search-time freshness policy for indexed files that changed on disk. */
export type FreshnessMode = 'refresh' | 'skip-stale';

export interface SearchOptions {
  /**
   * 'refresh' (default) re-indexes changed files before answering, so
   * citations never point at stale content. 'skip-stale' instead drops hits
   * from changed files without touching the index.
   */
  freshness?: FreshnessMode;
}

function sha256Hex(data: string | Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

function toPosix(p: string): string {
  return p.split(sep).join('/');
}

function buildMatchExpression(query: string): string | null {
  const terms = query
    .toLowerCase()
    .split(/[^\p{L}\p{N}_]+/u)
    .map((t) => t.trim())
    .filter((t) => t.length > 0)
    .slice(0, LIMITS.MAX_QUERY_TERMS);
  if (terms.length === 0) return null;
  return terms.map((t) => `"${t.replace(/"/g, '""')}"`).join(' AND ');
}

function escapeRegExpChar(ch: string): string {
  return ch.replace(/[.*+?^${}()|[\]\\]/, '\\$&');
}

/** Convert one gitignore glob body (no leading `!`, no trailing `/`) to regex source. */
function globToRegExpSource(glob: string): string {
  let out = '';
  let i = 0;
  while (i < glob.length) {
    if (glob.startsWith('**/', i)) {
      out += '(.*/)?';
      i += 3;
    } else if (glob.startsWith('**', i)) {
      out += '.*';
      i += 2;
    } else if (glob[i] === '*') {
      out += '[^/]*';
      i += 1;
    } else if (glob[i] === '?') {
      out += '[^/]';
      i += 1;
    } else if (glob[i] === '[') {
      const j = glob.indexOf(']', i + 1);
      if (j === -1) {
        out += '\\[';
        i += 1;
      } else {
        out += glob.slice(i, j + 1);
        i = j + 1;
      }
    } else {
      out += escapeRegExpChar(glob[i] as string);
      i += 1;
    }
  }
  return out;
}

interface IgnoreRule {
  negated: boolean;
  dirOnly: boolean;
  anchored: boolean;
  regex: RegExp;
}

/** Parse one .gitignore file into rules (supports `!` negation). */
type ParsedRule = Pick<IgnoreRule, 'negated' | 'dirOnly' | 'anchored'> & { body: string };
function parseGitignore(text: string): ParsedRule[] {
  const rules: ParsedRule[] = [];
  for (const rawLine of text.split('\n')) {
    let line = rawLine;
    if (line.endsWith('\r')) line = line.slice(0, -1);
    if (line === '' || line.startsWith('#')) continue;
    let negated = false;
    if (line.startsWith('!')) {
      negated = true;
      line = line.slice(1);
    } else if (line.startsWith('\\!') || line.startsWith('\\#')) {
      line = line.slice(1);
    }
    line = line.trimEnd();
    if (line === '' || line === '!') continue;
    let dirOnly = false;
    if (line.endsWith('/')) {
      dirOnly = true;
      line = line.slice(0, -1);
    }
    if (line === '' || line === '/') continue;
    let anchored = false;
    if (line.startsWith('/')) {
      anchored = true;
      line = line.slice(1);
    }
    if (line.includes('/')) anchored = true;
    rules.push({ negated, dirOnly, anchored, body: line });
  }
  return rules;
}

interface BoundRule extends IgnoreRule {
  /** Absolute POSIX path of the directory holding the .gitignore file. */
  base: string;
}

function compileRule(base: string, body: string, negated: boolean, dirOnly: boolean, anchored: boolean): BoundRule {
  const src = globToRegExpSource(body);
  const regex = anchored
    ? new RegExp(`^${src}${dirOnly ? '(/.*)?$' : '$'}`)
    : new RegExp(`^(.*/)?${src}${dirOnly ? '(/.*)?$' : '$'}`);
  return { negated, dirOnly, anchored, regex, base };
}

/**
 * True when `relPosix` (relative to the granted root) is excluded by the
 * stacked rules. Later/deeper rules win; a trailing `!` negation re-includes.
 * Files under an excluded directory stay excluded (pruned before matching).
 */
function isIgnored(rules: BoundRule[], relPosix: string): boolean {
  let excluded = false;
  for (const rule of rules) {
    const rel = relPosix.startsWith(`${rule.base}/`)
      ? relPosix.slice(rule.base.length + 1)
      : rule.base === ''
        ? relPosix
        : null;
    if (rel === null) continue;
    if (!rule.anchored) {
      const name = rel.slice(rel.lastIndexOf('/') + 1);
      const m = name.match(rule.regex);
      if (m && m[0] === name) excluded = !rule.negated;
      continue;
    }
    if (rule.regex.test(rel)) excluded = !rule.negated;
  }
  return excluded;
}

/** Scoped, side-effect-free git plumbing: no hooks, no locks, read-only. */
function gitTopLevel(dir: string): string | null {
  try {
    const r = spawnSync(
      'git',
      ['--no-optional-locks', '-c', 'core.hooksPath=/dev/null', 'rev-parse', '--show-toplevel'],
      {
        cwd: dir,
        encoding: 'utf8',
        timeout: LIMITS.GIT_TIMEOUT_MS,
        env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
      },
    );
    if (r.status !== 0) return null;
    const top = (r.stdout as string).trim();
    return top === '' ? null : top;
  } catch {
    return null;
  }
}

function gitLsFiles(top: string, args: string[]): string[] | null {
  try {
    const r = spawnSync(
      'git',
      ['--no-optional-locks', '-c', 'core.hooksPath=/dev/null', ...args],
      {
        cwd: top,
        encoding: 'utf8',
        timeout: LIMITS.GIT_TIMEOUT_MS,
        maxBuffer: 64 * 1024 * 1024,
        env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
      },
    );
    if (r.status !== 0) return null;
    return (r.stdout as string).split('\0').filter((s) => s.length > 0);
  } catch {
    return null;
  }
}

/**
 * Enumerate indexable files via git when the root is in a work tree, so
 * nested .gitignore files (including `!` negations), $GIT_DIR/info/exclude
 * and core.excludesFile are honored exactly. Returns null for non-git
 * roots or git failures (caller falls back to the manual walker).
 * Ignored untracked files are counted, never returned.
 */
function enumerateGitFiles(canonical: string): { files: string[]; ignoredCount: number } | null {
  const top = gitTopLevel(canonical);
  if (!top) return null;
  const rel = toPosix(relative(top, canonical));
  if (rel.startsWith('..')) return null;
  const prefix = rel === '' ? '.' : rel;
  const listed = gitLsFiles(top, [
    'ls-files',
    '-z',
    '--cached',
    '--others',
    '--exclude-standard',
    '--',
    prefix,
  ]);
  if (!listed) return null;
  const files: string[] = [];
  for (const p of listed) {
    const abs = join(top, p);
    const r = toPosix(relative(canonical, abs));
    if (r !== '' && !r.startsWith('..')) files.push(r);
  }
  const ignored =
    gitLsFiles(top, ['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--', prefix]) ??
    [];
  return { files, ignoredCount: ignored.filter((p) => p !== prefix).length };
}

export class Knowledge {
  private readonly db: KnowledgeDatabase;

  constructor(db: KnowledgeDatabase, private readonly onSourceRemoved?: () => void) {
    this.db = db;
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS sources (
        id TEXT PRIMARY KEY,
        path TEXT NOT NULL UNIQUE,
        files INTEGER NOT NULL DEFAULT 0,
        updated TEXT NOT NULL,
        extractionVersion INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS indexed_files (
        sourceId TEXT NOT NULL,
        path TEXT NOT NULL,
        fileHash TEXT NOT NULL,
        mtimeMs REAL NOT NULL,
        size INTEGER NOT NULL,
        PRIMARY KEY (sourceId, path)
      );
      CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(
        text,
        sourceId UNINDEXED,
        path UNINDEXED,
        line UNINDEXED,
        hash UNINDEXED,
        tokenize = 'porter'
      );
    `);
  }

  /** Synchronous snapshot of granted sources. */
  list(): SourceInfo[] {
    const rows = this.db
      .prepare('SELECT id, path, files, updated FROM sources ORDER BY path ASC')
      .all() as SourceInfo[];
    return rows.map((r) => ({ id: r.id, path: r.path, files: r.files, updated: r.updated }));
  }

  /** Canonical granted root for a source id; throws on unknown ids. */
  getRoot(id: string): string {
    const row = this.db
      .prepare('SELECT path FROM sources WHERE id = ?')
      .get(id) as { path: string } | undefined;
    if (!row) throw new Error(`unknown knowledge source: ${id}`);
    return row.path;
  }

  /**
   * Grant (or reindex) a source root. Re-scans the tree: changed files are
   * re-chunked, deleted files drop their chunks, unchanged files are
   * skipped by content hash. File enumeration honors project ignore files
   * (`git ls-files` in work trees, stacked .gitignore parsing otherwise).
   * Never follows symlinks.
   */
  async add(rootPath: string): Promise<SourceInfo> {
    const abs = resolve(rootPath);
    let canonical: string;
    try {
      canonical = realpathSync(abs);
    } catch {
      throw new Error(`knowledge source not found: ${rootPath}`);
    }
    let st: ReturnType<typeof statSync>;
    try {
      st = statSync(canonical);
    } catch {
      throw new Error(`knowledge source not accessible: ${rootPath}`);
    }
    if (!st.isDirectory()) throw new Error(`knowledge source is not a directory: ${rootPath}`);

    const id = `src_${sha256Hex(canonical).slice(0, 16)}`;
    const now = new Date().toISOString();
    const skipped: { path: string; reason: string }[] = [];
    const priv = this as {
      lastSkipped?: Map<string, { path: string; reason: string }[]>;
      lastIgnored?: Map<string, number>;
    };
    priv.lastSkipped ??= new Map();
    priv.lastIgnored ??= new Map();

    const existing = this.db
      .prepare('SELECT extractionVersion FROM sources WHERE id = ?')
      .get(id) as { extractionVersion: number } | undefined;

    this.db.exec('BEGIN IMMEDIATE');
    let files = 0;
    let updated = now;
    let ignoredCount = 0;
    try {
      if (!existing) {
        this.db
          .prepare(
            'INSERT INTO sources (id, path, files, updated, extractionVersion) VALUES (?, ?, 0, ?, ?)',
          )
          .run(id, canonical, now, EXTRACTION_VERSION);
      } else if (existing.extractionVersion !== EXTRACTION_VERSION) {
        this.db.prepare('DELETE FROM chunks_fts WHERE sourceId = ?').run(id);
        this.db.prepare('DELETE FROM indexed_files WHERE sourceId = ?').run(id);
        this.db
          .prepare('UPDATE sources SET extractionVersion = ? WHERE id = ?')
          .run(EXTRACTION_VERSION, id);
      }

      // Phase 1: enumerate candidates. Inside a git work tree the file
      // list comes from `git ls-files`, which honors nested .gitignore
      // files (including `!` negations) exactly; otherwise the manual
      // walker applies built-in ignores plus parsed .gitignore stacks.
      // Neither path follows symlinks, and ignored paths are counted,
      // never returned.
      const seen = new Set<string>();
      const budget = { files: 0, bytes: 0 };
      const viaGit = enumerateGitFiles(canonical);
      let candidates: string[];
      if (viaGit) {
        candidates = viaGit.files;
        ignoredCount = viaGit.ignoredCount;
      } else {
        const walked = this.walkFallback(canonical, skipped);
        candidates = walked.files;
        ignoredCount = walked.ignoredCount;
      }

      // Phase 2: index candidates (unchanged files keep their chunks).
      for (const rel of candidates) {
        if (this.indexCandidate(id, canonical, rel, budget, skipped)) seen.add(rel);
      }

      const stale = this.db
        .prepare('SELECT path FROM indexed_files WHERE sourceId = ?')
        .all(id) as { path: string }[];
      const delChunk = this.db.prepare('DELETE FROM chunks_fts WHERE sourceId = ? AND path = ?');
      const delFile = this.db.prepare('DELETE FROM indexed_files WHERE sourceId = ? AND path = ?');
      for (const row of stale) {
        if (!seen.has(row.path)) {
          delChunk.run(id, row.path);
          delFile.run(id, row.path);
        }
      }

      const indexed = (
        this.db
          .prepare('SELECT COUNT(*) AS n FROM indexed_files WHERE sourceId = ?')
          .get(id) as { n: number }
      ).n;
      this.db.prepare('UPDATE sources SET files = ?, updated = ? WHERE id = ?').run(indexed, now, id);
      files = indexed;
      updated = now;
      this.db.exec('COMMIT');
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // Preserve the original failure when rollback itself cannot run.
      }
      throw err;
    }
    priv.lastSkipped?.set(id, skipped);
    priv.lastIgnored?.set(id, ignoredCount);
    return { id, path: canonical, files, updated };
  }

  /**
   * Non-git fallback enumeration: manual walk with built-in ignores plus
   * stacked .gitignore files (root and nested, `!` negations honored; an
   * excluded directory is pruned, so nothing under it can be re-included).
   * Links are never followed. Ignored paths are counted, never returned.
   */
  private walkFallback(
    canonical: string,
    skipped: { path: string; reason: string }[],
  ): { files: string[]; ignoredCount: number } {
    const files: string[] = [];
    let ignoredCount = 0;
    const stack: { dir: string; rules: BoundRule[] }[] = [{ dir: canonical, rules: [] }];
    while (stack.length > 0) {
      const { dir, rules } = stack.pop() as { dir: string; rules: BoundRule[] };
      const dirRel = toPosix(relative(canonical, dir));
      const base = dirRel === '' ? '' : dirRel;
      let dirRules = rules;
      try {
        const ignoreFile = join(dir, '.gitignore');
        const lst = lstatSync(ignoreFile);
        if (lst.isFile() && !lst.isSymbolicLink() && lst.size <= LIMITS.GITIGNORE_MAX_BYTES) {
          const parsed = parseGitignore(readFileSync(ignoreFile, 'utf8'));
          if (parsed.length > 0) {
            dirRules = [
              ...rules,
              ...parsed.map((r) => compileRule(base, r.body, r.negated, r.dirOnly, r.anchored)),
            ];
          }
        }
      } catch {
        // No readable .gitignore here; inherit the parent stack.
      }
      let entries;
      try {
        entries = readdirSync(dir, { withFileTypes: true });
      } catch {
        skipped.push({ path: dirRel, reason: 'unreadable-directory' });
        continue;
      }
      for (const entry of entries) {
        const full = join(dir, entry.name);
        const rel = toPosix(relative(canonical, full));
        if (entry.isDirectory()) {
          if (entry.name.startsWith('.') || IGNORED_DIRS.has(entry.name)) {
            skipped.push({ path: rel, reason: 'ignored-directory' });
            continue;
          }
          if (isIgnored(dirRules, rel)) {
            ignoredCount += 1;
            continue;
          }
          stack.push({ dir: full, rules: dirRules });
          continue;
        }
        if (isIgnored(dirRules, rel)) {
          ignoredCount += 1;
          continue;
        }
        files.push(rel);
      }
    }
    return { files, ignoredCount };
  }

  /** Split content into anchored line chunks and store them for one file. */
  private storeChunks(sourceId: string, rel: string, fileHash: string, content: string): void {
    this.db.prepare('DELETE FROM chunks_fts WHERE sourceId = ? AND path = ?').run(sourceId, rel);
    const insert = this.db.prepare(
      'INSERT INTO chunks_fts (text, sourceId, path, line, hash) VALUES (?, ?, ?, ?, ?)',
    );
    const rawLines = content.split(/\r?\n/);
    for (let i = 0; i < rawLines.length; i += 1) {
      const raw = rawLines[i] as string;
      if (raw.trim().length === 0) continue;
      const lineNo = i + 1;
      const text =
        raw.length > LIMITS.MAX_LINE_CHARS
          ? `${raw.slice(0, LIMITS.MAX_LINE_CHARS)}…[truncated]`
          : raw;
      insert.run(text, sourceId, rel, lineNo, sha256Hex(`${fileHash}:${lineNo}:${text}`));
    }
  }

  private upsertFileRow(
    sourceId: string,
    rel: string,
    fileHash: string,
    mtimeMs: number,
    size: number,
  ): void {
    this.db
      .prepare(
        `INSERT INTO indexed_files (sourceId, path, fileHash, mtimeMs, size)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (sourceId, path)
         DO UPDATE SET fileHash = excluded.fileHash, mtimeMs = excluded.mtimeMs, size = excluded.size`,
      )
      .run(sourceId, rel, fileHash, mtimeMs, size);
  }

  private dropFileRows(sourceId: string, rel: string): void {
    this.db.prepare('DELETE FROM chunks_fts WHERE sourceId = ? AND path = ?').run(sourceId, rel);
    this.db.prepare('DELETE FROM indexed_files WHERE sourceId = ? AND path = ?').run(sourceId, rel);
  }

  /**
   * Index one candidate file. Returns true when the file is represented in
   * the index afterwards (newly indexed or unchanged); false when skipped.
   * Budget overruns throw so the whole `add()` rolls back with an
   * actionable error instead of a silently partial corpus.
   */
  private indexCandidate(
    sourceId: string,
    canonical: string,
    rel: string,
    budget: { files: number; bytes: number },
    skipped: { path: string; reason: string }[],
  ): boolean {
    const full = join(canonical, rel);
    const name = rel.slice(rel.lastIndexOf('/') + 1);
    let lst;
    try {
      lst = lstatSync(full);
    } catch {
      skipped.push({ path: rel, reason: 'unreadable' });
      return false;
    }
    if (lst.isSymbolicLink()) {
      skipped.push({ path: rel, reason: 'symlink-not-followed' });
      return false;
    }
    if (!lst.isFile()) {
      skipped.push({ path: rel, reason: 'not-a-regular-file' });
      return false;
    }
    if (SECRET_FILENAMES.some((re) => re.test(name))) {
      skipped.push({ path: rel, reason: 'secret-filename' });
      return false;
    }
    if (IGNORED_EXTENSIONS.has(extname(name).toLowerCase())) {
      skipped.push({ path: rel, reason: 'ignored-binary-type' });
      return false;
    }
    if (lst.size > LIMITS.MAX_FILE_BYTES) {
      skipped.push({
        path: rel,
        reason: `too-large:${lst.size}-bytes-exceeds-${LIMITS.MAX_FILE_BYTES}`,
      });
      return false;
    }
    budget.files += 1;
    if (budget.files > LIMITS.MAX_FILES_PER_SOURCE) {
      throw new Error(
        `source exceeds file budget (${LIMITS.MAX_FILES_PER_SOURCE} files); ` +
          `narrow the granted folder or split it into smaller sources`,
      );
    }

    let buf: Buffer;
    try {
      buf = readFileSync(full);
    } catch {
      skipped.push({ path: rel, reason: 'unreadable' });
      budget.files -= 1;
      return false;
    }
    if (buf.includes(0)) {
      skipped.push({ path: rel, reason: 'binary-content' });
      budget.files -= 1;
      return false;
    }
    const content = buf.toString('utf8');
    if (SECRET_CONTENT.some((re) => re.test(content))) {
      skipped.push({ path: rel, reason: 'secret-content' });
      budget.files -= 1;
      return false;
    }

    const fileHash = sha256Hex(buf);
    budget.bytes += buf.length;
    if (budget.bytes > LIMITS.MAX_INDEXED_BYTES) {
      throw new Error(
        `source exceeds index budget (${LIMITS.MAX_INDEXED_BYTES} bytes); ` +
          `narrow the granted folder or split it into smaller sources`,
      );
    }

    const prev = this.db
      .prepare('SELECT fileHash FROM indexed_files WHERE sourceId = ? AND path = ?')
      .get(sourceId, rel) as { fileHash: string } | undefined;
    if (prev && prev.fileHash === fileHash) return true;

    this.storeChunks(sourceId, rel, fileHash, content);
    this.upsertFileRow(sourceId, rel, fileHash, lst.mtimeMs, buf.length);
    return true;
  }

  /** True when the indexed row still matches the file on disk. */
  private isFresh(sourceId: string, root: string, rel: string): boolean {
    const row = this.db
      .prepare('SELECT mtimeMs, size FROM indexed_files WHERE sourceId = ? AND path = ?')
      .get(sourceId, rel) as { mtimeMs: number; size: number } | undefined;
    if (!row) return false;
    try {
      const st = statSync(join(root, rel));
      // mtimeMs round-trips through a REAL column: allow 1ms of float error.
      return st.isFile() && st.size === row.size && Math.abs(st.mtimeMs - row.mtimeMs) <= 1;
    } catch {
      return false;
    }
  }

  /**
   * Re-index one file after an on-disk change. Returns true when the source
   * index changed (re-chunked, dropped, or deleted) and the caller should
   * refresh counts/timestamps and re-run the query.
   */
  private refreshFile(sourceId: string, root: string, rel: string): boolean {
    const abs = join(root, rel);
    let lst;
    try {
      lst = lstatSync(abs);
    } catch {
      this.dropFileRows(sourceId, rel);
      return true;
    }
    if (!lst.isFile() || lst.isSymbolicLink()) {
      this.dropFileRows(sourceId, rel);
      return true;
    }
    const prev = this.db
      .prepare('SELECT fileHash FROM indexed_files WHERE sourceId = ? AND path = ?')
      .get(sourceId, rel) as { fileHash: string } | undefined;
    if (!prev) return false;

    const name = rel.slice(rel.lastIndexOf('/') + 1);
    const excluded =
      SECRET_FILENAMES.some((re) => re.test(name)) ||
      IGNORED_EXTENSIONS.has(extname(name).toLowerCase()) ||
      lst.size > LIMITS.MAX_FILE_BYTES;
    let buf: Buffer | null = null;
    if (!excluded) {
      try {
        buf = readFileSync(abs);
      } catch {
        buf = null;
      }
    }
    if (
      excluded ||
      buf === null ||
      buf.includes(0) ||
      SECRET_CONTENT.some((re) => re.test((buf as Buffer).toString('utf8')))
    ) {
      this.dropFileRows(sourceId, rel);
      return true;
    }
    const fileHash = sha256Hex(buf);
    if (fileHash === prev.fileHash) {
      this.upsertFileRow(sourceId, rel, fileHash, lst.mtimeMs, buf.length);
      return false;
    }
    this.storeChunks(sourceId, rel, fileHash, buf.toString('utf8'));
    this.upsertFileRow(sourceId, rel, fileHash, lst.mtimeMs, buf.length);
    return true;
  }

  private touchSource(sourceId: string): void {
    const indexed = (
      this.db
        .prepare('SELECT COUNT(*) AS n FROM indexed_files WHERE sourceId = ?')
        .get(sourceId) as { n: number }
    ).n;
    this.db
      .prepare('UPDATE sources SET files = ?, updated = ? WHERE id = ?')
      .run(indexed, new Date().toISOString(), sourceId);
  }

  private runMatchQuery(match: string, sourceId: string | undefined, safeLimit: number): SearchHit[] {
    const sql = sourceId
      ? `SELECT sourceId, path, line, text, hash FROM chunks_fts
         WHERE chunks_fts MATCH ? AND sourceId = ?
         ORDER BY bm25(chunks_fts) LIMIT ?`
      : `SELECT sourceId, path, line, text, hash FROM chunks_fts
         WHERE chunks_fts MATCH ? ORDER BY bm25(chunks_fts) LIMIT ?`;
    const args = sourceId ? [match, sourceId, safeLimit] : [match, safeLimit];
    const rows = this.db.prepare(sql).all(...args) as (SearchHit & { sourceId: string })[];
    return rows.map(({ sourceId: _sid, ...hit }) => hit);
  }

  /**
   * BM25 search over indexed lines. `sourceId` scopes to one granted
   * source; omit it to search all granted sources. Returns [] when the
   * query has no usable terms or nothing matches — absence is a result.
   *
   * Freshness: indexed files that changed on disk never yield stale
   * citations. By default (`freshness: 'refresh'`) changed files are
   * re-indexed before answering; with `'skip-stale'` their hits are dropped
   * without touching the index.
   */
  search(
    query: string,
    sourceId?: string,
    limit: number = LIMITS.DEFAULT_SEARCH_LIMIT,
    opts?: SearchOptions,
  ): SearchHit[] {
    if (typeof query !== 'string' || query.trim().length === 0) {
      throw new Error('search query must be a non-empty string');
    }
    if (query.length > LIMITS.MAX_QUERY_CHARS) {
      throw new Error(`search query exceeds ${LIMITS.MAX_QUERY_CHARS} characters`);
    }
    const safeLimit = Math.max(1, Math.min(limit, LIMITS.MAX_SEARCH_LIMIT));
    const roots = new Map<string, string>();
    if (sourceId !== undefined) {
      roots.set(sourceId, this.getRoot(sourceId));
    } else {
      const rows = this.db.prepare('SELECT id, path FROM sources').all() as {
        id: string;
        path: string;
      }[];
      for (const r of rows) roots.set(r.id, r.path);
    }
    const match = buildMatchExpression(query);
    if (!match) return [];
    const freshness: FreshnessMode = opts?.freshness ?? 'refresh';

    // Sweep every indexed file in scope BEFORE querying: changed files
    // must be re-indexed (or dropped) first, since their new terms cannot
    // match the stale chunks and their old chunks must not be cited.
    const staleKeys = new Set<string>();
    const listedStmt = this.db.prepare(
      'SELECT path, mtimeMs, size FROM indexed_files WHERE sourceId = ?',
    );
    for (const [sid, root] of roots) {
      const listed = listedStmt.all(sid) as { path: string; mtimeMs: number; size: number }[];
      for (const row of listed) {
        if (!this.isFresh(sid, root, row.path)) staleKeys.add(`${sid}\0${row.path}`);
      }
    }

    if (freshness === 'skip-stale') {
      const hits = this.runMatchQuery(match, sourceId, safeLimit) as (SearchHit & {
        sourceId: string;
      })[];
      // runMatchQuery strips sourceId; re-derive staleness per hit below.
      void hits;
      const all = this.db.prepare(
        sourceId
          ? `SELECT sourceId, path, line, text, hash FROM chunks_fts
             WHERE chunks_fts MATCH ? AND sourceId = ?
             ORDER BY bm25(chunks_fts) LIMIT ?`
          : `SELECT sourceId, path, line, text, hash FROM chunks_fts
             WHERE chunks_fts MATCH ? ORDER BY bm25(chunks_fts) LIMIT ?`,
      );
      const found = all.all(
        ...(sourceId ? [match, sourceId, safeLimit] : [match, safeLimit]),
      ) as (SearchHit & { sourceId: string })[];
      return found
        .filter((hit) => !staleKeys.has(`${hit.sourceId}\0${hit.path}`))
        .map(({ sourceId: _sid, ...hit }) => hit);
    }

    const touched = new Set<string>();
    for (const key of staleKeys) {
      const [sid, path] = key.split('\0') as [string, string];
      const root = roots.get(sid);
      if (!root) continue;
      if (this.refreshFile(sid, root, path)) touched.add(sid);
    }
    for (const sid of touched) this.touchSource(sid);
    return this.runMatchQuery(match, sourceId, safeLimit);
  }

  /** Remove a source and all its derived index rows; app caches keyed by chunk hashes go stale. */
  remove(id: string): void {
    const row = this.db.prepare('SELECT id FROM sources WHERE id = ?').get(id);
    if (!row) throw new Error(`unknown knowledge source: ${id}`);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('DELETE FROM chunks_fts WHERE sourceId = ?').run(id);
      this.db.prepare('DELETE FROM indexed_files WHERE sourceId = ?').run(id);
      this.db.prepare('DELETE FROM sources WHERE id = ?').run(id);
      // Related permissions must be revoked in the same transaction.
      this.onSourceRemoved?.();
      this.db.exec('COMMIT');
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // Preserve the original failure when rollback itself cannot run.
      }
      throw err;
    }
    const priv = this as {
      lastSkipped?: Map<string, { path: string; reason: string }[]>;
      lastIgnored?: Map<string, number>;
    };
    priv.lastSkipped?.delete(id);
    priv.lastIgnored?.delete(id);
  }

  /** Diagnostics: skip/ignore breakdown from the last `add()` per source. */
  sourceDetail(id: string): SourceDetail {
    const row = this.db
      .prepare('SELECT id, path, files, updated, extractionVersion FROM sources WHERE id = ?')
      .get(id) as
      | { id: string; path: string; files: number; updated: string; extractionVersion: number }
      | undefined;
    if (!row) throw new Error(`unknown knowledge source: ${id}`);
    const priv = this as {
      lastSkipped?: Map<string, { path: string; reason: string }[]>;
      lastIgnored?: Map<string, number>;
    };
    const skipped = priv.lastSkipped?.get(id) ?? [];
    const ignoredCount = priv.lastIgnored?.get(id) ?? 0;
    return { ...row, skipped, ignoredCount };
  }
}



"""Portable offline semantic project search (stdlib CLI + local Qwen models).

Pipeline: discover bounded human-text files -> chunk -> Qwen3-Embedding-0.6B
dense retrieval (last-token pooling, left padding, per publisher guidance)
-> Qwen3-Reranker-0.6B yes/no rerank (publisher chat template, P("yes")
over the yes/no logits) -> ranked JSON excerpts.

Offline: heavy imports happen only inside ``cmd_search``; ``HF_HUB_OFFLINE``
and ``TRANSFORMERS_OFFLINE`` are asserted before any third-party import, and
every ``from_pretrained`` call uses ``local_files_only=True`` with
``trust_remote_code=False``. Model dirs must already exist locally (the repo
root owns the real weight snapshots); nothing is ever downloaded.

Usage:
    python studio_search.py --model EMBEDDING_DIR --reranker RERANKER_DIR \\
        --input DIRECTORY_OR_FILE --query TEXT [--limit N] [--output FILE]
"""

import argparse
import fnmatch
import json
import os
import sys

PROTOCOL = 1

# Boundaries: keep CPU/MPS work and output predictable.
MAX_FILE_BYTES = 256 * 1024  # files larger than this are skipped, never read fully
MAX_FILES = 2000  # max files admitted per run
MAX_CHUNKS = 4000  # max chunks embedded per run
CHUNK_LINES = 40  # lines per chunk window
CHUNK_OVERLAP = 10  # overlapping lines between consecutive chunks
MAX_EXCERPT_CHARS = 1200  # excerpt text cap per result
MAX_DOC_CHARS = 6000  # reranker document text cap per chunk
PREFETCH = 50  # dense shortlist passed to the reranker
EMBED_BATCH = 8
RERANK_BATCH = 4
QUERY_INSTRUCT = (
    "Given a code and document search query, "
    "retrieve relevant passages that answer the query"
)

# Binary / generated / lock artifacts are never treated as searchable text.
BINARY_EXTS = frozenset({
    ".png", ".jpg", ".jpeg", ".gif", ".webp", ".avif", ".bmp", ".ico",
    ".tif", ".tiff", ".svg", ".mp4", ".mov", ".webm", ".mkv", ".mp3",
    ".wav", ".ogg", ".flac", ".glb", ".gltf", ".fbx", ".obj", ".stl",
    ".usdz", ".splat", ".spz", ".ply", ".pdf", ".zip", ".tar", ".gz",
    ".7z", ".rar", ".so", ".dylib", ".dll", ".exe", ".o", ".a",
    ".safetensors", ".bin", ".gguf", ".onnx", ".pt", ".pth", ".ckpt",
    ".mlmodelc", ".mlpackage", ".sqlite", ".sqlite-wal", ".sqlite-shm",
    ".woff", ".woff2", ".ttf", ".otf", ".eot", ".pyc", ".pyo",
    ".lock",
})

# Secret / credential-looking basenames are never opened.
SECRET_PATTERNS = (
    ".env*", "*secret*", "*secreta*", "*.pem", "*.key", "id_rsa*",
    "*_rsa", "*.p12", "*.pfx", "credentials*",
)


def _secret_name(base):
    low = base.lower()
    for pat in SECRET_PATTERNS:
        if fnmatch.fnmatchcase(low, pat.lower()):
            return True
    return False


class GitIgnores:
    """Minimal .gitignore matcher (stdlib only): *, ?, **, dir/, !negation."""

    def __init__(self):
        self.rules = []  # (base_dir_abs, pattern, negated, dir_only)

    def add_file(self, base_dir, path):
        try:
            with open(path, "r", encoding="utf-8", errors="strict") as fh:
                lines = fh.read().splitlines()
        except (OSError, UnicodeDecodeError):
            return
        for line in lines:
            line = line.strip()
            if not line or line.startswith("#"):
                continue
            negated = line.startswith("!")
            if negated:
                line = line[1:].strip()
                if not line or line.startswith("#"):
                    continue
            dir_only = line.endswith("/")
            line = line.strip("/")
            if not line:
                continue
            self.rules.append((base_dir, line, negated, dir_only))

    def ignored(self, abs_path, is_dir):
        rel_hit = False
        for base, pat, negated, dir_only in self.rules:
            try:
                rel = os.path.relpath(abs_path, base)
            except ValueError:
                continue
            if rel.startswith(".." + os.sep) or rel == "..":
                continue
            rel = rel.replace(os.sep, "/")
            if "/" not in pat:
                target = rel.split("/")[-1] if not is_dir else rel.split("/")[0]
                hit = fnmatch.fnmatchcase(rel.split("/")[-1], pat)
                if not hit and is_dir:
                    hit = any(fnmatch.fnmatchcase(p, pat) for p in rel.split("/"))
                _ = target
            else:
                hit = fnmatch.fnmatchcase(rel, pat)
                if not hit and "**" not in pat:
                    hit = fnmatch.fnmatchcase(rel, "**/" + pat)
            if dir_only and not is_dir:
                # A dir-only pattern also ignores everything beneath the dir.
                hit = hit or any(
                    fnmatch.fnmatchcase("/".join(rel.split("/")[: i + 1]) + "/", pat + "/")
                    for i in range(len(rel.split("/")))
                )
            if hit:
                rel_hit = not negated
        return rel_hit


def _find_repo_root(start):
    cur = os.path.abspath(start)
    while True:
        # A worktree root carries a .git *file*; a normal repo a .git dir.
        if os.path.exists(os.path.join(cur, ".git")):
            return cur
        parent = os.path.dirname(cur)
        if parent == cur:
            return None
        cur = parent


def _looks_text(sample):
    if b"\x00" in sample:
        return False
    try:
        sample.decode("utf-8")
    except UnicodeDecodeError:
        return False
    return True


def collect_files(input_path):
    """Walk input, applying skips. Returns (files, stats, partial_reasons).

    files: [(abs_path, display_rel)] in sorted walk order, bounded.
    stats: dict of counters. Never follows symlinks, never leaves the tree.
    """
    stats = {
        "scanned": 0,
        "included": 0,
        "skipped_hidden": 0,
        "skipped_secret": 0,
        "skipped_binary": 0,
        "skipped_large": 0,
        "skipped_ignored": 0,
        "skipped_symlink": 0,
    }
    partial_reasons = []
    files = []

    if os.path.isfile(input_path) and not os.path.islink(input_path):
        stats["scanned"] = 1
        stats["included"] = 1
        return [(os.path.abspath(input_path), os.path.basename(input_path))], stats, partial_reasons

    root = os.path.abspath(input_path)
    ignores = GitIgnores()
    repo_root = _find_repo_root(root)
    if repo_root is not None:
        for base, _dirs, fns in os.walk(repo_root, followlinks=False):
            parts = base.split(os.sep)
            if ".git" in parts:
                _dirs[:] = []
                continue
            _dirs[:] = [d for d in _dirs
                        if d != ".git" and not d.startswith(".")]
            if ".gitignore" in fns and (
                    base == repo_root or root.startswith(base)):
                ignores.add_file(base, os.path.join(base, ".gitignore"))

    for dirpath, dirnames, filenames in os.walk(root, followlinks=False):
        dirnames[:] = sorted(d for d in dirnames if not os.path.islink(os.path.join(dirpath, d)))
        # Skip hidden folders (check every part below root too).
        kept = []
        for d in sorted(dirnames):
            full = os.path.join(dirpath, d)
            rel = os.path.relpath(full, root)
            if any(part.startswith(".") for part in rel.split(os.sep)):
                stats["skipped_hidden"] += 1
                continue
            if ignores.ignored(full, True):
                stats["skipped_ignored"] += 1
                continue
            kept.append(d)
        dirnames[:] = kept
        for name in sorted(filenames):
            full = os.path.join(dirpath, name)
            stats["scanned"] += 1
            if os.path.islink(full):
                stats["skipped_symlink"] += 1
                continue
            if name.startswith(".env") or _secret_name(name):
                stats["skipped_secret"] += 1
                continue
            if ignores.ignored(full, False):
                stats["skipped_ignored"] += 1
                continue
            if os.path.splitext(name)[1].lower() in BINARY_EXTS:
                stats["skipped_binary"] += 1
                continue
            try:
                if os.path.getsize(full) > MAX_FILE_BYTES:
                    stats["skipped_large"] += 1
                    continue
            except OSError:
                stats["skipped_binary"] += 1
                continue
            try:
                with open(full, "rb") as fh:
                    sample = fh.read(8192)
            except OSError:
                stats["skipped_binary"] += 1
                continue
            if not _looks_text(sample):
                stats["skipped_binary"] += 1
                continue
            files.append((full, os.path.relpath(full, root)))
            stats["included"] += 1
            if len(files) >= MAX_FILES:
                partial_reasons.append("file cap reached (%d)" % MAX_FILES)
                return files, stats, partial_reasons

    return files, stats, partial_reasons


def chunk_file(abs_path):
    """Split a text file into (start, end, text) line windows, 1-based."""
    try:
        with open(abs_path, "r", encoding="utf-8", errors="strict") as fh:
            lines = fh.read().splitlines()
    except (OSError, UnicodeDecodeError):
        return []
    if not lines:
        return []
    step = max(1, CHUNK_LINES - CHUNK_OVERLAP)
    out = []
    for start in range(0, len(lines), step):
        window = lines[start: start + CHUNK_LINES]
        text = "\n".join(window).strip()
        if text:
            out.append((start + 1, start + len(window), text[:MAX_EXCERPT_CHARS]))
        if start + CHUNK_LINES >= len(lines):
            break
    return out


def build_parser():
    p = argparse.ArgumentParser(
        prog="studio_search.py",
        description="Offline semantic search over project text with local "
                    "Qwen3-Embedding-0.6B + Qwen3-Reranker-0.6B snapshots. "
                    "No network, no downloads; model dirs must exist locally.",
    )
    p.add_argument("--model", required=True, help="Local Qwen3-Embedding-0.6B snapshot dir")
    p.add_argument("--reranker", required=True, help="Local Qwen3-Reranker-0.6B snapshot dir")
    p.add_argument("--input", required=True, help="Directory tree or single file to search")
    p.add_argument("--query", required=True, help="Natural-language search query")
    p.add_argument("--limit", type=int, default=10, help="Max results (default 10)")
    p.add_argument("--output", default=None, help="Write JSON to FILE (default: stdout)")
    return p


def _check_snapshot(path, kind):
    problems = []
    if not os.path.isdir(path):
        return ["%s dir does not exist: %s" % (kind, path)]
    names = set(os.listdir(path))
    for marker in ("config.json", "tokenizer.json"):
        if marker not in names:
            problems.append("%s missing in %s (%s)" % (marker, path, kind))
    if not any(n.endswith((".safetensors", ".bin")) for n in names):
        walked = any(
            f.endswith((".safetensors", ".bin"))
            for _, _, fs in os.walk(path) for f in fs
        )
        if not walked:
            problems.append("no weight files in %s (%s)" % (path, kind))
    return problems


def _pick_device(torch):
    if hasattr(torch.backends, "mps") and torch.backends.mps.is_available():
        return "mps"
    return "cpu"


def _embed_texts(model, tok, texts, device, torch, is_query):
    """Mean of nothing: last-token pooling with left padding (Qwen guidance).

    Query texts carry the task instruction; documents are embedded raw.
    Returns L2-normalized float32 embeddings.
    """
    import torch.nn.functional as F  # noqa: WPS433 - lazy heavy import

    if is_query:
        texts = ["Instruct: %s\nQuery: %s" % (QUERY_INSTRUCT, t) for t in texts]
    enc = tok(
        texts,
        padding=True,
        truncation=True,
        max_length=512,
        return_tensors="pt",
    )
    input_ids = enc["input_ids"].to(device)
    mask = enc["attention_mask"].to(device)
    with torch.no_grad():
        hidden = model(input_ids=input_ids, attention_mask=mask).last_hidden_state
    # Last non-pad token per row (left padding => queries/documents align right).
    lengths = mask.sum(dim=1) - 1
    rows = hidden[torch.arange(hidden.size(0), device=device), lengths]
    return F.normalize(rows.float(), p=2, dim=1)


def _rerank_scores(rerank_model, rerank_tok, query, docs, device, torch):
    """Score docs with P("yes") over the yes/no answer logits (Qwen guidance)."""
    import torch.nn.functional as F  # noqa: WPS433 - lazy heavy import

    prefix = (
        "<|im_start|>system\n"
        "Judge whether the Document meets the requirements based on the "
        "Query and the Instruct provided. Note that the answer can only be "
        '"yes" or "no".<|im_end|>\n'
        "<|im_start|>user\n"
    )
    suffix = "<|im_end|>\n<|im_start|>assistant\n<think>\n\n</think>\n\n"
    yes_ids = _single_token_ids(rerank_tok, ("yes", " Yes", "Yes"))
    no_ids = _single_token_ids(rerank_tok, ("no", " No", "No"))
    if yes_ids is None or no_ids is None or yes_ids == no_ids:
        raise ValueError("reranker tokenizer lacks distinct single-token yes/no")
    yes_id, no_id = yes_ids, no_ids
    scores = []
    for i in range(0, len(docs), RERANK_BATCH):
        batch = docs[i: i + RERANK_BATCH]
        prompts = [
            "%sInstruct: %s\nQuery: %s\nDocument: %s\n%s"
            % (prefix, QUERY_INSTRUCT, query, d[:MAX_DOC_CHARS], suffix)
            for d in batch
        ]
        enc = rerank_tok(
            prompts, padding=True, truncation=True, max_length=8192, return_tensors="pt"
        ).to(device)
        with torch.no_grad():
            logits = rerank_model(**enc).logits[:, -1, :]
        pair = logits[:, [no_id, yes_id]].float()
        probs = F.softmax(pair, dim=-1)[:, 1]
        scores.extend(probs.cpu().tolist())
    return scores


def _single_token_ids(tok, variants):
    for v in variants:
        ids = tok.encode(v, add_special_tokens=False)
        if len(ids) == 1:
            return ids[0]
    return None


def cmd_search(args):
    os.environ.setdefault("HF_HUB_OFFLINE", "1")
    os.environ.setdefault("TRANSFORMERS_OFFLINE", "1")
    os.environ.setdefault("HF_HUB_DISABLE_TELEMETRY", "1")

    problems = _check_snapshot(args.model, "embedding model")
    problems += _check_snapshot(args.reranker, "reranker model")
    if not os.path.exists(args.input):
        problems.append("input does not exist: %s" % args.input)
    if args.limit < 1:
        problems.append("--limit must be >= 1")
    if problems:
        sys.stderr.write("studio_search: %s\n" % "; ".join(problems))
        return 1

    try:
        import torch
        from transformers import AutoModel, AutoModelForCausalLM, AutoTokenizer
    except ImportError as exc:
        sys.stderr.write("studio_search: runtime not installed (%s); "
                         "install environments/studio-search.in and retry\n" % exc)
        return 1

    device = _pick_device(torch)
    files, stats, partial_reasons = collect_files(args.input)

    chunks = []  # (rel, start, end, text)
    for abs_path, rel in files:
        for start, end, text in chunk_file(abs_path):
            chunks.append((rel, start, end, text))
            if len(chunks) >= MAX_CHUNKS:
                partial_reasons.append("chunk cap reached (%d)" % MAX_CHUNKS)
                break
        if len(chunks) >= MAX_CHUNKS:
            break

    if not chunks:
        payload = {
            "protocol": PROTOCOL,
            "query": args.query,
            "input": args.input,
            "model": args.model,
            "reranker": args.reranker,
            "device": device,
            "counts": {
                "files_scanned": stats["scanned"],
                "files_included": stats["included"],
                "files_skipped": stats["scanned"] - stats["included"],
                "chunks": 0,
                "chunks_embedded": 0,
                "reranked": 0,
            },
            "partial": bool(partial_reasons),
            "partial_reasons": partial_reasons,
            "results": [],
        }
        return _emit(payload, args.output)

    emb_tok = AutoTokenizer.from_pretrained(
        args.model, local_files_only=True, trust_remote_code=False)
    if hasattr(emb_tok, "padding_side"):
        emb_tok.padding_side = "left"  # publisher guidance: left padding
    emb_model = AutoModel.from_pretrained(
        args.model, local_files_only=True, trust_remote_code=False)
    emb_model.to(device).eval()

    rerank_tok = AutoTokenizer.from_pretrained(
        args.reranker, local_files_only=True, trust_remote_code=False)
    if rerank_tok.pad_token is None and rerank_tok.eos_token is not None:
        rerank_tok.pad_token = rerank_tok.eos_token
    rerank_model = AutoModelForCausalLM.from_pretrained(
        args.reranker, local_files_only=True, trust_remote_code=False)
    rerank_model.to(device).eval()

    with _no_grad(torch):
        qvec = _embed_texts(emb_model, emb_tok, [args.query], device, torch, True)
        dense = []
        for i in range(0, len(chunks), EMBED_BATCH):
            batch = chunks[i: i + EMBED_BATCH]
            vecs = _embed_texts(
                emb_model, emb_tok, [c[3] for c in batch], device, torch, False)
            sims = (vecs @ qvec[0]).cpu().tolist()
            dense.extend(sims)

    order = sorted(range(len(chunks)), key=lambda i: dense[i], reverse=True)
    shortlist = order[: min(PREFETCH, len(chunks))]
    rscores = _rerank_scores(
        rerank_model, rerank_tok, args.query,
        [chunks[i][3] for i in shortlist], device, torch)

    ranked = sorted(zip(shortlist, rscores), key=lambda t: t[1], reverse=True)
    results = []
    for rank, (ci, rs) in enumerate(ranked[: args.limit], start=1):
        rel, start, end, text = chunks[ci]
        results.append({
            "rank": rank,
            "path": rel,
            "start_line": start,
            "end_line": end,
            "score": rs,
            "dense_score": dense[ci],
            "excerpt": text,
        })

    payload = {
        "protocol": PROTOCOL,
        "query": args.query,
        "input": args.input,
        "model": args.model,
        "reranker": args.reranker,
        "device": device,
        "counts": {
            "files_scanned": stats["scanned"],
            "files_included": stats["included"],
            "files_skipped": stats["scanned"] - stats["included"],
            "chunks": len(chunks),
            "chunks_embedded": len(chunks),
            "reranked": len(shortlist),
        },
        "partial": bool(partial_reasons),
        "partial_reasons": partial_reasons,
        "results": results,
    }
    return _emit(payload, args.output)


class _no_grad:
    def __init__(self, torch):
        self._cm = torch.no_grad()

    def __enter__(self):
        return self._cm.__enter__()

    def __exit__(self, *exc):
        return self._cm.__exit__(*exc)


def _emit(payload, output):
    text = json.dumps(payload, indent=2, ensure_ascii=False) + "\n"
    if output:
        with open(output, "w", encoding="utf-8") as fh:
            fh.write(text)
    else:
        sys.stdout.write(text)
    return 0


def main(argv=None):
    args = build_parser().parse_args(argv)
    return cmd_search(args)


if __name__ == "__main__":
    sys.exit(main())
